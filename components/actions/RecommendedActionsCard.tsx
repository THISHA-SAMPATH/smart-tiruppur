"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  getInitialAssigneeSelectValue,
  LABEL_ONLY_ASSIGNEE_SENTINEL,
  resolveCardAssigneeSubmission,
} from "@/lib/actions/client-draft";
import type {
  ActionAssigneeOption,
  ActionAuditEntryDto,
  ActionRecommendation,
  ActionStatus,
} from "@/lib/actions/types";
import type { Role } from "@/lib/db";

export interface ActionUpdateDraft {
  id: string;
  expectedVersion: number;
  status: ActionStatus;
  assignedToUserId: string | null;
  assignedToLabel: string | null;
  actionNotes: string | null;
}

interface RecommendedActionsCardProps {
  recommendation: ActionRecommendation;
  userRole: Role;
  assignees: readonly ActionAssigneeOption[];
  isSaving?: boolean;
  onUpdateAction?: (draft: ActionUpdateDraft) => Promise<void> | void;
}

export function getStatusBadgeStyle(status: ActionStatus) {
  switch (status) {
    case "OPEN":
      return { bg: "rgba(220, 38, 38, 0.12)", color: "#dc2626", border: "rgba(220, 38, 38, 0.3)" };
    case "ASSIGNED":
      return { bg: "rgba(217, 119, 6, 0.12)", color: "#d97706", border: "rgba(217, 119, 6, 0.3)" };
    case "IN_PROGRESS":
      return { bg: "rgba(2, 132, 199, 0.12)", color: "#0284c7", border: "rgba(2, 132, 199, 0.3)" };
    case "VERIFIED":
    case "RESOLVED":
      return { bg: "rgba(22, 163, 74, 0.12)", color: "#16a34a", border: "rgba(22, 163, 74, 0.3)" };
    case "REJECTED":
      return { bg: "rgba(100, 116, 139, 0.12)", color: "#64748b", border: "rgba(100, 116, 139, 0.3)" };
    default:
      return { bg: "rgba(100, 116, 139, 0.12)", color: "#64748b", border: "rgba(100, 116, 139, 0.3)" };
  }
}

export default function RecommendedActionsCard({
  recommendation,
  userRole,
  assignees,
  isSaving = false,
  onUpdateAction,
}: RecommendedActionsCardProps) {
  const canMutate = userRole === "ADMIN" || userRole === "REGULATOR";
  const isTerminal =
    recommendation.status === "RESOLVED" || recommendation.status === "REJECTED";
  const isLockedForRegulator = isTerminal && userRole === "REGULATOR";

  const persistedAssigneeLabel =
    recommendation.assignedToLabel ?? recommendation.assignedTo ?? null;
  const persistedAssigneeValue = getInitialAssigneeSelectValue(recommendation);
  const persistedNotes = recommendation.actionNotes ?? "";

  const [draftStatus, setDraftStatus] = useState<ActionStatus>(recommendation.status);
  const [draftAssigneeValue, setDraftAssigneeValue] = useState<string>(persistedAssigneeValue);
  const [draftNotes, setDraftNotes] = useState<string>(persistedNotes);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<ActionAuditEntryDto[] | null>(null);

  // Synchronize controlled drafts only when persisted action ID or version changes
  // (e.g. initial load, committed PATCH, or 409 conflict reload), preserving drafts
  // across optimistic rollbacks so users can retry with the same Idempotency-Key.
  const versionSyncKey = `${recommendation.id}:${recommendation.version}`;
  const lastSyncedKeyRef = useRef<string>(versionSyncKey);
  useEffect(() => {
    if (lastSyncedKeyRef.current !== versionSyncKey) {
      lastSyncedKeyRef.current = versionSyncKey;
      setDraftStatus(recommendation.status);
      setDraftAssigneeValue(persistedAssigneeValue);
      setDraftNotes(persistedNotes);
    }
  }, [versionSyncKey, recommendation.status, persistedAssigneeValue, persistedNotes]);

  const fetchAuditEntries = useCallback(async () => {
    if (!canMutate) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(
        `/api/actions/${encodeURIComponent(recommendation.id)}/audit`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => null)) as
        | { entries?: ActionAuditEntryDto[]; error?: string }
        | null;
      if (!res.ok) {
        setAuditError(body?.error || "Failed to load audit history.");
        setAuditEntries([]);
        return;
      }
      setAuditEntries(Array.isArray(body?.entries) ? body.entries : []);
    } catch {
      setAuditError("Network error while loading audit history.");
      setAuditEntries([]);
    } finally {
      setAuditLoading(false);
    }
  }, [canMutate, recommendation.id]);

  // Auto-refresh open audit drawer when the persisted action version advances.
  useEffect(() => {
    if (auditOpen && canMutate) {
      void fetchAuditEntries();
    }
  }, [auditOpen, canMutate, recommendation.version, fetchAuditEntries]);

  const statusBadge = getStatusBadgeStyle(recommendation.status);
  const priorityColor =
    recommendation.priorityScore >= 85
      ? "#dc2626"
      : recommendation.priorityScore >= 70
      ? "#d97706"
      : "#16a34a";

  const hasChanges =
    draftStatus !== recommendation.status ||
    draftAssigneeValue !== persistedAssigneeValue ||
    draftNotes.trim() !== persistedNotes.trim();

  const handleSave = async () => {
    if (!onUpdateAction || !canMutate || isLockedForRegulator || isSaving || !hasChanges) {
      return;
    }

    const resolvedAssignee = resolveCardAssigneeSubmission({
      selectedValue: draftAssigneeValue,
      persistedLabel: persistedAssigneeLabel,
      assignees,
    });
    const trimmedNotes = draftNotes.trim();

    await onUpdateAction({
      id: recommendation.id,
      expectedVersion: recommendation.version,
      status: draftStatus,
      assignedToUserId: resolvedAssignee.assignedToUserId,
      assignedToLabel: resolvedAssignee.assignedToLabel,
      actionNotes: trimmedNotes.length > 0 ? trimmedNotes : null,
    });
  };

  const handleToggleAudit = () => {
    if (!canMutate) return;
    setAuditOpen((prev) => !prev);
  };

  const allowedStatusOptions: ActionStatus[] = isTerminal
    ? userRole === "ADMIN"
      ? [recommendation.status, "OPEN", "ASSIGNED", "IN_PROGRESS"]
      : [recommendation.status]
    : ["OPEN", "ASSIGNED", "IN_PROGRESS", "VERIFIED", "RESOLVED", "REJECTED"];

  const currentAssigneeDisplay = persistedAssigneeLabel || "Unassigned";

  return (
    <article
      className="card"
      data-testid={`action-card-${recommendation.id}`}
      style={{
        background: "var(--paper-raised)",
        border: "1px solid var(--hairline)",
        padding: "18px",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-sm)",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "10px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px", flexWrap: "wrap" }}>
            <span className="eyebrow" style={{ fontSize: "10px" }}>
              ACTION ID: <span className="mono">{recommendation.id}</span>
            </span>
            <span className="mono small muted" style={{ fontSize: "10px" }}>
              v{recommendation.version}
            </span>
            <span
              data-testid="action-status-badge"
              style={{
                fontSize: "10px",
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: "var(--radius-sm)",
                background: statusBadge.bg,
                color: statusBadge.color,
                border: `1px solid ${statusBadge.border}`,
              }}
            >
              ● STATUS: {recommendation.status}
            </span>
          </div>
          <h3 style={{ margin: 0, fontSize: "18px", fontWeight: 700 }}>{recommendation.title}</h3>
        </div>

        {/* Priority Score Meter */}
        <div style={{ textAlign: "right" }}>
          <span className="small muted">Priority Score</span>
          <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
            <span className="mono" style={{ fontSize: "26px", fontWeight: 800, color: priorityColor }}>
              {recommendation.priorityScore}
            </span>
            <span className="small muted">/ 100</span>
          </div>
        </div>
      </div>

      {/* Action Description */}
      <div
        style={{
          margin: "14px 0",
          padding: "12px",
          background: "var(--paper-subtle)",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--hairline)",
          fontSize: "13px",
          lineHeight: 1.5,
        }}
      >
        <strong style={{ color: "var(--color-indigo)", display: "block", marginBottom: "2px" }}>
          Recommended Municipal Intervention:
        </strong>
        {recommendation.recommendedAction}
      </div>

      {/* Metadata Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: "12px",
          fontSize: "12px",
        }}
      >
        <div>
          <span className="small muted">Responsible Agency</span>
          <strong style={{ display: "block", fontSize: "13px", marginTop: "2px" }}>
            {recommendation.responsibleDepartment}
          </strong>
        </div>

        <div>
          <span className="small muted">Urgency Window</span>
          <strong style={{ display: "block", fontSize: "13px", marginTop: "2px", color: "#d97706" }}>
            {recommendation.urgency}
          </strong>
        </div>

        <div>
          <span className="small muted">Assigned To</span>
          <strong style={{ display: "block", fontSize: "13px", marginTop: "2px" }}>
            {currentAssigneeDisplay}
          </strong>
        </div>

        <div>
          <span className="small muted">Detected Risk Severity</span>
          <strong className="mono" style={{ display: "block", fontSize: "13px", marginTop: "2px" }}>
            {(recommendation.riskScore * 100).toFixed(0)}% Detected Severity
          </strong>
        </div>
      </div>

      {/* Cause / Reason & Notes */}
      <div style={{ marginTop: "12px", fontSize: "12px" }}>
        <span className="small muted" style={{ fontWeight: 700 }}>
          Structured Cause / Factor Reason:
        </span>
        <p className="small muted" style={{ margin: "2px 0 0 0", color: "var(--color-slate-text)" }}>
          {recommendation.reason}
        </p>
        {recommendation.actionNotes && (
          <p className="small" style={{ margin: "6px 0 0 0" }}>
            <strong>Operator Notes:</strong> {recommendation.actionNotes}
          </p>
        )}
      </div>

      {/* Controls Footer */}
      <div
        style={{
          marginTop: "14px",
          paddingTop: "12px",
          borderTop: "1px solid var(--hairline)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
        }}
      >
        {canMutate ? (
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", flex: 1 }}>
            <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px" }}>
              <span className="muted">Status:</span>
              <select
                aria-label={`Status for ${recommendation.title}`}
                value={draftStatus}
                disabled={isLockedForRegulator || isSaving}
                onChange={(e) => setDraftStatus(e.target.value as ActionStatus)}
                style={{
                  fontSize: "11px",
                  padding: "4px 8px",
                  borderRadius: "4px",
                  border: "1px solid var(--hairline)",
                  background: "var(--paper-raised)",
                  color: "var(--color-slate-text)",
                }}
              >
                {allowedStatusOptions.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px" }}>
              <span className="muted">Assignee:</span>
              <select
                aria-label={`Assignee for ${recommendation.title}`}
                value={draftAssigneeValue}
                disabled={isLockedForRegulator || isSaving}
                onChange={(e) => setDraftAssigneeValue(e.target.value)}
                style={{
                  fontSize: "11px",
                  padding: "4px 8px",
                  borderRadius: "4px",
                  border: "1px solid var(--hairline)",
                  background: "var(--paper-raised)",
                  color: "var(--color-slate-text)",
                }}
              >
                <option value="">Unassigned</option>
                {!recommendation.assignedToUserId && persistedAssigneeLabel && (
                  <option value={LABEL_ONLY_ASSIGNEE_SENTINEL}>
                    {persistedAssigneeLabel} (Desk/Label)
                  </option>
                )}
                {assignees.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role})
                  </option>
                ))}
              </select>
            </label>

            <input
              type="text"
              aria-label={`Notes for ${recommendation.title}`}
              placeholder={
                isTerminal && userRole === "ADMIN"
                  ? "Mandatory reopen note..."
                  : "Operator notes (clear to remove)..."
              }
              value={draftNotes}
              disabled={isLockedForRegulator || isSaving}
              onChange={(e) => setDraftNotes(e.target.value)}
              maxLength={2000}
              style={{
                fontSize: "11px",
                padding: "4px 8px",
                borderRadius: "4px",
                border: "1px solid var(--hairline)",
                background: "var(--paper-raised)",
                color: "var(--color-slate-text)",
                minWidth: "200px",
              }}
            />

            <button
              type="button"
              className="btn btn-primary"
              disabled={isLockedForRegulator || isSaving || !hasChanges}
              onClick={handleSave}
              style={{ fontSize: "11px", padding: "4px 10px" }}
            >
              {isSaving ? "Saving..." : "Save Update"}
            </button>

            {isLockedForRegulator && (
              <span className="small muted">Terminal for regulators (Admin reopen only)</span>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span className="badge" style={{ fontSize: "10px" }}>
              Read-Only Access ({userRole})
            </span>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span className="badge badge-normal" style={{ fontSize: "10px" }}>
            {recommendation.verificationStatus}
          </span>
          {canMutate && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={handleToggleAudit}
              style={{ fontSize: "11px", padding: "4px 8px" }}
            >
              {auditOpen ? "Hide Audit Log" : "Audit History"}
            </button>
          )}
        </div>
      </div>

      {auditOpen && canMutate && (
        <div
          style={{
            marginTop: "12px",
            padding: "10px",
            borderRadius: "var(--radius-sm)",
            background: "var(--paper-subtle)",
            border: "1px solid var(--hairline)",
            fontSize: "11px",
          }}
        >
          {auditLoading && <p className="muted">Loading persisted audit entries...</p>}
          {auditError && <p style={{ color: "#dc2626" }}>{auditError}</p>}
          {!auditLoading && !auditError && auditEntries && auditEntries.length === 0 && (
            <p className="muted">No persisted audit entries recorded for this action yet.</p>
          )}
          {!auditLoading && auditEntries && auditEntries.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {auditEntries.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    paddingBottom: "6px",
                    borderBottom: "1px dashed var(--hairline)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                    <strong>
                      #{entry.seq} · {entry.eventType} ({entry.changedFields.join(", ") || "state"})
                    </strong>
                    <span className="muted mono">{entry.createdAt}</span>
                  </div>
                  <div className="muted">
                    Actor: {entry.actorNameSnapshot} ({entry.actorRoleSnapshot})
                  </div>
                  <div className="mono muted" style={{ wordBreak: "break-all" }}>
                    hash: {entry.hash.slice(0, 20)}... | prev: {entry.prevHash ? `${entry.prevHash.slice(0, 20)}...` : "GENESIS"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
