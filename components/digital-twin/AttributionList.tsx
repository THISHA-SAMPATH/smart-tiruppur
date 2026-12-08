"use client";

import React, { useEffect, useRef, useState } from "react";
import SourceBadge from "@/components/provenance/SourceBadge";
import {
  runGuardedAttributionFetch,
  type AttributionCandidate,
} from "@/lib/digital-twin/request-lifecycle";

export default function AttributionList({
  stationId,
  onSelect,
}: {
  stationId: string;
  onSelect?: (id: string) => void;
}) {
  const [items, setItems] = useState<AttributionCandidate[]>([]);
  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestSeq = ++requestSeqRef.current;

    void runGuardedAttributionFetch({
      stationId,
      requestSeq,
      getLatestSeq: () => requestSeqRef.current,
      signal: controller.signal,
      onCommit: setItems,
    });

    return () => {
      controller.abort();
    };
  }, [stationId]);

  if (!items.length) return null;

  return (
    <details className="dt-card-surface">
      <summary style={{ fontSize: 11, fontWeight: 700 }}>
        INSPECT FIRST <SourceBadge type="SIMULATED" />
      </summary>
      <p style={{ fontSize: 10, color: "var(--color-slate-muted)" }}>
        Modelled inspection priority, not proof of a violation.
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
          {index + 1}. {item.unitName} — score {item.score}, ~{item.travelTimeHours} h
          <br />
          <small>{item.caveat}</small>
        </button>
      ))}
    </details>
  );
}
