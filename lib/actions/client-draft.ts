import type { ActionRecommendation, ActionStatus, DepartmentRole } from "./types";

export const LABEL_ONLY_ASSIGNEE_SENTINEL = "__LABEL_ONLY__";

export interface IdempotencyDraftEntry {
  signature: string;
  key: string;
}

export interface CreateDraftFingerprintFields {
  title: string;
  recommendedAction: string;
  responsibleDepartment: DepartmentRole;
  urgency: string;
  riskScore: number;
  reason: string;
  sourceIncidentId: string | null;
  assignedToUserId: string | null;
  status: "OPEN" | "ASSIGNED";
}

export interface EditDraftPayload {
  id: string;
  expectedVersion: number;
  status: ActionStatus;
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
}

export function buildCreateDraftSignature(fields: CreateDraftFingerprintFields): string {
  return JSON.stringify([
    fields.title.trim(),
    fields.recommendedAction.trim(),
    fields.responsibleDepartment,
    fields.urgency.trim(),
    Math.round(fields.riskScore * 1000) / 1000,
    fields.reason.trim(),
    fields.sourceIncidentId ? fields.sourceIncidentId.trim() : null,
    fields.assignedToUserId || null,
    fields.status,
  ]);
}

export function buildEditDraftSignature(draft: EditDraftPayload): string {
  return JSON.stringify([
    draft.id,
    draft.expectedVersion,
    draft.status,
    draft.assignedToUserId ?? null,
    draft.assignedToLabel ?? null,
    draft.actionNotes ?? null,
  ]);
}

/**
 * Returns the cached key when retrying an identical logical draft signature,
 * or allocates and caches a new key when the draft changes or starts fresh.
 */
export function resolveDraftIdempotencyKey(
  existing: IdempotencyDraftEntry | null | undefined,
  signature: string,
  generateKey: () => string,
): IdempotencyDraftEntry {
  if (existing && existing.signature === signature) {
    return existing;
  }
  return {
    signature,
    key: generateKey(),
  };
}

export function getInitialAssigneeSelectValue(
  recommendation: Pick<ActionRecommendation, "assignedToUserId" | "assignedToLabel" | "assignedTo">,
): string {
  if (recommendation.assignedToUserId) {
    return recommendation.assignedToUserId;
  }
  const label = recommendation.assignedToLabel ?? recommendation.assignedTo ?? null;
  return label ? LABEL_ONLY_ASSIGNEE_SENTINEL : "";
}

export function resolveCardAssigneeSubmission(params: {
  selectedValue: string;
  persistedLabel: string | null;
  assignees: ReadonlyArray<{ id: string; name: string }>;
}): { assignedToUserId: string | null; assignedToLabel: string | null } {
  const { selectedValue, persistedLabel, assignees } = params;

  if (selectedValue === LABEL_ONLY_ASSIGNEE_SENTINEL) {
    return {
      assignedToUserId: null,
      assignedToLabel: persistedLabel,
    };
  }

  if (!selectedValue) {
    return {
      assignedToUserId: null,
      assignedToLabel: null,
    };
  }

  const matched = assignees.find((u) => u.id === selectedValue);
  return {
    assignedToUserId: selectedValue,
    assignedToLabel: matched?.name ?? persistedLabel ?? null,
  };
}

