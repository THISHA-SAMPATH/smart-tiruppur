# Validation and Verification Matrix: Smart Tiruppur / NoyyalSense

**Project:** Smart Tiruppur Environmental Digital Twin / NoyyalSense
**Document Type:** Test & Verification Protocol
**Target Audience:** QA Engineers, Geospatial Auditors, System Evaluators
**Last Updated:** December 9, 2026
**Execution Environment:** Windows x64, Node.js v20+, MapLibre GL JS v4.7.1

---

## 1. Static Verification Summary

Static analysis, compilation, and production build checks were executed directly in the project environment:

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

The interactive test protocol defines exactly **27 unique test cases** across 6 functional test groups. In accordance with empirical verification standards, all 27 cases remain in `NOT RUN` status until actual manual smoke tests are conducted and recorded:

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
| **VAL-MAP-01** | Initial Map Loading | Development server running (`npm run dev`) or production build served | Navigate to `/terrain-map-prototype` in a standard desktop browser | MapLibre container initializes centered on Tiruppur ($11.1085^\circ\text{ N}, 77.3411^\circ\text{ E}$) with OpenFreeMap Liberty basemap tiles rendered | Vector tiles fetched from OpenFreeMap CDN; openmaptiles schema | `NOT RUN` |
| **VAL-MAP-02** | Basemap Attribution & Watermark | `VAL-MAP-01` completed | Inspect bottom-right corner of viewport | OpenStreetMap and OpenFreeMap attributions are clearly rendered with appropriate copyright notices | Legal requirement of OpenStreetMap ODbL and OpenFreeMap | `NOT RUN` |
| **VAL-MAP-03** | Camera Preset Switching | `VAL-MAP-01` completed | 1. Click **Urban Detail** button.<br>2. Verify camera transition.<br>3. Click **City Overview** button. | **Urban Detail** animates smoothly to center `[77.3520, 11.1050]`, zoom `15.8`, pitch `52°`, bearing `-18°`. **City Overview** smoothly restores to `[77.3411, 11.1085]`, zoom `12.4`, pitch `0°`, bearing `0°`. | MapLibre camera easing API (`flyTo`) | `NOT RUN` |
| **VAL-MAP-04** | 2D / 3D Building Extrusions | In **Urban Detail** view | 1. Click **2D** button.<br>2. Click **3D** button.<br>3. Observe building layers. | In 2D mode, map pitch flattens to $0^\circ$ and building extrusions are hidden or flat. In 3D mode, pitch transitions to $52^\circ$ and 3D buildings extrude with height proportional to `safeHeightExpr` (max(12, render_height) or 16m fallback). | OSM building footprint tiles; 16m fallback display height | `NOT RUN` |
| **VAL-MAP-05** | Noyyal River Layer Toggle | Initial prototype page | 1. Click **Noyyal River** toggle in Layer Controls.<br>2. Observe map canvas.<br>3. Re-enable toggle. | River stroke is removed from map canvas when disabled, and accurately re-added with blue dual-stroke styling when enabled. | `public/geo/noyyal-river.geojson` (220 KB LineString) | `NOT RUN` |
| **VAL-MAP-06** | Facility Marker Selection & Panel | Facilities layer visible | Click on marker for `Arulpuram CETP Dyeing Unit 001` (`unit_001`) | Marker displays active highlight ring. Right-hand panel switches to **Entity Details** showing unit profile, flow rate ($145\text{ m}^3/\text{d}$), reuse percentage (92%), compliance status (`COMPLIANT`), and explicit "Simulated Demonstration Data" badge. | `lib/digital-twin/industrial.ts` (`INDUSTRIAL_UNITS_GEO`) | `NOT RUN` |
| **VAL-MAP-07** | Sensor Station Marker Selection | Stations layer visible | Click on marker for `Kasipalayam Bridge Telemetry` (`sensor_002`) | Marker shows pulsing highlight. Panel displays station name, TNPCB baseline designation, pH (6.8), EC ($2850\ \mu S/\text{cm}$), turbidity (45 NTU), flow ($128\text{ m}^3/\text{s}$), and scientific disclaimer. | `lib/digital-twin/sensors.ts` (`ENVIRONMENTAL_SENSOR_REGISTRY`) | `NOT RUN` |

---

### Group 2: Trace Pollution Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-TRC-01** | Trace Activation with Pathway | Entity panel open on facility within 2.5 km of river (e.g., `unit_004` Kasipalayam) | Click **Trace Pollution** button | Map renders cyan snapped discharge vector from unit to river centerline, then orange/red transport line following river downstream. Right panel shows downstream station link, distance (km), and estimated transit time (hours). | Snapping threshold $\le 2.5\text{ km}$; nominal river velocity $0.25\text{ m/s}$ ($\pm 50\%$ uncalibrated uncertainty) | `NOT RUN` |
| **VAL-TRC-02** | Trace for Facility Without Direct Path | Select a facility situated $>2.5\text{ km}$ from river corridor or beyond snapping tolerance | Click **Trace Pollution** button | System displays readable informational banner: *"Nearest mapped waterway is ... m away, which exceeds the model's overland discharge channel threshold (2,500 m). In accordance with scientific integrity guidelines, no fabricated overland route is drawn."* Map does not draw an artificial line across remote land; physical conveyance route is classified as unknown. | Preserves scientific integrity by preventing arbitrary pathway drawing | `NOT RUN` |
| **VAL-TRC-03** | Trace Reset & Cleanup | Trace pathway active on map | Click **Clear Trace** or **Exit Trace** button | Snapped vectors and transport overlays are removed from MapLibre sources; facility marker selection state resets cleanly without removing base river or station markers. | Resource cleanup in MapLibre source `trace-pollution-source` | `NOT RUN` |

---

### Group 3: Flood Exposure Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-FLD-01** | Flood Exposure Mode Activation | Prototype loaded | Click **Flood Exposure** button in top toolbar or layer controls | Map displays 6 circular sector risk badges along the urban corridor with risk category color coding (Green = Low, Orange = High, Red = Critical). Right panel opens **Flood Analysis** tab. | 6 sector coordinates defined in `lib/flood/engine.ts` | `NOT RUN` |
| **VAL-FLD-02** | Scenario Switching (Rainfall Presets) | Flood mode active | Select each scenario sequentially:<br>1. `BASELINE` (0 mm/d)<br>2. `MODERATE_RAIN` (50 mm/d)<br>3. `HEAVY_RAIN` (150 mm/d)<br>4. `EXTREME_RAIN` (250 mm/d) | Sector badges update scores and colors dynamically. Citywide maximum accumulation indicator updates ($0.00\text{ m} \to 0.48\text{ m} \to 1.45\text{ m} \to 2.42\text{ m}$). High-risk zone count increases accordingly. | `runFloodAnalysisPipeline()` in `lib/flood/engine.ts` | `NOT RUN` |
| **VAL-FLD-03** | Sector Click Inspection | Flood mode active | Click on `Kasipalayam Noyyal Exit Trough` sector marker | Right panel displays sector elevation (290 m ASL), slope ($0.8^\circ$), river distance (45 m), estimated accumulation depth, nearby complaints, and required inspection infrastructure. | Fixed topographic profile constants for sector point | `NOT RUN` |
| **VAL-FLD-04** | Flood Mode Deactivation | Flood mode active | Click **✕ Exit Flood** button | 6 sector markers and flood overlay layers are removed. Map returns to default environmental exploration state. | Clean removal of flood markers and DOM elements | `NOT RUN` |

---

### Group 4: Groundwater Assessment Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-GW-01** | Groundwater Overlay Activation | Prototype loaded | Click **Groundwater** button in top toolbar or toggle in legend | Map displays 33 circular Firka centroid markers with CGWB color coding (Green = Safe, Yellow = Semi-Critical, Orange = Critical, Red = Over-Exploited). Panel opens **Groundwater** tab. | 33 Firkas from official CGWB 2024 assessment; centroid coordinates | `NOT RUN` |
| **VAL-GW-02** | Firka Selection & Metrics Display | Groundwater mode active | Click on `Tiruppur South` Firka marker | Right panel displays Firka name, assessment year (2024), annual extractable resource (2,985.45 ham), total annual extraction (3,355.65 ham), stage of extraction (112.4%), Over-Exploited badge, and net annual groundwater balance deficit (-370.20 ham). | Official CGWB 2024 Dynamic Groundwater Assessment | `NOT RUN` |
| **VAL-GW-03** | Extraction Scenario Multiplier | `Tiruppur South` selected | 1. Select `0.8x` multiplier.<br>2. Select `1.2x` multiplier.<br>3. Select `1.0x` baseline. | Panel updates estimated draft and extraction stage dynamically. Category reflects adjusted stage. An explicit notice labels multiplier as a "Scenario Assumption". | Parametric scaling: $\text{Draft}_{\text{scenario}} = \text{Draft}_{\text{base}} \times m$ | `NOT RUN` |
| **VAL-GW-04** | API Error & Network Fallback | Groundwater mode active | Disconnect network or trigger fallback via invalid endpoint | System displays graceful fallback state using local CGWB 2024 baseline records without throwing an unhandled exception or crashing the map. | Offline/stale cache fallback implemented in `lib/api.ts` | `NOT RUN` |

---

### Group 5: Scenario Comparison Workflow

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-SCN-01** | Comparison Module Activation | Prototype loaded | Click **⚖️ Compare Scenarios** button in top toolbar | Right panel expands to 420px width, opens **Scenarios** tab showing domain selector (`🌊 Flood Model`, `💧 Groundwater`, `🌐 STERI Sensitivity`). Top toolbar displays active indicator. | Dedicated comparison layout | `NOT RUN` |
| **VAL-SCN-02** | Flood Scenario Comparison | Comparison module active, Flood sub-tab selected | 1. Set Baseline = `BASELINE` (0 mm/d).<br>2. Set Alternative = `HEAVY_RAIN` (150 mm/d).<br>3. Click **Compare Scenarios**. | Side-by-side table displays baseline vs. alternative values: Mean Flood Risk Score ($0.00 \to 0.43$), Risk Category, Accumulation Indicator ($0.00\text{ m} \to 0.65\text{ m}$), River Flow ($10 \to 85\text{ m}^3/\text{s}$), and Sector Point Risk Distributions. Absolute and percentage deltas are shown with directional arrows. Scientific interpretation text explains the shifts. | `FLOOD_SCENARIOS` in `lib/flood/engine.ts` | `NOT RUN` |
| **VAL-SCN-03** | Groundwater Scenario Comparison | Groundwater sub-tab selected | 1. Select Firka `Tiruppur South`.<br>2. Baseline = `1.0x (CGWB Baseline)`.<br>3. Alternative = `0.8x (-20% Draft)`.<br>4. Click **Compare Scenarios**. | Table shows Extractable Resource (2,985.45 ham, unchanged), Total Annual Extraction ($3,355.65 \to 2,684.52\text{ ham}$), Stage % ($112.4\% \to 89.9\%$), and Category transition (Over-Exploited $\to$ Semi-Critical). Net balance shift is computed in ham. Interpretation explains conservation impact. | CGWB 2024 units in ham ($1\text{ ham} = 10,000\text{ m}^3$) | `NOT RUN` |
| **VAL-SCN-04** | Zero-Baseline Handling | STERI sub-tab or custom delta calculation | Evaluate a parameter where baseline = 0 | Absolute delta calculates normally ($\Delta = \text{alt} - 0$). Percentage change displays `"N/A (base 0)"` rather than `NaN` or `Infinity`. | Safe mathematical guard in `computeDeltaNumber()` | `NOT RUN` |
| **VAL-SCN-05** | Map Projection Synchronization | Flood comparison active | Toggle **View Alternative Scenario on Map** | Sector markers on map immediately update their visual risk categories and badges to reflect the selected alternative scenario outputs. | Live synchronization of map layer state | `NOT RUN` |
| **VAL-SCN-06** | Reset Comparison Action | Comparison active with modified selections | Click **Reset Comparison** button | Baseline and alternative selectors return to default settings; map state resets to baseline outputs; delta tables reset cleanly. | State reset handler `handleResetComparison()` | `NOT RUN` |

---

### Group 6: Cross-Module Interaction and State Isolation

| Test ID | Test Category | Preconditions | Exact Manual Steps | Expected Result | Relevant Data / Model Assumption | Result Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **VAL-RST-01** | Simultaneous Workflow Isolation | Flood Exposure active | Click **Groundwater** button | Groundwater overlay activates; previous flood sector markers are cleared or cleanly subordinated without leaving duplicate or orphaned DOM nodes on the map. | Independent lifecycle management of MapLibre markers | `NOT RUN` |
| **VAL-RST-02** | Trace Pollution During Comparison | Scenario Comparison active | Click an industrial facility and trigger Trace Pollution | Trace pollution overlay appears along river without corrupting the comparison table state or overwriting comparison selectors. | Independent React state slices | `NOT RUN` |
| **VAL-RST-03** | Full Exit from Comparison Mode | Comparison mode active | Click **✕ Exit Compare** button in top toolbar | Panel collapses back to standard 360px width; active tab returns to Entity or active layer; map restores baseline indicators. | Clean tear-down of comparison mode state | `NOT RUN` |
