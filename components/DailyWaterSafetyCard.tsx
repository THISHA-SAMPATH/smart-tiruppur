"use client";

import { useState } from "react";

// Invented values that show how the card would look. None of them is a measurement.
const EXAMPLES = [
  { id: "a", name: "Example area A", tds: 210, ph: 7.2, hardness: 120 },
  { id: "b", name: "Example area B", tds: 340, ph: 7.5, hardness: 180 },
  { id: "c", name: "Example area C", tds: 480, ph: 7.8, hardness: 240 },
  { id: "d", name: "Example area D", tds: 620, ph: 8.1, hardness: 310 },
];

export default function DailyWaterSafetyCard() {
  const [selectedId, setSelectedId] = useState("a");
  const current = EXAMPLES.find((area) => area.id === selectedId) ?? EXAMPLES[0];

  // Acceptable limits from the Indian drinking-water standard, IS 10500:2012.
  const readings = [
    { label: "Dissolved solids (TDS)", value: current.tds, unit: "mg/L", limit: "up to 500 mg/L" },
    { label: "pH", value: current.ph, unit: "", limit: "6.5 to 8.5" },
    { label: "Hardness", value: current.hardness, unit: "mg/L", limit: "up to 200 mg/L" },
  ];

  return (
    <section className="card" style={{ marginBottom: "24px" }} aria-labelledby="example-water-title">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "16px",
        }}
      >
        <div>
          <h3 id="example-water-title" style={{ fontSize: "20px", margin: "0 0 4px" }}>
            Example water readings
          </h3>
          <p style={{ margin: 0, fontWeight: 700, color: "#9a3412" }}>
            Example data, not real water readings.
          </p>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            Do not use this card to decide whether water is safe. Ask your local water supplier or a testing laboratory.
          </p>
        </div>

        <select
          aria-label="Choose an example area"
          value={selectedId}
          onChange={(event) => setSelectedId(event.target.value)}
          style={{
            padding: "8px 12px",
            borderRadius: "6px",
            border: "1px solid var(--hairline)",
            background: "var(--paper)",
            color: "inherit",
            fontWeight: 600,
            fontSize: "13px",
          }}
        >
          {EXAMPLES.map((area) => (
            <option key={area.id} value={area.id}>
              {area.name}
            </option>
          ))}
        </select>
      </div>

      <div
        className="grid"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "12px" }}
      >
        {readings.map((reading) => (
          <div
            key={reading.label}
            style={{
              background: "var(--paper)",
              padding: "12px",
              borderRadius: "6px",
              border: "1px solid var(--hairline)",
            }}
          >
            <p className="small muted" style={{ margin: 0 }}>
              {reading.label}
            </p>
            <p style={{ margin: "4px 0 0", fontSize: "20px", fontWeight: 800 }}>
              {reading.value} <span style={{ fontSize: "12px" }}>{reading.unit}</span>
            </p>
            <span className="small muted" style={{ fontSize: "12px" }}>
              Indian standard: {reading.limit}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
