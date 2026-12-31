# Research Figure Captions and Publication Plans: Smart Tiruppur / NoyyalSense

**Project:** Smart Tiruppur Environmental Digital Twin / NoyyalSense
**Document Type:** Scientific Figure Specifications & Publication Captions
**Target Audience:** Academic Journal Authors, Reviewers, Geospatial Editors
**Last Updated:** December 9, 2026
**Framework:** Publication Guidelines for Environmental Informatics and Geospatial Manuscripts (Verification & Reproducibility)

---

## 1. Figure Capture and Export Workflow

To ensure scientific integrity and visual consistency, all figures should be captured using the existing system capabilities described below. **No figures or statistical outcomes should be fabricated.**

### 1.1 Capturing Figures from `/terrain-map-prototype`
* **Technology:** MapLibre GL JS vector canvas with HTML DOM interactive overlays (markers, popups, and side-panel inspection cards).
* **Recommended Capture Method:** Full-viewport high-resolution browser capture (e.g., standard browser Developer Tools device screenshot at $2\times$ pixel ratio or $2560 \times 1440$ resolution).
* **Requirements:**
  1. Set the exact camera presets specified for each figure.
  2. Enable the required layer toggles and select target entities.
  3. Keep the lower-left map legend, bottom-right map attribution, and right-side analysis panel unobstructed from one another.

### 1.2 Capturing Figures from `/terrain` (Three.js 3D Viewer)
* **Technology:** Three.js WebGL canvas with custom 2D canvas figure compositing.
* **Built-in Export Feature:** Click the **`Figure`** button in the top toolbar (or dispatch `window.dispatchEvent(new CustomEvent("export-dt-figure"))`).
* **Behavior:** The engine composites the 3D scene, burns in a standardized top-left header label (`TIRUPPUR ENVIRONMENTAL DIGITAL TWIN [SIMULATED DEMO INPUTS · SCIENTIFIC FIGURE EXPORT]`), overlays the bottom-left risk ramp legend, and automatically downloads a publication-ready PNG (`Tiruppur_Digital_Twin_Figure_YYYY-MM-DD.png`).

---

## 2. Research Figure Plans & Captions

---

### Figure 1: Overall Tiruppur Digital Twin Geographic Overview

* **Page & Mode:** `/terrain-map-prototype` — Default View.
* **Camera Framing:** City Overview preset at center `[77.3411, 11.1085]`, zoom `13.5`, pitch `0 degrees`, bearing `0 degrees`.
* **Captured Image:** [fig-01-overview.png](figures/fig-01-overview.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * OpenFreeMap Liberty vector basemap enabled.
  * Noyyal River GeoJSON overlay visible.
  * Layer toggles: Industrial Facilities enabled, Monitoring Stations enabled.
  * Right-hand panel: Default overview state or closed.
* **Essential Legend Entries & Credits:**
  * Legend: Noyyal River (`#0284c7`), Industrial Facilities (`12 units`), Monitoring Stations (`3 stations`).
  * Source Attribution: *Basemap © OpenFreeMap, OpenMapTiles contributors; River data from OpenStreetMap; Coordinates for demonstration.*
* **Publication Caption:**
  > **Figure 1. Geographic overview of the Smart Tiruppur Environmental Digital Twin prototype.** The MapLibre view shows OpenFreeMap Liberty vector basemap and local Noyyal River GeoJSON around Tiruppur. Twelve industrial markers are explicitly simulated facility archetypes, and the three monitoring markers represent station metadata; the page does not consume live station readings. OpenStreetMap-derived basemap geometry is community mapped and is not a surveyed municipal inventory.
* **Disclosed Limitations:**
  * Basemap features reflect general OpenStreetMap community data.
  * Industrial facility locations represent representative cluster archetypes, not an exhaustive or official industrial census.

---

### Figure 2: Noyyal River Corridor, Industrial Facilities, and Monitoring Stations

* **Page & Mode:** `/terrain-map-prototype` — Entity Inspection Mode.
* **Camera Framing:** Center `[77.3411, 11.1085]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`; station selected by its registry coordinates.
* **Captured Image:** [fig-02-station-inspection.png](figures/fig-02-station-inspection.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Industrial Facilities and Monitoring Stations layers on; selected station panel uses simulated demonstration parameters.
  * Monitoring Stations layer active with blue telemetry tower markers.
  * Selection: Click on `Kasipalayam Bridge Telemetry` (`sensor_002`) to display the telemetry card in the right-hand inspection panel.
* **Essential Legend Entries & Credits:**
  * Legend identifies the river, 12 simulated facilities, 3 synthetic station points, and the selected station's simulation disclosure; there is no measured telemetry status ramp.
  * Telemetry Symbol: `Kasipalayam Bridge Telemetry (S_B)`.
  * Credits: *Registry station identifiers and coordinates are presented as scenario metadata; this figure does not independently establish official coordinate correspondence. Displayed parameters are simulated inputs.*
* **Publication Caption:**
  > **Figure 2. Station metadata and simulated demonstration parameters in the Tiruppur map prototype.** The selected `sensor_002` entry, Kasipalayam Bridge Telemetry (11.11975^\circ N, 77.39716^\circ E), displays pH 6.8, EC 2,850 uS/cm, turbidity 45 NTU, and modelled river flow 128 L/s as simulated workflow inputs. Its station designation and coordinates do not indicate live telemetry; the displayed values are not field-measured observations.
* **Disclosed Limitations:**
  * Station readings are simulated demonstration values; continuous live hardware telemetry is currently unlinked.

---

### Figure 3: Modelled Trace Pollution Pathway from an Urban Industrial Outfall

* **Page & Mode:** `/terrain-map-prototype` — Trace Pollution Mode.
* **Camera Framing:** Center `[77.3411, 11.1085]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`.
* **Captured Image:** [fig-03-modelled-trace.png](figures/fig-03-modelled-trace.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Select `sim_unit_004` (*Kasipalayam Dyeing Unit 004*).
  * Click **Trace Pollution** button.
  * Active display: modelled discharge path, downstream channel, linked-station highlights, and a selected `sim_unit_004` detail panel.
  * Right panel: 26 m overland snapping distance and linked station distance/travel estimates; no calibrated transport result.
* **Essential Legend Entries & Credits:**
  * Legend: `Modelled Discharge Path` (red dashed), `Downstream Channel` (orange), `Linked Station Target` (cyan). The rendered view includes station highlights, not a separate calibrated transport result.
  * Credits: *Modelled advective pathway; Snapped to OpenStreetMap river geometry; Nominal velocity 0.25 m/s (±50% uncalibrated).*
* **Publication Caption:**
  > **Figure 3. Modelled pathway screening from a simulated facility archetype.** The `sim_unit_004` example snaps its synthetic outfall 26 m to the local Noyyal river geometry. The panel links the route to Kasipalayam Bridge Telemetry at approximately 0.2 km downstream (modelled travel about 0.3 h) and Orathapalayam Reservoir Exit at 15.8 km (about 17.6 h), using the displayed nominal velocity assumption. These are geometry-derived screening distances and uncalibrated travel estimates, not observed pollutant transport, verified drainage connections, or water-quality effects.
* **Disclosed Limitations:**
  * The pathway represents a deterministic mathematical snap to the river centerline, not physical proof of an unpermitted pipe or open channel.
  * Transit time uses an uncalibrated constant velocity assumption ($0.25\text{ m/s}$; $\pm 50\%$ uncertainty) and does not model 2D hydrodynamic dispersion or transient river storage.
  * Snapping does not establish physical pipe connectivity, calibrated pollutant transport, or downstream water-quality impact.

---

### Figure 4: Handling of Facilities Operating Outside Direct River Discharge Corridors

* **Page & Mode:** `/terrain-map-prototype` — Trace Pollution Fallback Inspection.
* **Camera Framing:** Center `[77.3411, 11.1085]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`.
* **Captured Image:** [fig-04-unavailable-trace.png](figures/fig-04-unavailable-trace.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Select `sim_unit_009` (Nallur Industrial Cluster 009), then start Trace Pollution to show its unavailable-path response.
  * Click **Trace Pollution** button.
  * Display: Informational banner in right-hand panel confirming that the distance exceeds the $2,500\text{ m}$ threshold; map maintains clean state without fabricating an overland connector.
* **Essential Legend Entries & Credits:**
  * Panel Banner: *Nearest mapped waterway is ... m away, which exceeds the model's overland discharge channel threshold (2,500 m).*
  * Credits: *Enforces scientific constraint: Prevents arbitrary pathway fabrication; Physical conveyance route classified as unknown.*
* **Publication Caption:**
  > **Figure 4. Unavailable pathway handling beyond the modelled snapping threshold.** For the explicitly simulated `sim_unit_009` example, the nearest mapped waterway is reported as 3,740 m away, beyond the 2,500 m overland snapping threshold. The route status is UNAVAILABLE and no connector is drawn. This does not establish the presence or absence of an actual drain, sewer, or discharge connection.
* **Disclosed Limitations:**
  * Mapped exclusion relies on geodesic Euclidean distance to the primary river centerline; municipal underground storm sewer connectivity is not modeled.
  * No inference of Zero Liquid Discharge (ZLD) or CETP operation is made without facility-specific evidence.

---

### Figure 5: Modelled Multi-Sector Flood-Risk Screening

* **Page & Mode:** `/terrain-map-prototype` — Flood Exposure Mode.
* **Camera Framing:** Center `[77.3411, 11.1085]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`.
* **Captured Image:** [fig-05-flood-screening.png](figures/fig-05-flood-screening.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Click **Flood Exposure** button.
  * Select Scenario: `HEAVY_RAIN` (150 mm/day rainfall, 12 h duration, 85 $m^3/\text{s}$ river baseflow).
  * Map: Six sector indicators visible with classified risk badges (e.g., Kasipalayam marked as `CRITICAL`, Angeripalayam as `VERY HIGH`, Mangalam as `HIGH`, Tiruppur North as `LOW`).
  * Right panel: Heavy scenario, six assessment points, peak modelled accumulation indicator (1.45 m), estimated sector parameters, and scientific limitations.
* **Essential Legend Entries & Credits:**
  * Legend: `Sector Risk Categories` (Low: $<0.20$, Moderate: $0.20\text{--}0.39$, High: $0.40\text{--}0.59$, Very High: $0.60\text{--}0.79$, Critical: $\ge 0.80$).
  * Credits: *Modelled multi-criteria screening based on nominal sector topography and rainfall scenarios.*
* **Publication Caption:**
  > **Figure 5. Modelled sector-level flood-risk screening under the HEAVY_RAIN scenario.** The display applies the 150 mm/day and 85 m^3/s scenario inputs to six discrete sector profiles. The Kasipalayam Noyyal Exit Trough is shown as CRITICAL (97%) with a displayed modelled accumulation indicator of 1.45 m. This is an estimated, point-based screening output, not a measured flood depth, calibrated hydraulic forecast, inundation boundary, or 2D flood surface; the page discloses its static estimated inputs and unavailable DEM/hydrometric measurements.
* **Disclosed Limitations:**
  * Output values represent scalar screening indicators at six discrete sector locations, **not** continuous 2D inundation polygon surfaces.
  * Elevations and slopes are fixed nominal profile constants; the model is not a calibrated 2D hydraulic simulation (e.g., HEC-RAS).

---

### Figure 6: Central Ground Water Board (CGWB 2024) Administrative Firka Groundwater Assessment

> **Do not publish: recapture needed.** The screenshot and the figures below use registry values that did not match the CGWB report. The registry now gives Tiruppur South as 403.86 ham resource, 393.88 ham extraction and 97.53% (Critical).

* **Page & Mode:** `/terrain-map-prototype` — Groundwater Assessment Mode.
* **Camera Framing:** Center `[77.3450, 11.0850]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`; Groundwater action recenters on Tiruppur South Firka.
* **Captured Image:** [fig-06-groundwater-assessment.png](figures/fig-06-groundwater-assessment.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Click **Groundwater** button.
  * Map: 33 Firka centroid badges rendered across Tiruppur District, color-coded by official CGWB extraction stage (Green = Safe, Yellow = Semi-Critical, Orange = Critical, Red = Over-Exploited).
  * Selection: Select `Tiruppur South` Firka.
  * Right panel: 2024 assessment year, 2,985.5 ham resource, 3,355.7 ham annual draft, 112.4% extraction stage, and minus 370.2 ham net balance.
* **Essential Legend Entries & Credits:**
  * Legend: `CGWB Extraction Stage Scale` ($<70\%$ Safe, $70\text{--}89\%$ Semi-Critical, $90\text{--}99\%$ Critical, $\ge 100\%$ Over-Exploited).
  * Credits: *Source: Central Ground Water Board (CGWB) Dynamic Assessment 2024; Volumetric unit: 1 ham = 10,000 m³.*
* **Publication Caption:**
  > **Figure 6. Tiruppur South administrative groundwater assessment display.** The selected Firka is shown against the CGWB 2024 annual assessment baseline: extractable resource 2,985.5 ham, annual draft 3,355.7 ham, extraction stage 112.4%, and net balance minus 370.2 ham. These are administrative annual resource figures, not current water-table measurements. Map markers represent Firka centroids, not piezometer locations or aquifer boundaries; the panel states that live telemetry is unavailable and no authoritative Firka boundary polygons are present.
* **Disclosed Limitations:**
  * Data represent administrative annual aggregates published for 2024; spatial markers represent Firka geographic centroids, not physical boreholes, piezometer wells, or continuous aquifer boundary surfaces.

---

### Figure 7: Comparative Scenario Evaluation (Baseline vs. Alternative Policy Interventions)

* **Page & Mode:** `/terrain-map-prototype` — Scenario Comparison Workflow.
* **Camera Framing:** Center `[77.3450, 11.0850]`, zoom `12.5`, pitch `0 degrees`, bearing `0 degrees`; 420px scenario panel open.
* **Captured Image:** [fig-07-scenario-comparison.png](figures/fig-07-scenario-comparison.png); Chrome 158.0.8127.108, 1920 x 1440 CSS px, device scale 1; captured and visually inspected 2026-12-09.
* **Active Layers & Controls:**
  * Click **⚖️ Compare Scenarios** button.
  * Select Domain: `🌊 Flood Model` or `💧 Groundwater`.
  * Configuration (Flood):
    * Baseline: `BASELINE` (0 mm/day).
    * Alternative: `HEAVY_RAIN` (150 mm/day).
    * Click **Compare Scenarios**.
  * Table: Side-by-side comparison displaying Baseline Value, Alternative Value, Absolute Delta ($\Delta$), Percentage Change ($\%\Delta$), Directional Status, and Model Interpretation summary.
* **Essential Legend Entries & Credits:**
  * Table Headers: `Metric`, `Baseline (0 mm/d)`, `Alternative (150 mm/d)`, `Delta (Δ)`, `Status`.
  * Credits: *Deterministic evaluation using lib/flood/engine.ts; Division-by-zero protected.*
* **Publication Caption:**
  > **Figure 7. Baseline versus heavy-rain scenario comparison.** The flood comparison shows BASELINE (0 mm/day) against HEAVY_RAIN (150 mm/day), including mean sector score from 0.00 to 0.43, displayed accumulation indicator from 0.00 to 1.45 m, river flow from 10 to 85 m^3/s, and the sector category distribution. The outputs are modelled screening comparisons using estimated static sector parameters; percentage deltas with zero baselines are marked N/A, and the provenance text disclaims a 2D hydraulic forecast or building-specific inundation.
* **Disclosed Limitations:**
  * Percentage deltas for zero baselines are safely handled as "N/A (base 0)" to prevent false mathematical conclusions.
  * Evaluates supported model outputs only; does not combine disparate physical units into an unsubstantiated aggregate index.

---

### Figure 8: System Architecture and Scientific Data Lineage Diagram

* **Type:** Publication-quality vector architecture schematic with PNG preview.
* **Files:** [`fig-08-system-architecture.svg`](figures/fig-08-system-architecture.svg) (scalable source) and [`fig-08-system-architecture.png`](figures/fig-08-system-architecture.png) (2400 x 1560 preview).
* **Architecture represented:** OpenFreeMap/OSM mapped sources, Copernicus GLO-30 DSM grid, CGWB FIRKA baseline, TNPCB station metadata, client GIS preparation, flood/groundwater/trace/STERI calculation paths, Next.js pages and protected API routes, Prisma/PostgreSQL operational records, and MapLibre/Three.js views.
* **Provenance distinctions:** Mapped/open data, derived GIS, modelled calculations, explicit synthetic/demo inputs, and unavailable/unvalidated information use separate labels and colors. TNPCB station coordinates are metadata only; live readings are unavailable. Synthetic facility/outfall archetypes are not shown as observed infrastructure.
* **Publication Caption:**
  > **Figure 8. Implementation-grounded architecture and data lineage of the Smart Tiruppur digital twin.** OpenFreeMap vector tiles supply the `/terrain-map-prototype` basemap; OSM-derived GeoJSON and the validated Copernicus GLO-30 DSM grid feed client GIS processing and `/terrain` rendering. CGWB 2024 FIRKA statistics provide an administrative groundwater baseline, while TNPCB/CPCB NWMP records provide station coordinates and metadata only. Flood indicators use fixed estimated sector profiles and rainfall scenarios, not the raster DEM; groundwater scenarios, pollution-trace heuristics, and STERI sensitivity outputs are decision-support calculations. Explicitly simulated demo inputs remain distinct from mapped data. Protected Next.js API routes apply access controls and service validation; Prisma/PostgreSQL stores identity and operational workflow records, not environmental telemetry. The diagram does not imply live monitoring, field validation, physical drain connectivity, or calibrated hydraulic predictions.
* **Disclosed Limitations:** The figure documents repository code paths and is not a deployed-system topology or empirical validation result. Regional TNGIS road geometry is local-only while redistribution permission is undocumented. No live TNPCB readings or field-verified facility/outfall inventory are represented.

---

## 3. Practical Figure-Capture Checklist

> **Phase 3A.7 capture record (2026-12-09):** FIG-08 is a static architecture diagram; its SVG and PNG were rendered and visually inspected. No application/browser screenshots were captured because the current source was not served in a browser. FIG-08 is the only completed research figure in this record; FIG-01 through FIG-07 and FIG-09 remain `PLANNED / NOT CAPTURED`.

### 3.1 Figure Reproduction Matrix

| Figure ID & Working Title | Intended Route | Required Scenario & Entity Selections | Required Layers & Camera Parameters | Essential Legend Elements & Credits | Mandatory Scientific Qualification / Disclaimer | Capture Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **FIG-01**<br>Regional Geographic Overview | `/terrain-map-prototype` | Default baseline state | **Layers:** OpenFreeMap Liberty, Noyyal River GeoJSON, Facilities (12), Stations (3).<br>**Camera:** Center `[77.3411, 11.1085]`, Zoom `12.4`, Pitch `0.0°`, Bearing `0.0°`. | River channel (`#0284c7`), Facility clusters, Station icons, OpenFreeMap/OSM attribution. | Basemap features reflect community OpenStreetMap geometry. Facilities represent cluster archetypes, not an official regulatory census. | `PLANNED / NOT CAPTURED` |
| **FIG-02**<br>Industrial Corridor & Telemetry | `/terrain-map-prototype` | Entity Inspection: Select Kasipalayam Bridge Telemetry (`sensor_002`) | **Layers:** Facilities (with compliance status ramp), Stations.<br>**Camera:** Center `[77.3450, 11.1120]`, Zoom `13.8`, Pitch `25.0°`, Bearing `-10.0°`. | Compliance status ramp (`COMPLIANT`, `WARNING`, `INVESTIGATE`), Sensor popup with pH, EC, turbidity, streamflow. | Station locations match official TNPCB NWMP coordinates; displayed telemetry parameters are simulated demonstration values. | `PLANNED / NOT CAPTURED` |
| **FIG-03**<br>Advective Trace Pollution Pathway | `/terrain-map-prototype` | Select `sim_unit_004` (Kasipalayam Dyeing Unit 004); click **Trace Pollution** | **Layers:** Snapped discharge line (cyan), instream transport vector (orange/red), receptor station.<br>**Camera:** Center `[77.3750, 11.1150]`, Zoom `14.5`, Pitch `35.0°`, Bearing `-15.0°`. | Modelled discharge path, transit time card ($0.7\text{ hours}$ at $0.25\text{ m/s}$), downstream receptor link. | Snapped route is a mathematical screening estimate; does not prove physical drain connectivity, calibrated transport, or water-quality impact. | `PLANNED / NOT CAPTURED` |
| **FIG-04**<br>Catchment Boundary Fallback Notice | `/terrain-map-prototype` | Select industrial facility situated $>2,500\text{ m}$ from river; click **Trace Pollution** | **Layers:** Industrial units, river centerline. Info panel showing fallback banner.<br>**Camera:** Center `[77.4100, 11.1250]`, Zoom `13.5`, Pitch `10.0°`, Bearing `0.0°`. | Banner: *"Nearest mapped waterway is ... m away, exceeding threshold (2,500 m). No fabricated route drawn."* | Enforces scientific integrity: Physical conveyance route is unknown; no inference of ZLD or CETP is made without facility-specific evidence. | `PLANNED / NOT CAPTURED` |
| **FIG-05**<br>Multi-Sector Flood Accumulation | `/terrain-map-prototype` | Flood Exposure active; select `HEAVY_RAIN` scenario (150 mm/day) | **Layers:** 6 circular sector risk badges, flood analysis card.<br>**Camera:** Center `[77.3480, 11.1100]`, Zoom `13.2`, Pitch `20.0°`, Bearing `0.0°`. | Sector risk classification badges (`LOW` to `CRITICAL`), peak accumulation ($1.45\text{ m}$ at Kasipalayam). | Point-based scalar screening indicators across 6 nominal profiles; does not represent 2D inundation polygons or building depths. | `PLANNED / NOT CAPTURED` |
| **FIG-06**<br>CGWB 2024 Firka Groundwater Stress | `/terrain-map-prototype` | Groundwater Assessment active; select `Tiruppur South` Firka | **Layers:** 33 Firka centroid badges, Groundwater detail panel.<br>**Camera:** Center `[77.3600, 11.0900]`, Zoom `11.8`, Pitch `0.0°`, Bearing `0.0°`. | CGWB extraction stage scale, Firka metrics ($403.86\text{ ham}$ resource, $393.88\text{ ham}$ draft, $97.53\%$ stage, Critical). | Mapped markers represent administrative Firka centroids; not borehole coordinates, aquifer surfaces, or live telemetry. | `PLANNED / NOT CAPTURED` |
| **FIG-07**<br>Side-by-Side Scenario Comparison | `/terrain-map-prototype` | Open **⚖️ Compare Scenarios**; select Flood domain; Baseline `BASELINE` vs. Alternative `HEAVY_RAIN` | **Layers:** Expanded 420px panel with side-by-side comparison table, delta indicators, map sync active.<br>**Camera:** Center `[77.3411, 11.1085]`, Zoom `13.0`, Pitch `15.0°`, Bearing `0.0°`. | Metric rows, baseline vs. alternative columns, absolute delta ($\Delta$), percentage change ($\%\Delta$), interpretation text. | Evaluates supported model outputs only; zero baselines handled as "N/A (base 0)"; does not conflate disparate physical units. | `PLANNED / NOT CAPTURED` |
| **FIG-08**<br>System Architecture & Data Lineage | Architecture schematic | Static repository-grounded diagram; no running-app capture | **Layers:** OpenFreeMap/OSM; Copernicus DSM; CGWB FIRKA; TNPCB station metadata; GIS/provenance processing; analytical modules; Next.js APIs; Prisma/PostgreSQL; MapLibre and Three.js. | Provenance key distinguishes mapped/open, derived, modelled, simulated and unavailable inputs/outputs. | TNPCB records are station metadata only; synthetic facilities/outfalls are not observed infrastructure; no live monitoring or field validation is claimed. | `CAPTURED / INSPECTED (2026-12-09)` |
| **FIG-09**<br>3D Terrain Explorer & Canvas Figure | `/terrain` | Role: Regulator View; Lighting preset: Noon; select a mapped feature | **Layers:** Three.js terrain mesh interpolated from the Copernicus GLO-30 DSM (not photogrammetry or a bare-earth DTM); mapped OSM building footprints with OSM-tagged or estimated display heights; mapped river centerline and roads; TNPCB station markers containing station metadata only. Any enabled facility, sensor-reading, or transport demonstrations must remain labelled simulated. <br>**Action:** Click **`Figure`** toolbar button. | Burned-in header: *"TIRUPPUR ENVIRONMENTAL DIGITAL TWIN [SIMULATED DEMO INPUTS]"* and active-layer provenance labels. | The canvas export is a visualization, not a survey or field-validation result. DSM elevations include surface features; estimated building heights are not surveyed. The figure remains `PLANNED / NOT CAPTURED` until captured and reviewed. | `PLANNED / NOT CAPTURED` |
