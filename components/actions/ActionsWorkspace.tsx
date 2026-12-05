"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import RecommendedActionsCard, {
  type ActionUpdateDraft,
} from "@/components/actions/RecommendedActionsCard";
import type { AuditChainVerificationResult } from "@/lib/actions/audit-hash";
import {
  buildCreateDraftSignature,
  buildEditDraftSignature,
  resolveDraftIdempotencyKey,
  type IdempotencyDraftEntry,
} from "@/lib/actions/client-draft";
import {
  VALID_DEPARTMENT_ROLES,
  type ActionAssigneeOption,
  type ActionRecommendation,
  type DepartmentRole,
} from "@/lib/actions/types";
import type { Role } from "@/lib/db";

interface ActionsWorkspaceProps {
  userRole?: Role;
}

function createClientIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export default function ActionsWorkspace({
  userRole = "GROUNDWATER_OFFICER",
}: ActionsWorkspaceProps) {
  const canMutate = userRole === "ADMIN" || userRole === "REGULATOR";

  const [recommendations, setRecommendations] = useState<ActionRecommendation[]>([]);
  const [assignees, setAssignees] = useState<ActionAssigneeOption[]>([]);
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [savingActionId, setSavingActionId] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);
  const [title, setTitle] = useState<string>("");
  const [recommendedAction, setRecommendedAction] = useState<string>("");
  const [responsibleDepartment, setResponsibleDepartment] = useState<DepartmentRole>(
    "Municipal Engineering",
  );
  const [urgency, setUrgency] = useState<string>("Within 24 hours");
  const [riskScore, setRiskScore] = useState<string>("0.80");
  const [reason, setReason] = useState<string>("");
  const [sourceIncidentId, setSourceIncidentId] = useState<string>("");
  const [newAssigneeId, setNewAssigneeId] = useState<string>("");

  const [verifyingLedger, setVerifyingLedger] = useState<boolean>(false);
  const [ledgerVerification, setLedgerVerification] =
    useState<AuditChainVerificationResult | null>(null);
  const [ledgerVerifyError, setLedgerVerifyError] = useState<string | null>(null);

  // Retain per-logical-draft Idempotency-Keys across retries until the draft changes or completes.
  const createIdempotencyRef = useRef<IdempotencyDraftEntry | null>(null);
  const editIdempotencyMapRef = useRef<Map<string, IdempotencyDraftEntry>>(new Map());

  const loadActions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/actions", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as
        | ActionRecommendation[]
        | { error?: string }
        | null;
      if (!res.ok) {
        const message =
          data && !Array.isArray(data) && data.error
            ? data.error
            : `Failed to fetch action recommendations (HTTP ${res.status}).`;
        setErrorMessage(message);
        return;
      }
      if (Array.isArray(data)) {
        setRecommendations(data);
        setErrorMessage(null);
      }
    } catch {
      setErrorMessage("Network error while loading persisted action recommendations.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAssignees = useCallback(async () => {
    if (!canMutate) return;
    try {
      const res = await fetch("/api/actions/assignees", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json().catch(() => null)) as
        | { assignees?: ActionAssigneeOption[] }
        | null;
      if (Array.isArray(body?.assignees)) {
        setAssignees(body.assignees);
      }
    } catch {
      // Non-fatal: assignment selector stays empty if lookup fails.
    }
  }, [canMutate]);

  useEffect(() => {
    void loadActions();
    void loadAssignees();
  }, [loadActions, loadAssignees]);

  const handleUpdateAction = async (draft: ActionUpdateDraft) => {
    if (!canMutate || savingActionId === draft.id) return;

    const signature = buildEditDraftSignature({
      id: draft.id,
      expectedVersion: draft.expectedVersion,
      status: draft.status,
      assignedToUserId: draft.assignedToUserId,
      assignedToLabel: draft.assignedToLabel,
      actionNotes: draft.actionNotes,
    });
    const idemEntry = resolveDraftIdempotencyKey(
      editIdempotencyMapRef.current.get(draft.id),
      signature,
      createClientIdempotencyKey,
    );
    editIdempotencyMapRef.current.set(draft.id, idemEntry);

    const previousSnapshot = recommendations;
    setSavingActionId(draft.id);
    setErrorMessage(null);
    setConflictMessage(null);

    // Optimistic preview rolled back cleanly if server response is not ok.
    setRecommendations((prev) =>
      prev.map((rec) =>
        rec.id === draft.id
          ? {
              ...rec,
              status: draft.status,
              assignedToUserId: draft.assignedToUserId,
              assignedToLabel: draft.assignedToLabel,
              assignedTo: draft.assignedToLabel,
              actionNotes: draft.actionNotes,
            }
          : rec,
      ),
    );

    try {
      const res = await fetch("/api/actions", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemEntry.key,
        },
        body: JSON.stringify({
          id: draft.id,
          expectedVersion: draft.expectedVersion,
          status: draft.status,
          assignedToUserId: draft.assignedToUserId,
          assignedToLabel: draft.assignedToLabel,
          notes: draft.actionNotes,
        }),
      });

      const body = (await res.json().catch(() => null)) as
        | ActionRecommendation
        | { error?: string }
        | null;

      if (!res.ok) {
        setRecommendations(previousSnapshot);
        const serverError =
          body && !("title" in body) && body.error
            ? body.error
            : `Action update failed (HTTP ${res.status}).`;

        if (res.status === 409) {
          editIdempotencyMapRef.current.delete(draft.id);
          setConflictMessage(
            `${serverError} Latest persisted action state has been reloaded.`,
          );
          await loadActions();
        } else {
          // Retain key for 5xx/ambiguous responses; clear deterministic 4xx rejections.
          if (res.status < 500) {
            editIdempotencyMapRef.current.delete(draft.id);
          }
          setErrorMessage(serverError);
        }
        return;
      }

      editIdempotencyMapRef.current.delete(draft.id);
      if (body && "id" in body) {
        setRecommendations((prev) =>
          prev.map((rec) => (rec.id === body.id ? body : rec)),
        );
      }
    } catch {
      // Network loss leaves commit outcome ambiguous; retain idemEntry for retry.
      setRecommendations(previousSnapshot);
      setErrorMessage("Network error while updating action recommendation. Changes were rolled back.");
    } finally {
      setSavingActionId(null);
    }
  };

  const handleCreateAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canMutate || creating) return;

    const numericRisk = Number(riskScore);
    if (!Number.isFinite(numericRisk) || numericRisk < 0 || numericRisk > 1) {
      setErrorMessage("Risk score must be a number between 0 and 1.");
      return;
    }

    const createStatus: "OPEN" | "ASSIGNED" = newAssigneeId ? "ASSIGNED" : "OPEN";
    const signature = buildCreateDraftSignature({
      title,
      recommendedAction,
      responsibleDepartment,
      urgency,
      riskScore: numericRisk,
      reason,
      sourceIncidentId: sourceIncidentId.trim() || null,
      assignedToUserId: newAssigneeId || null,
      status: createStatus,
    });
    const idemEntry = resolveDraftIdempotencyKey(
      createIdempotencyRef.current,
      signature,
      createClientIdempotencyKey,
    );
    createIdempotencyRef.current = idemEntry;

    setCreating(true);
    setErrorMessage(null);
    setConflictMessage(null);

    try {
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemEntry.key,
        },
        body: JSON.stringify({
          title,
          recommendedAction,
          responsibleDepartment,
          urgency,
          riskScore: numericRisk,
          reason,
          sourceIncidentId: sourceIncidentId.trim() || null,
          assignedToUserId: newAssigneeId || null,
          status: createStatus,
        }),
      });

      const body = (await res.json().catch(() => null)) as
        | ActionRecommendation
        | { error?: string }
        | null;

      if (!res.ok) {
        const message =
          body && !("title" in body) && body.error
            ? body.error
            : `Failed to create action (HTTP ${res.status}).`;
        // Retain key on 5xx/ambiguous responses; clear deterministic 4xx rejections.
        if (res.status < 500) {
          createIdempotencyRef.current = null;
        }
        setErrorMessage(message);
        return;
      }

      createIdempotencyRef.current = null;
      if (body && "id" in body) {
        setRecommendations((prev) => [body, ...prev.filter((item) => item.id !== body.id)]);
        setTitle("");
        setRecommendedAction("");
        setReason("");
        setSourceIncidentId("");
        setNewAssigneeId("");
        setShowCreateForm(false);
      }
    } catch {
      // Network loss leaves commit outcome ambiguous; retain createIdempotencyRef for retry.
      setErrorMessage("Network error while creating action recommendation.");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleCreateForm = () => {
    createIdempotencyRef.current = null;
    setShowCreateForm((prev) => !prev);
  };

  const handleVerifyLedger = async () => {
    if (!canMutate || verifyingLedger) return;
    setVerifyingLedger(true);
    setLedgerVerifyError(null);
    try {
      const res = await fetch("/api/actions/ledger/verify", { cache: "no-store" });
      const body = (await res.json().catch(() => null)) as
        | (AuditChainVerificationResult & { error?: string })
        | null;
      if (!res.ok || !body) {
        setLedgerVerifyError(body?.error || "Failed to verify audit ledger.");
        return;
      }
      setLedgerVerification(body);
    } catch {
      setLedgerVerifyError("Network error while verifying audit ledger.");
    } finally {
      setVerifyingLedger(false);
    }
  };

  const filtered =
    filterStatus === "ALL"
      ? recommendations
      : recommendations.filter((r) => r.status === filterStatus);

  const topPriorityCount = recommendations.filter((r) => r.priorityScore >= 80).length;
  const hasSimulatedPreview = recommendations.some(
    (item) => item.provenance === "DEMO_SEED",
  );

  return (
    <div className="workspace-page">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">MUNICIPAL INTERVENTIONS · DECISION SUPPORT</p>
          <h1>Action Recommendation Engine</h1>
          <p>
            Persistent municipal intervention workflow backed by PostgreSQL optimistic concurrency and an append-only SHA-256 audit ledger.
          </p>
        </div>

        <div style={{ display: "flex", gap: "12px", marginTop: "14px", flexWrap: "wrap", alignItems: "stretch" }}>
          <div className="card" style={{ padding: "10px 16px", minWidth: "140px" }}>
            <span className="small muted">Total Persisted Actions</span>
            <strong className="mono" style={{ fontSize: "20px", display: "block" }}>
              {recommendations.length}
            </strong>
          </div>

          <div className="card" style={{ padding: "10px 16px", minWidth: "140px" }}>
            <span className="small muted">High Priority (&ge;80)</span>
            <strong className="mono" style={{ fontSize: "20px", display: "block", color: "#dc2626" }}>
              {topPriorityCount}
            </strong>
          </div>

          <div className="card" style={{ padding: "10px 16px", minWidth: "220px" }}>
            <span className="small muted">Audit Chain Status</span>
            {canMutate ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={verifyingLedger}
                  onClick={handleVerifyLedger}
                  style={{ fontSize: "11px", padding: "3px 8px" }}
                >
                  {verifyingLedger ? "Verifying..." : "Verify Audit Ledger"}
                </button>
                {ledgerVerification && (
                  <span
                    className={`badge ${ledgerVerification.valid ? "badge-normal" : ""}`}
                    style={!ledgerVerification.valid ? { color: "#dc2626" } : undefined}
                  >
                    {ledgerVerification.valid
                      ? `Valid (${ledgerVerification.checkedCount} entries)`
                      : `Failed: ${ledgerVerification.failureCode}`}
                  </span>
                )}
                {ledgerVerifyError && (
                  <span className="small" style={{ color: "#dc2626" }}>
                    {ledgerVerifyError}
                  </span>
                )}
              </div>
            ) : (
              <span className="badge" style={{ marginTop: "4px" }}>
                Read-Only Operator View
              </span>
            )}
          </div>

          {canMutate && (
            <div style={{ display: "flex", alignItems: "center" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleToggleCreateForm}
              >
                {showCreateForm ? "Cancel New Action" : "+ Create Action"}
              </button>
            </div>
          )}
        </div>
      </header>

      {hasSimulatedPreview && (
        <div
          className="card"
          role="note"
          style={{
            marginTop: "12px",
            padding: "10px 14px",
            borderColor: "#d97706",
            background: "rgba(217, 119, 6, 0.08)",
            fontSize: "12px",
          }}
        >
          Non-production simulated preview mode (no database configured). Records shown here are not operational production data.
        </div>
      )}

      {conflictMessage && (
        <div
          className="card"
          role="alert"
          data-testid="action-conflict-banner"
          style={{
            marginTop: "12px",
            padding: "12px 14px",
            borderColor: "#d97706",
            background: "rgba(217, 119, 6, 0.12)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
          }}
        >
          <span style={{ fontSize: "13px", fontWeight: 600 }}>{conflictMessage}</span>
          <button
            type="button"
            className="btn btn-outline"
            style={{ fontSize: "11px" }}
            onClick={() => setConflictMessage(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          className="card"
          role="alert"
          data-testid="action-error-banner"
          style={{
            marginTop: "12px",
            padding: "12px 14px",
            borderColor: "#dc2626",
            background: "rgba(220, 38, 38, 0.08)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
          }}
        >
          <span style={{ fontSize: "13px", color: "#dc2626" }}>{errorMessage}</span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="btn btn-outline"
              style={{ fontSize: "11px" }}
              onClick={() => void loadActions()}
            >
              Retry
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ fontSize: "11px" }}
              onClick={() => setErrorMessage(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showCreateForm && canMutate && (
        <form
          onSubmit={handleCreateAction}
          className="card"
          data-testid="create-action-form"
          style={{
            marginTop: "16px",
            padding: "16px",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: "12px",
          }}
        >
          <div style={{ gridColumn: "1 / -1" }}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Create Operational Action</h2>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Title *</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Inspect Drain Segment D-183"
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Responsible Department *</span>
            <select
              value={responsibleDepartment}
              onChange={(e) => setResponsibleDepartment(e.target.value as DepartmentRole)}
            >
              {VALID_DEPARTMENT_ROLES.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Urgency *</span>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Risk Score (0.00 - 1.00) *</span>
            <input
              type="number"
              required
              step="0.01"
              min="0"
              max="1"
              value={riskScore}
              onChange={(e) => setRiskScore(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Source Incident Reference</span>
            <input
              type="text"
              maxLength={128}
              value={sourceIncidentId}
              onChange={(e) => setSourceIncidentId(e.target.value)}
              placeholder="Optional incident/station ref"
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Assign Operational User</span>
            <select
              value={newAssigneeId}
              onChange={(e) => setNewAssigneeId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {assignees.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </label>

          <label style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Recommended Action *</span>
            <input
              type="text"
              required
              minLength={5}
              maxLength={2000}
              value={recommendedAction}
              onChange={(e) => setRecommendedAction(e.target.value)}
              placeholder="Dispatch sampling team and inspect storm drain outfall"
            />
          </label>

          <label style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            <span>Justification / Trigger Reason *</span>
            <input
              type="text"
              required
              minLength={5}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Repeated EC spike detected across downstream stations"
            />
          </label>

          <div style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? "Creating..." : "Create Persisted Action"}
            </button>
          </div>
        </form>
      )}

      <div style={{ display: "flex", gap: "6px", margin: "16px 0", flexWrap: "wrap" }}>
        {["ALL", "OPEN", "ASSIGNED", "IN_PROGRESS", "VERIFIED", "RESOLVED", "REJECTED"].map((st) => (
          <button
            key={st}
            type="button"
            className={`btn ${filterStatus === st ? "btn-primary" : "btn-outline"}`}
            style={{ fontSize: "11px", padding: "4px 10px" }}
            onClick={() => setFilterStatus(st)}
          >
            {st} (
            {st === "ALL"
              ? recommendations.length
              : recommendations.filter((r) => r.status === st).length}
            )
          </button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
        {loading ? (
          <div className="card" style={{ padding: "30px", textAlign: "center" }}>
            <p className="muted small">Loading persisted action recommendations...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card" style={{ padding: "30px", textAlign: "center" }}>
            <p className="muted small">
              {recommendations.length === 0
                ? "No action recommendations recorded yet."
                : `No action recommendations found for status filter "${filterStatus}".`}
            </p>
          </div>
        ) : (
          filtered.map((rec) => (
            <RecommendedActionsCard
              key={rec.id}
              recommendation={rec}
              userRole={userRole}
              assignees={assignees}
              isSaving={savingActionId === rec.id}
              onUpdateAction={handleUpdateAction}
            />
          ))
        )}
      </div>
    </div>
  );
}
