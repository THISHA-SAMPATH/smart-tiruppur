import bcrypt from "bcryptjs";
import { prisma } from "./prisma";

export type Role = "ADMIN" | "REGULATOR" | "INDUSTRY" | "GROUNDWATER_OFFICER" | "CITIZEN";

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  industryUnitId: string | null;
  organization: string | null;
  active: boolean;
  tokenVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export type ReportStatus = "SUBMITTED" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

export interface StatusAuditLog {
  status: ReportStatus;
  updatedAt: string;
  updatedBy: string;
  updatedByUserId?: string | null;
  notes?: string;
}

export interface CitizenReport {
  id: string;
  title: string;
  description: string;
  pollutionType: "Water Pollution" | "Air Pollution" | "Solid Waste" | "Other" | string;
  locationDescription: string;
  latitude: number | null;
  longitude: number | null;
  status: ReportStatus;
  reporterId: string;
  reporterName?: string;
  reporterEmail?: string;
  createdAt: string;
  updatedAt: string;
  statusHistory: StatusAuditLog[];
}

// Initial seed users for non-production local development fallback only
const isProduction = process.env.NODE_ENV === "production";
const DEV_SEED_PASSWORD = isProduction
  ? ""
  : process.env.DEMO_SEED_PASSWORD || "SmartTiruppur2026!";
const INITIAL_USER_HASH =
  !isProduction && DEV_SEED_PASSWORD
    ? bcrypt.hashSync(DEV_SEED_PASSWORD, 10)
    : "";

const INITIAL_USERS: User[] = isProduction
  ? []
  : [
  {
    id: "usr_admin_001",
    name: "System Administrator",
    email: "admin@smarttiruppur.local",
    passwordHash: INITIAL_USER_HASH,
    role: "ADMIN",
    industryUnitId: null,
    organization: "Smart Tiruppur Core Admin",
    active: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "usr_regulator_001",
    name: "TNPCB Regional Officer",
    email: "regulator@smarttiruppur.local",
    passwordHash: INITIAL_USER_HASH,
    role: "REGULATOR",
    industryUnitId: null,
    organization: "Tamil Nadu Pollution Control Board",
    active: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "usr_industry_001",
    name: "Unit 001 Operations Manager",
    email: "industry@smarttiruppur.local",
    passwordHash: INITIAL_USER_HASH,
    role: "INDUSTRY",
    industryUnitId: "unit_001",
    organization: "Arulpuram CETP Textile Dyeing Unit 001",
    active: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "usr_groundwater_001",
    name: "CGWB Hydrogeologist",
    email: "groundwater@smarttiruppur.local",
    passwordHash: INITIAL_USER_HASH,
    role: "GROUNDWATER_OFFICER",
    industryUnitId: null,
    organization: "Central Ground Water Board - Tiruppur",
    active: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: "usr_citizen_001",
    name: "Tiruppur Citizen Representative",
    email: "citizen@smarttiruppur.local",
    passwordHash: INITIAL_USER_HASH,
    role: "CITIZEN",
    industryUnitId: null,
    organization: "Civic Environmental Forum",
    active: true,
    tokenVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

// In-Memory store for local non-production mode (shared via globalThis across Next.js dev route chunks)
const globalForDevStore = globalThis as unknown as {
  __smartTiruppurInMemoryUsers?: Map<string, User>;
  __smartTiruppurInMemoryReports?: Map<string, CitizenReport>;
};

const inMemoryUsers: Map<string, User> =
  !isProduction && globalForDevStore.__smartTiruppurInMemoryUsers
    ? globalForDevStore.__smartTiruppurInMemoryUsers
    : new Map(INITIAL_USERS.map((u) => [u.email.toLowerCase().trim(), { ...u }]));

const inMemoryReports: Map<string, CitizenReport> =
  !isProduction && globalForDevStore.__smartTiruppurInMemoryReports
    ? globalForDevStore.__smartTiruppurInMemoryReports
    : new Map();

if (!isProduction) {
  globalForDevStore.__smartTiruppurInMemoryUsers = inMemoryUsers;
  globalForDevStore.__smartTiruppurInMemoryReports = inMemoryReports;
}

export class DatabaseUnavailableError extends Error {
  constructor(message = "Database service is temporarily unavailable.") {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

function isPrismaNotFoundError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "P2025"
  );
}

function isPrismaConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  if (code === "P2002" || code === "P2003" || code === "P2004") {
    return true;
  }
  const msg = String((err as { message?: unknown }).message || "");
  return msg.includes("23514") || msg.includes("ActionAuditEntry is append-only");
}

// Check if a real PostgreSQL database URL is configured
export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return false;
  // Ignore placeholder or example database URLs that cause connection timeouts
  if (
    url.includes("ep-sample-123456") ||
    url.includes("user:password@") ||
    url === "your_database_url_here" ||
    url.includes("placeholder")
  ) {
    return false;
  }
  return /^postgres(ql)?:\/\//i.test(url);
}

/**
 * Bounds async DB awaits so callers do not hang indefinitely when the pool or
 * database stalls. Note: Promise.race does not abort an underlying Prisma
 * query at the socket level; keep DATABASE_URL connection_limit and
 * pool_timeout bounded so timed-out queries release pool slots promptly.
 * Also attaches a no-op catch handler to avoid unhandled rejection crashes if
 * the underlying promise rejects after the timeout fires.
 */
export async function withTimeout<T>(promise: Promise<T>, ms = 8000): Promise<T> {
  void promise.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Database query timed out")), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

let seedAttempted = false;

async function ensureSeedUsers() {
  if (isProductionRuntime() || seedAttempted || !isDatabaseConfigured()) return;
  seedAttempted = true;

  try {
    await withTimeout(
      (async () => {
        const userCount = await prisma.user.count();
        if (userCount === 0) {
          for (const u of INITIAL_USERS) {
            await prisma.user.upsert({
              where: { id: u.id },
              update: {},
              create: {
                id: u.id,
                name: u.name,
                email: u.email,
                passwordHash: u.passwordHash,
                role: u.role as any,
                industryUnitId: u.industryUnitId,
                organization: u.organization,
                active: u.active,
              },
            });
          }
        }
      })(),
      2000,
    );
  } catch {
    // Gracefully handle database offline or timeout
  }
}

interface PrismaUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  industryUnitId: string | null;
  organization: string | null;
  active: boolean;
  tokenVersion?: number;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface PrismaReportHistoryRecord {
  status: ReportStatus;
  createdAt: Date | string;
  updatedBy: string;
  updatedByUserId?: string | null;
  notes: string | null;
}

interface PrismaCitizenReportRecord {
  id: string;
  title: string;
  description: string;
  pollutionType: string;
  locationDescription: string;
  latitude: number | null;
  longitude: number | null;
  status: ReportStatus;
  reporterId: string;
  reporter?: { name: string; email: string } | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  statusHistory?: PrismaReportHistoryRecord[];
}

function mapPrismaUserToDomain(raw: PrismaUserRecord): User {
  return {
    id: raw.id,
    name: raw.name,
    email: raw.email,
    passwordHash: raw.passwordHash,
    role: raw.role,
    industryUnitId: raw.industryUnitId,
    organization: raw.organization,
    active: raw.active,
    tokenVersion: typeof raw.tokenVersion === "number" ? raw.tokenVersion : 0,
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : String(raw.createdAt),
    updatedAt: raw.updatedAt instanceof Date ? raw.updatedAt.toISOString() : String(raw.updatedAt),
  };
}

function mapPrismaReportToDomain(raw: PrismaCitizenReportRecord): CitizenReport {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    pollutionType: raw.pollutionType,
    locationDescription: raw.locationDescription,
    latitude: raw.latitude,
    longitude: raw.longitude,
    status: raw.status,
    reporterId: raw.reporterId,
    reporterName: raw.reporter?.name || "Anonymous Citizen",
    reporterEmail: raw.reporter?.email || undefined,
    createdAt: raw.createdAt instanceof Date ? raw.createdAt.toISOString() : String(raw.createdAt),
    updatedAt: raw.updatedAt instanceof Date ? raw.updatedAt.toISOString() : String(raw.updatedAt),
    statusHistory: Array.isArray(raw.statusHistory)
      ? raw.statusHistory.map((h: PrismaReportHistoryRecord) => ({
          status: h.status,
          updatedAt: h.createdAt instanceof Date ? h.createdAt.toISOString() : String(h.createdAt),
          updatedBy: h.updatedBy,
          updatedByUserId: h.updatedByUserId ?? null,
          notes: h.notes || undefined,
        }))
      : [],
  };
}

const SUPPORTED_CITIZEN_REPORT_FILTERS = new Set(["reporterId", "status"]);
const VALID_REPORT_STATUSES = new Set<ReportStatus>([
  "SUBMITTED",
  "UNDER_REVIEW",
  "RESOLVED",
  "REJECTED",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function parseCitizenReportWhere(where?: Partial<CitizenReport>): {
  reporterId?: string;
  status?: ReportStatus;
} {
  if (where === undefined) {
    return {};
  }
  if (!isPlainObject(where)) {
    throw new Error("Invalid citizenReport filter: where must be a plain object.");
  }

  const parsed: { reporterId?: string; status?: ReportStatus } = {};
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue;
    if (!SUPPORTED_CITIZEN_REPORT_FILTERS.has(key)) {
      throw new Error(`Unsupported citizenReport filter field: ${key}`);
    }
    if (key === "reporterId") {
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error("Invalid citizenReport filter: reporterId must be a non-empty string.");
      }
      parsed.reporterId = value;
    } else if (key === "status") {
      if (typeof value !== "string" || !VALID_REPORT_STATUSES.has(value as ReportStatus)) {
        throw new Error("Invalid citizenReport filter: status is not a valid ReportStatus.");
      }
      parsed.status = value as ReportStatus;
    }
  }
  return parsed;
}

function parseCitizenReportSortDirection(orderBy?: { createdAt?: "asc" | "desc" }): "asc" | "desc" {
  if (orderBy === undefined) {
    return "desc";
  }
  if (!isPlainObject(orderBy)) {
    throw new Error("Invalid citizenReport orderBy: expected a plain object.");
  }
  if (orderBy.createdAt === undefined) {
    return "desc";
  }
  if (orderBy.createdAt !== "asc" && orderBy.createdAt !== "desc") {
    throw new Error("Invalid citizenReport orderBy.createdAt direction.");
  }
  return orderBy.createdAt;
}

/**
 * Filter and sort in-memory citizen reports while failing closed on invalid filters.
 */
export function filterAndSortInMemoryReports(
  reports: Iterable<CitizenReport>,
  options?: {
    where?: Partial<CitizenReport>;
    orderBy?: { createdAt?: "asc" | "desc" };
  },
): CitizenReport[] {
  const filters = parseCitizenReportWhere(options?.where);
  const sortDirection = parseCitizenReportSortDirection(options?.orderBy);

  const filtered = Array.from(reports).filter((report) => {
    if (filters.reporterId !== undefined && report.reporterId !== filters.reporterId) {
      return false;
    }
    if (filters.status !== undefined && report.status !== filters.status) {
      return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const delta = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return sortDirection === "asc" ? delta : -delta;
  });
}

export const db = {
  user: {
    findMany: async (options?: { where?: Partial<User> }): Promise<User[]> => {
      if (isDatabaseConfigured()) {
        try {
          const users: PrismaUserRecord[] = await withTimeout(
            prisma.user.findMany({
              where: options?.where ? (options.where as any) : undefined,
              orderBy: { createdAt: "asc" },
            }),
          );
          return users.map((u: PrismaUserRecord) => mapPrismaUserToDomain(u));
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      // Instant in-memory lookup (non-production offline mode only)
      const all = Array.from(inMemoryUsers.values());
      if (!options?.where) return all;
      return all.filter((u) => {
        if (options.where?.role && u.role !== options.where.role) return false;
        if (options.where?.email && u.email.toLowerCase() !== options.where.email.toLowerCase()) return false;
        if (options.where?.id && u.id !== options.where.id) return false;
        if (options.where?.active !== undefined && u.active !== options.where.active) return false;
        return true;
      });
    },

    findUnique: async (options: { where: { email?: string; id?: string } }) => {
      const email = options.where.email?.toLowerCase().trim();
      const id = options.where.id;

      if (isDatabaseConfigured()) {
        try {
          let raw = null;
          if (email) {
            raw = await withTimeout(
              prisma.user.findUnique({
                where: { email },
              }),
            );
          } else if (id) {
            raw = await withTimeout(
              prisma.user.findUnique({
                where: { id },
              }),
            );
          }
          return raw ? mapPrismaUserToDomain(raw) : null;
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      // Instant in-memory lookup (0ms, non-production offline mode only)
      if (email && inMemoryUsers.has(email)) {
        return inMemoryUsers.get(email)!;
      }
      if (id) {
        for (const u of inMemoryUsers.values()) {
          if (u.id === id) return u;
        }
      }
      return null;
    },

    create: async (options: {
      data: {
        name: string;
        email: string;
        passwordHash: string;
        role: Role;
        industryUnitId?: string | null;
        organization?: string | null;
        active?: boolean;
      };
    }) => {
      const email = options.data.email.toLowerCase().trim();
      const newUser: User = {
        id: `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        name: options.data.name.trim(),
        email,
        passwordHash: options.data.passwordHash,
        role: options.data.role,
        industryUnitId: options.data.industryUnitId || null,
        organization: options.data.organization || null,
        active: options.data.active ?? true,
        tokenVersion: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (isDatabaseConfigured()) {
        try {
          const created = await withTimeout(
            prisma.user.create({
              data: {
                id: newUser.id,
                name: newUser.name,
                email: newUser.email,
                passwordHash: newUser.passwordHash,
                role: newUser.role as any,
                industryUnitId: newUser.industryUnitId,
                organization: newUser.organization,
                active: newUser.active,
                tokenVersion: 0,
              },
            }),
          );
          return mapPrismaUserToDomain(created);
        } catch (err) {
          if (isPrismaConstraintError(err)) throw err;
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      inMemoryUsers.set(email, newUser);
      return newUser;
    },

    update: async (options: {
      where: { id: string };
      data: Partial<User> & { incrementTokenVersion?: boolean };
    }) => {
      const { incrementTokenVersion, ...restData } = options.data;
      if (isDatabaseConfigured()) {
        try {
          const dataToUpdate: any = { ...restData };
          delete dataToUpdate.id;
          delete dataToUpdate.createdAt;
          delete dataToUpdate.updatedAt;
          if (incrementTokenVersion) {
            dataToUpdate.tokenVersion = { increment: 1 };
          }

          const updated = await withTimeout(
            prisma.user.update({
              where: { id: options.where.id },
              data: dataToUpdate,
            }),
          );
          return mapPrismaUserToDomain(updated);
        } catch (err) {
          if (isPrismaNotFoundError(err)) return null;
          if (isPrismaConstraintError(err)) throw err;
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      for (const [key, user] of inMemoryUsers.entries()) {
        if (user.id === options.where.id) {
          const currentVersion = typeof user.tokenVersion === "number" ? user.tokenVersion : 0;
          const nextTokenVersion = incrementTokenVersion
            ? currentVersion + 1
            : typeof restData.tokenVersion === "number"
              ? restData.tokenVersion
              : currentVersion;
          const updated = {
            ...user,
            ...restData,
            tokenVersion: nextTokenVersion,
            updatedAt: new Date().toISOString(),
          };
          inMemoryUsers.set(key, updated);
          return updated;
        }
      }

      return null;
    },

    revokeSessionsIfTokenVersionMatches: async (
      id: string,
      expectedTokenVersion: number,
    ): Promise<boolean> => {
      if (isDatabaseConfigured()) {
        try {
          const result = await withTimeout(
            prisma.user.updateMany({
              where: { id, tokenVersion: expectedTokenVersion },
              data: { tokenVersion: { increment: 1 } },
            }),
          );
          return result.count > 0;
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      for (const [key, user] of inMemoryUsers.entries()) {
        if (user.id === id) {
          const currentVersion = typeof user.tokenVersion === "number" ? user.tokenVersion : 0;
          if (currentVersion !== expectedTokenVersion) {
            return false;
          }
          inMemoryUsers.set(key, {
            ...user,
            tokenVersion: currentVersion + 1,
            updatedAt: new Date().toISOString(),
          });
          return true;
        }
      }

      return false;
    },

    delete: async (options: { where: { id: string } }) => {
      if (isDatabaseConfigured()) {
        try {
          const deleted = await withTimeout(
            prisma.user.delete({
              where: { id: options.where.id },
            }),
          );
          return mapPrismaUserToDomain(deleted);
        } catch (err) {
          if (isPrismaNotFoundError(err)) return null;
          if (isPrismaConstraintError(err)) throw err;
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      for (const [key, user] of inMemoryUsers.entries()) {
        if (user.id === options.where.id) {
          inMemoryUsers.delete(key);
          return user;
        }
      }

      return null;
    },

    count: async (options?: { where?: Partial<User> }): Promise<number> => {
      if (isDatabaseConfigured()) {
        try {
          return await withTimeout(
            prisma.user.count({
              where: options?.where ? (options.where as any) : undefined,
            }),
          );
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }
      const all = Array.from(inMemoryUsers.values());
      if (!options?.where) return all.length;
      return all.filter((u) => {
        if (options.where?.role && u.role !== options.where.role) return false;
        if (options.where?.active !== undefined && u.active !== options.where.active) return false;
        return true;
      }).length;
    },
  },

  citizenReport: {
    findMany: async (options?: {
      where?: Partial<CitizenReport>;
      orderBy?: { createdAt?: "asc" | "desc" };
    }): Promise<CitizenReport[]> => {
      const filters = parseCitizenReportWhere(options?.where);
      const sortDirection = parseCitizenReportSortDirection(options?.orderBy);

      if (isDatabaseConfigured()) {
        try {
          const whereClause: { reporterId?: string; status?: ReportStatus } = {};
          if (filters.reporterId !== undefined) whereClause.reporterId = filters.reporterId;
          if (filters.status !== undefined) whereClause.status = filters.status;

          const reports: PrismaCitizenReportRecord[] = await withTimeout(
            prisma.citizenReport.findMany({
              where: whereClause,
              orderBy: { createdAt: sortDirection },
              include: {
                reporter: true,
                statusHistory: { orderBy: { createdAt: "asc" } },
              },
            }),
          );
          return reports.map((r: PrismaCitizenReportRecord) => mapPrismaReportToDomain(r));
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      return filterAndSortInMemoryReports(inMemoryReports.values(), {
        where: filters,
        orderBy: { createdAt: sortDirection },
      });
    },

    findUnique: async (options: { where: { id: string } }) => {
      if (isDatabaseConfigured()) {
        try {
          const raw = await withTimeout(
            prisma.citizenReport.findUnique({
              where: { id: options.where.id },
              include: {
                reporter: true,
                statusHistory: { orderBy: { createdAt: "asc" } },
              },
            }),
          );
          return raw ? mapPrismaReportToDomain(raw) : null;
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }
      return Array.from(inMemoryReports.values()).filter((r) => r.id === options.where.id)[0] || null;
    },

    findGeocodedCoordinates: async (): Promise<
      Array<{ latitude: number; longitude: number }>
    > => {
      if (isDatabaseConfigured()) {
        try {
          const rows = await withTimeout(
            prisma.citizenReport.findMany({
              where: {
                status: { not: "REJECTED" },
                latitude: { not: null },
                longitude: { not: null },
              },
              select: {
                latitude: true,
                longitude: true,
              },
            }),
          );
          return rows.filter(
            (r): r is { latitude: number; longitude: number } =>
              typeof r.latitude === "number" && typeof r.longitude === "number",
          );
        } catch {
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      return Array.from(inMemoryReports.values())
        .filter(
          (r): r is CitizenReport & { latitude: number; longitude: number } =>
            r.status !== "REJECTED" &&
            typeof r.latitude === "number" &&
            typeof r.longitude === "number",
        )
        .map(({ latitude, longitude }) => ({ latitude, longitude }));
    },

    create: async (options: {
      data: {
        title: string;
        description: string;
        pollutionType: string;
        locationDescription: string;
        latitude?: number | null;
        longitude?: number | null;
        reporterId: string;
        reporterName?: string;
        reporterEmail?: string;
        updatedByUserId?: string | null;
      };
    }) => {
      const id = `rep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const now = new Date().toISOString();
      const updatedByUserId = options.data.updatedByUserId ?? options.data.reporterId;
      const newReport: CitizenReport = {
        id,
        title: options.data.title.trim(),
        description: options.data.description.trim(),
        pollutionType: options.data.pollutionType.trim(),
        locationDescription: options.data.locationDescription.trim(),
        latitude: typeof options.data.latitude === "number" ? options.data.latitude : null,
        longitude: typeof options.data.longitude === "number" ? options.data.longitude : null,
        status: "SUBMITTED",
        reporterId: options.data.reporterId,
        reporterName: options.data.reporterName || "Anonymous Citizen",
        reporterEmail: options.data.reporterEmail,
        createdAt: now,
        updatedAt: now,
        statusHistory: [
          {
            status: "SUBMITTED",
            updatedAt: now,
            updatedBy: options.data.reporterName || options.data.reporterId,
            updatedByUserId,
            notes: "Report submitted by citizen.",
          },
        ],
      };

      if (isDatabaseConfigured()) {
        try {
          const created = await withTimeout(
            prisma.citizenReport.create({
              data: {
                id,
                title: newReport.title,
                description: newReport.description,
                pollutionType: newReport.pollutionType,
                locationDescription: newReport.locationDescription,
                latitude: newReport.latitude,
                longitude: newReport.longitude,
                status: "SUBMITTED",
                reporterId: newReport.reporterId,
                statusHistory: {
                  create: {
                    status: "SUBMITTED",
                    updatedBy: options.data.reporterName || options.data.reporterId,
                    updatedByUserId,
                    notes: "Report submitted by citizen.",
                  },
                },
              },
              include: {
                reporter: true,
                statusHistory: { orderBy: { createdAt: "asc" } },
              },
            }),
          );
          return mapPrismaReportToDomain(created);
        } catch (err) {
          if (isPrismaConstraintError(err)) throw err;
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      inMemoryReports.set(id, newReport);
      return newReport;
    },

    updateStatus: async (options: {
      id: string;
      status: ReportStatus;
      updatedBy: string;
      updatedByUserId?: string | null;
      notes?: string;
    }) => {
      if (isDatabaseConfigured()) {
        try {
          const updated = await withTimeout(
            prisma.citizenReport.update({
              where: { id: options.id },
              data: {
                status: options.status,
                statusHistory: {
                  create: {
                    status: options.status,
                    updatedBy: options.updatedBy,
                    updatedByUserId: options.updatedByUserId ?? null,
                    notes: options.notes || `Status changed to ${options.status}`,
                  },
                },
              },
              include: {
                reporter: true,
                statusHistory: { orderBy: { createdAt: "asc" } },
              },
            }),
          );
          return mapPrismaReportToDomain(updated);
        } catch (err) {
          if (isPrismaNotFoundError(err)) return null;
          if (isPrismaConstraintError(err)) throw err;
          throw new DatabaseUnavailableError();
        }
      }
      if (isProductionRuntime()) {
        throw new DatabaseUnavailableError();
      }

      const rep = inMemoryReports.get(options.id);
      if (rep) {
        rep.status = options.status;
        rep.updatedAt = new Date().toISOString();
        rep.statusHistory.push({
          status: options.status,
          updatedAt: new Date().toISOString(),
          updatedBy: options.updatedBy,
          updatedByUserId: options.updatedByUserId ?? null,
          notes: options.notes || `Status changed to ${options.status}`,
        });
      }
      return rep || null;
    },
  },
};
