export function simulatedEnforcementAction(issued: boolean): {
  buttonLabel: string;
  logMessage: string;
} {
  return {
    buttonLabel: issued
      ? "Simulated enforcement action recorded"
      : "Run simulated Section 33A action",
    logMessage:
      "Simulated Section 33A enforcement action recorded locally; no notice was sent to TNPCB or TANGEDCO.",
  };
}
