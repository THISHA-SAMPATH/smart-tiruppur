interface GroundwaterRegistrySamplesProps {
  entries: Array<number | null>;
}

/** Displays local FIRKA registry values without implying verified well identities or dates. */
export default function GroundwaterRegistrySamples({
  entries,
}: GroundwaterRegistrySamplesProps) {
  return (
    <section aria-label="Groundwater registry sample values">
      <div style={{ fontSize: "10.5px", fontWeight: 700, color: "#334155" }}>
        Registry sample values (m; individual provenance unverified)
      </div>

      {entries.length > 0 ? (
        <>
          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", marginTop: "6px" }}>
            {entries.map((entry, index) => (
              <span
                key={index}
                style={{
                  fontSize: "10px",
                  fontFamily: "monospace",
                  padding: "2px 5px",
                  borderRadius: "4px",
                  background: entry !== null ? "#e0f2fe" : "#f1f5f9",
                  color: entry !== null ? "#0369a1" : "#94a3b8",
                  border: "1px solid #cbd5e1",
                }}
              >
                Registry entry #{index + 1}: {entry !== null ? `${entry} m` : "Unavailable"}
              </span>
            ))}
          </div>
          <p style={{ fontSize: "9px", color: "#64748b", marginTop: "5px", lineHeight: "1.35" }}>
            The source, date, and well or station identity for each individual value have not been established. These are not verified historical CGWB observations or timestamped live readings. The map marker is a FIRKA reference centroid, not an individual sample location.
          </p>
        </>
      ) : (
        <p style={{ fontSize: "9px", color: "#64748b", marginTop: "5px" }}>
          No registry sample values are available for this response.
        </p>
      )}
    </section>
  );
}
