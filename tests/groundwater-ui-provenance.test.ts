import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GroundwaterAssessment } from "../lib/types";

let getFallbackGroundwaterAssessment: typeof import("../lib/groundwater/firka-registry").getFallbackGroundwaterAssessment;
let calculateGroundwaterDataCompleteness: typeof import("../lib/groundwater/firka-registry").calculateGroundwaterDataCompleteness;
let validateGroundwaterAssessment: typeof import("../lib/groundwater-proxy").validateGroundwaterAssessment;
let GroundwaterPanel: typeof import("../components/GroundwaterPanel").default;
let GroundwaterRegistrySamples: typeof import("../components/digital-twin/GroundwaterRegistrySamples").default;
let AlertFeed: typeof import("../components/AlertFeed").default;
let adaptHariEvent: typeof import("../lib/adapter").adaptHariEvent;

before(async () => {
  const buildRoot = path.resolve(__dirname, "..");
  const moduleInternals = Module as unknown as {
    _resolveFilename: (
      request: string,
      parent: NodeModule | undefined,
      isMain: boolean,
      options?: unknown,
    ) => string;
  };
  const originalResolve = moduleInternals._resolveFilename;
  moduleInternals._resolveFilename = function (request, parent, isMain, options) {
    if (request.startsWith("@/")) {
      return originalResolve.call(this, path.join(buildRoot, request.slice(2)), parent, isMain, options);
    }
    return originalResolve.call(this, request, parent, isMain, options);
  };

  ({
    getFallbackGroundwaterAssessment,
    calculateGroundwaterDataCompleteness,
  } = await import("../lib/groundwater/firka-registry"));
  ({ validateGroundwaterAssessment } = await import("../lib/groundwater-proxy"));
  GroundwaterPanel = (await import("../components/GroundwaterPanel")).default;
  GroundwaterRegistrySamples = (await import("../components/digital-twin/GroundwaterRegistrySamples")).default;
  AlertFeed = (await import("../components/AlertFeed")).default;
  ({ adaptHariEvent } = await import("../lib/adapter"));
});

function renderPanel(assessment: GroundwaterAssessment | null): string {
  return renderToStaticMarkup(
    React.createElement(GroundwaterPanel, {
      zones: [],
      assessment,
      selectedZoneId: "tiruppur_south",
      multiplier: 1,
      loading: false,
      onZoneChange: () => {},
      onScenarioChange: () => {},
    }),
  );
}

test("terrain prototype renders registry values without fabricated historical CGWB or well identity claims", () => {
  const html = renderToStaticMarkup(
    React.createElement(GroundwaterRegistrySamples, { entries: [14.2, null, 16.0] }),
  );

  assert.match(html, /Registry sample values \(m; individual provenance unverified\)/);
  assert.match(html, /Registry entry #1: 14\.2 m/);
  assert.match(html, /Registry entry #2: Unavailable/);
  assert.match(html, /source, date, and well or station identity[\s\S]*not been established/i);
  assert.match(html, /not verified historical CGWB observations or timestamped live readings/i);
  assert.equal(/Historical Water-Level Index Sample Observations|Well #\d+|Network Wells in Firka/.test(html), false);

  const prototypeSource = fs.readFileSync(
    path.resolve(process.cwd(), "app/terrain-map-prototype/page.tsx"),
    "utf8",
  );
  assert.match(prototypeSource, /<GroundwaterRegistrySamples entries=\{observations\} \/>/);
  assert.equal(/Historical Water-Level Index Sample Observations|Well #\{idx \+ 1\}|Piezometer values represent historical CGWB/i.test(prototypeSource), false);
});

test("Groundwater fallback reports completeness separately from confidence and labels registry entries honestly", () => {
  assert.equal(calculateGroundwaterDataCompleteness(3, 4), 0.75);
  assert.equal(calculateGroundwaterDataCompleteness(0, 0), null);
  assert.equal(calculateGroundwaterDataCompleteness(5, 4), null);

  const fallback = getFallbackGroundwaterAssessment("tiruppur_south");
  assert.equal(fallback.simulation.confidence, null);
  assert.equal(fallback.simulation.data_completeness, 0.75);
  assert.equal(fallback.canonicalProvenance?.uncertainty.confidence, null);
  assert.equal(fallback.canonicalProvenance?.timestamp, null);
  assert.equal(fallback.canonicalProvenance?.measurementAvailability, "UNAVAILABLE");
  assert.equal(fallback.provenance?.has_station_provenance, false);
  assert.equal(fallback.provenance?.has_live_observation_timestamps, false);

  const html = renderPanel(fallback);
  assert.match(html, /Data Completeness[\s\S]*?75%/);
  assert.match(html, /Calibrated Model Confidence[\s\S]*?Not established/);
  assert.equal(/Model Confidence[\s\S]{0,100}75(?:\.0)?%/.test(html), false);
  assert.match(html, /Groundwater Registry Reference Values/);
  assert.match(html, /source of individual entries is not established/i);
  assert.match(html, /station identities and timestamps are unavailable/i);
  assert.match(html, /not timestamped, station-verified live observations/i);
  assert.match(html, /Registry entry #1/);
  assert.equal(html.includes("origin/time unverified"), true);
  assert.doesNotMatch(html, /Historical \/ reference entries|historical CGWB observations/i);
  assert.equal(/Telemetry Valid|Station #1|\bOffline\b|recorded across local observation piezometer wells/i.test(html), false);
});

test("Groundwater UI does not display an upstream confidence absent canonical calibration support", () => {
  const assessment = validateGroundwaterAssessment(
    {
      zone_id: "tiruppur_south",
      name: "Tiruppur South",
      assessment_year: 2024,
      num_piezometers: 4,
      provenance: { source: "external_groundwater_service" },
      cgwb_baseline: {
        annual_extractable_resource_ham: 2985.45,
        total_extraction_ham: 3355.65,
        stage_percent: 112.4,
        category: "Over Exploited",
      },
      simulation: {
        status: "assessed",
        estimated_extraction_ham: 4026.78,
        resource_ham: 2985.45,
        estimated_stage_percent: 134.9,
        confidence: 0.91,
        risk: "Over Exploited",
        observations: [14.2, 15.1, null, 16.0],
        valid_observations: 3,
        total_observations: 4,
      },
    },
    "tiruppur_south",
  );
  assert.ok(assessment);
  assert.equal(assessment.simulation.confidence, 0.91); // Backward-compatible upstream field.
  assert.equal(assessment.simulation.data_completeness, 0.75);
  assert.equal(assessment.canonicalProvenance?.uncertainty.confidence, null);

  const html = renderPanel(assessment);
  assert.match(html, /Data Completeness[\s\S]*?75%/);
  assert.match(html, /Calibrated Model Confidence[\s\S]*?Not established/);
  assert.equal(/Calibrated Model Confidence[\s\S]{0,150}91\.0%/.test(html), false);
});

test("Alert UI renders missing inference confidence and sensor health as unavailable", () => {
  const event = adaptHariEvent({
    event_id: "missing-evidence",
    posterior_top3: [],
    decision: { decision: "INVESTIGATE", unit: "U007" },
  });
  const html = renderToStaticMarkup(
    React.createElement(AlertFeed, {
      events: [event],
      onRecordAction: async () => null,
    }),
  );
  assert.match(html, /confidence unavailable/);
  assert.match(html, /Sensor health unavailable/);
  assert.match(html, /Event time unavailable/);
  assert.equal(/confidence 0%|0 sensor\(s\) missing/.test(html), false);
});

test("Alert UI preserves supplied event times and treats invalid times as unavailable", () => {
  const baseEvent = adaptHariEvent({
    event_id: "timestamped-event",
    timestamp: "2026-12-08T10:15:30.000Z",
    posterior_top3: [],
    decision: { decision: "ABSTAIN" },
  });
  const renderEvent = (event: typeof baseEvent) => renderToStaticMarkup(
    React.createElement(AlertFeed, {
      events: [event],
      onRecordAction: async () => null,
    }),
  );

  assert.equal(baseEvent.timestamp, "2026-12-08T10:15:30.000Z");
  assert.doesNotMatch(renderEvent(baseEvent), /Event time unavailable/);

  const invalidEvent = adaptHariEvent({
    event_id: "invalid-timestamp-event",
    timestamp: "invalid",
    posterior_top3: [],
    decision: { decision: "ABSTAIN" },
  });
  assert.equal(invalidEvent.timestamp, null);
  assert.match(renderEvent(invalidEvent), /Event time unavailable/);
});
