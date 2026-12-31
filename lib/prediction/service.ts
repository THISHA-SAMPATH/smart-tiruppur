import {
  IPredictionModelProvider,
  TimeSeriesPrediction,
  PredictionHorizon,
  TargetMetricType,
  PredictionInputs,
  PredictionOptions,
} from "./types";
import { HeuristicTimePointProvider } from "./providers/heuristicProvider";

export class PredictionInputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PredictionInputValidationError";
  }
}

export const PREDICTION_INPUT_RANGES: Record<
  "ph" | "ec" | "turbidity" | "flow" | "rainfallMmDay" | "riverFlowM3s" | "industrialActivityLoadPct" | "groundwaterStagePct" | "historicalRiskScore",
  { min: number; max: number; unit: string }
> = {
  ph: { min: 0, max: 14, unit: "pH" },
  ec: { min: 0, max: 100000, unit: "µS/cm" },
  turbidity: { min: 0, max: 10000, unit: "NTU" },
  flow: { min: 0, max: 10000, unit: "L/s" },
  rainfallMmDay: { min: 0, max: 2000, unit: "mm/day" },
  riverFlowM3s: { min: 0, max: 5000, unit: "m³/s" },
  industrialActivityLoadPct: { min: 0, max: 100, unit: "%" },
  groundwaterStagePct: { min: 0, max: 500, unit: "% draft" },
  historicalRiskScore: { min: 0, max: 1, unit: "index" },
};

/** Explicit demonstration inputs used ONLY when allowSimulation=true. Never substituted silently. */
export const DEMO_SIMULATION_PRESETS: Record<
  TargetMetricType,
  { id: string; name: string; inputs: PredictionInputs }
> = {
  water_quality: {
    id: "sim_wq_kasipalayam",
    name: "Kasipalayam Noyyal Station (Simulation Demo)",
    inputs: { ph: 6.8, ec: 2850, turbidity: 45, flow: 128 },
  },
  pollution: {
    id: "sim_poll_angeripalayam",
    name: "Angeripalayam Fabric Sector (Simulation Demo)",
    inputs: { industrialActivityLoadPct: 92, ec: 3100 },
  },
  flood: {
    id: "sim_flood_kasipalayam",
    name: "Kasipalayam Urban Channel (Simulation Demo)",
    inputs: { rainfallMmDay: 65, riverFlowM3s: 14.2 },
  },
  groundwater: {
    id: "sim_gw_firka_south",
    name: "Tiruppur South FIRKA Aquifer (Simulation Demo)",
    inputs: { groundwaterStagePct: 97.53 },
  },
};

export function validatePredictionInputs(inputs?: Partial<PredictionInputs>): PredictionInputs {
  if (!inputs) return {};
  const validated: PredictionInputs = {
    spatialContextName:
      typeof inputs.spatialContextName === "string" ? inputs.spatialContextName.trim() : undefined,
    historicalSeries: Array.isArray(inputs.historicalSeries)
      ? inputs.historicalSeries
      : undefined,
  };

  const keys = Object.keys(PREDICTION_INPUT_RANGES) as Array<keyof typeof PREDICTION_INPUT_RANGES>;
  for (const key of keys) {
    const val = inputs[key];
    if (val === undefined || val === null) {
      validated[key] = null;
      continue;
    }
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new PredictionInputValidationError(`Prediction input '${key}' must be a finite number.`);
    }
    const { min, max, unit } = PREDICTION_INPUT_RANGES[key];
    if (val < min || val > max) {
      throw new PredictionInputValidationError(
        `Prediction input '${key}' (${val} ${unit}) is outside valid bounds [${min}, ${max}].`,
      );
    }
    validated[key] = val;
  }

  return validated;
}

class PredictionServiceManager {
  private activeProvider: IPredictionModelProvider;

  constructor() {
    this.activeProvider = new HeuristicTimePointProvider();
  }

  public setProvider(provider: IPredictionModelProvider) {
    this.activeProvider = provider;
  }

  public getActiveProviderInfo() {
    return {
      name: this.activeProvider.name,
      version: this.activeProvider.version,
    };
  }

  public async getPrediction(
    targetId: string = "tnpcb_noyyal_002",
    targetType: TargetMetricType = "water_quality",
    inputs?: Partial<PredictionInputs>,
    horizon: PredictionHorizon = "+3h",
    options: PredictionOptions = {},
  ): Promise<TimeSeriesPrediction> {
    const cleanInputs = validatePredictionInputs(inputs);

    // Only supply synthetic preset inputs when caller explicitly enables simulation mode AND omitted the driver inputs
    if (options.allowSimulation === true) {
      const demo = DEMO_SIMULATION_PRESETS[targetType];
      const merged: PredictionInputs = {
        ...demo.inputs,
        ...Object.fromEntries(
          Object.entries(cleanInputs).filter(([, v]) => v !== null && v !== undefined),
        ),
        spatialContextName: cleanInputs.spatialContextName || demo.name,
      };
      return this.activeProvider.predict(targetId, targetType, merged, horizon, {
        ...options,
        allowSimulation: true,
        inputProvenance: "SYNTHETIC_DEMO",
      });
    }

    return this.activeProvider.predict(targetId, targetType, cleanInputs, horizon, {
      ...options,
      allowSimulation: false,
    });
  }

  public async getAllTargetPredictions(
    horizon: PredictionHorizon = "+3h",
    options: PredictionOptions = {},
  ): Promise<TimeSeriesPrediction[]> {
    const targets: Array<{ id: string; name: string; type: TargetMetricType }> = [
      { id: "tnpcb_noyyal_002", name: "Kasipalayam Noyyal Exit Station", type: "water_quality" },
      { id: "angeripalayam_sector", name: "Angeripalayam Fabric Sector", type: "pollution" },
      { id: "kasipalayam_flood", name: "Kasipalayam Urban Flood Channel", type: "flood" },
      { id: "firka_south", name: "Tiruppur South FIRKA Aquifer", type: "groundwater" },
    ];

    return Promise.all(
      targets.map((t) =>
        this.getPrediction(t.id, t.type, { spatialContextName: t.name }, horizon, options),
      ),
    );
  }
}

export const predictionService = new PredictionServiceManager();
