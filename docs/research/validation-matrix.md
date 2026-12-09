# Validation and Verification Matrix: Smart Tiruppur / NoyyalSense

**Project:** Smart Tiruppur Environmental Digital Twin / NoyyalSense
**Document Type:** Test & Verification Protocol
**Target Audience:** QA Engineers, Geospatial Auditors, System Evaluators
**Last Updated:** December 9, 2026
**Execution Environment:** Windows x64, Node.js v20+, MapLibre GL JS v4.7.1

---

## 1. Static Verification Summary

The checks below are a historical record from an earlier project run, not results from the Phase 3A.8 matrix correction. They were not rerun for this change; do not treat them as evidence that the current checkout passes.

| Verification Stage | Command Executed | Result Status | Notes / Exit Code |
| :--- | :--- | :---: | :--- |
| **Git Working Tree Hygiene** | `git diff --check` | **PASS** | Exit code 0. No whitespace or line-ending syntax defects. |
| **TypeScript Type Checking** | `npx tsc --noEmit` | **PASS** | Exit code 0. 0 compilation errors across all application and library files. |
| **Production Build & Bundle** | `npm run build` | **PASS** | Exit code 0. Prisma Client generated in 105ms; all 35 routes successfully compiled; `/terrain-map-prototype` prerendered statically (29.1 kB / 191 kB first load JS). |

---

## 2. Interactive UI Verification Protocol

> **Audit Notice:** The Playwright figure capture for FIG-01 through FIG-07 is recorded below. The 27 individual `VAL-*` protocol cases remain `NOT RUN` unless separately executed and documented; figure screenshots do not count as completion of those cases.

```mermaid
graph TD
    subgraph Test Suite Hierarchy
        T1[VAL-MAP: Base Mapping & Controls (7 tests)]
        T2[VAL-TRC: Trace Pollution Workflow (3 tests)]
        T3[VAL-FLD: Flood Exposure Workflow (4 tests)]
        T4[VAL-GW: Groundwater Assessment Workflow (4 tests)]
        T5[VAL-SCN: Scenario Comparison Workflow (6 tests)]
        T6[VAL-RST: State Isolation & Module Switching (3 tests)]
    end
```

### Test Suite Inventory & Verification Status Summary

The interactive test protocol defines exactly **27 unique test cases** across 6 functional test groups. In accordance with empirical verification standards, all 27 cases remain in `NOT RUN` status until each case is actually exercised (manually or by a documented automated check) and its result is recorded:

| Test Group | Test Category Focus | Test IDs | Total Cases | Verified Status |
| :--- | :--- | :--- | :---: | :---: |
| **Group 1** | Base Mapping, Camera Presets & Entity Layers | `VAL-MAP-01` to `VAL-MAP-07` | 7 | `NOT RUN` (0/7) |
| **Group 2** | Trace Pollution Workflow | `VAL-TRC-01` to `VAL-TRC-03` | 3 | `NOT RUN` (0/3) |
| **Group 3** | Flood Exposure Workflow | `VAL-FLD-01` to `VAL-FLD-04` | 4 | `NOT RUN` (0/4) |
| **Group 4** | Groundwater Assessment Workflow | `VAL-GW-01` to `VAL-GW-04` | 4 | `NOT RUN` (0/4) |
| **Group 5** | Scenario Comparison Workflow | `VAL-SCN-01` to `VAL-SCN-06` | 6 | `NOT RUN` (0/6) |
| **Group 6** | Cross-Module Interaction & State Isolation | `VAL-RST-01` to `VAL-RST-03` | 3 | `NOT RUN` (0/3) |
| **Total** | **Comprehensive Interactive Test Suite** | **27 Unique Test IDs** | **27** | **`NOT RUN` (0/27)** |

### Phase 3A.7 Figure Capture Record (2026-12-09)

**FIG-01 through FIG-07: CAPTURED / VISUALLY INSPECTED.** Captures were made from the isolated production build corresponding to source commit `6ee79889c92e1d639dae562fc95f6372fd5c0a3a` plus the reviewed legend/status presentation change. Browser: Chrome 158.0.8127.108; viewport: 1920 x 1440 CSS pixels; device scale factor: 1. The existing guarded E2E runner verified the dedicated `smart-tiruppur-test` database and used its real database-backed regulator login. No authentication bypass was used. Screenshots are stored under `docs/research/figures/fig-01-*.png` through `fig-07-*.png`.

The screenshots were individually inspected. The provenance legend now sits at the lower left, clear of the right-side analysis panels and bottom-right map attribution. The flood and groundwater panels show their scientific-provenance disclosures at this viewport. Desktop Chrome only was checked; no mobile validation is claimed.

This capture sequence is not execution of the complete 27-case manual validation protocol. The separate `VAL-*` cases below remain `NOT RUN` unless run and recorded individually; the figure capture must not be treated as a 27/27 validation result.

---

### Group 1: Base Mapping, Camera, and Entity Layers

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-MAP-01** | Initial Map Loading | Application served in a desktop browser; external basemap resources reachable | Navigate to `/terrain-map-prototype` and wait for style readiness | MapLibre starts at center `[77.3411, 11.1085]` (longitude, latitude), zoom `13.5`; initial 3D pitch/bearing are `52°`/`-18°`. Confirm the OpenFreeMap Liberty style and tiles render; record network failures separately. | OpenFreeMap-hosted Liberty style/vector tiles using the OpenMapTiles schema; availability depends on external network access. | `NOT RUN` |
| **VAL-MAP-02** | Basemap Attribution & Watermark | `VAL-MAP-01` completed and style loaded | Inspect the bottom-right map attribution at the test viewport | Confirm visible OpenStreetMap/OpenFreeMap attribution and that it remains readable and unobstructed. | Attribution is supplied with the external basemap style; verify what is actually rendered. | `NOT RUN` |
| **VAL-MAP-03** | Camera Preset Switching | `VAL-MAP-01` completed | 1. Click **Urban Detail** and inspect the settled camera.<br>2. Click **City Overview** and inspect the settled camera.<br>3. Repeat in 2D if checking mode-dependent orientation. | Both presets use center `[77.3411, 11.1085]` (longitude, latitude). **Urban Detail** uses zoom `16.5`; **City Overview** uses zoom `13.5`. In 3D, Urban Detail pitch/bearing are `60°`/`-20°`; City Overview are `48°`/`-18°`. In 2D, both use `0°`/`0°`. | Active `goToUrbanDetail` and `goToCityOverview` handlers; camera transitions are animated. | `NOT RUN` |
| **VAL-MAP-04** | 2D / 3D Building Extrusions | **Urban Detail** view loaded | 1. Select **2D** and inspect pitch/building presentation.<br>2. Select **3D** and inspect again. | 2D sets pitch/bearing to `0°`/`0°` and switches from the extrusion layer to the flat building layer. 3D shows the extrusion layer; at Urban Detail zoom (`16.5`) target pitch/bearing are `60°`/`-20°`. Positive tile `render_height` is used with a 12 m display minimum; absent usable height gets an illustrative 16 m fallback. | OpenFreeMap/OpenMapTiles building features; fallback is illustrative display height, not surveyed height. | `NOT RUN` |
| **VAL-MAP-05** | Noyyal River Layer Toggle | Initial prototype page; local river GeoJSON loaded | 1. Disable **Noyyal River** in Layer Controls.<br>2. Confirm both river line layers disappear.<br>3. Re-enable it and confirm both return. | Visibility of the local river overlay toggles off and on. Do not interpret visual alignment or geometry as field surveyed. | `public/geo/noyyal-river.geojson`; local GeoJSON river geometry. | `NOT RUN` |
| **VAL-MAP-06** | Facility Marker Selection & Panel | Facilities layer visible | Select `Arulpuram CETP Dyeing Unit 001` (`sim_unit_001`). | Selection highlights the marker and shows entity details. Confirm displayed profile fields against the registry and keep the simulated-demonstration disclosure visible. If the profile shows `COMPLIANT`, verify it remains within the simulated-demonstration disclosure; the registry status is not evidence of real identity, measured discharge, or regulatory compliance. | `lib/digital-twin/industrial.ts` (`INDUSTRIAL_UNITS_GEO`); simulated archetype. | `NOT RUN` |
| **VAL-MAP-07** | Sensor Station Marker Selection | Stations layer visible | Select `Kasipalayam Bridge Telemetry` (`sensor_002`). | Confirm the card identifies this as **Simulated Scenario Input** and keeps its simulated-data disclosure visible. Registry examples include pH `6.8`, EC `2850 µS/cm`, turbidity `45 NTU`, and flow `128 L/s` as rendered by the prototype. These are simulated inputs, not live TNPCB readings or verified station observations. | `lib/digital-twin/sensors.ts`; registry entries use `sourceType: SIMULATED`. | `NOT RUN` |

---

### Group 2: Trace Pollution Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-TRC-01** | Trace Activation with Pathway | Entity panel open on the simulated `sim_unit_004` Kasipalayam archetype; river geometry loaded | Click **Trace Pollution** and inspect the rendered path, linked stations, distances, and times. | Confirm modelled discharge path (red dashed), downstream channel (orange), and linked station target (cyan), where the route is supported. The source example reports a 26 m snap, Kasipalayam about 0.2 km / 0.3 h, and Orathapalayam about 15.8 km / 17.6 h; verify current rendered values. Distances are geometry-derived approximations and times are velocity-based estimates, not measured observations, verified drainage connections, or observed pollutant transport. | `2,500 m` snap limit; nominal velocity `0.25 m/s` with uncalibrated uncertainty. | `NOT RUN` |
| **VAL-TRC-02** | Trace for Facility Without Direct Path | Entity panel open; select simulated `sim_unit_009` (`Nallur Industrial Cluster 009`) | Click **Trace Pollution** and inspect the result. | At the current mapped geometry this archetype is beyond the `2,500 m` overland snap limit (about 3,740 m in the source check). No overland route should be drawn; the UI should explain the threshold and leave conveyance unsupported/unknown. The distance is a geometry calculation, not a surveyed drainage measurement. | `MAX_OVERLAND_THRESHOLD_METERS = 2500`; simulated facility coordinates and mapped river geometry. | `NOT RUN` |
| **VAL-TRC-03** | Trace Reset & Cleanup | A supported trace pathway is active | Click **Clear Trace** or exit trace mode. | Trace overlays are removed and base river/station layers remain. Verify actual selection/panel reset behavior without assuming cleanup beyond what the UI implements. | Trace source/layer cleanup in `/terrain-map-prototype`. | `NOT RUN` |

---

### Group 3: Flood Exposure Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-FLD-01** | Flood Exposure Mode Activation | Prototype loaded | Activate **Flood Exposure** from the toolbar or layer controls. | Six sector markers/risk indicators appear and the panel title is **Sector-Level Flood Risk Analysis**. Confirm MODELLED/ESTIMATED disclosures; these static sectors are not observations or a raster/hydrodynamic simulation. | Six predefined sector profiles in `lib/flood/engine.ts`; no raster DEM sampling. | `NOT RUN` |
| **VAL-FLD-02** | Scenario Switching (Rainfall Presets) | Flood mode active | Select `BASELINE`, `MODERATE_RAIN`, `HEAVY_RAIN`, and `EXTREME_RAIN`; inspect the rainfall assumptions and calculated outputs for each. | Verify displayed values against `runFloodAnalysisPipeline()` and `tests/flood-provenance.test.ts`. Verified citywide maximum accumulation values are `0`, `1.45`, and `2.42 m` for BASELINE, HEAVY_RAIN, and EXTREME_RAIN respectively; the Heavy maximum is not `0.65 m`. Do not assert an unverified intermediate value. Outputs are modelled screening results. | Rainfall presets and static estimated sector parameters in `lib/flood/engine.ts`; unit test asserts baseline/heavy/extreme outputs. | `NOT RUN` |
| **VAL-FLD-03** | Sector Click Inspection | Flood mode active | Click `Kasipalayam Noyyal Exit Trough`. | Panel shows configured profile values (elevation `290 m`, slope `0.8°`, river proximity `45 m`), modelled accumulation for the active preset, static placeholder inspection-segment labels, and **Observed Citizen Complaints: Unavailable (no observations queried)** unless a count is explicitly supplied. Profile values are static estimates, not site measurements. | Static sector constants in `lib/flood/engine.ts`; complaint count defaults to `null`/UNAVAILABLE. | `NOT RUN` |
| **VAL-FLD-04** | Flood Mode Deactivation | Flood mode active | Click **Exit Flood** / close the Flood Exposure mode. | Flood markers and overlays are removed or disabled; confirm the map returns to its ordinary exploration state and that base layers remain. | Active flood-mode toggle/cleanup handlers in the prototype. | `NOT RUN` |

---

### Group 4: Groundwater Assessment Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-GW-01** | Groundwater Overlay Activation | Prototype loaded | Activate **Groundwater** from the toolbar or layer controls. | The registry’s 33 FIRKA point markers appear and the groundwater panel opens. Check category colors and source/availability disclosures. Points are reference centroids; they do not establish authoritative FIRKA polygon boundaries or live measurements. | `CGWB_TIRUPPUR_FIRKAS` registry (33 entries, assessment metadata marked 2024); point markers, not FIRKA polygons. | `NOT RUN` |
| **VAL-GW-02** | Firka Selection & Metrics Display | Groundwater mode active | Select `TIRUPPUR SOUTH` (`tiruppur_south`). | Confirm assessment year and baseline values against the registry, accounting for UI rounding: resource/extraction use `toLocaleString` with at most one decimal; stage and net balance use one decimal. Registry values are 2,985.45 ham resource, 3,355.65 ham extraction, 112.4% stage, and -370.20 ham balance; display approximately 2,985.5, 3,355.7, 112.4%, and -370.2. Individual sample entries must be labelled as unverified registry values: their source, date, and station/well identity are not established. Do not treat them as historical CGWB observations or timestamped measurements. | `NOT RUN` |
| **VAL-GW-03** | Extraction Scenario Multiplier | `TIRUPPUR SOUTH` selected | Select `0.8x`, `1.2x`, and `1.0x` in turn. | Verify the draft and stage change according to the selected multiplier; the panel labels non-baseline values as draft simulation/scenario assumptions. Treat outputs as scenario calculations, not new measurements. | Parametric scaling of registry baseline values; displayed metrics are rounded by the UI. | `NOT RUN` |
| **VAL-GW-04** | API Error & Network Fallback | Groundwater mode active; browser can intercept the prototype groundwater request | In an isolated browser run, abort only the relevant same-origin groundwater request; inspect the resulting state. | Confirm whether the local registry fallback is used and that the map remains usable. If sample entries appear, verify the UI identifies them as unverified registry values and discloses that individual source, date, and well/station identity are not established. They must not be labelled as historical CGWB observations or live readings. | `loadGroundwaterAssessment()` local fallback in the prototype and `lib/groundwater/firka-registry.ts`; no network-wide disconnect. | `NOT RUN` |

---

### Group 5: Scenario Comparison Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-SCN-01** | Comparison Module Activation | Prototype loaded | Click **Compare Scenarios** in the top toolbar. | Scenario panel opens with Flood Model, Groundwater, and STERI Sensitivity domains. Confirm visible labels and layout at the tested viewport; do not treat the presence of a selector as validation of model results. | Active scenario-comparison panel and domain selector in the prototype. | `NOT RUN` |
| **VAL-SCN-02** | Flood Scenario Comparison | Comparison module active; Flood domain selected | Set baseline to `BASELINE` and alternative to `HEAVY_RAIN`; run comparison. | Verify the side-by-side values against the active flood engine and tests. The verified Heavy citywide maximum accumulation is `1.45 m` (not `0.65 m`); baseline maximum is `0 m`. Check the displayed mean score, category, river flow, and sector distribution against current calculations rather than stale hardcoded expectations. All outputs are modelled. | `FLOOD_SCENARIOS` and `runFloodAnalysisPipeline()` in `lib/flood/engine.ts`; verified outputs in `tests/flood-provenance.test.ts`. | `NOT RUN` |
| **VAL-SCN-03** | Groundwater Scenario Comparison | Groundwater comparison domain selected | Select `TIRUPPUR SOUTH`; use baseline multiplier `1.0x`, alternative `0.8x`, then run comparison. | Compare resource, extraction, stage, category, and balance using current registry values and UI rounding. Verify derived alternative values from the formulas in the active component; do not treat them as new measurements or assume a category label without checking the current category thresholds. | `lib/groundwater/firka-registry.ts` and comparison calculations in the prototype; ham is hectare-metres (`1 ham = 10,000 m³`). | `NOT RUN` |
| **VAL-SCN-04** | Zero-Baseline Handling | Comparison component available | Check whether an ordinary supported UI input can produce a zero baseline. If not, record the UI case as unreachable and exercise `computeDeltaNumber()` only through an approved unit-test boundary. | When the helper receives baseline `0`, absolute delta is computed and percentage change is shown as `N/A (base 0)`, not NaN/Infinity. Do not claim a user-reachable UI scenario unless one exists. | Zero-baseline guard in the component helper; UI reachability must be confirmed. | `NOT RUN` |
| **VAL-SCN-05** | Alternative Scenario Map Synchronization | Flood comparison active | Use the comparison action **Compare & View on Map** for the alternative scenario. | Confirm that the map indicators reflect the selected alternative output and that the comparison panel remains coherent. Describe this as scenario visualization, not live monitoring or a measured forecast. | Prototype `applyScenarioToMap()` behavior. | `NOT RUN` |
| **VAL-SCN-06** | Reset Comparison Action | Comparison active with modified selections | Click **Reset Comparison Defaults**. | Verify selector/domain values return to implemented defaults and comparison output updates accordingly. Separately inspect map state; assert it resets only if the current handler does so. | `handleResetComparison()` in the prototype; do not assume all map overlays are reset. | `NOT RUN` |

---

### Group 6: Cross-Module Interaction and State Isolation

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-RST-01** | Flood / Groundwater Mode Interaction | Flood Exposure active | Activate **Groundwater** while Flood Exposure is active. | Observe whether the modes switch, coexist, or one is subordinated according to the implemented handlers. Confirm no duplicate/orphaned markers or misleading mixed-state panel; record actual behavior rather than presuming independent lifecycle behavior. | Cross-mode interaction in the active prototype. | `NOT RUN` |
| **VAL-RST-02** | Trace During Scenario Comparison | Scenario Comparison active | Select a simulated facility and invoke **Trace Pollution** if the active panel permits it. | Record whether trace can be activated from this state. If available, confirm trace display does not corrupt comparison selections/results; if unavailable by design, record the path as unreachable rather than a pass. | Interaction boundary between trace and comparison UI; trace output remains modelled/simulated. | `NOT RUN` |
| **VAL-RST-03** | Exit from Comparison Mode | Comparison mode active | Click **Exit Compare** in the toolbar. | Comparison mode closes and the map remains usable. Check actual panel width, active tab, and map indicator state at the tested viewport; do not assume a fixed width or automatic baseline reset without confirming the handler. | Comparison-mode exit handler in the prototype. | `NOT RUN` |
