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
export function verifyDedicatedTestDatabaseUrl(): void;
export function verifyDedicatedTestDatabaseConnection(): Promise<void>;

