"use client";

import React from "react";
import type { CanonicalOutputProvenance } from "@/lib/provenance/types";
import { normalizeOutputProvenance } from "@/lib/provenance/adapters";

export type SourceType = CanonicalOutputProvenance;

interface BadgeMeta {
  label: string;
  description: string;
  background: string;
  color: string;
}

const BADGE_META: Record<CanonicalOutputProvenance, BadgeMeta> = {
  MEASURED: {
    label: "MEASURED",
    description: "Direct observed field or telemetry measurements",
    background: "var(--teal-soft, #ccfbf1)",
    color: "var(--teal, #0f766e)",
  },
  MODELLED: {
    label: "MODELLED",
    description: "Computational or multi-criteria model output",
    background: "var(--indigo-soft, #e0e7ff)",
    color: "var(--indigo, #4338ca)",
  },
  SIMULATED: {
    label: "SIMULATED",
    description: "Synthetic scenario or demonstration placeholder",
    background: "var(--turmeric-soft, #fef3c7)",
    color: "var(--turmeric, #b45309)",
  },
  ESTIMATED: {
    label: "ESTIMATED",
    description: "Parameter or heuristic approximation",
    background: "#ffedd5",
    color: "#9a3412",
  },
  DERIVED: {
    label: "DERIVED",
    description: "Deterministic aggregation or transform over persisted records",
    background: "#f3e8ff",
    color: "#6b21a8",
  },
  OPEN_DATA: {
    label: "OPEN DATA",
    description: "Open map geometry or public reference metadata",
    background: "#e0f2fe",
    color: "#0369a1",
  },
  HISTORICAL: {
    label: "HISTORICAL",
    description: "Archival baseline assessment record",
    background: "#f1f5f9",
    color: "var(--ink-soft, #475569)",
  },
  UNAVAILABLE: {
    label: "UNAVAILABLE",
    description: "Required measurement or evidence unavailable",
    background: "#fee2e2",
    color: "#991b1b",
  },
};

export default function SourceBadge({ type }: { type: SourceType }) {
  const resolved = normalizeOutputProvenance(type);
  const meta = BADGE_META[resolved];
  return (
    <span
      data-provenance={resolved}
      title={meta.description}
      aria-label={`Provenance: ${meta.label} — ${meta.description}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        color: meta.color,
        background: meta.background,
        border: "1px solid var(--hairline, #e2e8f0)",
        borderRadius: 999,
        padding: "2px 6px",
        fontSize: 9,
        fontWeight: 800,
        letterSpacing: ".04em",
        whiteSpace: "nowrap",
      }}
    >
      <i
        aria-hidden="true"
        style={{
          width: 5,
          height: 5,
          borderRadius: "50%",
          background: "currentColor",
        }}
      />
      {meta.label}
    </span>
  );
}
