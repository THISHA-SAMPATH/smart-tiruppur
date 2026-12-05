import { ActionRecommendation, PriorityFactors } from "./types";

/**
 * Calculates the Action Priority Score (0 - 100) using multi-criteria weighted factors.
 */
export function calculatePriorityScore(factors: PriorityFactors): number {
  const score =
    0.30 * factors.riskSeverity +
    0.20 * factors.exposure +
    0.20 * factors.urgency +
    0.15 * factors.modelConfidence +
    0.15 * factors.populationImpact;

  return Math.min(100, Math.max(0, Math.round(score)));
}

/**
 * Simulated non-production offline action items for local development when no database
 * is configured. Production environments must never seed or serve simulated items.
 */
export function getInitialRecommendations(): ActionRecommendation[] {
  if (process.env.NODE_ENV === "production") {
    return [];
  }

  const now = new Date().toISOString();
  return [
    {
      id: "sim_act_001",
      sourceIncidentId: "kasipalayam_drain_183",
      title: "Inspect Drain Segment D-183 (Simulated Preview)",
      recommendedAction:
        "Despatch municipal engineering crew to clear culvert choke points and verify stormwater flow along Segment D-183.",
      responsibleDepartment: "Municipal Engineering",
      urgency: "Within 24 hours",
      riskScore: 0.82,
      priorityFactors: {
        riskSeverity: 88,
        exposure: 92,
        urgency: 95,
        modelConfidence: 90,
        populationImpact: 94,
      },
      priorityScore: 92,
      reason:
        "High monsoon rainfall + low urban elevation + repeated nearby citizen complaints + drainage blockage indicators",
      status: "OPEN",
      version: 1,
      provenance: "DEMO_SEED",
      timestamp: now,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      evidenceReferences: [
        "Simulated Telemetry Station 002 (Local Dev Preview)",
      ],
      verificationStatus: "Simulated Non-Production Preview (Unverified)",
      assignedTo: null,
      assignedToUserId: null,
      assignedToLabel: null,
      actionNotes: null,
    },
    {
      id: "sim_act_002",
      sourceIncidentId: "firka_south_gw_draft",
      title: "Conduct Borewell Abstraction Audit in Tiruppur South (Simulated Preview)",
      recommendedAction:
        "Mandate commercial groundwater extraction audit and inspect artificial recharge injection wells in Tiruppur South FIRKA.",
      responsibleDepartment: "Central Ground Water Board (CGWB)",
      urgency: "Within 72 hours",
      riskScore: 0.76,
      priorityFactors: {
        riskSeverity: 82,
        exposure: 75,
        urgency: 70,
        modelConfidence: 94,
        populationImpact: 88,
      },
      priorityScore: 81,
      reason:
        "CGWB Stage of Extraction exceeds 112% (Over-Exploited) + piezometer drawdown trend",
      status: "IN_PROGRESS",
      version: 1,
      provenance: "DEMO_SEED",
      timestamp: now,
      createdAt: now,
      updatedAt: now,
      resolvedAt: null,
      assignedTo: "CGWB Hydrogeology Field Team",
      assignedToUserId: null,
      assignedToLabel: "CGWB Hydrogeology Field Team",
      actionNotes: "Offline development preview entry.",
      evidenceReferences: [
        "Simulated Groundwater Draft Preview (Local Dev Only)",
      ],
      verificationStatus: "Simulated Non-Production Preview (Unverified)",
    },
  ];
}
