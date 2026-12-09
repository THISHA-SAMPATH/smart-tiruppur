import type { CSSProperties } from "react";

interface UnitComplianceStatusProps {
  status: string | null | undefined;
  loading?: boolean;
  stale?: boolean;
  variant?: "badge" | "rating";
}

export function getComplianceState(status: string | null | undefined) {
  const normalized = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (normalized === "compliant") return "compliant" as const;
  if (normalized === "non-compliant" || normalized === "non_compliant") {
    return "non-compliant" as const;
  }
  return "unavailable" as const;
}

export default function UnitComplianceStatus({
  status,
  loading = false,
  stale = false,
  variant = "badge",
}: UnitComplianceStatusProps) {
  const state = stale ? "unavailable" : getComplianceState(status);
  const label = loading
    ? "Loading status…"
    : state === "unavailable"
      ? "Status unavailable"
      : status!.trim();
  const isCompliant = state === "compliant";
  const isKnown = state !== "unavailable";

  if (variant === "rating") {
    return (
      <strong
        style={{
          fontSize: "16px",
          marginTop: "4px",
          display: "block",
          color: isKnown ? (isCompliant ? "#059669" : "#d97706") : "var(--ink-soft)",
        }}
      >
        {label}
      </strong>
    );
  }

  const style: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    fontSize: "11.5px",
    fontWeight: 700,
    padding: "3px 10px",
    borderRadius: "999px",
    background: !isKnown
      ? "rgba(100, 116, 139, 0.10)"
      : isCompliant
        ? "rgba(16, 185, 129, 0.12)"
        : "rgba(245, 158, 11, 0.12)",
    color: !isKnown ? "#64748b" : isCompliant ? "#059669" : "#d97706",
    border: !isKnown
      ? "1px solid rgba(100, 116, 139, 0.25)"
      : isCompliant
        ? "1px solid rgba(16, 185, 129, 0.3)"
        : "1px solid rgba(245, 158, 11, 0.3)",
  };

  return (
    <span style={style}>
      <span
        aria-hidden="true"
        style={{
          width: "6px",
          height: "6px",
          borderRadius: "50%",
          background: !isKnown ? "#94a3b8" : isCompliant ? "#10b981" : "#f59e0b",
        }}
      />
      {label}
    </span>
  );
}
