export default function RegulatorEventSummary({ name }: { name?: string | null }) {
  return (
    <p>
      Welcome, {name}. Review persisted discharge event records, attribution assessments,
      evidence-chain history, and groundwater assessments. Event records reflect ledger
      entries; this overview does not provide live sensor telemetry.
    </p>
  );
}
