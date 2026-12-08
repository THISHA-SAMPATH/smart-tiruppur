import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import type { SpatialRiskUnit } from "../lib/steri/types";

let runFloodAnalysisPipeline: typeof import("../lib/flood/engine").runFloodAnalysisPipeline;
let calculateSteri: typeof import("../lib/steri/calculator").calculateSteri;
let evaluateSteriModels: typeof import("../lib/steri/calculator").evaluateSteriModels;
let calculateDynamicSectorInputs: typeof import("../lib/steri/dynamic").calculateDynamicSectorInputs;
let evaluateUpstreamInspectionPriority: typeof import("../lib/attribution/engine").evaluateUpstreamInspectionPriority;
let buildRiverGraph: typeof import("../lib/attribution/engine").buildRiverGraph;
let generateSteriExplanation: typeof import("../lib/xai/engine").generateSteriExplanation;
let generateAttributionExplanation: typeof import("../lib/xai/engine").generateAttributionExplanation;
let generateWaterQualityExplanation: typeof import("../lib/xai/engine").generateWaterQualityExplanation;

before(async () => {
  const buildRoot = path.resolve(__dirname, "..");
  const projectRoot = process.cwd();
  const moduleInternals = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: NodeModule | undefined,
      isMain: boolean,
      options?: unknown,
    ) => string;
  };
  const origResolve = moduleInternals._resolveFilename;
  moduleInternals._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      const mapped = path.join(buildRoot, request.slice(2));
      return origResolve.call(this, mapped, parent, isMain, options);
    }
    if (request.startsWith(projectRoot) && !request.includes("node_modules")) {
      const rel = path.relative(projectRoot, request);
      return origResolve.call(this, path.join(buildRoot, rel), parent, isMain, options);
    }
    return origResolve.call(this, request, parent, isMain, options);
  };

  ({ runFloodAnalysisPipeline } = await import("../lib/flood/engine"));
  ({ calculateSteri, evaluateSteriModels } = await import("../lib/steri/calculator"));
  ({ calculateDynamicSectorInputs } = await import("../lib/steri/dynamic"));
  ({ evaluateUpstreamInspectionPriority, buildRiverGraph } = await import("../lib/attribution/engine"));
  ({ generateSteriExplanation, generateAttributionExplanation, generateWaterQualityExplanation } = await import(
    "../lib/xai/engine"
  ));
});

test("1. Flood pipeline exposes canonical provenance and avoids static complaint fabrication", () => {
  const defaultFlood = runFloodAnalysisPipeline("HEAVY_RAIN");
  assert.equal(defaultFlood.canonicalProvenance.outputProvenance, "MODELLED");
  assert.equal(defaultFlood.canonicalProvenance.inputProvenance, "STATIC_ESTIMATED_PARAMS");
  assert.equal(defaultFlood.canonicalProvenance.measurementAvailability, "UNAVAILABLE");
  assert.equal(defaultFlood.canonicalProvenance.methodology?.isValidatedAgainstObservations, false);
  assert.equal(defaultFlood.canonicalProvenance.uncertainty.available, false);
  assert.equal(defaultFlood.canonicalProvenance.uncertainty.confidence, null);
  assert.equal(defaultFlood.canonicalProvenance.timestamp, null);

  for (const zone of defaultFlood.affectedZones) {
    assert.equal(zone.nearbyCitizenComplaintsCount, null);
    assert.equal(zone.observedComplaintsProvenance, "UNAVAILABLE");
  }

  // Preserves existing score calculations
  const kasipalayam = defaultFlood.affectedZones.find((z) => z.zoneId === "kasipalayam")!;
  assert.equal(kasipalayam.floodRiskScore, 0.97);
  assert.equal(kasipalayam.accumulationDepthMeters, 1.45);

  // Explicit persisted counts attach cleanly while unqueried zones remain null
  const withQueriedComplaints = runFloodAnalysisPipeline("HEAVY_RAIN", {
    citizenComplaintCountsByZone: { kasipalayam: 4 },
  });
  const kpQueried = withQueriedComplaints.affectedZones.find((z) => z.zoneId === "kasipalayam")!;
  const mgQueried = withQueriedComplaints.affectedZones.find((z) => z.zoneId === "mangalam")!;
  assert.equal(kpQueried.nearbyCitizenComplaintsCount, 4);
  assert.equal(kpQueried.observedComplaintsProvenance, "DERIVED");
  assert.equal(mgQueried.nearbyCitizenComplaintsCount, null);
  assert.equal(mgQueried.observedComplaintsProvenance, "UNAVAILABLE");

  // Survives JSON serialization cleanly
  const roundTripped = JSON.parse(JSON.stringify(defaultFlood));
  assert.equal(roundTripped.canonicalProvenance.outputProvenance, "MODELLED");
  assert.equal(roundTripped.canonicalProvenance.uncertainty.confidence, null);
});

test("2. STERI canonical provenance distinguishes observed, persisted, synthetic, and unavailable inputs without zero coercion", () => {
  // Baseline fails closed
  const baseline = calculateSteri();
  assert.equal(baseline.canonicalProvenance?.outputProvenance, "UNAVAILABLE");
  assert.equal(baseline.canonicalProvenance?.inputProvenance, "UNAVAILABLE");
  assert.equal(baseline.canonicalProvenance?.measurementAvailability, "UNAVAILABLE");
  assert.equal(baseline.canonicalProvenance?.uncertainty.confidence, null);
  assert.equal(baseline.units[0].canonicalProvenance?.outputProvenance, "UNAVAILABLE");

  // Synthetic opt-in + persisted complaints keep distinct component & overview provenance
  const persistedComplaints = [{ latitude: 11.119, longitude: 77.395 }];
  const withObservedAndPersisted = calculateSteri(undefined, undefined, persistedComplaints, {
    allowSyntheticInputs: true,
    observedSensors: [
      {
        sensor_id: "obs_1",
        name: "Observed Station 1",
        lat: 11.119,
        lon: 77.395,
        ph: 7.1,
        ec: 2100,
        turbidity: 22,
        flow: 110,
      },
    ],
  });
  const firstUnit = withObservedAndPersisted.units[0];
  assert.equal(firstUnit.componentProvenance.waterQuality.sourceType, "MEASURED");
  assert.equal(firstUnit.componentProvenance.waterQuality.inputProvenance, "VERIFIED_OBSERVATIONS");
  assert.equal(firstUnit.componentProvenance.waterQuality.measurementAvailability, "AVAILABLE");
  assert.equal(firstUnit.componentProvenance.complaintIntensity.sourceType, "DERIVED");
  assert.equal(firstUnit.componentProvenance.complaintIntensity.inputProvenance, "PERSISTED_REPORTS");
  assert.equal(firstUnit.componentProvenance.pollution.inputProvenance, "SYNTHETIC_DEMO");
  assert.equal(firstUnit.canonicalProvenance?.inputProvenance, "MIXED");
  assert.equal(firstUnit.canonicalProvenance?.uncertainty.confidence, null);

  // Unmatched sector must return flood: null instead of coercing missing floodZone to 0
  const unmatchedDynamic = calculateDynamicSectorInputs(
    {
      id: "unmatched_test_sector",
      name: "Unmatched Sector",
      type: "sub_basin",
      lat: 11.11,
      lon: 77.34,
      areaKm2: 10,
      groundwaterStagePct: 85,
      elevationMetersASL: 300,
    },
    undefined,
    persistedComplaints,
    {},
  );
  assert.equal(unmatchedDynamic.componentScores.flood, null);
  assert.equal(unmatchedDynamic.componentProvenance.flood.sourceType, "UNAVAILABLE");
  assert.equal(unmatchedDynamic.componentProvenance.flood.inputProvenance, "UNAVAILABLE");

  // Comparison API output preserves canonicalProvenance after serialization
  const comparison = JSON.parse(
    JSON.stringify(evaluateSteriModels(undefined, undefined, undefined, { allowSyntheticInputs: true, allowDemoComplaints: true })),
  );
  assert.equal(comparison.steriWeighted.canonicalProvenance.outputProvenance, "MODELLED");
  assert.equal(comparison.steriWeighted.canonicalProvenance.inputProvenance, "SYNTHETIC_DEMO");
  assert.equal(comparison.maxRiskConservative.canonicalProvenance.outputProvenance, "MODELLED");
});

test("3. XAI preserves DERIVED/ESTIMATED/MEASURED, fails closed on unknown provenance, and avoids zero coercion or fake confidence", () => {
  // Unknown water-quality provenance fails closed to UNAVAILABLE instead of coercing to SIMULATED/HISTORICAL
  const unknownProvWq = generateWaterQualityExplanation("Test Station", 2400, 7.1, 30, {
    provenance: "UNKNOWN_TAG",
    confidence: 0.91,
  });
  assert.equal(unknownProvWq.provenance, "UNAVAILABLE");
  assert.equal(unknownProvWq.explanationType, "UNAVAILABLE");
  assert.equal(unknownProvWq.overallScore, null);
  assert.equal(unknownProvWq.confidence, null);
  assert.equal(unknownProvWq.canonicalProvenance.outputProvenance, "UNAVAILABLE");

  // Unsupported synthetic confidence is rejected to null
  const simWq = generateWaterQualityExplanation("Sim Station", 2400, 7.1, 30, {
    provenance: "SIMULATED",
    confidence: 0.88,
  });
  assert.equal(simWq.provenance, "SIMULATED");
  assert.equal(simWq.confidence, null);
  assert.equal(simWq.canonicalProvenance.uncertainty.available, false);
  assert.equal(simWq.canonicalProvenance.uncertainty.confidence, null);

  const simAttr = generateAttributionExplanation({
    unitId: "sim_unit_007",
    unitName: "Unit 7",
    score: 0.72,
    breakdown: { distance: 0.8, load: 0.6 },
    confidence: 0.75,
    provenance: "SIMULATED",
  });
  assert.equal(simAttr.confidence, null);
  assert.equal(simAttr.canonicalProvenance.outputProvenance, "SIMULATED");
  assert.equal(simAttr.canonicalProvenance.uncertainty.available, false);

  // STERI XAI preserves DERIVED complaint provenance and avoids null -> 0 display coercion
  const simSteri = calculateSteri(
    undefined,
    undefined,
    [{ latitude: 11.142, longitude: 77.331 }],
    { allowSyntheticInputs: true },
  );
  const modifiedUnit: SpatialRiskUnit = {
    ...simSteri.units[0],
    metrics: {
      ...simSteri.units[0].metrics,
      industrialUnits: null,
      recentComplaints: null,
    },
  };
  const xaiOut = generateSteriExplanation(modifiedUnit);
  const complaintContrib = xaiOut.contributions.find((c) => c.feature === "Citizen Complaint Intensity");
  const industrialContrib = xaiOut.contributions.find((c) => c.feature === "Industrial Pressure");
  assert.equal(complaintContrib?.sourceProvenance, "DERIVED");
  assert.match(String(complaintContrib?.value), /unavailable/i);
  assert.match(String(industrialContrib?.value), /unavailable/i);
  assert.equal(/\b0 Cluster Units\b/.test(String(industrialContrib?.value)), false);
  assert.equal(/\b0 Reports\b/.test(String(complaintContrib?.value)), false);
  assert.equal(xaiOut.canonicalProvenance.outputProvenance, "MODELLED");
});

test("4. Attribution keeps OPEN_DATA/REAL metadata separate from measurements and preserves OSM licensing metadata", () => {
  const riverGraph = buildRiverGraph({
    features: [
      {
        properties: { id: "noyyal_1" },
        geometry: {
          type: "LineString",
          coordinates: [
            [77.32, 11.11],
            [77.35, 11.12],
          ],
        },
      },
    ],
  });

  // OPEN_DATA / REAL station flags without measurementsAvailable: true fail closed to UNAVAILABLE
  for (const legacySourceFlag of ["OPEN_DATA", "REAL"]) {
    const evalMetadataOnly = evaluateUpstreamInspectionPriority(riverGraph, "tnpcb_noyyal_002", null, 0.25, {
      station: {
        sensor_id: "tnpcb_noyyal_002",
        name: "Kasipalayam Bridge",
        lat: 11.119,
        lon: 77.395,
        measurementsAvailable: false,
        sourceType: legacySourceFlag,
        authority: "TNPCB",
        license: "Public agency metadata",
      },
    });
    assert.equal(evalMetadataOnly.status, "UNAVAILABLE");
    assert.equal(evalMetadataOnly.provenance, "UNAVAILABLE");
    assert.deepEqual(evalMetadataOnly.candidates, []);
    assert.equal(evalMetadataOnly.canonicalProvenance.outputProvenance, "UNAVAILABLE");
    assert.equal(evalMetadataOnly.canonicalProvenance.measurementAvailability, "METADATA_ONLY");
    assert.equal(evalMetadataOnly.canonicalProvenance.uncertainty.confidence, null);
    // Preserves source attribution and licensing (ODbL / TNPCB)
    assert.ok(
      evalMetadataOnly.sourceAttribution.some((s) => /ODbL/i.test(s.license || "")),
      "Expected OpenStreetMap ODbL licensing metadata",
    );
    assert.ok(
      evalMetadataOnly.sourceAttribution.some((s) => s.authority === "TNPCB" && s.hasTelemetryReadings === false),
    );
  }

  // Serialized synthetic evaluation preserves canonicalProvenance and null confidence
  const simSerialized = JSON.parse(
    JSON.stringify(
      evaluateUpstreamInspectionPriority(riverGraph, "sensor_002", null, 0.25, {
        allowSyntheticInputs: true,
      }),
    ),
  );
  assert.equal(simSerialized.canonicalProvenance.outputProvenance, "SIMULATED");
  assert.equal(simSerialized.canonicalProvenance.inputProvenance, "SYNTHETIC_DEMO");
  assert.equal(simSerialized.canonicalProvenance.measurementAvailability, "UNAVAILABLE");
  assert.equal(simSerialized.canonicalProvenance.uncertainty.confidence, null);
});

