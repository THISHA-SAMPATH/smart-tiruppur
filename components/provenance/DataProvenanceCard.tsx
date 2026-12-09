"use client";

import React from "react";
import { getObjectProvenance } from "@/lib/provenance/service";
import {
  buildCanonicalProvenance,
  fromLegacyDataProvenance,
  isCanonicalProvenance,
} from "@/lib/provenance/adapters";
import type { CanonicalProvenance, DataProvenance } from "@/lib/provenance/types";
import SourceBadge from "./SourceBadge";

interface DataProvenanceCardProps {
  objectId?: string;
  objectType?: string;
  compact?: boolean;
  canonicalProvenance?: CanonicalProvenance | null;
  provenance?: CanonicalProvenance | DataProvenance | null;
}

function resolveCardProvenance(props: DataProvenanceCardProps): CanonicalProvenance {
  if (props.canonicalProvenance) {
    return buildCanonicalProvenance(props.canonicalProvenance);
  }
  if (props.provenance) {
    return isCanonicalProvenance(props.provenance)
      ? buildCanonicalProvenance(props.provenance)
      : fromLegacyDataProvenance(props.provenance);
  }
  if (props.objectId) {
    return fromLegacyDataProvenance(getObjectProvenance(props.objectId, props.objectType ?? "node"));
  }
  return buildCanonicalProvenance({});
}

export default function DataProvenanceCard(props: DataProvenanceCardProps) {
  const canonical = resolveCardProvenance(props);
  const sources = canonical.sources;
  const methodology = canonical.methodology;
  const uncertainty = canonical.uncertainty;

  const validationText =
    methodology?.isValidatedAgainstObservations === true
      ? "Validated against observations"
      : methodology?.isValidatedAgainstObservations === false
        ? "Not validated against observations"
        : "Validation status unavailable";

  return (
    <details className="dt-card-surface" style={{ cursor: "pointer", border: "1px solid var(--hairline)" }}>
      <summary style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", fontWeight: 700, color: "var(--color-indigo)" }}>
        <span>DATA PROVENANCE</span>
        <SourceBadge type={canonical.outputProvenance} />
      </summary>
      <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "8px", fontSize: "11px", color: "var(--color-slate-text)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
          <div style={{ background: "rgba(0,0,0,0.04)", padding: "6px 8px", borderRadius: "4px" }}>
            <div style={{ color: "var(--color-slate-muted)", fontSize: "10px", fontWeight: 700 }}>INPUT BASIS</div>
            <div style={{ fontWeight: 600, fontSize: "10.5px", marginTop: "2px" }}>{canonical.inputProvenance}</div>
          </div>
          <div style={{ background: "rgba(0,0,0,0.04)", padding: "6px 8px", borderRadius: "4px" }}>
            <div style={{ color: "var(--color-slate-muted)", fontSize: "10px", fontWeight: 700 }}>MEASUREMENTS</div>
            <div style={{ fontWeight: 600, fontSize: "10.5px", marginTop: "2px" }}>{canonical.measurementAvailability}</div>
          </div>
        </div>

        <div style={{ background: "rgba(0,0,0,0.04)", padding: "6px 8px", borderRadius: "4px" }}>
          <div style={{ color: "var(--color-slate-muted)", fontSize: "10px", fontWeight: 700 }}>DATA SOURCES</div>
          {sources.length > 0 ? (
            sources.map((src, i) => (
              <div key={`${src.name}-${i}`} style={{ marginTop: "3px" }}>
                <div style={{ fontWeight: 600 }}>{src.name}</div>
                <div style={{ fontSize: "10px", color: "var(--color-slate-muted)" }}>
                  Authority: {src.authority ?? "Unavailable"}
                  {src.datasetStage ? ` · Stage: ${src.datasetStage}` : ""}
                  {typeof src.spatialResolutionMeters === "number" ? ` · Resolution: ${src.spatialResolutionMeters} m` : ""}
                  {` · Observed: ${src.observedAt ?? "Unavailable"}`}
                </div>
              </div>
            ))
          ) : (
            <div style={{ fontWeight: 600, marginTop: "2px", color: "var(--color-slate-muted)" }}>
              Unavailable (no source metadata supplied)
            </div>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
          <div style={{ background: "rgba(0,0,0,0.04)", padding: "6px 8px", borderRadius: "4px" }}>
            <div style={{ color: "var(--color-slate-muted)", fontSize: "10px", fontWeight: 700 }}>METHODOLOGY</div>
            <div style={{ fontWeight: 600, fontSize: "10.5px", marginTop: "2px" }}>
              {methodology ? `${methodology.name}${methodology.version ? ` (${methodology.version})` : ""}` : "Unavailable"}
            </div>
            {methodology && (
              <div style={{ fontSize: "9.5px", color: "var(--color-slate-muted)", marginTop: "2px" }}>
                {validationText}
              </div>
            )}
          </div>
          <div style={{ background: "rgba(0,0,0,0.04)", padding: "6px 8px", borderRadius: "4px" }}>
            <div style={{ color: "var(--color-slate-muted)", fontSize: "10px", fontWeight: 700 }}>CONFIDENCE / UNCERTAINTY</div>
            <div style={{ fontWeight: 600, fontSize: "10.5px", marginTop: "2px" }}>
              {uncertainty.available && uncertainty.confidence !== null
                ? `${Math.round(uncertainty.confidence * 100)}% (${uncertainty.basis})`
                : "Unavailable"}
            </div>
            <div style={{ fontSize: "9.5px", color: "var(--color-slate-muted)", marginTop: "2px" }}>
              Margin: {uncertainty.uncertaintyMargin !== null ? `±${uncertainty.uncertaintyMargin}` : "Unavailable"}
            </div>
          </div>
        </div>

        <div style={{ fontSize: "10px", color: "var(--color-slate-muted)", lineHeight: 1.45 }}>
          {canonical.disclaimer ||
            "Canonical provenance separates output classification, input basis, measurement availability, source metadata, methodology, and uncertainty."}
        </div>
      </div>
    </details>
  );
}
