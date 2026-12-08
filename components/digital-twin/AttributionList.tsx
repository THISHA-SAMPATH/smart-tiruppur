"use client";

import React, { useEffect, useRef, useState } from "react";
import SourceBadge from "@/components/provenance/SourceBadge";
import { normalizeOutputProvenance } from "@/lib/provenance/adapters";
import {
  runGuardedAttributionFetch,
  type AttributionCandidate,
} from "@/lib/digital-twin/request-lifecycle";

export default function AttributionList({
  stationId,
  allowSyntheticInputs = false,
  onSelect,
}: {
  stationId: string;
  allowSyntheticInputs?: boolean;
  onSelect?: (id: string) => void;
}) {
  const [items, setItems] = useState<AttributionCandidate[]>([]);
  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestSeq = ++requestSeqRef.current;

    void runGuardedAttributionFetch({
      stationId,
      allowSyntheticInputs,
      requestSeq,
      getLatestSeq: () => requestSeqRef.current,
      signal: controller.signal,
      onCommit: setItems,
    });

    return () => {
      controller.abort();
    };
  }, [stationId, allowSyntheticInputs]);

  if (!items.length) {
    return (
      <details className="dt-card-surface">
        <summary style={{ fontSize: 11, fontWeight: 700 }}>
          INSPECTION PRIORITY <SourceBadge type="UNAVAILABLE" />
        </summary>
        <p style={{ fontSize: 10, color: "var(--color-slate-muted)", marginBottom: 0 }}>
          UNAVAILABLE — observed monitoring station telemetry is unavailable; proximity/load ranking is withheld unless demonstration mode is enabled.
        </p>
      </details>
    );
  }

  const firstProvenance = normalizeOutputProvenance(items[0]?.provenance);

  return (
    <details className="dt-card-surface">
      <summary style={{ fontSize: 11, fontWeight: 700 }}>
        INSPECT FIRST <SourceBadge type={firstProvenance} />
      </summary>
      <p style={{ fontSize: 10, color: "var(--color-slate-muted)" }}>
        {firstProvenance} heuristic inspection-priority ranking (river-snap distance &amp; load proxy; confidence unavailable, not verified causal attribution).
      </p>
      {items.slice(0, 3).map((item, index) => (
        <button
          type="button"
          key={item.unitId}
          onClick={() => onSelect?.(item.unitId)}
          style={{
            display: "block",
            width: "100%",
            textAlign: "left",
            background: "transparent",
            border: "none",
            color: "inherit",
            padding: "5px 0",
            cursor: "pointer",
          }}
        >
          {index + 1}. {item.unitName} — rank score {item.score}, ~{item.travelTimeHours} h
          {item.observedAt ? ` · obs ${item.observedAt}` : " · timestamp unavailable"}
          <br />
          <small>{item.caveat}</small>
        </button>
      ))}
    </details>
  );
}
