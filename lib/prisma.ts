import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export function buildBoundedPostgresUrl(
  rawUrl: string | undefined,
  defaultConnectionLimit = 8,
  defaultPoolTimeoutSec = 20,
): string | undefined {
  if (!rawUrl || !rawUrl.trim()) return rawUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("postgres://") && !trimmed.startsWith("postgresql://")) {
    return rawUrl;
  }
  try {
    const parsed = new URL(trimmed);
    const envLimit = Number(process.env.PRISMA_CONNECTION_LIMIT || "");
    const limit =
      Number.isInteger(envLimit) && envLimit >= 1 && envLimit <= 100
        ? envLimit
        : defaultConnectionLimit;
    if (!parsed.searchParams.has("connection_limit")) {
      parsed.searchParams.set("connection_limit", String(limit));
    }
    if (!parsed.searchParams.has("pool_timeout")) {
      parsed.searchParams.set("pool_timeout", String(defaultPoolTimeoutSec));
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const boundedDatabaseUrl = buildBoundedPostgresUrl(process.env.DATABASE_URL);

export const prisma =
  globalForPrisma.prisma ??
  (boundedDatabaseUrl
    ? new PrismaClient({
        datasources: { db: { url: boundedDatabaseUrl } },
        log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
      })
    : new PrismaClient({
        log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
      }));

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
