import type { Role } from "@/lib/db";
import { normalizeChangedFields, type ActionAuditEventTypeValue } from "./audit-hash";
import { calculatePriorityScore } from "./engine";
import {
  VALID_ACTION_STATUSES,
  VALID_DEPARTMENT_ROLES,
  type ActionStatus,
  type DepartmentRole,
  type PriorityFactors,
} from "./types";

export { VALID_ACTION_STATUSES, VALID_DEPARTMENT_ROLES };

export const ASSIGNABLE_OPERATIONAL_ROLES: readonly Role[] = [
  "ADMIN",
  "REGULATOR",
  "GROUNDWATER_OFFICER",
];

export const ACTION_READ_ROLES: readonly Role[] = [
  "ADMIN",
  "REGULATOR",
  "GROUNDWATER_OFFICER",
];

export const ACTION_WRITE_ROLES: readonly Role[] = [
  "ADMIN",
  "REGULATOR",
];

export const ACTION_REOPEN_TARGETS: readonly ActionStatus[] = [
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
];

export const ALLOWED_ACTION_TRANSITIONS: Readonly<Record<ActionStatus, readonly ActionStatus[]>> = {
  OPEN: ["ASSIGNED", "IN_PROGRESS", "REJECTED"],
  ASSIGNED: ["IN_PROGRESS", "OPEN", "REJECTED"],
  IN_PROGRESS: ["VERIFIED", "RESOLVED", "ASSIGNED", "REJECTED"],
  VERIFIED: ["RESOLVED", "IN_PROGRESS", "REJECTED"],
  RESOLVED: [],
  REJECTED: [],
};

const ACTION_STATUS_SET = new Set<string>(VALID_ACTION_STATUSES);
const DEPARTMENT_ROLE_SET = new Set<string>(VALID_DEPARTMENT_ROLES);
const REOPEN_TARGET_SET = new Set<string>(ACTION_REOPEN_TARGETS);
const ASSIGNABLE_ROLE_SET = new Set<string>(ASSIGNABLE_OPERATIONAL_ROLES);
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:/-]{1,128}$/;

export const MIN_REOPEN_NOTE_LENGTH = 5;

export class ActionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionValidationError";
  }
}

export class ActionForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionForbiddenError";
  }
}

export class ActionNotFoundError extends Error {
  constructor(message = "Action recommendation not found.") {
    super(message);
    this.name = "ActionNotFoundError";
  }
}

export class ActionConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionConflictError";
  }
}

export interface NullableFieldPatch<T> {
  set: boolean;
  value?: T | null;
}

export interface ParsedCreateActionInput {
  sourceIncidentId: string | null;
  sourceLedgerEntryId: string | null;
  title: string;
  recommendedAction: string;
  responsibleDepartment: DepartmentRole;
  urgency: string;
  riskScore: number;
  priorityScore: number;
  priorityFactors: PriorityFactors;
  reason: string;
  status: "OPEN" | "ASSIGNED";
  evidenceReferences: string[];
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
}

export interface ParsedPatchActionInput {
  id: string;
  expectedVersion: number;
  status?: ActionStatus;
  assignedToUserId: NullableFieldPatch<string>;
  assignedToLabel: NullableFieldPatch<string>;
  actionNotes: NullableFieldPatch<string>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isTerminalActionStatus(status: ActionStatus): boolean {
  return status === "RESOLVED" || status === "REJECTED";
}

export function isAssignableOperationalRole(role: string): role is Role {
  return ASSIGNABLE_ROLE_SET.has(role);
}

export function parseActionStatus(value: unknown): ActionStatus {
  if (typeof value !== "string" || !ACTION_STATUS_SET.has(value)) {
    throw new ActionValidationError("Invalid status. Must be a valid ActionStatus.");
  }
  return value as ActionStatus;
}

export function parseDepartmentRole(value: unknown): DepartmentRole {
  if (typeof value !== "string" || !DEPARTMENT_ROLE_SET.has(value.trim())) {
    throw new ActionValidationError(
      `Invalid responsibleDepartment. Must be one of: ${VALID_DEPARTMENT_ROLES.join(", ")}.`,
    );
  }
  return value.trim() as DepartmentRole;
}

export function validateIdempotencyKeyHeader(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || !IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new ActionValidationError(
      "Idempotency-Key header must be 1-128 URL-safe ASCII characters (A-Z, a-z, 0-9, ., _, :, /, -).",
    );
  }
  return trimmed;
}

function parseRequiredText(
  value: unknown,
  field: string,
  minLen: number,
  maxLen: number,
): string {
  if (typeof value !== "string") {
    throw new ActionValidationError(`${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new ActionValidationError(
      `${field} must be between ${minLen} and ${maxLen} characters.`,
    );
  }
  return trimmed;
}

function parseOptionalNullableString(
  value: unknown,
  field: string,
  maxLen: number,
): NullableFieldPatch<string> {
  if (value === undefined) {
    return { set: false };
  }
  if (value === null) {
    return { set: true, value: null };
  }
  if (typeof value !== "string") {
    throw new ActionValidationError(`${field} must be a string or null.`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { set: true, value: null };
  }
  if (trimmed.length > maxLen) {
    throw new ActionValidationError(`${field} must be at most ${maxLen} characters.`);
  }
  return { set: true, value: trimmed };
}

function parsePriorityFactorValue(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    throw new ActionValidationError(`priorityFactors.${name} must be a finite number between 0 and 100.`);
  }
  return Math.round(value);
}

function parsePriorityFactors(raw: unknown, riskScore: number): PriorityFactors {
  if (raw === undefined) {
    const base = Math.round(riskScore * 100);
    return {
      riskSeverity: base,
      exposure: base,
      urgency: base,
      modelConfidence: 80,
      populationImpact: base,
    };
  }
  if (!isPlainRecord(raw)) {
    throw new ActionValidationError("priorityFactors must be a plain object.");
  }
  return {
    riskSeverity: parsePriorityFactorValue(raw.riskSeverity, "riskSeverity"),
    exposure: parsePriorityFactorValue(raw.exposure, "exposure"),
    urgency: parsePriorityFactorValue(raw.urgency, "urgency"),
    modelConfidence: parsePriorityFactorValue(raw.modelConfidence, "modelConfidence"),
    populationImpact: parsePriorityFactorValue(raw.populationImpact, "populationImpact"),
  };
}

function parseEvidenceReferences(raw: unknown): string[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new ActionValidationError("evidenceReferences must be an array of strings.");
  }
  if (raw.length > 20) {
    throw new ActionValidationError("evidenceReferences can contain at most 20 items.");
  }
  const normalized: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      throw new ActionValidationError("Each evidenceReferences item must be a string.");
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0 || trimmed.length > 240) {
      throw new ActionValidationError(
        "Each evidenceReferences item must be between 1 and 240 characters.",
      );
    }
    normalized.push(trimmed);
  }
  return normalized;
}

export function parseCreateActionInput(data: Record<string, unknown>): ParsedCreateActionInput {
  const title = parseRequiredText(data.title, "title", 3, 160);
  const recommendedAction = parseRequiredText(
    data.recommendedAction,
    "recommendedAction",
    5,
    2000,
  );
  const responsibleDepartment = parseDepartmentRole(data.responsibleDepartment);
  const urgency = parseRequiredText(data.urgency, "urgency", 2, 80);
  const reason = parseRequiredText(data.reason, "reason", 5, 2000);

  if (
    typeof data.riskScore !== "number" ||
    !Number.isFinite(data.riskScore) ||
    data.riskScore < 0 ||
    data.riskScore > 1
  ) {
    throw new ActionValidationError("riskScore must be a finite number between 0 and 1.");
  }
  const riskScore = Math.round(data.riskScore * 1000) / 1000;
  const priorityFactors = parsePriorityFactors(data.priorityFactors, riskScore);
  const priorityScore = calculatePriorityScore(priorityFactors);

  const sourceIncidentPatch = parseOptionalNullableString(
    data.sourceIncidentId,
    "sourceIncidentId",
    128,
  );
  const sourceLedgerPatch = parseOptionalNullableString(
    data.sourceLedgerEntryId,
    "sourceLedgerEntryId",
    128,
  );
  const evidenceReferences = parseEvidenceReferences(data.evidenceReferences);

  const assignedUserPatch = parseOptionalNullableString(
    data.assignedToUserId,
    "assignedToUserId",
    128,
  );
  const assignedLabelPatch = mergeNullableStringAliases(
    parseOptionalNullableString(data.assignedTo, "assignedTo", 120),
    parseOptionalNullableString(data.assignedToLabel, "assignedToLabel", 120),
    "assignedTo and assignedToLabel",
  );
  const notesPatch = mergeNullableStringAliases(
    parseOptionalNullableString(data.notes, "notes", 2000),
    parseOptionalNullableString(data.actionNotes, "actionNotes", 2000),
    "notes and actionNotes",
  );

  let initialStatus: "OPEN" | "ASSIGNED" = "OPEN";
  if (data.status !== undefined) {
    const parsedStatus = parseActionStatus(data.status);
    if (parsedStatus !== "OPEN" && parsedStatus !== "ASSIGNED") {
      throw new ActionValidationError(
        "Initial action status on creation must be OPEN or ASSIGNED.",
      );
    }
    initialStatus = parsedStatus;
  }

  return {
    sourceIncidentId: sourceIncidentPatch.value ?? null,
    sourceLedgerEntryId: sourceLedgerPatch.value ?? null,
    title,
    recommendedAction,
    responsibleDepartment,
    urgency,
    riskScore,
    priorityScore,
    priorityFactors,
    reason,
    status: initialStatus,
    evidenceReferences,
    assignedToUserId: assignedUserPatch.value ?? null,
    assignedToLabel: assignedLabelPatch.value ?? null,
    actionNotes: notesPatch.value ?? null,
  };
}

function mergeNullableStringAliases(
  first: NullableFieldPatch<string>,
  second: NullableFieldPatch<string>,
  label: string,
): NullableFieldPatch<string> {
  if (first.set && second.set) {
    if ((first.value ?? null) !== (second.value ?? null)) {
      throw new ActionValidationError(`Conflicting values supplied for ${label}.`);
    }
    return first;
  }
  return first.set ? first : second;
}

export function parsePatchActionInput(data: Record<string, unknown>): ParsedPatchActionInput {
  if (typeof data.id !== "string" || data.id.trim().length === 0 || data.id.trim().length > 128) {
    throw new ActionValidationError("Valid action recommendation id is required.");
  }
  const id = data.id.trim();

  if (
    typeof data.expectedVersion !== "number" ||
    !Number.isSafeInteger(data.expectedVersion) ||
    data.expectedVersion < 1
  ) {
    throw new ActionValidationError(
      "expectedVersion is required and must be a positive integer.",
    );
  }
  const expectedVersion = data.expectedVersion;

  const status = data.status !== undefined ? parseActionStatus(data.status) : undefined;
  const assignedToUserId = parseOptionalNullableString(
    data.assignedToUserId,
    "assignedToUserId",
    128,
  );
  const assignedToLabel = mergeNullableStringAliases(
    parseOptionalNullableString(data.assignedTo, "assignedTo", 120),
    parseOptionalNullableString(data.assignedToLabel, "assignedToLabel", 120),
    "assignedTo and assignedToLabel",
  );
  const actionNotes = mergeNullableStringAliases(
    parseOptionalNullableString(data.notes, "notes", 2000),
    parseOptionalNullableString(data.actionNotes, "actionNotes", 2000),
    "notes and actionNotes",
  );

  return {
    id,
    expectedVersion,
    status,
    assignedToUserId,
    assignedToLabel,
    actionNotes,
  };
}

export function validateActionTransition(params: {
  actorRole: Role;
  currentStatus: ActionStatus;
  nextStatus: ActionStatus;
  resolvedNotes: string | null;
  wasNotesModified: boolean;
}): { isReopen: boolean } {
  const { actorRole, currentStatus, nextStatus, resolvedNotes, wasNotesModified } = params;

  if (actorRole !== "ADMIN" && actorRole !== "REGULATOR") {
    throw new ActionForbiddenError("Forbidden: Insufficient permissions to modify actions.");
  }

  const currentlyTerminal = isTerminalActionStatus(currentStatus);

  if (currentlyTerminal) {
    if (actorRole !== "ADMIN") {
      throw new ActionForbiddenError(
        "Resolved and rejected actions are terminal for regulators.",
      );
    }

    if (nextStatus === currentStatus) {
      return { isReopen: false };
    }

    if (!REOPEN_TARGET_SET.has(nextStatus)) {
      throw new ActionValidationError(
        `Terminal action in ${currentStatus} can only be reopened by an administrator to: ${ACTION_REOPEN_TARGETS.join(", ")}.`,
      );
    }

    if (
      !wasNotesModified ||
      !resolvedNotes ||
      resolvedNotes.trim().length < MIN_REOPEN_NOTE_LENGTH
    ) {
      throw new ActionValidationError(
        `Reopening a terminal action requires an explanatory note of at least ${MIN_REOPEN_NOTE_LENGTH} characters.`,
      );
    }

    return { isReopen: true };
  }

  if (nextStatus === currentStatus) {
    return { isReopen: false };
  }

  const allowedTargets = ALLOWED_ACTION_TRANSITIONS[currentStatus];
  if (!allowedTargets.includes(nextStatus)) {
    throw new ActionValidationError(
      `Invalid status transition from ${currentStatus} to ${nextStatus}. Allowed transitions: ${allowedTargets.join(", ")}.`,
    );
  }

  return { isReopen: false };
}

export function derivePatchAuditEventType(params: {
  isReopen: boolean;
  previousStatus: ActionStatus;
  nextStatus: ActionStatus;
  changedFields: readonly string[];
}): ActionAuditEventTypeValue {
  const { isReopen, previousStatus, nextStatus, changedFields } = params;

  if (isReopen) {
    return "REOPENED";
  }

  const statusChanged = previousStatus !== nextStatus;
  const assignmentChanged =
    changedFields.includes("assignedToUserId") || changedFields.includes("assignedToLabel");
  const notesChanged = changedFields.includes("actionNotes");

  const changedDomainCount =
    Number(statusChanged) + Number(assignmentChanged) + Number(notesChanged);

  if (changedDomainCount > 1) {
    return "UPDATED";
  }

  if (statusChanged) {
    return nextStatus === "REJECTED" ? "DISMISSED" : "STATUS_CHANGED";
  }

  if (assignmentChanged) {
    return "ASSIGNED";
  }

  if (notesChanged) {
    return "NOTES_UPDATED";
  }

  return "UPDATED";
}

export function buildCanonicalChangedFields(rawFields: readonly string[]): string[] {
  return normalizeChangedFields(rawFields);
}

