// ---------------------------------------------------------------------------
// ACTION RECOMMENDATION ENGINE — DOMAIN TYPES & SCHEMAS
// Prioritized municipal interventions for Tiruppur district.
// ---------------------------------------------------------------------------

import type { ActionAuditEventTypeValue } from "./audit-hash";

export type ActionStatus =
  | "OPEN"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "VERIFIED"
  | "RESOLVED"
  | "REJECTED";

export type DepartmentRole =
  | "Municipal Engineering"
  | "Tamil Nadu Pollution Control Board (TNPCB)"
  | "Central Ground Water Board (CGWB)"
  | "Public Works Department (PWD)"
  | "Civic Response Squad";

export const VALID_ACTION_STATUSES: readonly ActionStatus[] = [
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "VERIFIED",
  "RESOLVED",
  "REJECTED",
];

export const VALID_DEPARTMENT_ROLES: readonly DepartmentRole[] = [
  "Municipal Engineering",
  "Tamil Nadu Pollution Control Board (TNPCB)",
  "Central Ground Water Board (CGWB)",
  "Public Works Department (PWD)",
  "Civic Response Squad",
];

export type ActionProvenanceType =
  | "OPERATOR_CREATED"
  | "ENGINE_SYNTHESIS"
  | "DEMO_SEED";

export interface PriorityFactors {
  riskSeverity: number;        // 0-100
  exposure: number;            // 0-100
  urgency: number;             // 0-100
  modelConfidence: number;     // 0-100
  populationImpact: number;    // 0-100
}

export interface ActionRecommendation {
  id: string;
  sourceIncidentId: string | null;
  sourceLedgerEntryId?: string | null;
  title: string;
  recommendedAction: string;
  responsibleDepartment: DepartmentRole | string;
  urgency: string;

  // Priority Scoring
  riskScore: number;           // 0.00 to 1.00
  priorityScore: number;       // 0 to 100
  priorityFactors: PriorityFactors;
  reason: string;

  // Status, Concurrency & Audit Provenance
  status: ActionStatus;
  version: number;
  provenance?: ActionProvenanceType;
  timestamp: string;
  createdAt?: string;
  updatedAt?: string;
  resolvedAt?: string | null;
  evidenceReferences: string[];
  verificationStatus: string;
  assignedTo?: string | null;
  assignedToUserId?: string | null;
  assignedToLabel?: string | null;
  actionNotes?: string | null;
  createdByUserId?: string | null;
  updatedByUserId?: string | null;
}

export interface ActionAuditEntryDto {
  id: string;
  seq: number;
  actionId: string;
  eventType: ActionAuditEventTypeValue;
  changedFields: string[];
  actorUserId: string | null;
  actorNameSnapshot: string;
  actorRoleSnapshot: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown>;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  createdAt: string;
  prevHash: string | null;
  hash: string;
}

export interface ActionAssigneeOption {
  id: string;
  name: string;
  role: "ADMIN" | "REGULATOR" | "GROUNDWATER_OFFICER";
  organization: string | null;
}
