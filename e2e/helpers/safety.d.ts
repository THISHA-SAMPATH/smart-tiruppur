import type { PrismaClient } from "@prisma/client";

export function assertE2EOptIn(): void;
export function loadDotEnvIfNeeded(projectRoot?: string): void;
export function withBoundedDatabasePool(
  rawUrl: string | undefined,
  connectionLimit?: number,
  poolTimeoutSec?: number,
): string | undefined;
export function getSharedE2EPrisma(): PrismaClient;
export function disconnectSharedE2EPrisma(): Promise<void>;
export interface VerifiedTestDatabaseIdentity {
  project: string;
  databaseName: string;
  host: string;
  mode: "dedicated-database-name" | "verified-supabase-project";
  supabaseProjectRef: string | null;
}

export const DEDICATED_TEST_PROJECT_NAME: string;
export const ALLOWED_TEST_DATABASE_NAMES: Set<string>;
export function extractSupabaseProjectRef(parsedUrl: URL): string | null;
export function verifyDedicatedTestDatabaseUrl(
  env?: Record<string, string | undefined>,
): VerifiedTestDatabaseIdentity;
export function verifyDedicatedTestDatabaseConnection(
  client?: PrismaClient,
  env?: Record<string, string | undefined>,
): Promise<VerifiedTestDatabaseIdentity>;

