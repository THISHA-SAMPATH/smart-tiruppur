import UnitComplianceStatus from "./UnitComplianceStatus";

export default function IndustryComplianceRating({
  status,
  stale,
}: {
  status: string | null | undefined;
  stale: boolean;
}) {
  return (
    <div style={{ background: "var(--paper)", padding: "12px 14px", borderRadius: "var(--radius-sm)", border: "1px solid var(--hairline)" }}>
      <p className="small muted" style={{ margin: 0 }}>Compliance Rating</p>
      <UnitComplianceStatus status={status} stale={stale} variant="rating" />
    </div>
  );
}
