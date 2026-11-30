import type { VerificationOutcome } from "@/lib/types";

export interface VerifyOutcomeLabels {
  validStatus: string;
  invalidStatus: string;
  unverifiableStatus: string;
}

const DEFAULT_LABELS: VerifyOutcomeLabels = {
  validStatus: "Valid DPP Passport",
  invalidStatus: "Not Valid / Unverified",
  unverifiableStatus: "Unverifiable / Service Unavailable",
};

export default function VerifyOutcomeBanner({
  outcome,
  labels = DEFAULT_LABELS,
}: {
  outcome: VerificationOutcome;
  labels?: VerifyOutcomeLabels;
}) {
  if (outcome.status === "VERIFIED" && outcome.data) {
    return (
      <div
        data-verify-status="VERIFIED"
        style={{
          marginTop: "10px",
          padding: "10px 14px",
          borderRadius: "var(--radius-sm)",
          background: "rgba(34, 197, 94, 0.08)",
          border: "1px solid rgba(34, 197, 94, 0.3)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <div>
          <span style={{ fontWeight: 700, fontSize: "13px", color: "#16a34a" }}>
            ✓ {labels.validStatus}
          </span>
          <span style={{ fontSize: "12.5px", marginLeft: "8px" }}>
            — Unit: <strong>{outcome.data.unit_id}</strong> (Issued{" "}
            {new Date(outcome.data.issue_date).toLocaleDateString()})
          </span>
        </div>
        <span className="mono small muted" style={{ fontSize: "11px" }}>
          Status: {outcome.data.compliance_status} | Live Ledger Check Passed
        </span>
      </div>
    );
  }

  if (outcome.status === "INVALID") {
    return (
      <div
        data-verify-status="INVALID"
        style={{
          marginTop: "10px",
          padding: "10px 14px",
          borderRadius: "var(--radius-sm)",
          background: "rgba(239, 68, 68, 0.08)",
          border: "1px solid rgba(239, 68, 68, 0.3)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <div>
          <span style={{ fontWeight: 700, fontSize: "13px", color: "#dc2626" }}>
            ✗ {labels.invalidStatus}
          </span>
          {outcome.verification_id && (
            <span style={{ fontSize: "12.5px", marginLeft: "8px" }}>
              — ID: <strong className="mono">{outcome.verification_id}</strong>
              {outcome.data?.unit_id ? ` (Unit: ${outcome.data.unit_id})` : ""}
            </span>
          )}
        </div>
        <span className="mono small muted" style={{ fontSize: "11px" }}>
          {outcome.error || "Rejected by authoritative ledger"}
        </span>
      </div>
    );
  }

  return (
    <div
      data-verify-status="UNVERIFIABLE"
      style={{
        marginTop: "10px",
        padding: "10px 14px",
        borderRadius: "var(--radius-sm)",
        background: "rgba(245, 158, 11, 0.1)",
        border: "1px solid rgba(245, 158, 11, 0.4)",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "8px",
      }}
    >
      <div>
        <span style={{ fontWeight: 700, fontSize: "13px", color: "#b45309" }}>
          ⚠ {labels.unverifiableStatus}
        </span>
        {outcome.verification_id && (
          <span style={{ fontSize: "12.5px", marginLeft: "8px" }}>
            — ID: <strong className="mono">{outcome.verification_id}</strong>
          </span>
        )}
      </div>
      <span className="mono small muted" style={{ fontSize: "11px" }}>
        {outcome.error || "Ledger service unavailable — validity could not be confirmed"}
      </span>
    </div>
  );
}

