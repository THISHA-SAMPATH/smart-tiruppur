import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CANONICAL_OUTPUT_PROVENANCE_VALUES,
  adaptUncertainty,
  buildCanonicalProvenance,
  fromLegacyDataProvenance,
  isCanonicalProvenance,
  normalizeInputProvenance,
  normalizeMeasurementAvailability,
  normalizeOutputProvenance,
} from "../lib/provenance/adapters";
import type { CanonicalOutputProvenance, DataProvenance } from "../lib/provenance/types";

let SourceBadge: typeof import("../components/provenance/SourceBadge").default;
let DataProvenanceCard: typeof import("../components/provenance/DataProvenanceCard").default;
let getObjectProvenance: typeof import("../lib/provenance/service").getObjectProvenance;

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

  ({ default: SourceBadge } = await import("../components/provenance/SourceBadge"));
  ({ default: DataProvenanceCard } = await import("../components/provenance/DataProvenanceCard"));
  ({ getObjectProvenance } = await import("../lib/provenance/service"));
});

test("1. SourceBadge renders every canonical output classification distinctly and never falls back to HISTORICAL", () => {
  const renderedLabels = new Map<CanonicalOutputProvenance, string>();

  for (const classification of CANONICAL_OUTPUT_PROVENANCE_VALUES) {
    const html = renderToStaticMarkup(React.createElement(SourceBadge, { type: classification }));
    assert.match(html, new RegExp(`data-provenance="${classification}"`));
    const labelMatch = html.match(/<\/i>([^<]+)<\/span>/);
    assert.ok(labelMatch, `Expected visible label text for ${classification}`);
    renderedLabels.set(classification, labelMatch[1].trim());
  }

  // Distinct labels across all 8 canonical classifications
  assert.equal(new Set(renderedLabels.values()).size, CANONICAL_OUTPUT_PROVENANCE_VALUES.length);
  assert.equal(renderedLabels.get("OPEN_DATA"), "OPEN DATA");
  assert.equal(renderedLabels.get("ESTIMATED"), "ESTIMATED");
  assert.equal(renderedLabels.get("DERIVED"), "DERIVED");
  assert.equal(renderedLabels.get("UNAVAILABLE"), "UNAVAILABLE");
  assert.notEqual(renderedLabels.get("UNAVAILABLE"), "HISTORICAL");
  assert.notEqual(renderedLabels.get("OPEN_DATA"), "HISTORICAL");

  // Unknown runtime value fails closed to UNAVAILABLE, never HISTORICAL
  const badHtml = renderToStaticMarkup(
    React.createElement(SourceBadge, { type: "UNKNOWN_VALUE" as CanonicalOutputProvenance }),
  );
  assert.match(badHtml, /data-provenance="UNAVAILABLE"/);
  assert.match(badHtml, />UNAVAILABLE</);
  assert.equal(badHtml.includes("HISTORICAL"), false);
});

test("2. Adapters preserve valid provenance and never conflate OPEN_DATA/REAL -> MEASURED, MODELLED <-> SIMULATED, or unknown -> HISTORICAL", () => {
  for (const val of CANONICAL_OUTPUT_PROVENANCE_VALUES) {
    assert.equal(normalizeOutputProvenance(val), val);
  }

  // Do not infer MEASURED from REAL or OPEN_DATA
  assert.equal(normalizeOutputProvenance("OPEN_DATA"), "OPEN_DATA");
  assert.notEqual(normalizeOutputProvenance("OPEN_DATA"), "MEASURED");
  assert.equal(normalizeOutputProvenance("REAL"), "UNAVAILABLE");
  assert.notEqual(normalizeOutputProvenance("REAL"), "MEASURED");

  // Do not conflate MODELLED with SIMULATED
  assert.equal(normalizeOutputProvenance("MODELLED"), "MODELLED");
  assert.equal(normalizeOutputProvenance("SIMULATED"), "SIMULATED");

  // Unknown / missing values fail closed to UNAVAILABLE, never HISTORICAL
  for (const unknownVal of [undefined, null, "", "LIVE", "UNKNOWN", "AVAILABLE", "SOMETHING_ELSE"]) {
    const res = normalizeOutputProvenance(unknownVal);
    assert.equal(res, "UNAVAILABLE");
    assert.notEqual(res, "HISTORICAL");
    assert.equal(normalizeInputProvenance(unknownVal), "UNAVAILABLE");
  }
  assert.equal(normalizeMeasurementAvailability("AVAILABLE"), "AVAILABLE");
  for (const unknownAvail of [undefined, null, "", "LIVE", "UNKNOWN", "REAL", "SOMETHING_ELSE"]) {
    assert.equal(normalizeMeasurementAvailability(unknownAvail), "UNAVAILABLE");
  }
});

test("3. Missing metadata, timestamps, validation status, confidence, and uncertainty remain strictly null", () => {
  const emptyCanonical = buildCanonicalProvenance({});
  assert.equal(emptyCanonical.outputProvenance, "UNAVAILABLE");
  assert.equal(emptyCanonical.inputProvenance, "UNAVAILABLE");
  assert.equal(emptyCanonical.measurementAvailability, "UNAVAILABLE");
  assert.deepEqual(emptyCanonical.sources, []);
  assert.equal(emptyCanonical.methodology, null);
  assert.equal(emptyCanonical.timestamp, null);
  assert.equal(emptyCanonical.disclaimer, null);
  assert.equal(emptyCanonical.uncertainty.available, false);
  assert.equal(emptyCanonical.uncertainty.confidence, null);
  assert.equal(emptyCanonical.uncertainty.uncertaintyMargin, null);
  assert.equal(emptyCanonical.uncertainty.basis, "UNAVAILABLE");

  // Synthetic or unsupported confidence is nulled even if a numeric confidence was supplied
  const syntheticConfidenceRejected = adaptUncertainty({
    confidence: 0.72,
    uncertaintyMargin: 0.1,
    supported: true,
    basis: "UNVALIDATED_SYNTHETIC",
  });
  assert.equal(syntheticConfidenceRejected.available, false);
  assert.equal(syntheticConfidenceRejected.confidence, null);
  assert.equal(syntheticConfidenceRejected.uncertaintyMargin, null);

  const unsupportedConfidenceRejected = adaptUncertainty({
    confidence: 0.85,
    supported: false,
    basis: "EMPIRICAL_HEURISTIC",
  });
  assert.equal(unsupportedConfidenceRejected.available, false);
  assert.equal(unsupportedConfidenceRejected.confidence, null);

  const supportedUncertainty = adaptUncertainty({
    confidence: 0.82,
    uncertaintyMargin: 0.05,
    supported: true,
    basis: "OBSERVED_VARIANCE",
  });
  assert.equal(supportedUncertainty.available, true);
  assert.equal(supportedUncertainty.confidence, 0.82);
  assert.equal(supportedUncertainty.uncertaintyMargin, 0.05);

  // Methodology validation never defaults to true when unspecified
  const unvalidatedModel = buildCanonicalProvenance({
    outputProvenance: "MODELLED",
    inputProvenance: "STATIC_ESTIMATED_PARAMS",
    measurementAvailability: "UNAVAILABLE",
    methodology: { name: "Flood Screening" },
  });
  assert.equal(unvalidatedModel.methodology?.version, null);
  assert.equal(unvalidatedModel.methodology?.isValidatedAgainstObservations, null);
});

test("4. fromLegacyDataProvenance preserves valid fields and fails closed on unknown legacy values", () => {
  const validLegacy: DataProvenance = {
    provenanceId: "prov_1",
    targetObjectId: "way/10",
    targetObjectName: "Noyyal Bridge Road",
    source: "OpenStreetMap TNGIS extract",
    sourceType: "OPEN_DATA",
    timestamp: "",
    spatialLocation: "Tiruppur",
    dataStatus: "OPEN_DATA",
    processingStatus: "SOURCE_METADATA",
  };

  const adapted = fromLegacyDataProvenance(validLegacy);
  assert.equal(adapted.outputProvenance, "OPEN_DATA");
  assert.equal(adapted.inputProvenance, "OPEN_DATA_GEOMETRY");
  assert.equal(adapted.measurementAvailability, "METADATA_ONLY");
  assert.equal(adapted.sources.length, 1);
  assert.equal(adapted.sources[0].name, "OpenStreetMap TNGIS extract");
  assert.equal(adapted.sources[0].authority, null);
  assert.equal(adapted.sources[0].observedAt, null);
  assert.equal(adapted.timestamp, null);
  assert.equal(adapted.uncertainty.confidence, null);

  const badLegacy = fromLegacyDataProvenance({
    sourceType: "UNKNOWN_STATUS" as DataProvenance["sourceType"],
    dataStatus: "UNKNOWN_STATUS" as DataProvenance["dataStatus"],
  });
  assert.equal(badLegacy.outputProvenance, "UNAVAILABLE");
  assert.equal(badLegacy.inputProvenance, "UNAVAILABLE");
  assert.equal(badLegacy.measurementAvailability, "UNAVAILABLE");
  assert.equal(badLegacy.uncertainty.confidence, null);
});

test("5. DataProvenanceCard renders supplied canonicalProvenance without prefix inference and preserves legacy compatibility", () => {
  const explicitCanonical = buildCanonicalProvenance({
    outputProvenance: "ESTIMATED",
    inputProvenance: "STATIC_ESTIMATED_PARAMS",
    measurementAvailability: "METADATA_ONLY",
    sources: [
      {
        name: "Explicit Sector Elevation Constants",
        authority: "Internal Screening Parameters",
        datasetStage: "static_sector_parameters",
        spatialResolutionMeters: null,
        observedAt: null,
        hasTelemetryReadings: false,
      },
    ],
    methodology: {
      name: "Sector Risk Screening",
      version: "v2.0",
      isValidatedAgainstObservations: false,
    },
    uncertainty: { supported: false, basis: "UNAVAILABLE" },
  });

  // Pass a misleading objectId prefix ("sim_unit_001" & "tnpcb_001"): canonicalProvenance MUST win cleanly
  const canonicalHtml = renderToStaticMarkup(
    React.createElement(DataProvenanceCard, {
      objectId: "tnpcb_should_not_override",
      objectType: "sensor",
      canonicalProvenance: explicitCanonical,
    }),
  );
  assert.match(canonicalHtml, /data-provenance="ESTIMATED"/);
  assert.match(canonicalHtml, /STATIC_ESTIMATED_PARAMS/);
  assert.match(canonicalHtml, /METADATA_ONLY/);
  assert.match(canonicalHtml, /Explicit Sector Elevation Constants/);
  assert.match(canonicalHtml, /Not validated against observations/);
  assert.match(canonicalHtml, /Margin: Unavailable/);
  assert.equal(canonicalHtml.includes("TNPCB Monitoring Station"), false);
  assert.equal(canonicalHtml.includes("Tamil Nadu Environment Policy Note"), false);

  // Backward compatibility: legacy DataProvenance object prop works directly
  const legacyObj: DataProvenance = {
    provenanceId: "prov_legacy",
    targetObjectId: "steri_south",
    targetObjectName: "STERI South",
    source: "STERI multi-criteria model",
    sourceType: "MODELLED",
    timestamp: "2026-01-01T00:00:00Z",
    spatialLocation: "Tiruppur",
    dataStatus: "MODELLED",
    processingStatus: "DERIVED_CALCULATION",
    modelVersion: "STERI-v1.4",
  };
  const legacyHtml = renderToStaticMarkup(
    React.createElement(DataProvenanceCard, {
      objectId: "sim_unit_001",
      provenance: legacyObj,
    }),
  );
  assert.match(legacyHtml, /data-provenance="MODELLED"/);
  assert.match(legacyHtml, /STERI multi-criteria model/);
  assert.equal(legacyHtml.includes("Synthetic demonstration object"), false);

  // Backward compatibility: existing { objectId, objectType } callers work identically to InspectorPanel
  const tnpcbLegacyFallbackHtml = renderToStaticMarkup(
    React.createElement(DataProvenanceCard, {
      objectId: "tnpcb_noyyal_002",
      objectType: "sensor",
    }),
  );
  assert.match(tnpcbLegacyFallbackHtml, /data-provenance="OPEN_DATA"/);
  assert.match(tnpcbLegacyFallbackHtml, /TNPCB/);

  // Empty props fail closed cleanly
  const emptyCardHtml = renderToStaticMarkup(React.createElement(DataProvenanceCard, {}));
  assert.match(emptyCardHtml, /data-provenance="UNAVAILABLE"/);
  assert.match(emptyCardHtml, /Unavailable \(no source metadata supplied\)/);

  // Service helper still attaches canonical metadata without changing dataStatus
  const terrainRealProv = getObjectProvenance("terrain_real_11.1085_77.3411", "terrain");
  assert.equal(terrainRealProv.dataStatus, "OPEN_DATA");
  assert.equal(terrainRealProv.canonical?.outputProvenance, "OPEN_DATA");
  assert.equal(terrainRealProv.canonical?.uncertainty.confidence, null);
});

test("6. Generic GIS, terrain fallback, and sensor provenance keep timestamps null and legacy classifications consistent", () => {
  const gis = getObjectProvenance("way/10", "road");
  assert.equal(gis.timestamp, null);
  assert.equal(fromLegacyDataProvenance(gis).timestamp, null);

  const sensor = getObjectProvenance("tnpcb_noyyal_002", "sensor");
  assert.equal(sensor.timestamp, null);
  assert.equal(fromLegacyDataProvenance(sensor).timestamp, null);

  const noData = getObjectProvenance("terrain_nodata_11.1_77.3", "terrain");
  assert.equal(noData.sourceType, "UNAVAILABLE");
  assert.equal(noData.dataStatus, noData.canonical?.outputProvenance);
  assert.equal(fromLegacyDataProvenance(noData).timestamp, null);

  const fallback = getObjectProvenance("terrain_fallback_11.1_77.3", "terrain");
  assert.equal(fallback.sourceType, "SIMULATED");
  assert.equal(fallback.dataStatus, fallback.canonical?.outputProvenance);
  assert.equal(fromLegacyDataProvenance(fallback).timestamp, null);
});

test("7. Canonical timestamps reject malformed dates, preserve valid ISO values, and render invalid observations unavailable", () => {
  const invalid = buildCanonicalProvenance({
    outputProvenance: "MEASURED",
    inputProvenance: "VERIFIED_OBSERVATIONS",
    measurementAvailability: "AVAILABLE",
    timestamp: "not-a-timestamp",
    sources: [{ name: "Verified sensor", observedAt: "2026-02-31T12:00:00Z", hasTelemetryReadings: true }],
  });
  assert.equal(invalid.outputProvenance, "MEASURED");
  assert.equal(invalid.timestamp, null);
  assert.equal(invalid.sources[0].observedAt, null);

  const validTimestamp = "2026-02-28T12:00:00.000Z";
  const valid = buildCanonicalProvenance({
    outputProvenance: "MEASURED",
    inputProvenance: "VERIFIED_OBSERVATIONS",
    measurementAvailability: "AVAILABLE",
    timestamp: validTimestamp,
    sources: [{ name: "Verified sensor", observedAt: validTimestamp, hasTelemetryReadings: true }],
  });
  assert.equal(valid.timestamp, validTimestamp);
  assert.equal(valid.sources[0].observedAt, validTimestamp);
  assert.equal(isCanonicalProvenance(valid), true);
  assert.equal(isCanonicalProvenance({ ...valid, timestamp: "not-a-timestamp" }), false);
  assert.equal(isCanonicalProvenance({ ...valid, timestamp: undefined }), true);

  const invalidHtml = renderToStaticMarkup(
    React.createElement(DataProvenanceCard, {
      canonicalProvenance: {
        ...valid,
        timestamp: "not-a-timestamp",
        sources: [{ ...valid.sources[0], observedAt: "not-a-timestamp" }],
      },
    }),
  );
  assert.match(invalidHtml, /Observed: Unavailable/);
  assert.doesNotMatch(invalidHtml, /Observed: not-a-timestamp/);

  const validHtml = renderToStaticMarkup(
    React.createElement(DataProvenanceCard, { canonicalProvenance: valid }),
  );
  assert.match(validHtml, new RegExp(`Observed: ${validTimestamp.replaceAll(".", "\\.")}`));
  assert.match(validHtml, /data-provenance="MEASURED"/);
});
