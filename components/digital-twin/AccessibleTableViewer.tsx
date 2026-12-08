"use client";

import React, { useState } from "react";

interface UnitTableItem {
  id: string;
  name: string;
  type: string;
  status: string;
  reuse: number;
  flow: number;
}

const TABLE_UNITS: UnitTableItem[] = [
  { id: "sim_unit_001", name: "Arulpuram CETP Dyeing Unit 001 (Demo)", type: "Dyeing & Bleaching", status: "COMPLIANT", reuse: 92, flow: 145 },
  { id: "sim_unit_002", name: "Veerapandi Dyeing Unit 002 (Demo)", type: "Textile Processing", status: "COMPLIANT", reuse: 89, flow: 110 },
  { id: "sim_unit_003", name: "Mangalam Road Unit 003 (Demo)", type: "ZLD Dyeing Unit", status: "WARNING", reuse: 84, flow: 160 },
  { id: "sim_unit_004", name: "Kasipalayam Dyeing Unit 004 (Demo)", type: "Garment Washing", status: "COMPLIANT", reuse: 94, flow: 98 },
  { id: "sim_unit_005", name: "Rayapuram Processing Unit 005 (Demo)", type: "Yarn Dyeing", status: "COMPLIANT", reuse: 91, flow: 125 },
  { id: "sim_unit_006", name: "Tiruppur North CETP Unit 006 (Demo)", type: "CETP Member Facility", status: "COMPLIANT", reuse: 95, flow: 210 },
  { id: "sim_unit_007", name: "Angeripalayam Processing 007 (Demo)", type: "Fabric Processing", status: "INVESTIGATE", reuse: 76, flow: 185 },
  { id: "sim_unit_008", name: "Murugampalayam Dyeing 008 (Demo)", type: "Textile Finishing", status: "COMPLIANT", reuse: 88, flow: 105 },
  { id: "sim_unit_009", name: "Nallur Industrial Cluster 009 (Demo)", type: "Dyeing Unit", status: "COMPLIANT", reuse: 90, flow: 130 },
  { id: "sim_unit_010", name: "Palayakkarai Hub Unit 010 (Demo)", type: "Textile Processing", status: "WARNING", reuse: 81, flow: 140 },
  { id: "sim_unit_011", name: "Uthukuli Road Unit 011 (Demo)", type: "Bleaching & Dyeing", status: "COMPLIANT", reuse: 93, flow: 115 },
  { id: "sim_unit_012", name: "Vijayapuram Processing 012 (Demo)", type: "ZLD Facility", status: "COMPLIANT", reuse: 96, flow: 175 },
];

export default function AccessibleTableViewer() {
  const [filter, setFilter] = useState("ALL");

  const filtered = filter === "ALL" ? TABLE_UNITS : TABLE_UNITS.filter((u) => u.status === filter);

  return (
    <div style={{ width: "100%", height: "100%", minHeight: 0, flex: 1, background: "var(--paper)", color: "var(--ink)", padding: "16px", overflowY: "auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "16px" }}>
        <div>
          <h2 style={{ fontSize: "18px", fontWeight: 700, color: "var(--ink)", margin: 0 }}>
            ACCESSIBLE DATA TABLE VIEW
          </h2>
          <p style={{ fontSize: "12.5px", color: "var(--ink-soft)", margin: "4px 0 0" }}>
            Structured, high-contrast HTML data grid for screen readers & civic accessibility.
          </p>
        </div>

        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {["ALL", "COMPLIANT", "WARNING", "INVESTIGATE"].map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              className={`dt-btn ${filter === status ? "active" : ""}`}
              style={{ fontSize: "12px", padding: "6px 12px" }}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      <div
        data-testid="accessible-table-scroll"
        style={{ background: "var(--paper-raised)", border: "1px solid var(--hairline)", borderRadius: "var(--radius-md)", overflowX: "auto", overflowY: "hidden", WebkitOverflowScrolling: "touch", boxShadow: "var(--shadow-sm)" }}
      >
        <table style={{ width: "100%", minWidth: "680px", borderCollapse: "collapse", fontSize: "13px" }}>
          <thead>
            <tr style={{ background: "var(--paper)", borderBottom: "1px solid var(--hairline)" }}>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>Facility ID & Name</th>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>Facility Category</th>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>ZLD Status</th>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>Water Reuse %</th>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>Flow Rate (L/s)</th>
              <th style={{ padding: "12px 16px", textTransform: "uppercase", fontSize: "11px", color: "var(--ink-soft)" }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((unit) => (
              <tr key={unit.id} data-unit-id={unit.id} tabIndex={0} style={{ borderBottom: "1px solid var(--hairline)" }}>
                <td style={{ padding: "12px 16px", fontWeight: 600 }}>{unit.name} ({unit.id})</td>
                <td style={{ padding: "12px 16px", color: "var(--ink-soft)" }}>{unit.type}</td>
                <td style={{ padding: "12px 16px" }}>
                  <span
                    style={{
                      fontWeight: 700,
                      color: unit.status === "INVESTIGATE" ? "var(--risk-5)" : unit.status === "WARNING" ? "var(--risk-3)" : "var(--teal)",
                    }}
                  >
                    {unit.status === "INVESTIGATE" ? "! INVESTIGATE" : unit.status === "WARNING" ? "▲ WARNING" : "● COMPLIANT"}
                  </span>
                </td>
                <td style={{ padding: "12px 16px", color: "var(--teal)", fontWeight: 700, fontFamily: "JetBrains Mono, monospace" }}>{unit.reuse}%</td>
                <td style={{ padding: "12px 16px", fontFamily: "JetBrains Mono, monospace" }}>{unit.flow} L/s</td>
                <td style={{ padding: "12px 16px" }}>
                  <span
                    style={{
                      background: "#fffbeb",
                      color: "#92400e",
                      border: "1px solid #fde68a",
                      padding: "4px 10px",
                      borderRadius: "var(--radius-sm)",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    Simulated Demo (No Ledger)
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
