import type { DppResponse } from "@/lib/types";

export default function DppEvidenceSummary({ dpp }: { dpp: DppResponse }) {
  const evidence = dpp.recent_environmental_evidence;
  const statusUnavailable =
    dpp.is_fallback === true ||
    typeof evidence?.status !== "string" ||
    evidence.status.trim().length === 0 ||
    evidence.status.trim().toUpperCase() === "UNAVAILABLE";
  const displayedStatus = statusUnavailable ? "Unavailable" : evidence.status;

  return (
    <>
      {dpp.is_fallback === true && (
        <p className="small muted" style={{ marginTop: 8 }}>
          Offline preview — unverified; environmental evidence has not been established.
        </p>
      )}
      <p className="small muted" style={{ marginTop: 8 }}>
        Environmental Evidence: <strong>{displayedStatus}</strong>
        {!statusUnavailable &&
          typeof evidence.confidence === "number" &&
          Number.isFinite(evidence.confidence) &&
          evidence.confidence >= 0 &&
          evidence.confidence <= 1 && (
          ` · Confidence ${(evidence.confidence * 100).toFixed(0)}%`
        )}
      </p>
    </>
  );
}
