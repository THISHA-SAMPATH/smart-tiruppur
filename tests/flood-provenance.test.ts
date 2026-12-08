import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import test, { before } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FLOOD_SCENARIOS, runFloodAnalysisPipeline } from "../lib/flood/engine";
import type { FloodScenarioPreset } from "../lib/flood/types";

let FloodAnalysisPage: React.ComponentType;
let calculateSteri: typeof import("../lib/steri/calculator").calculateSteri;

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

  const pageMod = await import("../app/flood-analysis/page");
  FloodAnalysisPage = pageMod.default;
  const steriMod = await import("../lib/steri/calculator");
  calculateSteri = steriMod.calculateSteri;
});

test("Phase 3A.4.6B: Flood engine removes unsupported 30m SRTM & GIS claims and encodes structured provenance", () => {
  const presets: FloodScenarioPreset[] = [
    "BASELINE",
    "MODERATE_RAIN",
    "HEAVY_RAIN",
    "EXTREME_RAIN",
  ];

  for (const preset of presets) {
    const res = runFloodAnalysisPipeline(preset);
    const prov = res.methodologyProvenance;

    // 1. Structured provenance classification
    assert.equal(prov.outputProvenance, "MODELLED");
    assert.equal(prov.parameterProvenance, "ESTIMATED");
    assert.equal(prov.rasterDemProvenance, "UNAVAILABLE");
    assert.equal(prov.elevationInputSource, "STATIC_SECTOR_PARAMETERS");
    assert.equal(prov.demResolutionMeters, null);

    // 2. Honest representation of missing raster DEM & static parameters
    assert.match(prov.demDatasetStatus, /Unavailable/i);
    assert.match(prov.demDatasetStatus, /no raster DEM/i);
    assert.match(prov.riverGeometrySource, /estimated static|not parsed/i);
    assert.match(prov.drainageNetworkSource, /placeholder|no municipal/i);
    assert.match(prov.disclaimer, /not a physically validated 2D hydrodynamic simulation/i);

    // 3. No unsupported SRTM / 30m / authoritative GIS claims
    const serialized = JSON.stringify({
      modelDescription: res.modelDescription,
      methodologyProvenance: prov,
    });
    assert.equal(/SRTM/i.test(serialized), false, `${preset} claimed SRTM`);
    assert.equal(/\b30\s*m\b/i.test(serialized), false, `${preset} claimed 30m DEM`);
    assert.equal(
      /OpenStreetMap Noyyal GeoJSON Channel/i.test(serialized),
      false,
      `${preset} claimed unparsed OSM Noyyal GeoJSON Channel`,
    );
    assert.equal(
      /Municipal Stormwater Drainage Lines Registry/i.test(serialized),
      false,
      `${preset} claimed unverified Municipal Stormwater Drainage Lines Registry`,
    );
  }
});

test("Phase 3A.4.6B: Existing flood risk formula outputs remain unchanged across scenarios", () => {
  const baseline = runFloodAnalysisPipeline("BASELINE");
  assert.equal(baseline.scenario.rainfallMmDay, FLOOD_SCENARIOS.BASELINE.rainfallMmDay);
  assert.equal(baseline.citywideMaxAccumulationMeters, 0);
  assert.equal(baseline.highRiskZonesCount, 0);
  for (const z of baseline.affectedZones) {
    assert.equal(z.accumulationDepthMeters, 0);
    assert.equal(z.floodRiskScore, 0);
    assert.equal(z.riskCategory, "LOW");
  }

  const heavy = runFloodAnalysisPipeline("HEAVY_RAIN");
  assert.equal(heavy.affectedZones.length, 6);
  const kasipalayam = heavy.affectedZones.find((z) => z.zoneId === "kasipalayam")!;
  assert.equal(kasipalayam.elevationMetersASL, 290);
  assert.equal(kasipalayam.slopeDegrees, 0.8);
  assert.equal(kasipalayam.riverProximityMeters, 45);
  assert.equal(kasipalayam.accumulationDepthMeters, 1.45);
  assert.equal(kasipalayam.floodRiskScore, 0.97);
  assert.equal(kasipalayam.riskCategory, "CRITICAL");

  const arulpuram = heavy.affectedZones.find((z) => z.zoneId === "arulpuram")!;
  assert.equal(arulpuram.accumulationDepthMeters, 0.1);
  assert.equal(arulpuram.floodRiskScore, 0.07);
  assert.equal(arulpuram.riskCategory, "LOW");

  assert.equal(heavy.citywideMaxAccumulationMeters, 1.45);
  assert.equal(heavy.highRiskZonesCount, 2);

  const extreme = runFloodAnalysisPipeline("EXTREME_RAIN");
  assert.equal(extreme.citywideMaxAccumulationMeters, 2.42);
  assert.equal(extreme.highRiskZonesCount, 3);
});

test("Phase 3A.4.6B: FloodAnalysisPage UI renders MODELLED/ESTIMATED/UNAVAILABLE labels without SRTM/30m claims", () => {
  const html = renderToStaticMarkup(React.createElement(FloodAnalysisPage));

  assert.match(html, /MODELLED/);
  assert.match(html, /ESTIMATED/);
  assert.match(html, /UNAVAILABLE/);
  assert.match(html, /STATIC_SECTOR_PARAMETERS/);
  assert.match(html, /Not sampled \(resolution: null\)/);
  assert.match(html, /not a physically validated 2D hydrodynamic simulation/i);

  assert.equal(/SRTM/i.test(html), false);
  assert.equal(/\b30\s*m\b/i.test(html), false);
  assert.equal(/Municipal Stormwater Drainage Lines Registry/i.test(html), false);
  assert.equal(/OpenStreetMap Noyyal GeoJSON Channel/i.test(html), false);
});

test("Phase 3A.4.6B: terrain-map-prototype and STERI downstream flood provenance contain no 30m/SRTM claims", () => {
  const protoSrc = fs.readFileSync(
    path.resolve(process.cwd(), "app/terrain-map-prototype/page.tsx"),
    "utf8",
  );
  assert.equal(/SRTM/i.test(protoSrc), false, "prototype mentions SRTM");
  assert.equal(/30\s*m DEM/i.test(protoSrc), false, "prototype claims 30m DEM");
  assert.match(
    protoSrc,
    /raster DEM input: UNAVAILABLE; drainage GIS: UNAVAILABLE/,
  );
  assert.match(
    protoSrc,
    /ESTIMATED static sector profile constants/,
  );

  const steriOverview = calculateSteri();
  assert.ok(steriOverview.units.length > 0);
  for (const unit of steriOverview.units) {
    assert.equal(unit.componentProvenance.flood.sourceType, "MODELLED");
    assert.match(
      unit.componentProvenance.flood.sourceDescription,
      /static estimated sector elevation, slope, and river-distance/i,
    );
    assert.match(
      unit.componentProvenance.flood.sourceDescription,
      /no raster DEM sampled/i,
    );
  }
});

