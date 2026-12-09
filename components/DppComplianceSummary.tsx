import type { DppResponse } from "@/lib/types";
import type { CSSProperties } from "react";

export default function DppComplianceSummary({
  dpp,
  stale = false,
  style,
}: {
  dpp: DppResponse;
  stale?: boolean;
  style?: CSSProperties;
}) {
  const summary = stale || dpp.is_fallback
    ? "Compliance status unavailable in this offline preview."
    : dpp.compliance_summary || "No compliance summary available.";

  return (
    <p style={{ margin: "0 0 10px 0", fontSize: "14.5px", color: "var(--ink)", lineHeight: 1.5, ...style }}>
      {summary}
    </p>
  );
}
