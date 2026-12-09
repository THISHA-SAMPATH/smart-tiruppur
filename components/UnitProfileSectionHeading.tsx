export default function UnitProfileSectionHeading({ stale }: { stale: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
      <h3 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>
        Unit Profile &amp; Environmental Records
      </h3>
      <span className="small muted">
        {stale ? "Offline Catalog Preview" : "Ledger Profile Record"}
      </span>
    </div>
  );
}
