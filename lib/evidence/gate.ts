import { Alert } from "./types";

export function alertDisposition(
  alert: Pick<Alert, "grade" | "confidence">,
  threshold = 0.8,
) {
  if (alert.grade === "UNAVAILABLE") {
    return "Insufficient Evidence (Unavailable)";
  }
  if (
    alert.grade === "A_MEASURED" &&
    typeof alert.confidence === "number" &&
    Number.isFinite(alert.confidence) &&
    alert.confidence >= threshold
  ) {
    return "Enforcement-grade";
  }
  if (alert.grade === "E_SIMULATED") {
    return "Demo/Scenario only";
  }
  return "Advisory";
}
