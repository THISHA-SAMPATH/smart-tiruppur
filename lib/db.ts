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
  createdAt: string;
  updatedAt: string;
}

export type ReportStatus = "SUBMITTED" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

export interface StatusAuditLog {
  status: ReportStatus;
  updatedAt: string;
  updatedBy: string;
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

function isProductionRuntime(): boolean {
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
  return code === "P2002" || code === "P2003";
}

// Check if a real PostgreSQL database URL is configured
function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL;
  if (!url) return false;
  // Ignore placeholder or example database URLs that cause connection timeouts
  if (url.includes("ep-sample-123456") || url.includes("user:password@")) return false;
  return true;
}

// Helper with timeout to prevent queries from hanging if database is unreachable
async function withTimeout<T>(promise: Promise<T>, ms = 5000): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Database query timed out")), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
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
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface PrismaReportHistoryRecord {
  status: ReportStatus;
  createdAt: Date | string;
  updatedBy: string;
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
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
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
          if (isProductionRuntime()) {
            throw new DatabaseUnavailableError();
          }
          // Fall through to in-memory in non-production
        }
      }

      // Instant in-memory lookup (non-production only)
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

      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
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
          if (raw) return mapPrismaUserToDomain(raw);
          if (isProductionRuntime()) return null;
        } catch {
          if (isProductionRuntime()) {
            throw new DatabaseUnavailableError();
          }
          // Fall through to in-memory in non-production
        }
      }
      if (isProductionRuntime()) return null;

      // Instant in-memory lookup (0ms, non-production only)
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
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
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
              },
            }),
          );
          const domainUser = mapPrismaUserToDomain(created);
          if (!isProductionRuntime()) {
            inMemoryUsers.set(email, domainUser);
          }
          return domainUser;
        } catch (err) {
          if (isProductionRuntime()) {
            if (isPrismaConstraintError(err)) throw err;
            throw new DatabaseUnavailableError();
          }
        }
      }

      inMemoryUsers.set(email, newUser);
      return newUser;
    },

    update: async (options: {
      where: { id: string };
      data: Partial<User>;
    }) => {
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
      if (isDatabaseConfigured()) {
        try {
          const dataToUpdate: any = { ...options.data };
          delete dataToUpdate.id;
          delete dataToUpdate.createdAt;
          delete dataToUpdate.updatedAt;

          const updated = await withTimeout(
            prisma.user.update({
              where: { id: options.where.id },
              data: dataToUpdate,
            }),
          );
          const domainUpdated = mapPrismaUserToDomain(updated);
          if (!isProductionRuntime()) {
            inMemoryUsers.set(domainUpdated.email.toLowerCase().trim(), domainUpdated);
          }
          return domainUpdated;
        } catch (err) {
          if (isProductionRuntime()) {
            if (isPrismaNotFoundError(err)) return null;
            if (isPrismaConstraintError(err)) throw err;
            throw new DatabaseUnavailableError();
          }
        }
      }

      for (const [key, user] of inMemoryUsers.entries()) {
        if (user.id === options.where.id) {
          const updated = { ...user, ...options.data, updatedAt: new Date().toISOString() };
          inMemoryUsers.set(key, updated);
          return updated;
        }
      }

      return null;
    },

    delete: async (options: { where: { id: string } }) => {
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
      if (isDatabaseConfigured()) {
        try {
          const deleted = await withTimeout(
            prisma.user.delete({
              where: { id: options.where.id },
            }),
          );
          const domainDeleted = mapPrismaUserToDomain(deleted);
          if (!isProductionRuntime()) {
            inMemoryUsers.delete(domainDeleted.email.toLowerCase().trim());
          }
          return domainDeleted;
        } catch (err) {
          if (isProductionRuntime()) {
            if (isPrismaNotFoundError(err)) return null;
            if (isPrismaConstraintError(err)) throw err;
            throw new DatabaseUnavailableError();
          }
        }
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
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
      if (isDatabaseConfigured()) {
        try {
          return await withTimeout(
            prisma.user.count({
              where: options?.where ? (options.where as any) : undefined,
            }),
          );
        } catch {
          if (isProductionRuntime()) {
            throw new DatabaseUnavailableError();
          }
        }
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

      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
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
          if (isProductionRuntime()) {
            throw new DatabaseUnavailableError();
          }
          // Fall through in non-production
        }
      }

      return filterAndSortInMemoryReports(inMemoryReports.values(), {
        where: filters,
        orderBy: { createdAt: sortDirection },
      });
    },

    findUnique: async (options: { where: { id: string } }) => {
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }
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
          if (raw) return mapPrismaReportToDomain(raw);
          if (isProductionRuntime()) return null;
        } catch {
          if (isProductionRuntime()) {
            throw new DatabaseUnavailableError();
          }
          // Fall through in non-production
        }
      }
      if (isProductionRuntime()) return null;
      return inMemoryReports.get(options.where.id) || null;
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
      };
    }) => {
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }

      const id = `rep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const now = new Date().toISOString();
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
            notes: "Report submitted by citizen.",
          },
        ],
      };

      if (!isProductionRuntime()) {
        inMemoryReports.set(id, newReport);
      }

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
          if (isProductionRuntime()) {
            if (isPrismaConstraintError(err)) throw err;
            throw new DatabaseUnavailableError();
          }
          // Handled in non-production
        }
      }

      return newReport;
    },

    updateStatus: async (options: {
      id: string;
      status: ReportStatus;
      updatedBy: string;
      notes?: string;
    }) => {
      if (isProductionRuntime() && !isDatabaseConfigured()) {
        throw new DatabaseUnavailableError();
      }

      let rep: CitizenReport | undefined;
      if (!isProductionRuntime()) {
        rep = inMemoryReports.get(options.id);
        if (rep) {
          rep.status = options.status;
          rep.updatedAt = new Date().toISOString();
          rep.statusHistory.push({
            status: options.status,
            updatedAt: new Date().toISOString(),
            updatedBy: options.updatedBy,
            notes: options.notes || `Status changed to ${options.status}`,
          });
        }
      }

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
          if (isProductionRuntime()) {
            if (isPrismaNotFoundError(err)) return null;
            throw new DatabaseUnavailableError();
          }
          // Handled in non-production
        }
      }

      return rep || null;
    },
  },
};
