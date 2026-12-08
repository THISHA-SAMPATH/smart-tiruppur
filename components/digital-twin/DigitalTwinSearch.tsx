"use client";

import React, { useState } from "react";

interface SearchItem {
  id: string;
  name: string;
  type: "unit" | "sensor" | "groundwater" | "incident";
  lat: number;
  lon: number;
  subtext: string;
}

const SEARCH_DATABASE: SearchItem[] = [
  { id: "sim_unit_007", name: "Angeripalayam Processing 007", type: "unit", lat: 11.1420, lon: 77.3310, subtext: "Simulated Demo Facility · Not Registered" },
  { id: "sim_unit_001", name: "Arulpuram CETP Dyeing Unit 001", type: "unit", lat: 11.0835, lon: 77.3210, subtext: "Simulated Demo Facility · Not Registered" },
  { id: "sim_unit_004", name: "Kasipalayam Dyeing Unit 004", type: "unit", lat: 11.1190, lon: 77.3950, subtext: "Simulated Demo Facility · Not Registered" },
  { id: "tnpcb_noyyal_002", name: "Noyyal River at Kasipalayam Bridge", type: "sensor", lat: 11.11975, lon: 77.39716, subtext: "TNPCB Station Metadata · Measurements Unavailable" },
  { id: "tnpcb_noyyal_001", name: "Noyyal River at Mangalam", type: "sensor", lat: 11.10651, lon: 77.26001, subtext: "TNPCB Station Metadata · Measurements Unavailable" },
  { id: "firka_south", name: "Tiruppur South FIRKA", type: "groundwater", lat: 11.0820, lon: 77.3550, subtext: "Modelled Groundwater Zone · Over-Exploited" },
  { id: "firka_north", name: "Tiruppur North FIRKA", type: "groundwater", lat: 11.1320, lon: 77.3450, subtext: "Modelled Groundwater Zone · Critical" },
  { id: "evt_E1028", name: "Incident E-1028 Attribution (Demo)", type: "incident", lat: 11.1420, lon: 77.3310, subtext: "Simulated Trace Scenario Marker" },
];

interface DigitalTwinSearchProps {
  onSelectResult: (item: SearchItem) => void;
  onLocateMe: () => void;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

function filterSearchItems(rawQuery: string): SearchItem[] {
  const trimmedQuery = rawQuery.trim().toLowerCase();
  if (!trimmedQuery) return [];
  const normalizedQuery = trimmedQuery.replace(/[\s_-]+/g, "");
  return SEARCH_DATABASE.filter((item) => {
    const fields = [item.name, item.id, item.subtext];
    return fields.some((f) => {
      const lower = f.toLowerCase();
      return (
        lower.includes(trimmedQuery) ||
        (normalizedQuery.length > 0 &&
          lower.replace(/[\s_-]+/g, "").includes(normalizedQuery))
      );
    });
  });
}

export default function DigitalTwinSearch({
  onSelectResult,
  onLocateMe,
  isOpen: controlledOpen,
  onOpenChange,
}: DigitalTwinSearchProps) {
  const [query, setQuery] = useState("");
  const [internalOpen, setInternalOpen] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean) => {
    if (!isControlled) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  };

  const filtered = filterSearchItems(query);

  const handleSelect = (item: SearchItem) => {
    onSelectResult(item);
    setQuery("");
    setIsOpen(false);
  };

  return (
    <div className="dt-search-wrap">
      <div style={{ display: "flex", gap: "6px", minWidth: 0 }}>
        <input
          type="text"
          placeholder="Search (Unit 007, Kasipalayam...)"
          aria-label="Search Digital Twin locations"
          value={query}
          onChange={(e) => {
            const nextQuery = e.target.value;
            setQuery(nextQuery);
            setIsOpen(filterSearchItems(nextQuery).length > 0);
          }}
          onFocus={() => {
            if (filtered.length > 0) {
              setIsOpen(true);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            background: "var(--paper-raised)",
            color: "var(--ink)",
            border: "1px solid var(--hairline)",
            padding: "5px 10px",
            borderRadius: "var(--radius-sm)",
            fontSize: "12px",
            outline: "none",
            boxShadow: "var(--shadow-sm)",
          }}
        />

        <button
          type="button"
          onClick={onLocateMe}
          title="Locate nearest sensor & river landmark"
          aria-label="Locate nearest landmark"
          style={{
            background: "var(--paper-raised)",
            color: "var(--teal)",
            border: "1px solid var(--hairline)",
            padding: "5px 10px",
            borderRadius: "var(--radius-sm)",
            fontSize: "12px",
            cursor: "pointer",
            fontWeight: 600,
            whiteSpace: "nowrap",
            boxShadow: "var(--shadow-sm)",
          }}
        >
          📍 Locate
        </button>
      </div>

      {isOpen && filtered.length > 0 && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            background: "#ffffff",
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius-md)",
            boxShadow: "var(--shadow-md)",
            zIndex: 999,
            maxHeight: "220px",
            overflowY: "auto",
          }}
        >
          {filtered.map((item) => (
            <div
              key={item.id}
              onClick={() => handleSelect(item)}
              style={{
                padding: "8px 12px",
                borderBottom: "1px solid var(--hairline)",
                cursor: "pointer",
                transition: "background 0.15s ease",
              }}
              className="dt-search-item"
            >
              <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)" }}>{item.name}</div>
              <div style={{ fontSize: "10.5px", color: "var(--teal)", marginTop: "2px" }}>{item.subtext}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
