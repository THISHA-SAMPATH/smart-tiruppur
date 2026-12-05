import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { logServerError, type AuthenticatedServerUser } from "@/lib/api-security";
import {
  DatabaseUnavailableError,
  db,
  isDatabaseConfigured,
  isProductionRuntime,
  withTimeout,
  type Role,
} from "@/lib/db";
import { prisma } from "@/lib/prisma";
import {
  computeActionAuditHash,
  computeActionRequestFingerprint,
  normalizeChangedFields,
  verifyActionAuditChain,
  type AuditChainVerificationResult,
} from "./audit-hash";
import {
  normalizeVerifyBatchSize,
  verifyPersistedActionAuditChain,
} from "./audit-verify";
import { getInitialRecommendations } from "./engine";
import type {
  ActionAssigneeOption,
  ActionAuditEntryDto,
  ActionProvenanceType,
  ActionRecommendation,
  ActionStatus,
  PriorityFactors,
} from "./types";
import {
  ACTION_WRITE_ROLES,
  ActionConflictError,
  ActionForbiddenError,
  ActionNotFoundError,
  ActionValidationError,
  buildCanonicalChangedFields,
  derivePatchAuditEventType,
  isAssignableOperationalRole,
  parseActionStatus,
  parseCreateActionInput,
  parseDepartmentRole,
  parsePatchActionInput,
  validateActionTransition,
  type ParsedCreateActionInput,
  type ParsedPatchActionInput,
} from "./validation";

/**
 * Fixed transaction-scoped advisory lock ID serializing writes to the global
 * `ActionAuditEntry` hash chain so concurrent updates across different actions
 * cannot produce forked `prevHash` links.
 */
export const ACTION_AUDIT_CHAIN_LOCK_ID = 724001913;

export interface ActionListFilters {
  status?: ActionStatus;
  responsibleDepartment?: string;
  assignedToUserId?: string;
  sourceIncidentId?: string;
}

export interface ActionMutationResult {
  action: ActionRecommendation;
  replayed: boolean;
}

type TransactionClient = Prisma.TransactionClient;

interface OfflineAuditRecord extends ActionAuditEntryDto {
  id: string;
}

const globalForOfflineActions = globalThis as unknown as {
  __smartTiruppurOfflineActions?: Map<string, ActionRecommendation>;
  __smartTiruppurOfflineActionAudits?: OfflineAuditRecord[];
  __smartTiruppurOfflineAuditSeq?: number;
};

function getOfflineStore() {
  if (!globalForOfflineActions.__smartTiruppurOfflineActions) {
    const seeded = isProductionRuntime() ? [] : getInitialRecommendations();
    globalForOfflineActions.__smartTiruppurOfflineActions = new Map(
      seeded.map((item) => [item.id, { ...item }]),
    );
  }
  if (!globalForOfflineActions.__smartTiruppurOfflineActionAudits) {
    globalForOfflineActions.__smartTiruppurOfflineActionAudits = [];
  }
  if (typeof globalForOfflineActions.__smartTiruppurOfflineAuditSeq !== "number") {
    globalForOfflineActions.__smartTiruppurOfflineAuditSeq = 0;
  }
  return {
    actions: globalForOfflineActions.__smartTiruppurOfflineActions,
    audits: globalForOfflineActions.__smartTiruppurOfflineActionAudits,
    nextSeq: () => {
      globalForOfflineActions.__smartTiruppurOfflineAuditSeq =
        (globalForOfflineActions.__smartTiruppurOfflineAuditSeq ?? 0) + 1;
      return globalForOfflineActions.__smartTiruppurOfflineAuditSeq;
    },
  };
}

function isDomainActionError(err: unknown): boolean {
  return (
    err instanceof ActionValidationError ||
    err instanceof ActionForbiddenError ||
    err instanceof ActionNotFoundError ||
    err instanceof ActionConflictError ||
    err instanceof DatabaseUnavailableError
  );
}

function isPrismaUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    ((err as { code?: unknown }).code === "P2002" ||
      String((err as { message?: unknown }).message || "").includes("23505"))
  );
}

function mapPrismaActionToDomain(raw: {
  id: string;
  sourceIncidentId: string | null;
  sourceLedgerEntryId: string | null;
  title: string;
  recommendedAction: string;
  responsibleDepartment: string;
  urgency: string;
  riskScore: number;
  priorityScore: number;
  priorityFactors: unknown;
  reason: string;
  status: ActionStatus;
  provenance: ActionProvenanceType;
  evidenceReferences: string[];
  verificationStatus: string;
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
  version: number;
  createdByUserId: string | null;
  updatedByUserId: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): ActionRecommendation {
  const updatedIso = raw.updatedAt.toISOString();
  const createdIso = raw.createdAt.toISOString();
  return {
    id: raw.id,
    sourceIncidentId: raw.sourceIncidentId,
    sourceLedgerEntryId: raw.sourceLedgerEntryId,
    title: raw.title,
    recommendedAction: raw.recommendedAction,
    responsibleDepartment: raw.responsibleDepartment,
    urgency: raw.urgency,
    riskScore: raw.riskScore,
    priorityScore: raw.priorityScore,
    priorityFactors: raw.priorityFactors as PriorityFactors,
    reason: raw.reason,
    status: raw.status,
    provenance: raw.provenance,
    evidenceReferences: [...raw.evidenceReferences],
    verificationStatus: raw.verificationStatus,
    assignedToUserId: raw.assignedToUserId,
    assignedToLabel: raw.assignedToLabel,
    assignedTo: raw.assignedToLabel,
    actionNotes: raw.actionNotes,
    version: raw.version,
    createdByUserId: raw.createdByUserId,
    updatedByUserId: raw.updatedByUserId,
    resolvedAt: raw.resolvedAt ? raw.resolvedAt.toISOString() : null,
    createdAt: createdIso,
    updatedAt: updatedIso,
    timestamp: updatedIso,
  };
}

function mapPrismaAuditToDto(raw: {
  id: string;
  seq: number;
  actionId: string;
  eventType: ActionAuditEntryDto["eventType"];
  changedFields: string[];
  actorUserId: string | null;
  actorNameSnapshot: string;
  actorRoleSnapshot: string;
  beforeState: unknown;
  afterState: unknown;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  createdAt: Date;
  prevHash: string | null;
  hash: string;
}): ActionAuditEntryDto {
  return {
    id: raw.id,
    seq: raw.seq,
    actionId: raw.actionId,
    eventType: raw.eventType,
    changedFields: [...raw.changedFields],
    actorUserId: raw.actorUserId,
    actorNameSnapshot: raw.actorNameSnapshot,
    actorRoleSnapshot: raw.actorRoleSnapshot,
    beforeState:
      raw.beforeState && typeof raw.beforeState === "object"
        ? (raw.beforeState as Record<string, unknown>)
        : null,
    afterState:
      raw.afterState && typeof raw.afterState === "object"
        ? (raw.afterState as Record<string, unknown>)
        : {},
    idempotencyKey: raw.idempotencyKey,
    requestFingerprint: raw.requestFingerprint,
    createdAt: raw.createdAt.toISOString(),
    prevHash: raw.prevHash,
    hash: raw.hash,
  };
}

function buildActionStateSnapshot(action: {
  status: ActionStatus;
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
  version: number;
  resolvedAt: Date | string | null;
}): Record<string, unknown> {
  return {
    status: action.status,
    assignedToUserId: action.assignedToUserId ?? null,
    assignedToLabel: action.assignedToLabel ?? null,
    actionNotes: action.actionNotes ?? null,
    version: action.version,
    resolvedAt:
      action.resolvedAt instanceof Date
        ? action.resolvedAt.toISOString()
        : action.resolvedAt ?? null,
  };
}

function assertAuthenticatedActor(actor: AuthenticatedServerUser): string {
  if (!actor || typeof actor.id !== "string" || actor.id.trim().length === 0) {
    throw new ActionForbiddenError("Authenticated actor identity is required.");
  }
  if (!ACTION_WRITE_ROLES.includes(actor.role)) {
    throw new ActionForbiddenError("Forbidden: Insufficient permissions to modify actions.");
  }
  return actor.id.trim();
}

async function revalidateActorInDatabase(
  tx: TransactionClient,
  actorUserId: string,
): Promise<AuthenticatedServerUser> {
  const dbActor = await tx.user.findUnique({
    where: { id: actorUserId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      industryUnitId: true,
      organization: true,
      active: true,
    },
  });

  if (
    !dbActor ||
    !dbActor.active ||
    !ACTION_WRITE_ROLES.includes(dbActor.role as Role)
  ) {
    throw new ActionForbiddenError(
      "Actor account is inactive, missing, or no longer authorized to modify actions.",
    );
  }

  return {
    id: dbActor.id,
    name: dbActor.name,
    email: dbActor.email,
    role: dbActor.role as Role,
    industryUnitId: dbActor.industryUnitId,
    organization: dbActor.organization,
  };
}

async function revalidateActorOffline(
  actorUserId: string,
): Promise<AuthenticatedServerUser> {
  const dbActor = await db.user.findUnique({ where: { id: actorUserId } });
  if (
    !dbActor ||
    !dbActor.active ||
    !ACTION_WRITE_ROLES.includes(dbActor.role as Role)
  ) {
    throw new ActionForbiddenError(
      "Actor account is inactive, missing, or no longer authorized to modify actions.",
    );
  }
  return {
    id: dbActor.id,
    name: dbActor.name,
    email: dbActor.email,
    role: dbActor.role,
    industryUnitId: dbActor.industryUnitId,
    organization: dbActor.organization,
  };
}

function buildCreateAuditChangedFields(params: {
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
}): string[] {
  return buildCanonicalChangedFields([
    "title",
    "recommendedAction",
    "responsibleDepartment",
    "urgency",
    "riskScore",
    "priorityScore",
    "reason",
    "status",
    ...(params.assignedToUserId ? ["assignedToUserId"] : []),
    ...(params.assignedToLabel ? ["assignedToLabel"] : []),
    ...(params.actionNotes ? ["actionNotes"] : []),
  ]);
}

async function resolveAssigneeInDatabase(
  tx: TransactionClient,
  assignedToUserId: string,
): Promise<{ id: string; name: string; role: Role }> {
  const user = await tx.user.findUnique({
    where: { id: assignedToUserId },
    select: { id: true, name: true, role: true, active: true },
  });

  if (!user || !user.active || !isAssignableOperationalRole(user.role)) {
    throw new ActionValidationError(
      "Assigned user must exist, be active, and hold an operational role.",
    );
  }

  return { id: user.id, name: user.name, role: user.role };
}

async function resolveAssigneeOffline(
  assignedToUserId: string,
): Promise<{ id: string; name: string; role: Role }> {
  const user = await db.user.findUnique({ where: { id: assignedToUserId } });
  if (!user || !user.active || !isAssignableOperationalRole(user.role)) {
    throw new ActionValidationError(
      "Assigned user must exist, be active, and hold an operational role.",
    );
  }
  return { id: user.id, name: user.name, role: user.role };
}

async function appendAuditEntryInTx(
  tx: TransactionClient,
  params: {
    actionId: string;
    eventType: ActionAuditEntryDto["eventType"];
    changedFields: string[];
    actor: AuthenticatedServerUser;
    beforeState: Record<string, unknown> | null;
    afterState: Record<string, unknown>;
    idempotencyKey: string | null;
    requestFingerprint: string;
  },
): Promise<void> {
  const tipRows = await tx.$queryRaw<Array<{ seq: number; hash: string }>>`
    SELECT "seq", "hash"
    FROM "ActionAuditEntry"
    ORDER BY "seq" DESC
    LIMIT 1
  `;
  const prevHash = tipRows[0]?.hash ?? null;

  const seqRows = await tx.$queryRaw<Array<{ seq: bigint | number }>>`
    SELECT nextval(pg_get_serial_sequence('"ActionAuditEntry"', 'seq')) AS seq
  `;
  const seq = Number(seqRows[0].seq);
  const auditId = `aud_${crypto.randomUUID().replace(/-/g, "")}`;
  const createdAt = new Date();

  const hash = computeActionAuditHash({
    id: auditId,
    seq,
    actionId: params.actionId,
    eventType: params.eventType,
    changedFields: params.changedFields,
    actorUserId: params.actor.id,
    actorNameSnapshot: params.actor.name,
    actorRoleSnapshot: params.actor.role,
    beforeState: params.beforeState,
    afterState: params.afterState,
    idempotencyKey: params.idempotencyKey,
    requestFingerprint: params.requestFingerprint,
    createdAt,
    prevHash,
  });

  await tx.actionAuditEntry.create({
    data: {
      id: auditId,
      seq,
      actionId: params.actionId,
      eventType: params.eventType,
      changedFields: params.changedFields,
      actorUserId: params.actor.id,
      actorNameSnapshot: params.actor.name,
      actorRoleSnapshot: params.actor.role,
      beforeState:
        params.beforeState === null
          ? undefined
          : (params.beforeState as Prisma.InputJsonValue),
      afterState: params.afterState as Prisma.InputJsonValue,
      idempotencyKey: params.idempotencyKey,
      requestFingerprint: params.requestFingerprint,
      createdAt,
      prevHash,
      hash,
    },
  });
}

function buildPatchFingerprintBody(input: ParsedPatchActionInput): Record<string, unknown> {
  return {
    status: input.status ?? null,
    assignedToUserId: input.assignedToUserId.set
      ? (input.assignedToUserId.value ?? null)
      : "__UNSET__",
    assignedToLabel: input.assignedToLabel.set
      ? (input.assignedToLabel.value ?? null)
      : "__UNSET__",
    actionNotes: input.actionNotes.set
      ? (input.actionNotes.value ?? null)
      : "__UNSET__",
  };
}

function buildCreateFingerprintBody(input: ParsedCreateActionInput): Record<string, unknown> {
  return {
    sourceIncidentId: input.sourceIncidentId,
    sourceLedgerEntryId: input.sourceLedgerEntryId,
    title: input.title,
    recommendedAction: input.recommendedAction,
    responsibleDepartment: input.responsibleDepartment,
    urgency: input.urgency,
    riskScore: input.riskScore,
    priorityFactors: input.priorityFactors,
    reason: input.reason,
    status: input.status,
    evidenceReferences: input.evidenceReferences,
    assignedToUserId: input.assignedToUserId,
    assignedToLabel: input.assignedToLabel,
    actionNotes: input.actionNotes,
  };
}

async function computeResolvedAssignment(
  input: ParsedPatchActionInput,
  current: { assignedToUserId: string | null; assignedToLabel: string | null },
  lookupAssignee: (userId: string) => Promise<{ id: string; name: string; role: Role }>,
): Promise<{ nextAssignedToUserId: string | null; nextAssignedToLabel: string | null }> {
  let nextAssignedToUserId = current.assignedToUserId;
  let nextAssignedToLabel = current.assignedToLabel;

  if (input.assignedToUserId.set) {
    if (!input.assignedToUserId.value) {
      nextAssignedToUserId = null;
      if (!input.assignedToLabel.set) {
        nextAssignedToLabel = null;
      }
    } else {
      const targetUser = await lookupAssignee(input.assignedToUserId.value);
      nextAssignedToUserId = targetUser.id;
      if (!input.assignedToLabel.set) {
        nextAssignedToLabel = targetUser.name;
      }
    }
  }

  if (input.assignedToLabel.set) {
    if (!input.assignedToLabel.value) {
      nextAssignedToLabel = null;
      if (!input.assignedToUserId.set) {
        nextAssignedToUserId = null;
      }
    } else {
      nextAssignedToLabel = input.assignedToLabel.value;
      if (!input.assignedToUserId.set) {
        nextAssignedToUserId = null;
      }
    }
  }

  return { nextAssignedToUserId, nextAssignedToLabel };
}

class TransactionalActionService {
  public async listActions(filters: ActionListFilters = {}): Promise<ActionRecommendation[]> {
    if (filters.status !== undefined) {
      parseActionStatus(filters.status);
    }
    if (filters.responsibleDepartment !== undefined) {
      parseDepartmentRole(filters.responsibleDepartment);
    }

    if (isDatabaseConfigured()) {
      try {
        const where: Prisma.ActionRecommendationWhereInput = {};
        if (filters.status) where.status = filters.status;
        if (filters.responsibleDepartment) {
          where.responsibleDepartment = filters.responsibleDepartment;
        }
        if (filters.assignedToUserId) where.assignedToUserId = filters.assignedToUserId;
        if (filters.sourceIncidentId) where.sourceIncidentId = filters.sourceIncidentId;

        const rows = await withTimeout(
          prisma.actionRecommendation.findMany({
            where,
            orderBy: [{ priorityScore: "desc" }, { createdAt: "desc" }],
          }),
        );
        return rows.map(mapPrismaActionToDomain);
      } catch (err) {
        if (isDomainActionError(err)) throw err;
        logServerError("actionService.listActions", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const store = getOfflineStore();
    return Array.from(store.actions.values())
      .filter((item) => {
        if (filters.status && item.status !== filters.status) return false;
        if (
          filters.responsibleDepartment &&
          item.responsibleDepartment !== filters.responsibleDepartment
        ) {
          return false;
        }
        if (
          filters.assignedToUserId &&
          item.assignedToUserId !== filters.assignedToUserId
        ) {
          return false;
        }
        if (filters.sourceIncidentId && item.sourceIncidentId !== filters.sourceIncidentId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);
  }

  public async listAssignableUsers(): Promise<ActionAssigneeOption[]> {
    if (isDatabaseConfigured()) {
      try {
        const users = await withTimeout(
          prisma.user.findMany({
            where: {
              active: true,
              role: { in: ["ADMIN", "REGULATOR", "GROUNDWATER_OFFICER"] },
            },
            orderBy: [{ role: "asc" }, { name: "asc" }],
            select: {
              id: true,
              name: true,
              role: true,
              organization: true,
            },
          }),
        );
        return users.map((u) => ({
          id: u.id,
          name: u.name,
          role: u.role as ActionAssigneeOption["role"],
          organization: u.organization,
        }));
      } catch (err) {
        logServerError("actionService.listAssignableUsers", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const allUsers = await db.user.findMany();
    return allUsers
      .filter((u) => u.active && isAssignableOperationalRole(u.role))
      .map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role as ActionAssigneeOption["role"],
        organization: u.organization,
      }));
  }

  public async createAction(params: {
    rawBody: Record<string, unknown>;
    actor: AuthenticatedServerUser;
    idempotencyKey: string | null;
  }): Promise<ActionMutationResult> {
    const actorUserId = assertAuthenticatedActor(params.actor);
    const input = parseCreateActionInput(params.rawBody);
    const requestFingerprint = computeActionRequestFingerprint({
      method: "POST",
      body: buildCreateFingerprintBody(input),
    });

    if (isDatabaseConfigured()) {
      try {
        return await withTimeout(
          prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACTION_AUDIT_CHAIN_LOCK_ID})`;
              const authoritativeActor = await revalidateActorInDatabase(tx, actorUserId);

              if (params.idempotencyKey !== null) {
                const existingAudit = await tx.actionAuditEntry.findUnique({
                  where: {
                    actorUserId_idempotencyKey: {
                      actorUserId: authoritativeActor.id,
                      idempotencyKey: params.idempotencyKey,
                    },
                  },
                });
                if (existingAudit) {
                  if (existingAudit.requestFingerprint !== requestFingerprint) {
                    throw new ActionConflictError(
                      "Idempotency-Key was already used with a different request payload.",
                    );
                  }
                  const replayAction = await tx.actionRecommendation.findUnique({
                    where: { id: existingAudit.actionId },
                  });
                  if (!replayAction) {
                    throw new ActionNotFoundError();
                  }
                  return {
                    action: mapPrismaActionToDomain(replayAction),
                    replayed: true,
                  };
                }
              }

              let resolvedAssignedUserId = input.assignedToUserId;
              let resolvedAssignedLabel = input.assignedToLabel;
              if (resolvedAssignedUserId !== null) {
                const assignee = await resolveAssigneeInDatabase(
                  tx,
                  resolvedAssignedUserId,
                );
                resolvedAssignedUserId = assignee.id;
                if (!resolvedAssignedLabel) {
                  resolvedAssignedLabel = assignee.name;
                }
              }

              const created = await tx.actionRecommendation.create({
                data: {
                  sourceIncidentId: input.sourceIncidentId,
                  sourceLedgerEntryId: input.sourceLedgerEntryId,
                  title: input.title,
                  recommendedAction: input.recommendedAction,
                  responsibleDepartment: input.responsibleDepartment,
                  urgency: input.urgency,
                  riskScore: input.riskScore,
                  priorityScore: input.priorityScore,
                  priorityFactors:
                    input.priorityFactors as unknown as Prisma.InputJsonValue,
                  reason: input.reason,
                  status: input.status,
                  provenance: "OPERATOR_CREATED",
                  evidenceReferences: input.evidenceReferences,
                  verificationStatus: "PostgreSQL Hash-Chained Audit Ledger",
                  assignedToUserId: resolvedAssignedUserId,
                  assignedToLabel: resolvedAssignedLabel,
                  actionNotes: input.actionNotes,
                  version: 1,
                  createdByUserId: authoritativeActor.id,
                  updatedByUserId: authoritativeActor.id,
                  resolvedAt: null,
                },
              });

              const changedFields = buildCreateAuditChangedFields({
                assignedToUserId: resolvedAssignedUserId,
                assignedToLabel: resolvedAssignedLabel,
                actionNotes: input.actionNotes,
              });

              await appendAuditEntryInTx(tx, {
                actionId: created.id,
                eventType: "CREATED",
                changedFields,
                actor: authoritativeActor,
                beforeState: null,
                afterState: buildActionStateSnapshot(created),
                idempotencyKey: params.idempotencyKey,
                requestFingerprint,
              });

              return {
                action: mapPrismaActionToDomain(created),
                replayed: false,
              };
            },
            { maxWait: 10000, timeout: 15000 },
          ),
          20000,
        );
      } catch (err) {
        if (isDomainActionError(err)) throw err;
        if (isPrismaUniqueViolation(err)) {
          throw new ActionConflictError("Conflicting write or idempotency violation.");
        }
        logServerError("actionService.createAction", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const authoritativeActor = await revalidateActorOffline(actorUserId);
    const store = getOfflineStore();
    if (params.idempotencyKey !== null) {
      const existing = store.audits.find(
        (entry) =>
          entry.actorUserId === authoritativeActor.id &&
          entry.idempotencyKey === params.idempotencyKey,
      );
      if (existing) {
        if (existing.requestFingerprint !== requestFingerprint) {
          throw new ActionConflictError(
            "Idempotency-Key was already used with a different request payload.",
          );
        }
        const replayAction = store.actions.get(existing.actionId);
        if (!replayAction) throw new ActionNotFoundError();
        return { action: { ...replayAction }, replayed: true };
      }
    }

    let resolvedAssignedUserId = input.assignedToUserId;
    let resolvedAssignedLabel = input.assignedToLabel;
    if (resolvedAssignedUserId !== null) {
      const assignee = await resolveAssigneeOffline(resolvedAssignedUserId);
      resolvedAssignedUserId = assignee.id;
      if (!resolvedAssignedLabel) resolvedAssignedLabel = assignee.name;
    }

    const nowIso = new Date().toISOString();
    const id = `act_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const created: ActionRecommendation = {
      id,
      sourceIncidentId: input.sourceIncidentId,
      sourceLedgerEntryId: input.sourceLedgerEntryId,
      title: input.title,
      recommendedAction: input.recommendedAction,
      responsibleDepartment: input.responsibleDepartment,
      urgency: input.urgency,
      riskScore: input.riskScore,
      priorityScore: input.priorityScore,
      priorityFactors: input.priorityFactors,
      reason: input.reason,
      status: input.status,
      version: 1,
      provenance: "OPERATOR_CREATED",
      timestamp: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      resolvedAt: null,
      evidenceReferences: [...input.evidenceReferences],
      verificationStatus: "Simulated Non-Production Preview (Unverified)",
      assignedToUserId: resolvedAssignedUserId,
      assignedToLabel: resolvedAssignedLabel,
      assignedTo: resolvedAssignedLabel,
      actionNotes: input.actionNotes,
      createdByUserId: authoritativeActor.id,
      updatedByUserId: authoritativeActor.id,
    };

    const prevHash =
      store.audits.length > 0 ? store.audits[store.audits.length - 1].hash : null;
    const seq = store.nextSeq();
    const auditId = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const afterState = buildActionStateSnapshot({
      status: created.status,
      assignedToUserId: created.assignedToUserId ?? null,
      assignedToLabel: created.assignedToLabel ?? null,
      actionNotes: created.actionNotes ?? null,
      version: created.version,
      resolvedAt: created.resolvedAt ?? null,
    });
    const changedFields = buildCreateAuditChangedFields({
      assignedToUserId: resolvedAssignedUserId,
      assignedToLabel: resolvedAssignedLabel,
      actionNotes: input.actionNotes,
    });
    const hash = computeActionAuditHash({
      id: auditId,
      seq,
      actionId: created.id,
      eventType: "CREATED",
      changedFields,
      actorUserId: authoritativeActor.id,
      actorNameSnapshot: authoritativeActor.name,
      actorRoleSnapshot: authoritativeActor.role,
      beforeState: null,
      afterState,
      idempotencyKey: params.idempotencyKey,
      requestFingerprint,
      createdAt: nowIso,
      prevHash,
    });

    store.actions.set(created.id, created);
    store.audits.push({
      id: auditId,
      seq,
      actionId: created.id,
      eventType: "CREATED",
      changedFields,
      actorUserId: authoritativeActor.id,
      actorNameSnapshot: authoritativeActor.name,
      actorRoleSnapshot: authoritativeActor.role,
      beforeState: null,
      afterState,
      idempotencyKey: params.idempotencyKey,
      requestFingerprint,
      createdAt: nowIso,
      prevHash,
      hash,
    });

    return { action: { ...created }, replayed: false };
  }

  public async updateAction(params: {
    rawBody: Record<string, unknown>;
    actor: AuthenticatedServerUser;
    idempotencyKey: string | null;
  }): Promise<ActionMutationResult> {
    const actorUserId = assertAuthenticatedActor(params.actor);
    const input = parsePatchActionInput(params.rawBody);
    const requestFingerprint = computeActionRequestFingerprint({
      method: "PATCH",
      actionId: input.id,
      expectedVersion: input.expectedVersion,
      body: buildPatchFingerprintBody(input),
    });

    if (isDatabaseConfigured()) {
      try {
        return await withTimeout(
          prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACTION_AUDIT_CHAIN_LOCK_ID})`;
              const authoritativeActor = await revalidateActorInDatabase(tx, actorUserId);

              if (params.idempotencyKey !== null) {
                const existingAudit = await tx.actionAuditEntry.findUnique({
                  where: {
                    actorUserId_idempotencyKey: {
                      actorUserId: authoritativeActor.id,
                      idempotencyKey: params.idempotencyKey,
                    },
                  },
                });
                if (existingAudit) {
                  if (existingAudit.requestFingerprint !== requestFingerprint) {
                    throw new ActionConflictError(
                      "Idempotency-Key was already used with a different request payload.",
                    );
                  }
                  const currentAction = await tx.actionRecommendation.findUnique({
                    where: { id: existingAudit.actionId },
                  });
                  if (!currentAction) throw new ActionNotFoundError();
                  return {
                    action: mapPrismaActionToDomain(currentAction),
                    replayed: true,
                  };
                }
              }

              const existing = await tx.actionRecommendation.findUnique({
                where: { id: input.id },
              });
              if (!existing) {
                throw new ActionNotFoundError();
              }

              if (existing.version !== input.expectedVersion) {
                throw new ActionConflictError(
                  "Action recommendation was updated concurrently. Refresh and retry with the latest version.",
                );
              }

              const nextStatus = input.status ?? existing.status;
              const nextNotes = input.actionNotes.set
                ? (input.actionNotes.value ?? null)
                : existing.actionNotes;

              const { isReopen } = validateActionTransition({
                actorRole: authoritativeActor.role,
                currentStatus: existing.status,
                nextStatus,
                resolvedNotes: nextNotes,
                wasNotesModified:
                  input.actionNotes.set && nextNotes !== existing.actionNotes,
              });

              const { nextAssignedToUserId, nextAssignedToLabel } =
                await computeResolvedAssignment(
                  input,
                  {
                    assignedToUserId: existing.assignedToUserId,
                    assignedToLabel: existing.assignedToLabel,
                  },
                  (userId) => resolveAssigneeInDatabase(tx, userId),
                );

              let nextResolvedAt = existing.resolvedAt;
              if (nextStatus === "RESOLVED" && existing.status !== "RESOLVED") {
                nextResolvedAt = new Date();
              } else if (isReopen) {
                nextResolvedAt = null;
              }

              const changed: string[] = [];
              if (nextStatus !== existing.status) changed.push("status");
              if (nextAssignedToUserId !== existing.assignedToUserId) {
                changed.push("assignedToUserId");
              }
              if (nextAssignedToLabel !== existing.assignedToLabel) {
                changed.push("assignedToLabel");
              }
              if (nextNotes !== existing.actionNotes) changed.push("actionNotes");
              if (
                (nextResolvedAt?.toISOString() ?? null) !==
                (existing.resolvedAt?.toISOString() ?? null)
              ) {
                changed.push("resolvedAt");
              }

              const changedFields = buildCanonicalChangedFields(changed);
              if (changedFields.length === 0) {
                throw new ActionValidationError("No mutable action fields changed.");
              }

              const eventType = derivePatchAuditEventType({
                isReopen,
                previousStatus: existing.status,
                nextStatus,
                changedFields,
              });

              const beforeState = buildActionStateSnapshot(existing);

              const updateResult = await tx.actionRecommendation.updateMany({
                where: {
                  id: existing.id,
                  version: input.expectedVersion,
                },
                data: {
                  status: nextStatus,
                  assignedToUserId: nextAssignedToUserId,
                  assignedToLabel: nextAssignedToLabel,
                  actionNotes: nextNotes,
                  resolvedAt: nextResolvedAt,
                  updatedByUserId: authoritativeActor.id,
                  version: { increment: 1 },
                },
              });

              if (updateResult.count === 0) {
                throw new ActionConflictError(
                  "Action recommendation was updated concurrently. Refresh and retry with the latest version.",
                );
              }

              const updated = await tx.actionRecommendation.findUnique({
                where: { id: existing.id },
              });
              if (!updated) {
                throw new ActionNotFoundError();
              }

              await appendAuditEntryInTx(tx, {
                actionId: updated.id,
                eventType,
                changedFields,
                actor: authoritativeActor,
                beforeState,
                afterState: buildActionStateSnapshot(updated),
                idempotencyKey: params.idempotencyKey,
                requestFingerprint,
              });

              return {
                action: mapPrismaActionToDomain(updated),
                replayed: false,
              };
            },
            { maxWait: 10000, timeout: 15000 },
          ),
          20000,
        );
      } catch (err) {
        if (isDomainActionError(err)) throw err;
        if (isPrismaUniqueViolation(err)) {
          throw new ActionConflictError("Conflicting write or idempotency violation.");
        }
        logServerError("actionService.updateAction", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const authoritativeActor = await revalidateActorOffline(actorUserId);
    const store = getOfflineStore();
    if (params.idempotencyKey !== null) {
      const existingAudit = store.audits.find(
        (entry) =>
          entry.actorUserId === authoritativeActor.id &&
          entry.idempotencyKey === params.idempotencyKey,
      );
      if (existingAudit) {
        if (existingAudit.requestFingerprint !== requestFingerprint) {
          throw new ActionConflictError(
            "Idempotency-Key was already used with a different request payload.",
          );
        }
        const replayAction = store.actions.get(existingAudit.actionId);
        if (!replayAction) throw new ActionNotFoundError();
        return { action: { ...replayAction }, replayed: true };
      }
    }

    const existing = store.actions.get(input.id);
    if (!existing) {
      throw new ActionNotFoundError();
    }
    if (existing.version !== input.expectedVersion) {
      throw new ActionConflictError(
        "Action recommendation was updated concurrently. Refresh and retry with the latest version.",
      );
    }

    const nextStatus = input.status ?? existing.status;
    const nextNotes = input.actionNotes.set
      ? (input.actionNotes.value ?? null)
      : (existing.actionNotes ?? null);

    const { isReopen } = validateActionTransition({
      actorRole: authoritativeActor.role,
      currentStatus: existing.status,
      nextStatus,
      resolvedNotes: nextNotes,
      wasNotesModified:
        input.actionNotes.set && nextNotes !== (existing.actionNotes ?? null),
    });

    const { nextAssignedToUserId, nextAssignedToLabel } =
      await computeResolvedAssignment(
        input,
        {
          assignedToUserId: existing.assignedToUserId ?? null,
          assignedToLabel: existing.assignedToLabel ?? existing.assignedTo ?? null,
        },
        resolveAssigneeOffline,
      );

    const nowIso = new Date().toISOString();
    let nextResolvedAt = existing.resolvedAt ?? null;
    if (nextStatus === "RESOLVED" && existing.status !== "RESOLVED") {
      nextResolvedAt = nowIso;
    } else if (isReopen) {
      nextResolvedAt = null;
    }

    const changed: string[] = [];
    if (nextStatus !== existing.status) changed.push("status");
    if (nextAssignedToUserId !== (existing.assignedToUserId ?? null)) {
      changed.push("assignedToUserId");
    }
    if (nextAssignedToLabel !== (existing.assignedToLabel ?? existing.assignedTo ?? null)) {
      changed.push("assignedToLabel");
    }
    if (nextNotes !== (existing.actionNotes ?? null)) changed.push("actionNotes");
    if (nextResolvedAt !== (existing.resolvedAt ?? null)) changed.push("resolvedAt");

    const changedFields = normalizeChangedFields(changed);
    if (changedFields.length === 0) {
      throw new ActionValidationError("No mutable action fields changed.");
    }

    const eventType = derivePatchAuditEventType({
      isReopen,
      previousStatus: existing.status,
      nextStatus,
      changedFields,
    });

    const beforeState = buildActionStateSnapshot({
      status: existing.status,
      assignedToUserId: existing.assignedToUserId ?? null,
      assignedToLabel: existing.assignedToLabel ?? existing.assignedTo ?? null,
      actionNotes: existing.actionNotes ?? null,
      version: existing.version,
      resolvedAt: existing.resolvedAt ?? null,
    });

    const updated: ActionRecommendation = {
      ...existing,
      status: nextStatus,
      assignedToUserId: nextAssignedToUserId,
      assignedToLabel: nextAssignedToLabel,
      assignedTo: nextAssignedToLabel,
      actionNotes: nextNotes,
      resolvedAt: nextResolvedAt,
      updatedByUserId: authoritativeActor.id,
      version: existing.version + 1,
      updatedAt: nowIso,
      timestamp: nowIso,
    };

    const afterState = buildActionStateSnapshot({
      status: updated.status,
      assignedToUserId: updated.assignedToUserId ?? null,
      assignedToLabel: updated.assignedToLabel ?? null,
      actionNotes: updated.actionNotes ?? null,
      version: updated.version,
      resolvedAt: updated.resolvedAt ?? null,
    });

    const prevHash =
      store.audits.length > 0 ? store.audits[store.audits.length - 1].hash : null;
    const seq = store.nextSeq();
    const auditId = `aud_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const hash = computeActionAuditHash({
      id: auditId,
      seq,
      actionId: updated.id,
      eventType,
      changedFields,
      actorUserId: authoritativeActor.id,
      actorNameSnapshot: authoritativeActor.name,
      actorRoleSnapshot: authoritativeActor.role,
      beforeState,
      afterState,
      idempotencyKey: params.idempotencyKey,
      requestFingerprint,
      createdAt: nowIso,
      prevHash,
    });

    store.actions.set(updated.id, updated);
    store.audits.push({
      id: auditId,
      seq,
      actionId: updated.id,
      eventType,
      changedFields,
      actorUserId: authoritativeActor.id,
      actorNameSnapshot: authoritativeActor.name,
      actorRoleSnapshot: authoritativeActor.role,
      beforeState,
      afterState,
      idempotencyKey: params.idempotencyKey,
      requestFingerprint,
      createdAt: nowIso,
      prevHash,
      hash,
    });

    return { action: { ...updated }, replayed: false };
  }

  public async getActionAuditTrail(actionId: string): Promise<ActionAuditEntryDto[]> {
    const trimmedId = actionId.trim();
    if (!trimmedId || trimmedId.length > 128) {
      throw new ActionValidationError("Valid action recommendation id is required.");
    }

    if (isDatabaseConfigured()) {
      try {
        const exists = await withTimeout(
          prisma.actionRecommendation.findUnique({
            where: { id: trimmedId },
            select: { id: true },
          }),
        );
        if (!exists) {
          throw new ActionNotFoundError();
        }
        const entries = await withTimeout(
          prisma.actionAuditEntry.findMany({
            where: { actionId: trimmedId },
            orderBy: { seq: "asc" },
          }),
        );
        return entries.map(mapPrismaAuditToDto);
      } catch (err) {
        if (isDomainActionError(err)) throw err;
        logServerError("actionService.getActionAuditTrail", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const store = getOfflineStore();
    if (!store.actions.has(trimmedId)) {
      throw new ActionNotFoundError();
    }
    return store.audits
      .filter((entry) => entry.actionId === trimmedId)
      .sort((a, b) => a.seq - b.seq);
  }

  public async verifyLedger(batchSize?: number): Promise<AuditChainVerificationResult> {
    const validatedBatchSize = normalizeVerifyBatchSize(batchSize);

    if (isDatabaseConfigured()) {
      try {
        return await withTimeout(
          verifyPersistedActionAuditChain({ batchSize: validatedBatchSize }),
          30000,
        );
      } catch (err) {
        if (isDomainActionError(err)) throw err;
        logServerError("actionService.verifyLedger", err);
        throw new DatabaseUnavailableError();
      }
    }

    if (isProductionRuntime()) {
      throw new DatabaseUnavailableError();
    }

    const store = getOfflineStore();
    return verifyActionAuditChain(
      [...store.audits].sort((a, b) => a.seq - b.seq),
    );
  }
}

export const actionService = new TransactionalActionService();
