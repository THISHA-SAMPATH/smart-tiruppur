# Smart Tiruppur: AICCoNS 2027 Technical Verification Audit

**Manuscript:** “Provenance-Aware, Fail-Closed Environmental Screening in a GIS Decision-Support Prototype: A Case Study of Tiruppur, India”  
**Audit date:** 13 December 2026 (Asia/Kolkata)  
**Scope:** read-only source and artifact inspection at the repository state below. This report is a new research document; no implementation, database, migration, dependency, or Git state was changed.

## 1. Repository identity and limits

- Repository root: `D:\Downloads\smart-tiruppur`
- Branch: `main`
- HEAD: `b1764c0d680f56d9a1d815a773fbb5c7d9e17084`
- `git status --short --branch` at final audit packaging: `## main...origin/main` plus untracked research deliverables `docs/research/aiccons-2027-technical-verification-audit.md` and `docs/research/aiccons_2027/`; no tracked source changes. An initial status before creating these deliverables was `## main...origin/main`. A `.pytest_cache` directory could not be listed because of access denial; Git status itself completed.
- The file named `docs/research/manuscript-draft.md` is not evidently the exact AICCoNS manuscript named in the request. It contains a different draft subject/title and does not contain all manuscript claims mentioned in this audit request. Corrections below are therefore stated by topic/section, not represented as direct line edits to the requested paper.
- No dependencies were installed, tests run, application/browser rerun, or database accessed. We separately obtained and read the cited official CGWB report and Tamil Nadu Government Order for source reconciliation; no remote application service was queried and no field data were collected. Line references refer to this HEAD and use one-based source lines.

## 2. Flood methodology

### Active call path

The prototype page imports/calls `runFloodAnalysisPipeline` and stores the returned result in UI state. Scenario controls call the same pipeline on preset change; comparison code separately runs it for both selected presets. The standalone `/flood-analysis` page also calls the same engine. The engine is therefore the active calculation, rather than a similarly named research description. See `app/terrain-map-prototype/page.tsx` around the flood imports and handlers (lines 13–20, 3406–3720, 4162–4163), `app/flood-analysis/page.tsx` lines 4–9, and engine lines 45–49.

### Exact calculation

For sector (i) and scenario (s), source implements:

\[
E_i=\max(0,(315-e_i)/25),\quad
R_i=\max(0,(500-d_i)/500),\quad
P_s=r_s/250,
\]
\[
A_i=\operatorname{round}_{0.01}\left[(0.8E_i+0.6R_i)P_s(1.8)\right],\quad
Q_i=\operatorname{round}_{0.01}\left[\min(1,A_i/1.5)\right].
\]

Here (e_i) is the hard-coded elevation in metres, (d_i) is hard-coded river distance in metres, (r_s) is scenario rainfall in mm/day, (A_i) is the returned `accumulationDepthMeters`, and (Q_i) the score. `toFixed(2)` then numeric conversion implements both rounding steps; score uses the already rounded (A_i). Slope is returned for display but does not occur in the formula. Source: `lib/flood/engine.ts` lines 109–122.

| Sector (`id`) | Elevation m | Slope degrees | River distance m | Source lines |
|---|---:|---:|---:|---|
| Kasipalayam Noyyal Exit Trough (`kasipalayam`) | 290 | 0.8 | 45 | `lib/flood/engine.ts` 54–61 |
| Angeripalayam Fabric Sector Slope (`angeripalayam`) | 298 | 1.8 | 120 | 63–70 |
| Tiruppur South Plain (`firka_south`) | 305 | 2.2 | 450 | 72–78 |
| Tiruppur North Foothills (`firka_north`) | 318 | 3.5 | 620 | 80–88 |
| Arulpuram CETP Industrial Sector (`arulpuram`) | 312 | 2.5 | 800 | 90–97 |
| Mangalam Upstream Floodplain (`mangalam`) | 308 | 1.2 | 20 | 99–106 |

All scenario values in `lib/flood/engine.ts` lines 10–39:

| Preset | Rain mm/day | Duration hours | `riverFlowM3s` |
|---|---:|---:|---:|
| BASELINE | 0 | 0 | 10 |
| MODERATE_RAIN | 50 | 6 | 35 |
| HEAVY_RAIN | 150 | 12 | 85 |
| EXTREME_RAIN | 250 | 24 | 160 |

Risk bands in engine lines 123–128: LOW for (Q<0.20); MODERATE for (0.20\le Q<0.40); HIGH for (0.40\le Q<0.60); VERY HIGH for (0.60\le Q<0.80); CRITICAL for (Q\ge0.80). `highRiskZonesCount` counts exactly `floodRiskScore >= 0.6` (lines 149–150), i.e. both VERY HIGH and CRITICAL.

**Inputs actually consumed:** scenario rainfall and static sector elevation and river-distance values. Although slope is included in the profile and output, it is not a calculation input. `riverFlowM3s` and rainfall duration are scenario metadata only; neither changes calculations (the equation uses rainfall amount only). The UI presents river flow alongside risk, which can imply a relationship absent from the engine (`app/terrain-map-prototype/page.tsx` lines 3518–3523). The calculation does not sample terrain/DEM, river geometry, drainage GIS, gauge readings, or rainfall gauges. This is stated by the engine’s provenance block, lines 152–165 and 177–213.

**Correct quantity description:** the code calls the value “accumulation depth” and labels it in metres, but it is a rule-based scalar index given a depth-like unit, not an estimated/validated flood depth or physical water accumulation. UI itself alternates “Peak Index” and “Modelled Accumulation Index” (`app/terrain-map-prototype/page.tsx` 3507–3511, 3623–3627). Describe it as a **modelled sector screening indicator (depth-labelled; not physical depth)**. No flood extent, water surface, or building-level inundation depth is calculated.

**Source/manuscript discrepancies:** `docs/research/methodology.md` calls this “Terrain-Based Flood Hazard Estimation” and states slope/topographic multi-criteria methods (lines 18, 149–185), but slope does not affect the equation and no terrain raster is sampled. It also gives Mangalam 308 m, 1.2°, 20 m, correctly; Kasipalayam is 290 m, .8°, 45 m. Correct any claim of terrain-derived calculation, river-flow coupling, gauge evidence, or physical depth. Cite the exact equation and static inputs above.

## 3. STERI and scenario calculations

### Actual implementations and invocation

There are two non-equivalent calculations:

1. **Dynamic STERI**: `components/steri/SteriWorkspace.tsx` calls `calculateSteri` for the workspace (lines 18–26, 64–75); its API path `app/api/steri/route.ts` imports and invokes that function (lines 2, 228, 306). `lib/steri/calculator.ts` imports `calculateDynamicSectorInputs` from `dynamic.ts` (lines 14–20) and computes per-sector aggregates (lines 71–108). This is the active `/steri` STERI implementation.
2. **Static what-if scenario estimator**: `app/scenarios/page.tsx` imports/calls `runScenarioWhatIfEngine` (lines 4, 11); the prototype’s scenario comparison handler also calls it (`app/terrain-map-prototype/page.tsx` line 4202). This is not the dynamic STERI calculator. The comparison UI separately uses flood and groundwater calculations too.

`lib/scenarios/engine.ts` is therefore active for the scenario estimator, but it should not be described as the STERI computation that powers `/steri`. `docs/research/methodology.md` lines 253–259 accurately notices two formulas, but conflates the What-If result with STERI if it presents both as equivalent formulations. The what-if function returns a manually assembled `overallSc`; it does not call `calculateSteri`.

### Dynamic STERI formula, weights, missingness

Default raw weights in `lib/steri/calculator.ts` lines 22–29:

| Component | Weight |
|---|---:|
| Pollution | 0.20 |
| Water quality | 0.20 |
| Flood | 0.15 |
| Groundwater | 0.15 |
| Industrial pressure | 0.15 |
| Complaint intensity | 0.15 |

The defaults sum to 1.00. For caller-supplied weights, `normalizeWeights` merges them with defaults and divides each by the sum, rounding each normalized weight to 4 decimals (`calculator.ts` 49–54). Thus a partial override changes the final weights of all unspecified components too. If total (\le0), defaults are returned. The calculation is (S_u=\operatorname{round}_{0.001}(\sum_{k=1}^6 w_kx_{u,k})) only when every positively weighted component is non-null; otherwise the score is null/UNAVAILABLE. The implementation loops and sums in JS order, then `toFixed(3)` (`calculator.ts` 79–98). Null components are not dropped and weights are not re-normalized per sector; this is fail-closed. Category thresholds are `<.20` LOW; `<.40` MODERATE; `<.60` HIGH; `<.80` VERY HIGH; otherwise CRITICAL, with null/nonfinite UNAVAILABLE (`calculator.ts` 31–38).

Input definitions/derivations are in `lib/steri/dynamic.ts`; inspect its functions and registries before ascribing field measurements. In the default non-synthetic path, unavailable environmental evidence may leave weighted components null and overall score unavailable. Optional demo mode allows synthetic sensor/unit/hotspot inputs (`calculator.ts` 110–133; `components/steri/SteriWorkspace.tsx` 145–152). The calculator records observed monitoring measurements only if qualifying inputs are actually supplied and observed complaints only if persisted geocoded reports are present (`calculator.ts` 116–122); OSM/building metadata is geometry, not environmental measurement (135–138). Therefore do not describe default composite scores as all-observed environmental measurements. Results are deterministic for fixed input state except timestamps/IDs and any external/current records passed into the calculation.

### Static what-if equations

Defaults and baseline constants are `lib/scenarios/engine.ts` lines 8–25. For merged percentage changes (r,f,i,g,p,w), the engine calculates and clamps to [0,1]:

\[
F=clip_{[0,1]}(.32+.006r-.003f),\quad
P=clip(.41+.005i+.004p),
G=clip(.55+.004g-.001r),\quad
W=clip(.45+.005p-.002f),
\]
\[
O=round_{0.01}(.20F+.25P+.20G+.20W+.15C),\quad C=.38.
\]

`wasteGenerationPctChange` is accepted/stored but unused; there is no dynamic industrial-pressure output. No normalization is applied. The five terms in (O) sum to 1.00, though they do not use six dynamic components: there is no industrial pressure term, and fixed complaints replace it. Component values in the comparison object are rounded to 2 decimals, while (O) uses the unrounded clamped intermediate scores before rounding (`engine.ts` 37–60, 62–108). It is deterministic for fixed parameters apart from generated `scenarioId` and timestamp (`engine.ts` 110–118). These are assumed sensitivity coefficients and fixed baselines, not empirical response functions or observed environmental readings.

**Unsupported/incorrect claims to fix:** do not say the What-If function is just another active implementation of the dynamic STERI score. Identify the route that produced each result. If reporting dynamic STERI, state six components, defaults/normalization, null-required-input rule, and the exact input mode. Do not describe its scores as validated or field-calibrated.

## 4. Groundwater baseline and scenarios

### Registry and full values

`lib/groundwater/firka-registry.ts` lines 22–568 contains 33 hard-coded entries. The code comments and UI label them CGWB 2024, but the repository contains no attached official source file or citation sufficient to verify that these exact 33 values were transcribed from the stated CGWB assessment. Treat the source attribution as **code-labelled, externally unverified**. Registry metadata provides annual extractable resource, total extraction, stage, category, and coordinates; these are administrative FIRKA point records, not well observations or aquifer surfaces. Units are ham per UI/source statements (`app/terrain-map-prototype/page.tsx` lines 4849, 5776; methodology lines 197–198).

The table below transcribes all registry records in declaration order. Source-line ranges are given per record; `R`=resource ham, `X`=extraction ham, `stage`=stored percentage, and `cat`=stored class. Each record’s fields are adjacent within its cited range in `lib/groundwater/firka-registry.ts`.

| FIRKA | R | X | Stage % | Class | Registry lines |
|---|---:|---:|---:|---|---:|
| TIRUPPUR NORTH | 3120.5 | 2939.51 | 94.2 | Critical | 27–38 |
| VELAMPALAYAM | 1850.2 | 2007.47 | 108.5 | Over Exploited | 43–54 |
| TIRUPPUR SOUTH | 2985.45 | 3355.65 | 112.4 | Over Exploited | 61–72 |
| NALLUR(T) | 2200.0 | 2312.2 | 105.1 | Over Exploited | 77–88 |
| SOUTH AVANASHIPALAYAM | 2750.0 | 2785.75 | 101.3 | Over Exploited | 93–104 |
| AVANASHI EAST | 2450.0 | 2116.8 | 86.4 | Semi Critical | 111–122 |
| AVINASHI WEST | 2300.0 | 1934.3 | 84.1 | Semi Critical | 127–138 |
| SEVUR | 1950.0 | 1550.25 | 79.5 | Semi Critical | 143–154 |
| PERUMANALLUR | 2100.0 | 1969.8 | 93.8 | Critical | 159–170 |
| UTHUKKULI | 2800.0 | 2576.0 | 92.0 | Critical | 177–188 |
| KUNNUTHUR | 1750.0 | 1422.75 | 81.3 | Semi Critical | 193–204 |
| PALLADAM | 3400.0 | 4012.0 | 118.0 | Over Exploited | 211–222 |
| SAMALAPURAM | 1900.0 | 1485.8 | 78.2 | Semi Critical | 227–238 |
| KARADIVAVI | 2250.0 | 2326.5 | 103.4 | Over Exploited | 243–254 |
| PONGALORE | 2600.0 | 2366.0 | 91.0 | Critical | 259–270 |
| KANGEYAM | 4200.0 | 2709.0 | 64.5 | Safe | 277–288 |
| NATHAKADAYUR | 2850.0 | 1744.2 | 61.2 | Safe | 293–304 |
| UHIYUR | 2150.0 | 1565.2 | 72.8 | Semi Critical | 309–320 |
| VELLAKOIL | 3900.0 | 2613.0 | 67.0 | Safe | 325–336 |
| SANGARANDAMPALAYAM | 2400.0 | 1401.6 | 58.4 | Safe | 341–352 |
| DHARAPURAM | 3750.0 | 2868.75 | 76.5 | Semi Critical | 359–370 |
| ALANGIYAM-DUP | 2420.12 | 1467.65 | 60.6 | Safe | 375–386 |
| KANNIVADI | 2900.0 | 1734.2 | 59.8 | Safe | 391–402 |
| KUNDADAM | 3100.0 | 2554.4 | 82.4 | Semi Critical | 407–418 |
| MOOLANUR | 3300.0 | 2184.6 | 66.2 | Safe | 423–434 |
| PONNAPURAM | 2500.0 | 1597.5 | 63.9 | Safe | 439–450 |
| UDUMALAIPETTAI | 4100.0 | 4419.8 | 107.8 | Over Exploited | 457–468 |
| GUDIMANGALAM | 3200.0 | 3059.2 | 95.6 | Critical | 473–484 |
| KURICHIKOTTAI | 2700.0 | 1844.1 | 68.3 | Safe | 489–500 |
| PEDDAPPAMPATTI | 2600.0 | 2210.0 | 85.0 | Semi Critical | 505–516 |
| PERIAVALAVADI | 2350.0 | 1504.0 | 64.0 | Safe | 521–532 |
| MADATHUKULAM | 3000.0 | 2226.0 | 74.2 | Semi Critical | 539–550 |
| THUNGAVI | 2450.0 | 1609.65 | 65.7 | Safe | 555–566 |

The source classification function uses `>=100` Over Exploited, else `>=90` Critical, else `>=70` Semi Critical, else Safe (`firka-registry.ts` lines 572–576). Baseline values and stored classifications are not recomputed on registry load. Simulation computes extraction as `Number((baseline extraction × multiplier).toFixed(2))`, then stage from that rounded extraction divided by resource and multiplied by 100, and rounds stage to one decimal; net balance is derived afterward (lines 618–653). Thus rounding is sequential, not full precision until display. Multipliers are not a universal fixed list in this calculation; UI choices include 0.8x, 1.0x, 1.2x (`app/terrain-map-prototype/page.tsx` lines 3913 onward), and scenario comparisons permit selected multiplier values.

For `TIRUPPUR SOUTH`, (3355.65/2985.45\times100=112.4\%) to one decimal, matching stored stage. The reported 0.1 ham discrepancy cannot be adjudicated without the manuscript’s exact numeric statement and the authoritative source table. Registry values should be quoted as stored; notably resource is 2,985.45 and extraction 3,355.65. No silent correction is justified.

**Mangalam discrepancy:** no Mangalam FIRKA appears among the 33 registry identifiers/names. “Mangalam Upstream Floodplain” is a flood sector, not a groundwater registry FIRKA. Therefore a “recorded Mangalam score” and its recomputation cannot be verified from this groundwater registry. The paper must identify the exact data row, formula, and calculation provenance; otherwise label this result unresolved and retain the recorded value unchanged. No evidence in the inspected manuscript artifacts identifies which Mangalam score or source row is intended.

**Zero baseline:** the registry baselines shown are positive. The audited stage computation divides by resource without an explicit zero-resource branch in the scenario calculation (`firka-registry.ts` lines 635–639). Do not claim general zero-baseline safety from a UI scenario that cannot supply zero. The distinct comparison helper may guard percentage deltas, but that does not establish protection in every groundwater path.

## 5. Pathway screening

The active trace UI in `app/terrain-map-prototype/page.tsx` uses local `public/geo/noyyal-river.geojson` (fetch around lines 1557–1595) and static/synthetic industrial unit/outfall registries. The trace function finds a closest point on every line segment and retains the smallest planar distance (`page.tsx` lines 138–168). This is vector geometry snapping, not a hydrologic flow-network solver. It checks `distanceMeters > MAX_OVERLAND_THRESHOLD_METERS` with threshold 2500 (lines 214, 288–311); exactly 2500 m remains accepted. Beyond it no overland connection is drawn and the interface says so.

Where linked downstream stations are formed, station ordering uses longitude (`station.lon > snap[0]`) and station distance uses direct point distance, not along-network downstream chainage; travel hours are `distance / DEFAULT_FLOW_VELOCITY_MPS / 3600`, rounded to one decimal (`page.tsx` lines 320–329). The nominal velocity is 0.25 m/s and uncertainty label is “±50%; uncalibrated heuristic velocity assumption” (`lib/attribution/engine.ts` lines 72–73); the prototype imports these values at page lines 18–19. This is not calibrated or measured flow speed.

Outfall values are synthetic/modelled proxies paired to facility IDs; provenance text says `${outfall.source}` and OSM river GIS (`page.tsx` 240–264, 283, 358–359). Coordinates, flow, pollutant, and concentration therefore do not establish surveyed discharge points or real pollutant releases. Missing outfall and missing river data return invalid/unavailable pathways; beyond-threshold snap is explicitly rejected (lines 240–311). In-range geometry is accepted as a visual path even though physical conveyance is not established.

**Conclusion:** this is geometric screening and a heuristic visual pathway/travel-time display. It does not model terrain drainage, verify a connected channel, solve pollutant transport, or establish a physical pollution pathway. Replace “pollution pathway/transport prediction” with “geometry-based screening visualization using simulated outfalls and assumed velocity.”

## 6. Evidence classes, provenance, and interface wording

The canonical source identifiers are not a six-class taxonomy. `lib/provenance/types.ts` lines 1–35 defines 8 output classes (`MEASURED`, `MODELLED`, `SIMULATED`, `ESTIMATED`, `DERIVED`, `OPEN_DATA`, `HISTORICAL`, `UNAVAILABLE`), 8 input bases (`VERIFIED_OBSERVATIONS`, `PERSISTED_REPORTS`, `OPEN_DATA_GEOMETRY`, `HISTORICAL_ASSESSMENT`, `STATIC_ESTIMATED_PARAMS`, `SYNTHETIC_DEMO`, `MIXED`, `UNAVAILABLE`), four measurement-availability states, and four uncertainty bases. `SourceBadge.tsx` lines 14–62 presents a separate legacy five-status vocabulary. `DataProvenanceCard.tsx` lines 53 onward displays canonical output class and source metadata. These are distinct layers, not mutually exclusive evidence classes.

| Quantity/layer | Actual source | Actual evidence class | Interface wording | Correct wording | File/line |
|---|---|---|---|---|---|
| Flood accumulation scalar/score | Hard-coded sector profiles + rainfall preset | Output MODELLED; inputs STATIC_ESTIMATED_PARAMS; measurements UNAVAILABLE | “Peak Index”; “Modelled Accumulation Index … m”; “Terrain-based” | “Modelled sector screening indicator (depth-labelled), not physical flood depth; static estimated parameters; no DEM/gauge/drainage input” | `lib/flood/engine.ts` 109–122, 152–165; prototype 3507–3511, 3623–3627, 3711 |
| River-flow tile | Preset constant, not consumed in score | Scenario metadata; not observation | “River Flow … m³/s” | “Preset-assumed river-flow value; unused in flood score and not observed” | engine 10–39, 109–122; prototype 3518–3523 |
| FIRKA baseline | Embedded registry; source label claims CGWB 2024 | Historical/administrative baseline claimed, but external provenance not established in repo; displayed baseline is not a live observation | “CGWB 2024 Official Baseline” | “Registry value labelled CGWB 2024; cited source/transcription not independently verified here” | `firka-registry.ts` 22–24; prototype 3786, 3913, 4849 |
| FIRKA centroid markers | Local registry coordinates | Derived/admin geometry (not well locations or official boundaries) | “CGWB 2024 Firka Centroids” | “Registry FIRKA reference points; not wells, polygons, or live measurements” | registry entry fields; prototype 5776; `docs/research/validation-matrix.md` 102–105 |
| Outfall/facility records | Simulated digital-twin registries | SIMULATED | “Modelled Outfall”; modelled pathway | “Synthetic demonstration outfall proxy; not verified facility/outfall inventory” | prototype 240–264, 5179–5182; STERI dynamic source registry references 124–133 |
| Travel time | Geometric point distance / 0.25 m/s | MODELLED estimate with uncalibrated heuristic | “Modelled travel: ~… hrs” | “Assumption-based travel-time estimate; no observed transport or channel routing” | prototype 320–329, 5225; `lib/attribution/engine.ts` 72–73 |
| Station metadata | `public/geo/tnpcb-noyyal-stations.json` | OPEN_DATA/metadata only; not measurements | Map/panel may say telemetry or station; card may show “Observed Confidence” | “Station location/metadata only unless actual readings are supplied; confidence wording must not imply observed confidence” | `lib/steri/calculator.ts` 135–138; `components/steri/SteriInspectorModal.tsx` 146 |
| Building count | Partial OSM footprints | OPEN_DATA geometry; derived count | OSM building sector count | “Count of mapped footprints in partial extract; not complete inventory or exposed buildings” | prototype 3637–3646 |
| Dynamic STERI score | Component registries, optional measured values/reports, or explicitly enabled demo values | MODELLED when complete; otherwise UNAVAILABLE; input basis may be SYNTHETIC_DEMO, VERIFIED_MEASUREMENTS, or UNAVAILABLE_MEASUREMENTS | STERI “risk” or component scores | Include active input mode and unavailable components; never imply measured composite | calculator 85–114, 116–138; workspace 242, 382–388 |
| Complaints | Persisted reports or seeded demo hotspots | DERIVED from persisted reports or SIMULATED demo; unavailable absent input | Complaint intensity/count | State source, filtering, and whether the value is seeded or observed user reports | calculator 120–133; flood engine 129–145 |

### Three reported labelling problems and further mismatches

The repository itself supports at least these three high-priority wording problems: (1) “Peak Index” is displayed with metres and the detail says “Accumulation Index,” while the value is not physical depth; (2) embedded FIRKA values are worded as “CGWB 2024 Official Baseline” although this repository does not contain the official source table needed to verify transcription; (3) “Observed Confidence” is used as a UI label for a unit confidence value, without establishing observed/calibrated confidence (`SteriInspectorModal.tsx` line 146). These should be checked against the paper’s exact reported trio; the manuscript text furnished in the repository does not identify a separate numbered list of three.

Additional mismatches: “terrain-based” can imply sampled terrain although no DEM is consumed; river flow is displayed beside a score but ignored by its formula; station metadata/coordinates can be mistaken for environmental readings; and simulated outfall paths can be read as physical conveyance. Interface wording must be corrected or explicitly caveated in the manuscript.

The fail-closed canonical adapters do normalize unknown/missing provenance to UNAVAILABLE and avoid promoting ambiguous tokens to MEASURED/HISTORICAL (`lib/provenance/adapters.ts` 72–115). However, the existence of this adapter does not establish that every source/quantity in the product passes through it; legacy types and status badges remain (`types.ts` 79–95, `SourceBadge.tsx` 14–62). Manuscript should say “the canonical provenance adapter fails closed for the records routed through it,” not “the application universally enforces fail-closed provenance,” absent a complete call-site audit proving universal coverage.

## 7. Validation record

Repository artifacts currently visible include `docs/research/validation-matrix.md`, `docs/research/figures/fig-01` through `fig-08` (PNG/SVG variants), `playwright-report/index.html`, and `test-results/.last-run.json`. The matrix explicitly says all 27 manual protocol cases are NOT RUN (0/27), and figure capture is not equivalent to those cases (`validation-matrix.md` lines 39–59). No original validation results JSON or run report documenting the special 27-case status was found among the named research artifacts in the accessible file inventory. The existing Playwright report is a generated HTML artifact; its presence alone cannot establish that its run is the requested original validation record or that the corrected assertion was rerun.

Accordingly, preserve the requested audit record exactly as follows if supported by the author’s separate original result JSON/run report: **27 recorded cases; 26 original automated PASS; 1 original automated FAIL; VAL-FLD-03 visually verified against captured text; the corrected Unicode assertion checked against captured text only; no browser rerun after the correction.** Do not report 27/27 automated passes. In the accessible repository evidence, these particular counts and correction history are **not independently verifiable**; obtain/cite the original result JSON, captured text, and run report before calling them repository-verified. The matrix’s current NOT RUN state conflicts with any blanket statement that 27 interactive/manual cases were completed; distinguish the separate automated run from the manual matrix.

## 8. Required manuscript corrections

| Manuscript topic/section | Required correction | Supporting source |
|---|---|---|
| Abstract and contribution | Call this a software decision-support prototype; remove claims of field-validated flood depth, measured pollution transport, or verified environmental outcomes. State that this audit found static/hypothetical flood screening, synthetic pathway inputs, and embedded administrative groundwater values. | Flood engine 152–165; prototype 288–359; groundwater registry 22–24 |
| Flood methods | Replace terrain-derived/multi-criteria depth wording with exact (E,R,P,A,Q) equations above; list all six profiles and scenario presets; explicitly state slope, duration, and river-flow values do not enter the score; define high-risk count (Q\ge.60); call (A) an indicator, not depth. | `lib/flood/engine.ts` 10–39, 51–150 |
| STERI methods | Name the route and implementation per result. `/steri` uses six-component `calculateSteri`; `/scenarios` and prototype scenario comparison use hard-coded what-if equations. Report weights, normalization, null handling, rounding, and demo/measurement mode. Do not combine or interchange formulas. | `lib/steri/calculator.ts` 22–54, 71–114; `lib/scenarios/engine.ts` 8–60; call paths cited above |
| Scenario interpretation | Describe sensitivity outputs as deterministic calculations under fixed baseline assumptions (except timestamp/ID), not predictions. Note waste-generation input is unused and no environmental observations feed the static what-if equations. | `lib/scenarios/engine.ts` 37–60, 110–118 |
| Groundwater data and results | Include all 33 registry values only as code-stored values; verify source transcription independently before calling them official CGWB values. Preserve reported 0.1 ham and Mangalam 0.01 discrepancies as unresolved until manuscript row/formula/source are supplied; do not silently alter results. | `lib/groundwater/firka-registry.ts` 22–568, 572–653 |
| Pathway/transport methods | Replace physical pathway/transport assertions with geometry-based screening description; name 2,500 m threshold, nearest point-on-segment snapping, synthetic outfall provenance, longitude downstream heuristic, 0.25 m/s assumption, ±50% uncalibrated uncertainty, and out-of-range rejection. | prototype 138–168, 214, 240–359; attribution engine 72–73 |
| Provenance framework | Do not describe six evidence classes as the source schema. Distinguish 8 output labels, 8 input bases, measurement availability, and uncertainty basis. Limit fail-closed claim to canonical adapter paths. Audit labels/table rows against the actual source and UI table in §6. | `lib/provenance/types.ts` 1–35, 66–95; adapters 72–115, 232–244 |
| Validation | State 26/27 original automated pass and one fail only if original run artifacts substantiate them; VAL-FLD-03 is visual text verification; corrected Unicode assertion is captured-text-only; no browser rerun. Clearly separate those facts from the matrix’s 0/27 manual NOT RUN state. Never say 27/27 automated. | `docs/research/validation-matrix.md` 39–59 plus original run artifacts (not located in this audit) |

## 9. Unresolved from this repository

1. Whether all 33 groundwater figures and coordinates match the named official CGWB report; source table citation/transcription provenance is absent here.
2. Which reported “Mangalam score” and formula produced the claimed 0.01 discrepancy; no Mangalam groundwater FIRKA exists in the registry.
3. Exact source and direction of the manuscript’s 0.1 ham discrepancy without its exact claim/table cell and underlying source.
4. Whether the manuscript’s claimed validation record (27 cases, 26 PASS/1 FAIL, visual/captured-text checks, no rerun) is represented by separate external original artifacts. Those specific records were not found in the accessible repository inventory, and current validation matrix explicitly remains 0/27 NOT RUN.
5. Whether any current upstream groundwater API supplied additional data in a prior run; this audit did not access network or database.
6. Which three labelling problems the manuscript itself enumerates, if different from the three interface issues identified in §6; the repository manuscript does not enumerate them as such.
7. Runtime browser behavior and exact application UI appearance at this HEAD; no browser rerun was performed.

## 10. Classification of manuscript claims

### Verified facts

- HEAD, branch and clean Git status as recorded in §1.
- Flood equations, constants, six sector profiles, scenario metadata, thresholds, and high-risk condition as transcribed from the engine.
- Active dynamic STERI and separate what-if call paths; their formulas, weights, normalization, and missing-input behavior as implemented.
- 33 embedded groundwater rows, stored values, category code, and simulation rounding order.
- Pathway threshold, geometry snapping, heuristic velocity, synthetic inputs, and the fact that it is not physical transport modelling.
- Canonical provenance identifier sets and fail-closed normalization behavior for canonical adapter calls.
- Current validation matrix states 0/27 manual cases recorded as run; figures do not count as those cases.

### Partially verified facts

- “CGWB 2024” as the registry’s own label, but not the actual official source/transcription.
- Application-level fail-closed provenance: adapters support this behavior, but not every layer/UI is demonstrated to route through them.
- Interface labelling problems: source wording is present, but the manuscript’s claimed named set of three is not available for exact one-to-one matching.
- The requested 26 PASS / 1 FAIL record and captured-text corrections, if the author’s separate originals exist; not verified from found repository artifacts.

### Unverified claims

- External authenticity/currentness of CGWB data; whether listed values are official 2024 records.
- Physical flood depths, river-connected pollution pathways, measured pollutant travel times, field-calibrated risk scores, and environmental outcome claims.
- The specific Mangalam groundwater discrepancy and its cause.
- Any assertion of 27/27 automated passes or a browser rerun after the Unicode assertion correction.

### Incorrect manuscript statements if present

- Flood output is a physically estimated flood depth, terrain-derived raster result, or hydrodynamic forecast.
- Flood score uses slope, rainfall duration, measured river flow, gauges, sampled DEM, or drainage network.
- Dynamic STERI and static What-If are the same calculation or interchangeable implementations.
- Static What-If outputs are data-driven/observed predictions or use all six dynamic STERI components.
- Geometric trace output demonstrates actual discharge, connected drainage, or pollutant transport.
- The current source schema consists of six provenance/evidence identifiers, or every application datum is guaranteed to pass through canonical fail-closed normalization.
- 27/27 automated validation passes, or browser rerun after the Unicode correction.

