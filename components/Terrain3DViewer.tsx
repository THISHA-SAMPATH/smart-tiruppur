import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { GroundwaterZone, LedgerUnit } from "@/lib/types";
import type { SteriCityOverview } from "@/lib/steri/types";
import { CGWB_TIRUPPUR_FIRKAS } from "@/lib/groundwater/firka-registry";
import {
  buildFigureExportMetadata,
  isTraceVisualActive,
} from "@/lib/digital-twin/integrity-controls";
import type { IndustrialOutfallConnection, OutfallRouteSummary } from "@/lib/digital-twin/industrial";
import { MAX_OUTFALL_SNAP_METERS, parseWaterwayLines } from "@/lib/digital-twin/waterway-network";
import { BuildingGISDataset, LayerBuilderContext, HydrologyGISDataset, RoadGISDataset, TerrainGrid } from "@/lib/digital-twin/types";
import { buildTerrainLayer } from "@/lib/digital-twin/terrain";
import {
  describeTerrainSource,
  loadRealTiruppurTerrainGrid,
  type TerrainSourceSummary,
} from "@/lib/digital-twin/dem-grid";
import { buildHydrologyLayers, buildSimulatedSourceTransport, parseGeoJSONToHydrologyDataset, resolveHydrologyHitByFaceIndex, SimulatedTransportParticle, TRANSPORT_PARTICLE_SURFACE_OFFSET } from "@/lib/digital-twin/hydrology";
import { buildFirkaGroundwaterOverlay, buildSteriRiskOverlay, resolveFirkaHitByFaceIndex } from "@/lib/digital-twin/overlays";
import { buildRoadsLayer, parseGeoJSONToRoadDataset, resolveRoadHitByFaceIndex } from "@/lib/digital-twin/roads";
import {
  applyBuildingViewModeScale,
  buildUrbanLayer,
  parseGeoJSONToBuildingDataset,
  resolveBuildingHitByFaceIndex,
  summarizeBuildingGeoJsonPipeline,
  type BuildingDatasetCountSummary,
  VIEW_MODE_25D_HEIGHT_SCALE,
  VIEW_MODE_3D_HEIGHT_SCALE,
} from "@/lib/digital-twin/urban";
import { STERI_SECTORS } from "@/lib/steri/dynamic";
import {
  applyIndustrialTraceHighlight,
  buildIndustrialLayer,
  pointOnRoute,
  resolveIndustrialUnitHit,
  resolveOutfallHit,
} from "@/lib/digital-twin/industrial";
import {
  buildSensorLayer,
  parseTNPCBStationsJson,
  resolveStationHit,
  sampleGroundedWorldPosition,
  type TNPCBStationMetadata,
} from "@/lib/digital-twin/sensors";
import { buildInfrastructureLayer } from "@/lib/digital-twin/infrastructure";
import { buildVegetationLayer } from "@/lib/digital-twin/vegetation";
import SourceBadge, { SourceType } from "@/components/provenance/SourceBadge";
import type { CanonicalProvenance } from "@/lib/provenance/types";
import { buildCanonicalProvenance } from "@/lib/provenance/adapters";
import {
  elevationMetersToWorldY,
  geoTo3D,
  getVerticalExaggeration,
  inspectTerrainElevation,
  sampleTiruppurElevation,
  setActiveTerrainGrid,
  vector3DToGeo,
  WORLD_SCALE,
} from "@/lib/geo/projection";
import {
  createRendererCleanupRegistry,
  disposeObject3DResources,
  filterVisibleTargets,
  hasHoverTooltipChanged,
  partitionSelectableTargets,
  setSubtreeMaterialOpacity,
  shouldProcessPointerMove,
} from "@/lib/digital-twin/renderer-lifecycle";
import { createPointerGestureClassifier } from "@/lib/digital-twin/pointer-gestures";
import { loadCachedGeoJson } from "@/lib/digital-twin/request-lifecycle";

// Compatibility exports for terrain page consumers; implementation remains centralized.
export {
  geoTo3D,
  sampleRealElevationMeters,
  sampleTiruppurElevation,
  vector3DToGeo,
} from "@/lib/geo/projection";

/** Constant-width line that stays visible on a projector; WebGL's own lines are 1 px. */
function buildTraceLine(points: THREE.Vector3[]): Line2 {
  const line = new Line2(
    new LineGeometry().setPositions(points.flatMap((p) => [p.x, p.y + 0.03, p.z])),
    new LineMaterial({ color: 0xd55e00, linewidth: 5, transparent: true, opacity: 0.95 }),
  );
  line.name = "Trace_Route_Line";
  line.renderOrder = 6;
  return line;
}

function describeRoute(summary: OutfallRouteSummary | undefined): string {
  if (!summary) return "";
  const metres = Math.round(summary.distanceMeters ?? 0).toLocaleString("en-US");
  const limit = MAX_OUTFALL_SNAP_METERS.toLocaleString("en-US");
  switch (summary.status) {
    case "AVAILABLE":
      return `Nearest mapped waterway: ${summary.waterwayName}, ${metres} m away. The route follows mapped lines downstream.`;
    case "TOO_FAR":
      return `No route drawn. The nearest mapped waterway is ${metres} m away, beyond the ${limit} m limit.`;
    default:
      return "No route drawn. No mapped waterway data is loaded.";
  }
}

/** Round distances for the scale bar, in kilometres. */
const SCALE_BAR_STEPS_KM = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20];
const SCALE_BAR_MAX_PX = 90;

export type LightingPreset = "day" | "dusk" | "night";
export type UserRoleOverlay = "REGULATOR" | "GROUNDWATER_OFFICER" | "INDUSTRY" | "CITIZEN" | "ADMIN";

export interface LayerToggles {
  terrain: boolean;
  contours: boolean;
  river: boolean;
  units: boolean;
  sensors: boolean;
  groundwater: boolean;
  floodRisk: boolean;
  pollution: boolean;
  dischargePaths?: boolean;
  sourceSensorInfluence?: boolean;
  steriRisk?: boolean;
  citizenIssues?: boolean;
  drainage?: boolean;
  roads?: boolean;
  urbanRoads?: boolean;
  buildings?: boolean;
  infrastructure?: boolean;
  vegetation?: boolean;
}

export type UnitStatusType = "COMPLIANT" | "WARNING" | "INVESTIGATE" | "OFFLINE";

export interface TNPCBStationsCoverageSummary {
  totalCount: number;
  renderedCount: number;
  outOfCanvasStations: TNPCBStationMetadata[];
}

export interface SelectedNodeInfo {
  id: string;
  name: string;
  type:
    | "sensor"
    | "unit"
    | "outfall"
    | "cluster"
    | "groundwater"
    | "terrain"
    | "steri_risk"
    | "road"
    | "building"
    | "hydrology";
  designation?: string;
  status?: UnitStatusType | string;
  statusSymbol?: string;
  compliance?: string;
  reusePercent?: number;
  flowRate?: number;
  latitude?: number;
  longitude?: number;
  elevationMeters?: number;
  firkaName?: string;
  drainageBasin?: string;
  ph?: number;
  ec?: number;
  turbidity?: number;
  confidence?: number;
  topSource?: string;
  lastEventId?: string;

  // STERI Risk fields
  steriScore?: number;
  riskCategory?: string;
  dominantFactorLabel?: string;
  componentScores?: {
    pollution: number | null;
    waterQuality: number | null;
    flood: number | null;
    groundwater: number;
    industrialPressure: number | null;
    complaintIntensity: number | null;
  };
  provenance?: {
    realDataSources: string[];
    openDataMetadataSources?: string[];
    simulatedDataSources: string[];
    derivedDataSources: string[];
    historicalDataSources: string[];
  };
  outputProvenance?: "MODELLED" | "UNAVAILABLE";
  inputBasis?: string;
  hasSyntheticInputs?: boolean;
  hasMeasuredSensorInputs?: boolean;
  componentProvenance?: Record<
    "pollution" | "waterQuality" | "flood" | "groundwater" | "industrialPressure" | "complaintIntensity",
    { sourceType: string; sourceDescription: string }
  >;
  recommendation?: string;
  timestamp?: string;
  scenario?: SteriCityOverview["scenario"];
  baselineSteriScore?: number | null;
  scenarioDelta?: number | null;
  buildingCount?: number | null;
  industrialUnitCount?: number | null;
  simulatedSensorAssociations?: number;
  isSimulated?: boolean;
  canonicalProvenance?: CanonicalProvenance | null;
  raw?: any;
}

export type InteractionAnalysisMode = "EXPLORE" | "TRACE" | "RISK";

interface Terrain3DViewerProps {
  lighting: LightingPreset;
  autoRotate: boolean;
  floodIntensity?: number; // 0 to 1
  role?: UserRoleOverlay;
  layers: LayerToggles;
  interactionMode?: InteractionAnalysisMode;
  selectedNode?: SelectedNodeInfo | null;
  viewMode?: "2.5D" | "3D" | "TABLE";
  focusPosition?: { x: number; y: number; z: number } | null;
  steriOverview?: SteriCityOverview | null;
  steriBaseline?: SteriCityOverview | null;
  groundwaterZones?: GroundwaterZone[];
  groundwaterUnavailable?: boolean;
  terrainSourceMode?: "REAL_DEM" | "PROCEDURAL_FALLBACK";
  onTerrainSourceChange?: (summary: TerrainSourceSummary) => void;
  onStationsCoverageChange?: (summary: TNPCBStationsCoverageSummary) => void;
  onBuildingSummaryChange?: (summary: BuildingDatasetCountSummary | null) => void;
  onSelectNode: (node: SelectedNodeInfo | null) => void;
  onExitTrace?: () => void;
}

export default function Terrain3DViewer({
  lighting,
  autoRotate,
  floodIntensity = 0,
  layers,
  interactionMode = "EXPLORE",
  selectedNode,
  viewMode = "2.5D",
  focusPosition,
  steriOverview,
  steriBaseline,
  groundwaterZones = [],
  groundwaterUnavailable = false,
  terrainSourceMode = "REAL_DEM",
  onTerrainSourceChange,
  onStationsCoverageChange,
  onBuildingSummaryChange,
  onSelectNode,
  onExitTrace,
}: Terrain3DViewerProps) {
  const threeHostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  // Layer Groups
  const terrainGroupRef = useRef<THREE.Group>(new THREE.Group());
  const contourGroupRef = useRef<THREE.Group>(new THREE.Group());
  const riverGroupRef = useRef<THREE.Group>(new THREE.Group());
  const drainageGroupRef = useRef<THREE.Group>(new THREE.Group());
  const roadsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const osmRoadsGroupRef = useRef<THREE.Group | null>(null);
  const tngisRoadsGroupRef = useRef<THREE.Group | null>(null);
  const buildingsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const unitsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const dischargePathsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const infrastructureGroupRef = useRef<THREE.Group>(new THREE.Group());
  const vegetationGroupRef = useRef<THREE.Group>(new THREE.Group());
  const sensorsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const groundwaterGroupRef = useRef<THREE.Group>(new THREE.Group());
  const steriRiskGroupRef = useRef<THREE.Group>(new THREE.Group());
  const floodMeshRef = useRef<THREE.Mesh | null>(null);
  const pollutionPlumeGroupRef = useRef<THREE.Group>(new THREE.Group());
  const sourceSensorInfluenceGroupRef = useRef<THREE.Group>(new THREE.Group());
  const riverFlowArrowsGroupRef = useRef<THREE.Group>(new THREE.Group());
  const clusterGroupRef = useRef<THREE.Group>(new THREE.Group());
  const traceHighlightGroupRef = useRef<THREE.Group>(new THREE.Group());
  const selectionRingGroupRef = useRef<THREE.Group>(new THREE.Group());

  const interactiveObjectsRef = useRef<THREE.Object3D[]>([]);
  const clickTargetsRef = useRef<THREE.Object3D[]>([]);
  const hoverTargetsRef = useRef<THREE.Object3D[]>([]);
  const terrainMeshRef = useRef<THREE.Mesh | null>(null);
  const riverCurveRef = useRef<THREE.CatmullRomCurve3 | null>(null);
  const outfallConnectionByUnitIdRef = useRef<Map<string, IndustrialOutfallConnection>>(new Map());
  const outfallRoutesRef = useRef<Map<string, OutfallRouteSummary>>(new Map());
  const [traceNote, setTraceNote] = useState("");
  /** Changes after each scene build, so an active trace is redrawn on the new routes. */
  const [sceneRevision, setSceneRevision] = useState(0);
  const minimapCameraRef = useRef<SVGGElement | null>(null);
  const scaleBarRef = useRef<HTMLDivElement | null>(null);
  const scaleLabelRef = useRef<HTMLDivElement | null>(null);
  const interactionModeRef = useRef<InteractionAnalysisMode>(interactionMode);
  interactionModeRef.current = interactionMode;
  const activeTerrainGridRef = useRef<TerrainGrid | null>(null);
  const hoveredMeshRef = useRef<THREE.Object3D | null>(null);
  const onTerrainSourceChangeRef = useRef(onTerrainSourceChange);
  onTerrainSourceChangeRef.current = onTerrainSourceChange;
  const onStationsCoverageChangeRef = useRef(onStationsCoverageChange);
  onStationsCoverageChangeRef.current = onStationsCoverageChange;
  const onBuildingSummaryChangeRef = useRef(onBuildingSummaryChange);
  onBuildingSummaryChangeRef.current = onBuildingSummaryChange;
  const onSelectNodeRef = useRef(onSelectNode);
  onSelectNodeRef.current = onSelectNode;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;

  const [hoveredTooltip, setHoveredTooltip] = useState<{
    x: number;
    y: number;
    name: string;
    value: string;
    badgeType: SourceType;
  } | null>(null);
  const lastHoverTooltipRef = useRef<{
    x: number;
    y: number;
    name: string;
    value: string;
    badgeType: SourceType;
  } | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Lerp Camera Animation Target
  const targetCamPosRef = useRef<THREE.Vector3 | null>(null);
  const targetLookAtRef = useRef<THREE.Vector3 | null>(null);

  // Load all geographic sources as one bundle so the Three.js scene does not
  // initialize repeatedly with a partially loaded river/road/building dataset.
  const [gisDatasets, setGisDatasets] = useState<{
    hydro: HydrologyGISDataset | null;
    roads: RoadGISDataset | null;
    urbanRoads: RoadGISDataset | null;
    buildings: BuildingGISDataset | null;
    rawBuildingGeoJsons: any[];
    tnpcbStations: TNPCBStationMetadata[];
    terrainGrid: TerrainGrid | null;
  } | null>(null);

  const hydroGisDataset = gisDatasets?.hydro ?? null;
  const roadsGisDataset = gisDatasets?.roads ?? null;
  const urbanRoadsGisDataset = gisDatasets?.urbanRoads ?? null;
  const buildingsGisDataset = gisDatasets?.buildings ?? null;
  const activeTerrainDataset = gisDatasets?.terrainGrid ?? null;

  useEffect(() => {
    let isMounted = true;

    Promise.all([
      loadCachedGeoJson<any>("/geo/noyyal-river.geojson"),
      loadCachedGeoJson<any>("/api/local-data/tngis-roads"),
      loadCachedGeoJson<any>("/geo/tiruppur-urban-roads.geojson"),
      loadCachedGeoJson<any>("/geo/tiruppur-buildings.geojson"),
      loadCachedGeoJson<any>("/geo/tiruppur-urban-buildings.geojson"),
      loadCachedGeoJson<any>("/geo/tiruppur-buildings-expanded-urban-extent.geojson"),
      loadCachedGeoJson<any>("/geo/tnpcb-noyyal-stations.json"),
      terrainSourceMode === "PROCEDURAL_FALLBACK"
        ? Promise.resolve(null)
        : loadRealTiruppurTerrainGrid(),
    ]).then(([hydroData, roadsData, urbanRoadsData, b1, b2, b3, tnpcbData, terrainGrid]) => {
      if (!isMounted) return;

      const hydro = hydroData
        ? parseGeoJSONToHydrologyDataset(hydroData, "OpenStreetMap", "OPEN_DATA")
        : null;
      const roads = roadsData
        ? parseGeoJSONToRoadDataset(roadsData, "TNGIS", "REAL")
        : null;
      const urbanRoads = urbanRoadsData
        ? parseGeoJSONToRoadDataset(urbanRoadsData, "OpenStreetMap", "OPEN_DATA")
        : null;
      const buildingGeoJSONs = [b1, b2, b3].filter(Boolean);
      const buildings = buildingGeoJSONs.length > 0
        ? parseGeoJSONToBuildingDataset(...buildingGeoJSONs)
        : null;
      const tnpcbStations = tnpcbData ? parseTNPCBStationsJson(tnpcbData) : [];

      setActiveTerrainGrid(terrainGrid);
      onTerrainSourceChangeRef.current?.(describeTerrainSource(terrainGrid));
      setGisDatasets({
        hydro,
        roads,
        urbanRoads,
        buildings,
        rawBuildingGeoJsons: buildingGeoJSONs,
        tnpcbStations,
        terrainGrid,
      });
    });

    return () => {
      isMounted = false;
    };
  }, [terrainSourceMode]);

  // Handle View Mode Toggling (2.5D Restrained Slabs & Mapped River Corridor vs 3D Focused Extrusions)
  useEffect(() => {
    if (!cameraRef.current || !controlsRef.current || !buildingsGroupRef.current || !riverGroupRef.current) return;

    if (viewMode === "2.5D") {
      applyBuildingViewModeScale(buildingsGroupRef.current, VIEW_MODE_25D_HEIGHT_SCALE);
      buildingsGroupRef.current.scale.set(1.0, 1.0, 1.0);
      riverGroupRef.current.scale.set(1.0, 1.0, 1.0);
    } else {
      applyBuildingViewModeScale(buildingsGroupRef.current, VIEW_MODE_3D_HEIGHT_SCALE);
      buildingsGroupRef.current.scale.set(1.0, 1.0, 1.0);
      riverGroupRef.current.scale.set(1.0, 1.0, 1.0);
    }

    // Direct urban core target (11.1085°N, 77.3411°E) in 3D world space
    const cityCenter = geoTo3D(11.1085, 77.3411, 0);
    const targetX = cityCenter.x;
    const targetY = cityCenter.y;
    const targetZ = cityCenter.z;

    if (viewMode === "2.5D") {
      targetCamPosRef.current = new THREE.Vector3(targetX, targetY + 14.0, targetZ + 12.0);
      targetLookAtRef.current = new THREE.Vector3(targetX, targetY, targetZ);
    } else if (viewMode === "3D") {
      targetCamPosRef.current = new THREE.Vector3(targetX, targetY + 9.5, targetZ + 11.5);
      targetLookAtRef.current = new THREE.Vector3(targetX, targetY + 0.3, targetZ);
    }
  }, [viewMode, buildingsGisDataset, hydroGisDataset]);

  // Smooth Camera Fly-To when focusPosition changes (placed after viewMode so search fly-to wins)
  useEffect(() => {
    if (focusPosition && cameraRef.current && controlsRef.current) {
      targetCamPosRef.current = new THREE.Vector3(focusPosition.x + 12, focusPosition.y + 14, focusPosition.z + 16);
      targetLookAtRef.current = new THREE.Vector3(focusPosition.x, focusPosition.y, focusPosition.z);
    }
  }, [focusPosition]);

  // Sync OrbitControls auto-rotation without recreating WebGLRenderer or scene geometry.
  useEffect(() => {
    autoRotateRef.current = autoRotate;
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  // Layer Visibility
  useEffect(() => {
    layersRef.current = layers;
    terrainGroupRef.current.visible = layers.terrain;
    contourGroupRef.current.visible = layers.contours;
    riverGroupRef.current.visible = layers.river;
    drainageGroupRef.current.visible = Boolean(layers.drainage);
    roadsGroupRef.current.visible = Boolean(layers.roads || layers.urbanRoads);
    if (tngisRoadsGroupRef.current) tngisRoadsGroupRef.current.visible = Boolean(layers.roads);
    if (osmRoadsGroupRef.current) osmRoadsGroupRef.current.visible = Boolean(layers.urbanRoads);
    buildingsGroupRef.current.visible = Boolean(layers.buildings);
    unitsGroupRef.current.visible = layers.units;
    dischargePathsGroupRef.current.visible = Boolean(layers.dischargePaths);
    infrastructureGroupRef.current.visible = Boolean(layers.infrastructure);
    vegetationGroupRef.current.visible = Boolean(layers.vegetation);
    sensorsGroupRef.current.visible = layers.sensors;
    groundwaterGroupRef.current.visible = layers.groundwater;
    steriRiskGroupRef.current.visible = Boolean(layers.steriRisk);
    if (floodMeshRef.current) floodMeshRef.current.visible = layers.floodRisk;
    pollutionPlumeGroupRef.current.visible = layers.pollution;
    sourceSensorInfluenceGroupRef.current.visible = Boolean(layers.sourceSensorInfluence);
  }, [layers]);

  // API-fed STERI overlays: terrain-draped spatial risk fills with terrain-conforming perimeter outlines.
  useEffect(() => {
    const group = steriRiskGroupRef.current;
    interactiveObjectsRef.current = interactiveObjectsRef.current.filter((object) => object.userData.type !== "steri_risk");
    disposeObject3DResources(group, { activeSceneRoot: sceneRef.current, clearChildren: true });
    if (!steriOverview) {
      const partitioned = partitionSelectableTargets(interactiveObjectsRef.current, terrainMeshRef.current);
      clickTargetsRef.current = partitioned.clickTargets;
      hoverTargetsRef.current = partitioned.hoverTargets;
      return;
    }

    const activeGrid = gisDatasets?.terrainGrid ?? null;
    setActiveTerrainGrid(activeGrid);
    const selectedSectorId = selectedNode?.type === "steri_risk" ? selectedNode.id : null;
    const steriRes = buildSteriRiskOverlay(
      { geoTo3D, terrainGrid: activeGrid },
      { steriOverview, steriBaseline, selectedSectorId },
    );

    group.add(...steriRes.group.children);
    for (const mesh of steriRes.interactiveMeshes) {
      interactiveObjectsRef.current.push(mesh);
    }
    const partitioned = partitionSelectableTargets(interactiveObjectsRef.current, terrainMeshRef.current);
    clickTargetsRef.current = partitioned.clickTargets;
    hoverTargetsRef.current = partitioned.hoverTargets;
  }, [steriOverview, steriBaseline, selectedNode, gisDatasets]);

  // Modelled FIRKA Groundwater Overlays: terrain-draped conceptual zones only rendered when live /api/groundwater/zones data is available.
  useEffect(() => {
    const group = groundwaterGroupRef.current;
    interactiveObjectsRef.current = interactiveObjectsRef.current.filter(
      (object) => object.userData?.type !== "groundwater",
    );
    disposeObject3DResources(group, { activeSceneRoot: sceneRef.current, clearChildren: true });

    if (!gisDatasets || groundwaterUnavailable || groundwaterZones.length === 0) {
      const partitioned = partitionSelectableTargets(interactiveObjectsRef.current, terrainMeshRef.current);
      clickTargetsRef.current = partitioned.clickTargets;
      hoverTargetsRef.current = partitioned.hoverTargets;
      return;
    }

    setActiveTerrainGrid(gisDatasets.terrainGrid);
    const firkaRes = buildFirkaGroundwaterOverlay(
      { geoTo3D, terrainGrid: gisDatasets.terrainGrid },
      { groundwaterZones, firkaMetadataList: CGWB_TIRUPPUR_FIRKAS },
    );

    group.add(...firkaRes.group.children);
    for (const mesh of firkaRes.interactiveMeshes) {
      interactiveObjectsRef.current.push(mesh);
    }

    const partitioned = partitionSelectableTargets(interactiveObjectsRef.current, terrainMeshRef.current);
    clickTargetsRef.current = partitioned.clickTargets;
    hoverTargetsRef.current = partitioned.hoverTargets;
  }, [gisDatasets, groundwaterZones, groundwaterUnavailable]);

  const minimapPaths = useMemo(
    () =>
      parseWaterwayLines(hydroGisDataset).map((line, index) => ({
        key: `${line.id}-${index}`,
        main: line.name.startsWith("Noyyal"),
        d: line.points
          .map(([lon, lat], i) => {
            const p = geoTo3D(lat, lon, 0);
            return `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.z.toFixed(1)}`;
          })
          .join(""),
      })),
    [hydroGisDataset],
  );

  const traceActive = isTraceVisualActive({ interactionMode, selectedNode, layers });

  // TRACE Mode Highlight & Visually De-emphasize Unrelated Objects
  useEffect(() => {
    const traceGroup = traceHighlightGroupRef.current;
    disposeObject3DResources(traceGroup, { activeSceneRoot: sceneRef.current, clearChildren: true });

    const selectedUnitId =
      selectedNode?.type === "unit"
        ? selectedNode.id
        : selectedNode?.type === "outfall"
        ? selectedNode.raw?.unit?.unit_id
        : null;

    if (traceActive && selectedUnitId) {
      // 1. Visually de-emphasize unrelated objects (deduplicated across shared materials)
      setSubtreeMaterialOpacity(buildingsGroupRef.current, { transparent: true, opacity: 0.12 });
      setSubtreeMaterialOpacity(roadsGroupRef.current, { transparent: true, opacity: 0.14 });

      // 2. Highlight target unit via single-allocation InstancedMesh matrix update
      const activeUnitPos = applyIndustrialTraceHighlight(unitsGroupRef.current, selectedUnitId);
      if (activeUnitPos) {
        targetCamPosRef.current = new THREE.Vector3(activeUnitPos.x + 12, activeUnitPos.y + 14, activeUnitPos.z + 16);
        targetLookAtRef.current = new THREE.Vector3(activeUnitPos.x, activeUnitPos.y, activeUnitPos.z);
      }

      // 3. Draw the route only when the shared distance rule allows one, along mapped waterways.
      const connection = outfallConnectionByUnitIdRef.current.get(selectedUnitId);
      if (connection) {
        traceGroup.add(buildTraceLine([connection.outfallPosition, ...connection.route.points]));
      }
      setTraceNote(describeRoute(outfallRoutesRef.current.get(selectedUnitId)));
    } else {
      // Restore normal visual presentation (deduplicated across shared materials)
      setSubtreeMaterialOpacity(buildingsGroupRef.current, { transparent: false, opacity: 1.0 });
      const seenRoadMats = new Set<THREE.Material>();
      roadsGroupRef.current.traverse((child) => {
        const withMat = child as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
        const mats = Array.isArray(withMat.material) ? withMat.material : withMat.material ? [withMat.material] : [];
        for (const mat of mats) {
          if (mat instanceof THREE.Material && !seenRoadMats.has(mat)) {
            seenRoadMats.add(mat);
            mat.transparent = Boolean(mat.userData?.baseTransparent ?? false);
            mat.opacity = typeof mat.userData?.baseOpacity === "number" ? mat.userData.baseOpacity : 1.0;
          }
        }
      });

      applyIndustrialTraceHighlight(unitsGroupRef.current, null);
      setTraceNote("");
    }
  }, [traceActive, selectedNode, sceneRevision]);

  // Selection Ring Overlay for active selected entity
  useEffect(() => {
    const group = selectionRingGroupRef.current;
    disposeObject3DResources(group, { activeSceneRoot: sceneRef.current, clearChildren: true });
    if (!selectedNode || selectedNode.latitude === undefined || selectedNode.longitude === undefined) return;

    const pos = geoTo3D(selectedNode.latitude, selectedNode.longitude, 0.25);
    const ringGeo = new THREE.RingGeometry(1.2, 1.45, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x0d9488,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.copy(pos);
    group.add(ringMesh);
  }, [selectedNode]);

  // Lighting Preset Handler (Day / Dusk / Night)
  useEffect(() => {
    if (!sceneRef.current) return;
    const scene = sceneRef.current;
    if (lighting === "dusk") {
      scene.background = new THREE.Color(0xf1f5f9);
      if (scene.fog) scene.fog.color = new THREE.Color(0xe2e8f0);
    } else if (lighting === "night") {
      scene.background = new THREE.Color(0x0f172a);
      if (scene.fog) scene.fog.color = new THREE.Color(0x0f172a);
    } else {
      scene.background = new THREE.Color(0xf8fafc);
      if (scene.fog) scene.fog.color = new THREE.Color(0xf8fafc);
    }
  }, [lighting]);

  // Scene Setup: wait until all geographic fetches have settled and been parsed.
  useEffect(() => {
    if (!threeHostRef.current || !gisDatasets) return;
    const host = threeHostRef.current;
    const width = Math.max(1, host.clientWidth || window.innerWidth);
    const height = Math.max(1, host.clientHeight || window.innerHeight);

    const cleanup = createRendererCleanupRegistry({ hostElement: host });
    setWebglUnavailable(false);

    try {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0xf8fafc);
      // Neutral paper fog - NO blue fog (Item #1)
      scene.fog = new THREE.FogExp2(0xf8fafc, 0.003);
      sceneRef.current = scene;
      cleanup.setScene(scene);

      // Faded Ground Plane extending under terrain to prevent raw edge cutoffs (Item #5)
      const groundPlaneMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(300, 300),
        new THREE.MeshBasicMaterial({ color: 0xf8fafc })
      );
      groundPlaneMesh.rotateX(-Math.PI / 2);
      groundPlaneMesh.position.y = -0.05;
      scene.add(groundPlaneMesh);

      scene.add(terrainGroupRef.current);
      scene.add(contourGroupRef.current);
      scene.add(riverGroupRef.current);
      scene.add(drainageGroupRef.current);
      scene.add(roadsGroupRef.current);
      scene.add(buildingsGroupRef.current);
      scene.add(riverFlowArrowsGroupRef.current);
      scene.add(unitsGroupRef.current);
      scene.add(dischargePathsGroupRef.current);
      scene.add(infrastructureGroupRef.current);
      scene.add(vegetationGroupRef.current);
      scene.add(sensorsGroupRef.current);
      scene.add(groundwaterGroupRef.current);
      scene.add(steriRiskGroupRef.current);
      scene.add(pollutionPlumeGroupRef.current);
      scene.add(sourceSensorInfluenceGroupRef.current);
      scene.add(clusterGroupRef.current);
      scene.add(traceHighlightGroupRef.current);
      scene.add(selectionRingGroupRef.current);

      // Synchronize the active TerrainGrid before projecting any camera target or scene layer.
      setActiveTerrainGrid(gisDatasets.terrainGrid);
      activeTerrainGridRef.current = gisDatasets.terrainGrid;

      // Oblique Urban View Perspective framing Tiruppur City Core (11.1085°N, 77.3411°E)
      const cityCenter = geoTo3D(11.1085, 77.3411, 0);
      const targetX = cityCenter.x;
      const targetY = cityCenter.y;
      const targetZ = cityCenter.z;

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 1000);
      if (viewMode === "2.5D") {
        camera.position.set(targetX, targetY + 14.0, targetZ + 12.0);
      } else {
        camera.position.set(targetX, targetY + 9.5, targetZ + 11.5);
      }
      cameraRef.current = camera;

      const computeBoundedPixelRatio = (viewportWidth: number) =>
        Math.min(window.devicePixelRatio || 1, viewportWidth < 768 ? 1.5 : 2);

      const initialPixelRatio = computeBoundedPixelRatio(width);
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(initialPixelRatio);
      renderer.setSize(width, height, false);
      renderer.domElement.style.display = "block";
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      renderer.domElement.dataset.cameraAspect = camera.aspect.toFixed(6);
      renderer.domElement.dataset.pixelRatio = String(initialPixelRatio);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      while (host.firstChild) host.removeChild(host.firstChild);
      host.appendChild(renderer.domElement);
      rendererRef.current = renderer;
      cleanup.setRenderer(renderer);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.05;
      controls.autoRotate = autoRotateRef.current;
      controls.maxPolarAngle = Math.PI / 2 - 0.12;
      controls.minDistance = 5;
      controls.maxDistance = 75;
      if (viewMode === "2.5D") {
        controls.target.set(targetX, targetY, targetZ);
      } else {
        controls.target.set(targetX, targetY + 0.3, targetZ);
      }
      controlsRef.current = controls;
      cleanup.setControls(controls);

      cleanup.addCustomCleanup(() => {
        interactiveObjectsRef.current = [];
        clickTargetsRef.current = [];
        hoverTargetsRef.current = [];
        terrainMeshRef.current = null;
        floodMeshRef.current = null;
        riverCurveRef.current = null;
        osmRoadsGroupRef.current = null;
        tngisRoadsGroupRef.current = null;
        controlsRef.current = null;
        cameraRef.current = null;
        sceneRef.current = null;
        rendererRef.current = null;
        lastHoverTooltipRef.current = null;
      });

      // Soft Scientific Environment Lighting with Directional Shadow Contrast
      const hemiLight = new THREE.HemisphereLight(0xffffff, 0xe2e8f0, 0.85);
      hemiLight.position.set(0, 50, 0);
      scene.add(hemiLight);

      const dirLight = new THREE.DirectionalLight(0xffffff, 1.25);
      dirLight.position.set(45, 55, 30);
      dirLight.castShadow = true;
      dirLight.shadow.mapSize.width = 2048;
      dirLight.shadow.mapSize.height = 2048;
      dirLight.shadow.camera.near = 0.5;
      dirLight.shadow.camera.far = 160;
      dirLight.shadow.camera.left = -60;
      dirLight.shadow.camera.right = 60;
      dirLight.shadow.camera.top = 60;
      dirLight.shadow.camera.bottom = -60;
      dirLight.shadow.bias = -0.0005;
      scene.add(dirLight);

      const ambientLight = new THREE.AmbientLight(0xffffff, 0.35);
      scene.add(ambientLight);

      // Clear any previous layer contents with full GPU resource disposal before rebuilding.
      const rebuildDisposedSet = new Set<object>();
      [
        terrainGroupRef.current,
        contourGroupRef.current,
        riverGroupRef.current,
        drainageGroupRef.current,
        roadsGroupRef.current,
        buildingsGroupRef.current,
        riverFlowArrowsGroupRef.current,
        unitsGroupRef.current,
        dischargePathsGroupRef.current,
        infrastructureGroupRef.current,
        vegetationGroupRef.current,
        sensorsGroupRef.current,
        groundwaterGroupRef.current,
        steriRiskGroupRef.current,
        pollutionPlumeGroupRef.current,
        sourceSensorInfluenceGroupRef.current,
        clusterGroupRef.current,
        traceHighlightGroupRef.current,
        selectionRingGroupRef.current,
      ].forEach((grp) => disposeObject3DResources(grp, { alreadyDisposed: rebuildDisposedSet, clearChildren: true }));

      // Layer Builder Context
      interactiveObjectsRef.current = [];
      const builderCtx: LayerBuilderContext = {
        scene,
        interactiveObjects: interactiveObjectsRef.current,
        // Roads and all layer builders use the shared GIS projection implementation.
        geoTo3D,
        vector3DToGeo,
        sampleElevation: sampleTiruppurElevation,
        terrainGrid: gisDatasets.terrainGrid,
        hydrologyDataset: gisDatasets.hydro,
        roadsDataset: gisDatasets.roads,
        urbanRoadsDataset: gisDatasets.urbanRoads,
        buildingsDataset: gisDatasets.buildings,
      };

      // 1. Terrain & Contours Builder
      const terrainRes = buildTerrainLayer(builderCtx);
      terrainGroupRef.current.add(terrainRes.terrainGroup);
      contourGroupRef.current.add(terrainRes.contourGroup);
      terrainMeshRef.current = terrainRes.terrainMesh;
      // Keep outer ground backdrop strictly below the DEM minimum (e.g. eastern Noyyal valley < 288 m).
      groundPlaneMesh.position.y = Math.min(
        -0.5,
        elevationMetersToWorldY(terrainRes.terrainGrid.minElevation) - 0.5,
      );

      // 2. Hydrology & River Builder
      const hydroRes = buildHydrologyLayers(builderCtx);
      riverGroupRef.current.add(hydroRes.riverGroup);
      drainageGroupRef.current.add(hydroRes.drainageGroup);
      riverFlowArrowsGroupRef.current.add(hydroRes.riverFlowArrowsGroup);
      pollutionPlumeGroupRef.current.add(hydroRes.pollutionPlumeGroup);
      riverCurveRef.current = hydroRes.riverCurve;
      const flowParticles = hydroRes.flowParticles;

    // Per-Segment Risk Ramp Coloring for Noyyal River
    // Applies analytical risk ramp only when pollution or risk overlay layers are enabled.
    if (layers.pollution || layers.steriRisk || interactionMode === "RISK") {
      riverGroupRef.current.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData?.isWaterSurface === true && child.geometry instanceof THREE.BufferGeometry) {
          const geo = child.geometry;
          const posAttr = geo.attributes.position;
          const colors = new Float32Array(posAttr.count * 3);
          const c1 = new THREE.Color(0x86efac);
          const c2 = new THREE.Color(0xfde68a);
          const c3 = new THREE.Color(0xfdba74);
          const c4 = new THREE.Color(0xf87171);
          const c5 = new THREE.Color(0xb91c1c);

          for (let i = 0; i < posAttr.count; i++) {
            const x = posAttr.getX(i);
            const t = Math.min(1, Math.max(0, (x + 45) / 100));
            let riskScore = 0.15;
            if (t <= 0.5) riskScore = 0.15 + (t / 0.5) * 0.7;
            else if (t <= 0.85) riskScore = 0.85 - ((t - 0.5) / 0.35) * 0.3;
            else riskScore = 0.55 - ((t - 0.85) / 0.15) * 0.3;

            let col: THREE.Color;
            if (riskScore <= 0.25) col = c1.clone().lerp(c2, riskScore / 0.25);
            else if (riskScore <= 0.5) col = c2.clone().lerp(c3, (riskScore - 0.25) / 0.25);
            else if (riskScore <= 0.75) col = c3.clone().lerp(c4, (riskScore - 0.5) / 0.25);
            else col = c4.clone().lerp(c5, Math.min(1, (riskScore - 0.75) / 0.25));

            colors[i * 3] = col.r;
            colors[i * 3 + 1] = col.g;
            colors[i * 3 + 2] = col.b;
          }
          geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
          child.material = new THREE.MeshBasicMaterial({
            vertexColors: true,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          });
        }
      });
    }

    // 2a. Real TNPCB station metadata now renders once via buildSensorLayer() below.

    // 3. Roads Layer Builder (Batched & Clipped)
    const roadsRes = buildRoadsLayer(builderCtx);
    roadsGroupRef.current.clear();
    roadsGroupRef.current.add(roadsRes.roadsGroup);
    osmRoadsGroupRef.current = roadsRes.osmRoadsGroup;
    tngisRoadsGroupRef.current = roadsRes.tngisRoadsGroup;
    roadsRes.tngisRoadsGroup.visible = Boolean(layersRef.current.roads);
    roadsRes.osmRoadsGroup.visible = Boolean(layersRef.current.urbanRoads);

    // 4. Urban Buildings Layer Builder (Clipped, Height-Calibrated & Batched)
    const initialBuildingScale =
      viewModeRef.current === "2.5D" ? VIEW_MODE_25D_HEIGHT_SCALE : VIEW_MODE_3D_HEIGHT_SCALE;
    const urbanRes = buildUrbanLayer(builderCtx, { heightScaleFactor: initialBuildingScale });
    buildingsGroupRef.current.clear();
    buildingsGroupRef.current.scale.set(1.0, 1.0, 1.0);
    buildingsGroupRef.current.add(urbanRes.buildingsGroup);
    if (gisDatasets.rawBuildingGeoJsons.length > 0) {
      onBuildingSummaryChangeRef.current?.(
        summarizeBuildingGeoJsonPipeline({
          rawGeoJsons: gisDatasets.rawBuildingGeoJsons,
          urbanStats: urbanRes.stats,
          sectors: STERI_SECTORS,
        }),
      );
    } else {
      onBuildingSummaryChangeRef.current?.(null);
    }

    // Frame camera on defined Tiruppur Urban Center (11.1085°N, 77.3411°E)
    if (cameraRef.current && controlsRef.current) {
      const cityCenter = geoTo3D(11.1085, 77.3411, 0);
      const targetX = cityCenter.x;
      const targetY = cityCenter.y;
      const targetZ = cityCenter.z;

      if (viewModeRef.current === "2.5D") {
        buildingsGroupRef.current.scale.set(1.0, 1.0, 1.0);
        riverGroupRef.current.scale.set(1.0, 1.0, 1.0);
        cameraRef.current.position.set(targetX, targetY + 14.0, targetZ + 12.0);
        controlsRef.current.target.set(targetX, targetY, targetZ);
      } else {
        buildingsGroupRef.current.scale.set(1.0, 1.0, 1.0);
        riverGroupRef.current.scale.set(1.0, 1.0, 1.0);
        cameraRef.current.position.set(targetX, targetY + 9.5, targetZ + 11.5);
        controlsRef.current.target.set(targetX, targetY + 0.3, targetZ);
      }
      controlsRef.current.update();
    }

    // 5. Industrial Facilities Builder
    const industrialRes = buildIndustrialLayer({ ...builderCtx, activeWaterwayCurve: hydroRes.riverCurve });
    outfallConnectionByUnitIdRef.current = new Map(
      industrialRes.outfallConnections.map((conn) => [conn.unit.unit_id, conn]),
    );
    outfallRoutesRef.current = industrialRes.outfallRoutes;
    setSceneRevision((revision) => revision + 1);
    unitsGroupRef.current.clear();
    unitsGroupRef.current.add(industrialRes.unitsGroup);
    dischargePathsGroupRef.current.clear();
    dischargePathsGroupRef.current.add(industrialRes.dischargePathsGroup);
    const sourceTransport = buildSimulatedSourceTransport(industrialRes.outfallConnections, {
      riverGrounded: hydroRes.isRiverCurveGrounded,
    });
    pollutionPlumeGroupRef.current.add(sourceTransport.group);
    const sourceTransportInstancedMesh = sourceTransport.instancedMesh;
    const simulatedTransportParticles: SimulatedTransportParticle[] = sourceTransport.particles;

    // 5a. Real TNPCB station metadata locations (batched <=3 InstancedMeshes;
    // out-of-canvas Orathapalayam excluded cleanly without clamping)
    const sensorRes = buildSensorLayer(
      { ...builderCtx, activeWaterwayCurve: hydroRes.riverCurve },
      industrialRes.outfallConnections,
      hydroRes.isGisLoaded,
      { tnpcbStations: gisDatasets.tnpcbStations ?? [] },
    );
    onStationsCoverageChangeRef.current?.({
      totalCount: (gisDatasets.tnpcbStations ?? []).length,
      renderedCount: sensorRes.renderedStations.length,
      outOfCanvasStations: sensorRes.outOfCanvasStations,
    });
    sensorsGroupRef.current.clear();
    sensorsGroupRef.current.add(sensorRes.sensorsGroup);
    sourceSensorInfluenceGroupRef.current.clear();
    sourceSensorInfluenceGroupRef.current.add(sensorRes.sourceSensorInfluenceGroup);
    const downstreamCountByOutfall = new Map<string, number>();
    sensorRes.sourceSensorLinks.forEach((link) => {
      if (link.downstream) downstreamCountByOutfall.set(link.outfallId, (downstreamCountByOutfall.get(link.outfallId) || 0) + 1);
    });
    industrialRes.outfallInstances.forEach((rec) => {
      rec.downstreamSensorCount = downstreamCountByOutfall.get(rec.outfall.outfall_id) || 0;
    });
    industrialRes.unitInstances.forEach((rec) => {
      rec.downstreamSensorCount = downstreamCountByOutfall.get(rec.outfall.outfall_id) || 0;
    });

    // 6. Utility Infrastructure Builder
    const infraRes = buildInfrastructureLayer(builderCtx);
    infrastructureGroupRef.current.clear();
    infrastructureGroupRef.current.add(infraRes.infrastructureGroup);

    // 7. Vegetation Builder
    const vegRes = buildVegetationLayer(builderCtx);
    vegetationGroupRef.current.clear();
    vegetationGroupRef.current.add(vegRes.vegetationGroup);

    // 8. Flat horizontal flood plane disabled (requires terrain-relative depth model).
    floodMeshRef.current = null;
    // 10. Groundwater FIRKA Zones are populated dynamically by the reactive groundwater useEffect above.

    // 11. Low-Zoom Simulated Industrial Cluster Marker (visible only when simulated units enabled & zoomed out)
    clusterGroupRef.current.clear();
    const indClusterGround = sampleGroundedWorldPosition(11.115, 77.342, builderCtx, 0.25);
    if (indClusterGround.available) {
      const indClusterGroup = new THREE.Group();
      indClusterGroup.position.copy(indClusterGround.position);

      const clusterMeta = {
        id: "sim_industrial_cluster",
        name: "Simulated Industrial Cluster (12 Demo Units)",
        count: 12,
        lat: 11.115,
        lon: 77.342,
        label: "12 Simulated Demo Facilities · Click to inspect or zoom in",
      };

      const clusterBgMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(2.2, 2.2, 0.4, 32),
        new THREE.MeshStandardMaterial({ color: 0x0d9488, emissive: 0x0f766e, emissiveIntensity: 0.5, roughness: 0.2 })
      );
      clusterBgMesh.name = "Simulated_Industrial_Cluster_Disc";
      clusterBgMesh.userData = {
        type: "cluster",
        provenance: "SIMULATED_DEMONSTRATION",
        isSimulated: true,
        data: clusterMeta,
      };
      const clusterRingMesh = new THREE.Mesh(
        new THREE.RingGeometry(2.4, 2.7, 32),
        new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
      );
      clusterRingMesh.rotateX(-Math.PI / 2);
      clusterRingMesh.position.y = 0.22;

      indClusterGroup.add(clusterBgMesh);
      indClusterGroup.add(clusterRingMesh);
      indClusterGroup.userData = {
        type: "cluster",
        provenance: "SIMULATED_DEMONSTRATION",
        data: clusterMeta,
      };
      clusterGroupRef.current.add(indClusterGroup);
      interactiveObjectsRef.current.push(clusterBgMesh);
    }

    // Partition selectable targets so hover skips terrain & un-tooltipped geometry cleanly.
    const partitionedTargets = partitionSelectableTargets(interactiveObjectsRef.current, terrainMeshRef.current);
    clickTargetsRef.current = partitionedTargets.clickTargets;
    hoverTargetsRef.current = partitionedTargets.hoverTargets;

    // Cached pulse ring InstancedMesh and anchor positions (no scene traversal per frame)
    const sensorPulseRingBatch = sensorRes.pulseRingMesh;
    const sensorPulseRingAnchors = sensorRes.pulseRingPositions;

    // Raycasting Tap/Click & Hover Listeners
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const visibleClickTargetsScratch: THREE.Object3D[] = [];
    const visibleHoverTargetsScratch: THREE.Object3D[] = [];
    const gestureClassifier = createPointerGestureClassifier();
    const gestureStartCamPos = new THREE.Vector3().copy(camera.position);
    const gestureStartTarget = new THREE.Vector3().copy(controls.target);
    let selectionEmissionCount = 0;

    const syncCameraTelemetry = () => {
      const dom = rendererRef.current?.domElement;
      if (!dom || !cameraRef.current || !controlsRef.current) return;
      dom.dataset.camPos = `${cameraRef.current.position.x.toFixed(3)},${cameraRef.current.position.y.toFixed(3)},${cameraRef.current.position.z.toFixed(3)}`;
      dom.dataset.camTarget = `${controlsRef.current.target.x.toFixed(3)},${controlsRef.current.target.y.toFixed(3)},${controlsRef.current.target.z.toFixed(3)}`;
    };
    renderer.domElement.dataset.selectCount = "0";
    syncCameraTelemetry();

    const handleOrbitControlsChange = () => {
      syncCameraTelemetry();
      if (gestureClassifier.hasActivePointer() && !controls.autoRotate && !targetCamPosRef.current) {
        const posDelta = camera.position.distanceTo(gestureStartCamPos);
        const targetDelta = controls.target.distanceTo(gestureStartTarget);
        gestureClassifier.notifyOrbitCameraDelta(Math.hypot(posDelta, targetDelta));
      }
    };
    controls.addEventListener("change", handleOrbitControlsChange);
    controls.addEventListener("end", syncCameraTelemetry);
    cleanup.addCustomCleanup(() => {
      controls.removeEventListener("change", handleOrbitControlsChange);
      controls.removeEventListener("end", syncCameraTelemetry);
      gestureClassifier.reset();
    });

    const selectAtClientCoordinates = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const targets = filterVisibleTargets(clickTargetsRef.current, visibleClickTargetsScratch);
      const intersects = raycaster.intersectObjects(targets, false);
      const selectNode = (node: SelectedNodeInfo | null) => {
        selectionEmissionCount += 1;
        renderer.domElement.dataset.selectCount = String(selectionEmissionCount);
        onSelectNodeRef.current(node);
      };

      if (intersects.length > 0) {
        const hit = intersects[0];
        const uData = hit.object.userData;

        if (uData.type === "cluster") {
          if (hit.point) {
            targetCamPosRef.current = new THREE.Vector3(hit.point.x, 24, hit.point.z + 14);
            targetLookAtRef.current = new THREE.Vector3(hit.point.x, 0, hit.point.z);
          }
          selectNode({
            id: uData.data?.id || "sim_industrial_cluster",
            name: uData.data?.name || "Simulated Industrial Cluster (12 Demo Units)",
            type: "cluster",
            designation: "Simulated demonstration cluster (not a facility registry)",
            status: "SIMULATED",
            latitude: uData.data?.lat ?? 11.115,
            longitude: uData.data?.lon ?? 77.342,
            isSimulated: true,
            canonicalProvenance: buildCanonicalProvenance({
              outputProvenance: "SIMULATED",
              inputProvenance: "SYNTHETIC_DEMO",
              measurementAvailability: "UNAVAILABLE",
              sources: [{ name: "Simulated Industrial Cluster Overlay", hasTelemetryReadings: false }],
              uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
            }),
            raw: uData.data,
          });
        } else if (uData.type === "sensor") {
          const station = resolveStationHit(hit.object, hit.instanceId);
          if (station) {
            selectNode({
              id: station.station_id || station.sensor_id,
              name: station.station_name || station.name,
              type: "sensor",
              designation: `${station.designation} · ${station.monitoring_agency || "TNPCB"}`,
              latitude: station.latitude ?? station.lat,
              longitude: station.longitude ?? station.lon,
              elevationMeters: station.groundElevationMeters ?? undefined,
              status: station.measurementsAvailable ? "OBSERVED" : "UNAVAILABLE",
              isSimulated: false,
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: station.measurementsAvailable ? "MEASURED" : "OPEN_DATA",
                inputProvenance: station.measurementsAvailable ? "VERIFIED_OBSERVATIONS" : "OPEN_DATA_GEOMETRY",
                measurementAvailability: station.measurementsAvailable ? "AVAILABLE" : "METADATA_ONLY",
                sources: [
                  {
                    name: station.station_name || station.name,
                    authority: station.monitoring_agency || "TNPCB",
                    datasetStage: station.coverageStatus,
                    hasTelemetryReadings: station.measurementsAvailable,
                    caveats: station.measurementsAvailable ? [] : [station.measurementAvailabilityMessage],
                  },
                ],
                uncertainty: { supported: false, basis: "UNAVAILABLE" },
              }),
              raw: station,
            });
          }
        } else if (uData.type === "unit") {
          const unitData = resolveIndustrialUnitHit(hit.object, hit.instanceId);
          if (unitData) {
            const { unit, outfall, sourceStrength, normalizedSourceStrength, connectionLabel, downstreamSensorCount, groundElevationMeters } = unitData;
            selectNode({
              id: unit.unit_id,
              name: `${unit.name} (Simulated Demo)`,
              type: "unit",
              designation: `${unit.type} · Simulated Demonstration`,
              latitude: unit.lat,
              longitude: unit.lon,
              elevationMeters: groundElevationMeters ?? undefined,
              status: unit.status,
              statusSymbol: unit.symbol,
              reusePercent: unit.reuse,
              flowRate: unit.flow,
              isSimulated: true,
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "SIMULATED",
                inputProvenance: "SYNTHETIC_DEMO",
                measurementAvailability: "UNAVAILABLE",
                sources: [{ name: unit.name, datasetStage: "simulated_demo_registry", hasTelemetryReadings: false }],
                uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
              }),
              raw: { unit, outfall, sourceStrength, normalizedSourceStrength, connectionLabel, downstreamSensorCount },
            });
          }
        } else if (uData.type === "outfall") {
          const outfallData = resolveOutfallHit(hit.object, hit.instanceId, hit.index);
          if (outfallData) {
            const { unit, outfall, sourceStrength, normalizedSourceStrength, connectionLabel, downstreamSensorCount } = outfallData;
            selectNode({
              id: outfall.outfall_id,
              name: `${outfall.outfall_id} — Simulated Outfall`,
              type: "outfall",
              designation: connectionLabel || "SIMULATED DISCHARGE PATH",
              status: "SIMULATED",
              latitude: outfall.lat,
              longitude: outfall.lon,
              isSimulated: true,
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "SIMULATED",
                inputProvenance: "SYNTHETIC_DEMO",
                measurementAvailability: "UNAVAILABLE",
                sources: [{ name: outfall.outfall_id, datasetStage: "simulated_outfall", hasTelemetryReadings: false }],
                uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
              }),
              raw: { unit, outfall, sourceStrength, normalizedSourceStrength, connectionLabel, downstreamSensorCount },
            });
          }
        } else if (uData.type === "groundwater") {
          const firka = resolveFirkaHitByFaceIndex(hit.object, hit.faceIndex, hit.instanceId);
          if (firka) {
            selectNode({
              id: firka.id,
              name: firka.name,
              type: "groundwater",
              designation: `Extraction Ratio: ${firka.draftRatio} · Approx. CGWB centroid zone (no official FIRKA boundary)`,
              status: firka.category.toUpperCase(),
              latitude: firka.lat,
              longitude: firka.lon,
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "MODELLED",
                inputProvenance: "HISTORICAL_ASSESSMENT",
                measurementAvailability: "UNAVAILABLE",
                sources: [{ name: firka.name, authority: "CGWB", hasTelemetryReadings: false }],
                methodology: {
                  name: "CGWB FIRKA Groundwater Stress Index",
                  isValidatedAgainstObservations: false,
                },
                uncertainty: { supported: false, basis: "UNAVAILABLE" },
              }),
              raw: firka,
            });
          }
        } else if (uData.type === "steri_risk") {
          if (hit.point) {
            targetCamPosRef.current = new THREE.Vector3(hit.point.x + 10, hit.point.y + 12, hit.point.z + 14);
            targetLookAtRef.current = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
          }
          const steriOutProv = uData.data.outputProvenance === "UNAVAILABLE" ? "UNAVAILABLE" : "MODELLED";
          const steriInputProv = uData.data.hasSyntheticInputs
            ? "SYNTHETIC_DEMO"
            : uData.data.hasMeasuredSensorInputs
              ? "VERIFIED_OBSERVATIONS"
              : "UNAVAILABLE";
          const steriConfSupported =
            typeof uData.data.confidence === "number" &&
            uData.data.hasMeasuredSensorInputs &&
            !uData.data.hasSyntheticInputs;
          selectNode({
            id: uData.data.id,
            name: uData.data.name,
            type: "steri_risk",
            designation: `${uData.data.riskCategory} Environmental Risk Tier`,
            status: uData.data.riskCategory,
            statusSymbol: uData.data.symbol,
            latitude: uData.data.lat,
            longitude: uData.data.lon,
            steriScore: uData.data.steriScore,
            riskCategory: uData.data.riskCategory,
            dominantFactorLabel: uData.data.dominantFactorLabel,
            componentScores: uData.data.componentScores,
            componentProvenance: uData.data.componentProvenance,
            confidence: steriConfSupported ? uData.data.confidence : undefined,
            timestamp: uData.data.timestamp,
            provenance: uData.data.provenance,
            outputProvenance: uData.data.outputProvenance,
            inputBasis: uData.data.inputBasis,
            hasSyntheticInputs: uData.data.hasSyntheticInputs,
            hasMeasuredSensorInputs: uData.data.hasMeasuredSensorInputs,
            recommendation: uData.data.recommendation,
            scenario: uData.data.scenario,
            baselineSteriScore: uData.data.baselineSteriScore,
            scenarioDelta: uData.data.scenarioDelta,
            buildingCount: uData.data.buildingCount,
            industrialUnitCount: uData.data.industrialUnitCount,
            simulatedSensorAssociations: uData.data.simulatedSensorAssociations,
            canonicalProvenance: buildCanonicalProvenance({
              outputProvenance: steriOutProv,
              inputProvenance: steriInputProv,
              measurementAvailability: uData.data.hasMeasuredSensorInputs ? "AVAILABLE" : "UNAVAILABLE",
              sources: [{ name: uData.data.name, datasetStage: "steri_sector", hasTelemetryReadings: Boolean(uData.data.hasMeasuredSensorInputs) }],
              methodology: {
                name: "Smart Tiruppur Environmental Risk Index (STERI)",
                version: "v1.4-Provenance-Aware",
                isValidatedAgainstObservations: false,
              },
              uncertainty: {
                supported: steriConfSupported,
                confidence: steriConfSupported ? uData.data.confidence : null,
                basis: steriConfSupported ? "OBSERVED_VARIANCE" : uData.data.hasSyntheticInputs ? "UNVALIDATED_SYNTHETIC" : "UNAVAILABLE",
              },
              timestamp: typeof uData.data.timestamp === "string" ? uData.data.timestamp : null,
            }),
            raw: uData.data,
          });
        } else if (uData.type === "road") {
          const batchedMeta = uData.isBatchedRoad
            ? resolveRoadHitByFaceIndex(hit.object, hit.faceIndex)
            : null;
          const { lat, lon } = hit.point ? vector3DToGeo(hit.point.x, hit.point.z) : { lat: 11.1085, lon: 77.3411 };
          const roadMeta = batchedMeta || uData.data || {};
          const roadClassLabel = batchedMeta?.roadClass || uData.roadClass || roadMeta.roadClass || roadMeta.highway || "road";
          const roadName =
            batchedMeta?.name ||
            uData.roadName ||
            roadMeta.name ||
            (batchedMeta?.ref ? `Regional Highway ${batchedMeta.ref}` : undefined) ||
            (batchedMeta?.isBridge
              ? `OSM Bridge (${roadClassLabel})`
              : batchedMeta?.isTunnel || batchedMeta?.isSubgradeLayer
                ? `Sub-grade Road (${roadClassLabel})`
                : `Unnamed ${roadClassLabel} Road`);
          const designation = batchedMeta?.isBridge
            ? `Bridge · ${roadClassLabel}${batchedMeta.layer !== undefined ? ` (layer ${batchedMeta.layer})` : ""}`
            : batchedMeta?.isTunnel
              ? `Tunnel · ${roadClassLabel}${batchedMeta.layer !== undefined ? ` (layer ${batchedMeta.layer})` : ""}`
              : batchedMeta?.isSubgradeLayer
                ? `Sub-grade layer ${batchedMeta.layer} · ${roadClassLabel}`
                : `Road class: ${roadClassLabel}`;
          const sourceName = batchedMeta?.source || uData.source || roadMeta.source;
          selectNode({
            id: batchedMeta?.featureId || uData.featureId || roadMeta.featureId || roadMeta.id || "road_feature",
            name: roadName,
            type: "road",
            designation,
            status: sourceName === "TNGIS" ? "REAL_GIS" : "OPEN_DATA",
            latitude: lat,
            longitude: lon,
            canonicalProvenance: buildCanonicalProvenance({
              outputProvenance: "OPEN_DATA",
              inputProvenance: "OPEN_DATA_GEOMETRY",
              measurementAvailability: "METADATA_ONLY",
              sources: [{ name: `${sourceName || "OpenStreetMap"} Road Geometry`, authority: sourceName === "TNGIS" ? "TNGIS" : "OpenStreetMap", hasTelemetryReadings: false }],
              uncertainty: { supported: false, basis: "UNAVAILABLE" },
            }),
            raw: roadMeta,
          });
        } else if (uData.type === "hydrology") {
          const batchedHydro = uData.isBatchedHydrology
            ? resolveHydrologyHitByFaceIndex(hit.object, hit.faceIndex)
            : null;
          const { lat, lon } = hit.point ? vector3DToGeo(hit.point.x, hit.point.z) : { lat: 11.1085, lon: 77.3411 };
          const hydroMeta = batchedHydro || uData.data || {};
          selectNode({
            id: hydroMeta.featureId || hydroMeta.id || "noyyal_river",
            name: hydroMeta.name || "Noyyal River",
            type: "hydrology",
            designation: "Mapped OSM centerline (clipped · modelled water surface)",
            status: "OPEN_DATA",
            latitude: lat,
            longitude: lon,
            canonicalProvenance: buildCanonicalProvenance({
              outputProvenance: "OPEN_DATA",
              inputProvenance: "OPEN_DATA_GEOMETRY",
              measurementAvailability: "METADATA_ONLY",
              sources: [{ name: hydroMeta.name || "OpenStreetMap Noyyal River", authority: "OpenStreetMap", hasTelemetryReadings: false }],
              uncertainty: { supported: false, basis: "UNAVAILABLE" },
            }),
            raw: hydroMeta,
          });
        } else if (uData.type === "building") {
          const buildingMeta = resolveBuildingHitByFaceIndex(hit.object, hit.faceIndex);
          const fallbackGeo = hit.point ? vector3DToGeo(hit.point.x, hit.point.z) : { lat: 11.1085, lon: 77.3411 };
          const lat = buildingMeta?.centroidLat ?? fallbackGeo.lat;
          const lon = buildingMeta?.centroidLon ?? fallbackGeo.lon;
            const heightLabel = buildingMeta
            ? `${buildingMeta.heightMeters.toFixed(1)} m (${buildingMeta.heightProvenanceLabel})`
            : undefined;
          selectNode({
            id: buildingMeta?.featureId || uData.featureId || "osm_building",
            name: buildingMeta?.name || uData.data?.name || "OSM Building Footprint",
            type: "building",
            designation: buildingMeta
              ? `${buildingMeta.typologyLabel} · Mapped open-data geometry${heightLabel ? ` · ${heightLabel}` : ""}`
              : uData.data?.building
                ? `Mapped open-data footprint (${uData.data.building})`
                : "OSM open-data building footprint",
            status: "OPEN_DATA",
            latitude: lat,
            longitude: lon,
            elevationMeters: buildingMeta?.groundElevationMeters ?? undefined,
            canonicalProvenance: buildCanonicalProvenance({
              outputProvenance: buildingMeta?.isHeightEstimated === false ? "OPEN_DATA" : "ESTIMATED",
              inputProvenance: "OPEN_DATA_GEOMETRY",
              measurementAvailability: "METADATA_ONLY",
              sources: [{ name: "OpenStreetMap Building Footprint", authority: "OpenStreetMap", datasetStage: buildingMeta?.heightProvenance ?? "building_footprint", hasTelemetryReadings: false }],
              methodology: buildingMeta
                ? {
                    name: buildingMeta.heightProvenanceLabel,
                    isValidatedAgainstObservations: false,
                    limitations: [buildingMeta.heightAssumptionNote],
                  }
                : null,
              uncertainty: { supported: false, basis: "UNAVAILABLE" },
            }),
            raw: buildingMeta || uData.originalProperties,
          });
        } else if (hit.object === terrainMeshRef.current && hit.point) {
          // Sample from the exact TerrainGrid backing the rendered mesh.
          const { lat, lon } = vector3DToGeo(hit.point.x, hit.point.z);
          const inspection = inspectTerrainElevation(lat, lon, terrainRes.terrainGrid);
          if (inspection.sourceType === "REAL" && inspection.available && inspection.elevationMeters !== null) {
            selectNode({
              id: `terrain_real_${lat.toFixed(4)}_${lon.toFixed(4)}`,
              name: "Tiruppur Copernicus GLO-30 DSM Point",
              type: "terrain",
              designation: "Copernicus GLO-30 DSM (3-arc-sec / ~92 m · EGM2008 m ASL)",
              status: "REAL_DSM",
              latitude: lat,
              longitude: lon,
              elevationMeters: inspection.elevationMeters,
              firkaName: lat > 11.11 ? "Tiruppur North FIRKA" : "Tiruppur South FIRKA",
              drainageBasin: "Noyyal River Catchment Sub-Basin",
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "OPEN_DATA",
                inputProvenance: "OPEN_DATA_GEOMETRY",
                measurementAvailability: "AVAILABLE",
                sources: [
                  {
                    name: "Copernicus DEM GLO-30 Digital Surface Model",
                    authority: "ESA / Copernicus",
                    spatialResolutionMeters: 92,
                    hasTelemetryReadings: false,
                    caveats: ["Radar DSM (includes buildings & canopy), not bare-earth DTM or surveyed elevation."],
                  },
                ],
                uncertainty: { supported: false, basis: "UNAVAILABLE" },
              }),
            });
          } else if (inspection.sourceType === "UNAVAILABLE") {
            selectNode({
              id: `terrain_nodata_${lat.toFixed(4)}_${lon.toFixed(4)}`,
              name: "Terrain Point (DEM Unavailable)",
              type: "terrain",
              designation: "Copernicus GLO-30 DSM — NoData / Outside Coverage",
              status: "UNAVAILABLE",
              latitude: lat,
              longitude: lon,
              elevationMeters: undefined,
              firkaName: lat > 11.11 ? "Tiruppur North FIRKA" : "Tiruppur South FIRKA",
              drainageBasin: "Noyyal River Catchment Sub-Basin",
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "UNAVAILABLE",
                inputProvenance: "UNAVAILABLE",
                measurementAvailability: "UNAVAILABLE",
                sources: [{ name: "Copernicus GLO-30 DSM (NoData / out of coverage)", authority: "ESA / Copernicus", hasTelemetryReadings: false }],
                uncertainty: { supported: false, basis: "UNAVAILABLE" },
              }),
            });
          } else {
            selectNode({
              id: `terrain_fallback_${lat.toFixed(4)}_${lon.toFixed(4)}`,
              name: "Tiruppur Synthetic Terrain Point",
              type: "terrain",
              designation: "Synthetic Procedural Terrain Fallback (Not a real DEM)",
              status: "PROCEDURAL_FALLBACK",
              latitude: lat,
              longitude: lon,
              elevationMeters: inspection.elevationMeters ?? undefined,
              firkaName: lat > 11.11 ? "Tiruppur North FIRKA" : "Tiruppur South FIRKA",
              drainageBasin: "Noyyal River Catchment Sub-Basin",
              canonicalProvenance: buildCanonicalProvenance({
                outputProvenance: "SIMULATED",
                inputProvenance: "SYNTHETIC_DEMO",
                measurementAvailability: "UNAVAILABLE",
                sources: [{ name: "Synthetic Procedural Terrain Fallback", hasTelemetryReadings: false }],
                uncertainty: { supported: false, basis: "UNVALIDATED_SYNTHETIC" },
              }),
            });
          }
        }
      }
    };

    // Throttle Hover Raycast with requestAnimationFrame and skip redundant movement/updates
    let hoverAnimationFrameId: number | null = null;
    let pendingClientX = 0;
    let pendingClientY = 0;
    let hasPendingPointer = false;
    let lastProcessedX: number | null = null;
    let lastProcessedY: number | null = null;

    const commitHoverTooltip = (
      next: {
        x: number;
        y: number;
        name: string;
        value: string;
        badgeType: SourceType;
      } | null,
    ) => {
      if (!hasHoverTooltipChanged(lastHoverTooltipRef.current, next, 3)) {
        return;
      }
      lastHoverTooltipRef.current = next;
      setHoveredTooltip(next);
    };

    const handlePointerMove = (event: MouseEvent) => {
      pendingClientX = event.clientX;
      pendingClientY = event.clientY;
      hasPendingPointer = true;
      if (hoverAnimationFrameId !== null) return;

      hoverAnimationFrameId = requestAnimationFrame(() => {
        hoverAnimationFrameId = null;
        cleanup.setHoverFrame(null);
        if (!hasPendingPointer || !rendererRef.current || !cameraRef.current) return;
        hasPendingPointer = false;

        if (!shouldProcessPointerMove(lastProcessedX, lastProcessedY, pendingClientX, pendingClientY, 1.5)) {
          return;
        }
        lastProcessedX = pendingClientX;
        lastProcessedY = pendingClientY;

        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        mouse.x = ((pendingClientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((pendingClientY - rect.top) / rect.height) * 2 + 1;

        raycaster.setFromCamera(mouse, cameraRef.current);
        const visibleHoverTargets = filterVisibleTargets(hoverTargetsRef.current, visibleHoverTargetsScratch);
        const intersects = raycaster.intersectObjects(visibleHoverTargets, false);

        if (intersects.length > 0) {
          const hit = intersects[0];
          const uData = hit.object.userData;
          let name = "";
          let value = "";
          let badgeType: SourceType = "SIMULATED";

          if (uData.type === "sensor") {
            const st = resolveStationHit(hit.object, hit.instanceId);
            if (st) {
              name = st.station_name || st.name;
              value = st.measurementsAvailable
                ? `TNPCB Station · Readings present`
                : `TNPCB Station Metadata · Measurements unavailable`;
              badgeType = st.measurementsAvailable ? "MEASURED" : "OPEN_DATA";
            }
          } else if (uData.type === "hydrology") {
            const batchedHydro = uData.isBatchedHydrology
              ? resolveHydrologyHitByFaceIndex(hit.object, hit.faceIndex)
              : null;
            const isRiskOverlay = Boolean(layersRef.current.pollution || layersRef.current.steriRisk);
            name = batchedHydro?.name || uData.data?.name || "Noyyal River";
            value = isRiskOverlay
              ? "Mapped OSM centerline · Modelled risk stretch"
              : `Mapped OSM ${batchedHydro?.waterway || "river"} (${batchedHydro?.displayWidthMeters ?? 28}m vis. · depth/flow unavailable)`;
            badgeType = isRiskOverlay ? "MODELLED" : "OPEN_DATA";
          } else if (uData.type === "cluster") {
            name = uData.data.name;
            value = uData.data.label;
            badgeType = "SIMULATED";
          } else if (uData.type === "unit") {
            const unitData = resolveIndustrialUnitHit(hit.object, hit.instanceId);
            if (unitData) {
              name = `${unitData.unit.name} (Simulated Demo)`;
              value = `Simulated Demo · ${unitData.unit.reuse}% reuse · ${unitData.unit.flow} L/s`;
              badgeType = "SIMULATED";
            }
          } else if (uData.type === "outfall") {
            const outfallData = resolveOutfallHit(hit.object, hit.instanceId, hit.index);
            if (outfallData) {
              name = `${outfallData.outfall.outfall_id} (Simulated Outfall)`;
              value =
                outfallData.connectionLabel === "NO PATHWAY DRAWN"
                  ? "No pathway drawn (beyond the distance limit)"
                  : "Simulated Discharge Path (Modelled placeholder)";
              badgeType = "SIMULATED";
            }
          } else if (uData.type === "steri_risk") {
            name = uData.data.name;
            value =
              typeof uData.data.steriScore === "number"
                ? `STERI Score: ${uData.data.steriScore.toFixed(3)} (${uData.data.riskCategory}${uData.data.hasSyntheticInputs ? " · Synth. Inputs" : ""})`
                : `STERI Score: Unavailable`;
            badgeType = uData.data.outputProvenance === "UNAVAILABLE" ? "UNAVAILABLE" : "MODELLED";
          } else if (uData.type === "groundwater") {
            const firka = resolveFirkaHitByFaceIndex(hit.object, hit.faceIndex, hit.instanceId);
            if (firka) {
              name = firka.name;
              value = `Modelled Stage: ${firka.draftRatio} (${firka.category}) · Approx. zone`;
              badgeType = "MODELLED";
            }
          } else if (uData.type === "road") {
            const batchedMeta = uData.isBatchedRoad
              ? resolveRoadHitByFaceIndex(hit.object, hit.faceIndex)
              : null;
            const cls = batchedMeta?.roadClass || uData.roadClass || "GIS";
            name =
              batchedMeta?.name ||
              uData.roadName ||
              uData.data?.name ||
              (batchedMeta?.ref ? `Highway ${batchedMeta.ref}` : null) ||
              (batchedMeta?.isBridge ? `OSM Bridge (${cls})` : null) ||
              (batchedMeta?.isTunnel ? `OSM Tunnel (${cls})` : null) ||
              `GIS Road (${cls})`;
            const structPrefix = batchedMeta?.isBridge
              ? "Bridge · "
              : batchedMeta?.isTunnel
                ? "Tunnel · "
                : batchedMeta?.isSubgradeLayer
                  ? `Layer ${batchedMeta.layer} · `
                  : "";
            value = `${structPrefix}${cls} · ${batchedMeta?.source || uData.source || "OpenData"} (${batchedMeta ? `${batchedMeta.displayWidthMeters.toFixed(1)}m vis.` : "GIS"})`;
            badgeType = "OPEN_DATA";
          } else if (uData.type === "building") {
            const buildingMeta = resolveBuildingHitByFaceIndex(hit.object, hit.faceIndex);
            name =
              buildingMeta?.name ||
              (buildingMeta ? `OSM Building (${buildingMeta.featureId})` : uData.data?.name || "OSM Building Footprint");
            value = buildingMeta
              ? `${buildingMeta.typology} · ${buildingMeta.heightMeters.toFixed(1)} m (${buildingMeta.heightProvenanceLabel})`
              : "OpenStreetMap mapped open-data footprint";
            badgeType = buildingMeta?.isHeightEstimated === false ? "OPEN_DATA" : "ESTIMATED";
          }

          if (name) {
            commitHoverTooltip({
              x: pendingClientX - rect.left,
              y: pendingClientY - rect.top,
              name,
              value,
              badgeType,
            });
            return;
          }
        }
        commitHoverTooltip(null);
      });
      cleanup.setHoverFrame(hoverAnimationFrameId);
    };

    const handlePointerLeave = () => {
      hasPendingPointer = false;
      lastProcessedX = null;
      lastProcessedY = null;
      if (hoverAnimationFrameId !== null) {
        cancelAnimationFrame(hoverAnimationFrameId);
        hoverAnimationFrameId = null;
        cleanup.setHoverFrame(null);
      }
      commitHoverTooltip(null);
    };

    const handleDoubleClick = (event: MouseEvent) => {
      if (!rendererRef.current || !cameraRef.current) return;
      const rect = rendererRef.current.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, cameraRef.current);
      const targets = filterVisibleTargets(clickTargetsRef.current, visibleClickTargetsScratch);
      const intersects = raycaster.intersectObjects(targets, false);

      if (intersects.length > 0) {
        const hit = intersects[0];
        if (hit.point) {
          targetCamPosRef.current = new THREE.Vector3(hit.point.x + 10, hit.point.y + 12, hit.point.z + 14);
          targetLookAtRef.current = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
        }
      }
    };

    const handleCanvasPointerDown = (event: PointerEvent) => {
      if (!rendererRef.current || !cameraRef.current || contextLost) return;
      if (!gestureClassifier.hasActivePointer()) {
        gestureStartCamPos.copy(cameraRef.current.position);
        gestureStartTarget.copy(controls.target);
      }
      gestureClassifier.onPointerDown({
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        button: event.button,
        clientX: event.clientX,
        clientY: event.clientY,
        timestampMs: event.timeStamp,
      });
      if (event.pointerType === "touch") {
        commitHoverTooltip(null);
      }
    };

    const handleGesturePointerMove = (event: PointerEvent) => {
      if (!gestureClassifier.hasActivePointer()) return;
      gestureClassifier.onPointerMove({
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        button: event.button,
        clientX: event.clientX,
        clientY: event.clientY,
        timestampMs: event.timeStamp,
      });
    };

    const handleGesturePointerUp = (event: PointerEvent) => {
      if (!gestureClassifier.hasActivePointer()) return;
      const resolution = gestureClassifier.onPointerUp({
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        button: event.button,
        clientX: event.clientX,
        clientY: event.clientY,
        timestampMs: event.timeStamp,
      });
      const dom = rendererRef.current?.domElement;
      if (dom) {
        dom.dataset.lastGesture = `${resolution.pointerType}:${resolution.reason}:${resolution.moveDistancePx.toFixed(1)}`;
      }
      if (resolution.shouldSelect && !contextLost) {
        selectAtClientCoordinates(resolution.clientX, resolution.clientY);
      }
    };

    const handleGesturePointerCancel = (event: PointerEvent) => {
      if (!gestureClassifier.hasActivePointer()) return;
      gestureClassifier.onPointerCancel(event.pointerId);
      const dom = rendererRef.current?.domElement;
      if (dom) {
        dom.dataset.lastGesture = `${event.pointerType || "pointer"}:cancelled:0.0`;
      }
    };

    const handleWindowBlur = () => {
      gestureClassifier.reset();
    };

    cleanup.addListener(renderer.domElement, "pointerdown", handleCanvasPointerDown as EventListener);
    cleanup.addListener(renderer.domElement, "pointermove", handleGesturePointerMove as EventListener);
    cleanup.addListener(renderer.domElement, "pointerup", handleGesturePointerUp as EventListener);
    cleanup.addListener(renderer.domElement, "pointercancel", handleGesturePointerCancel as EventListener);
    cleanup.addListener(window, "pointermove", handleGesturePointerMove as EventListener);
    cleanup.addListener(window, "pointerup", handleGesturePointerUp as EventListener);
    cleanup.addListener(window, "pointercancel", handleGesturePointerCancel as EventListener);
    cleanup.addListener(window, "blur", handleWindowBlur as EventListener);
    cleanup.addListener(renderer.domElement, "mousemove", handlePointerMove as EventListener);
    cleanup.addListener(renderer.domElement, "mouseleave", handlePointerLeave as EventListener);
    cleanup.addListener(renderer.domElement, "dblclick", handleDoubleClick as EventListener);

    // Cache prefers-reduced-motion outside per-frame animate() loop
    const motionMediaQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let prefersReducedMotion = Boolean(motionMediaQuery?.matches);
    const handleMotionPreferenceChange = (evt: MediaQueryListEvent) => {
      prefersReducedMotion = evt.matches;
    };
    if (motionMediaQuery) {
      motionMediaQuery.addEventListener?.("change", handleMotionPreferenceChange);
      cleanup.addCustomCleanup(() => {
        motionMediaQuery.removeEventListener?.("change", handleMotionPreferenceChange);
      });
    }

    // Pre-allocated scratch vectors & matrices to prevent per-frame heap allocations in animate()
    const flowPos = new THREE.Vector3();
    const flowTangent = new THREE.Vector3();
    const flowLookTarget = new THREE.Vector3();
    const transportPos = new THREE.Vector3();
    const transportMatrix = new THREE.Matrix4();
    const pulseDummy = new THREE.Object3D();

    let animId: number | null = null;
    let contextLost = false;
    const clock = new THREE.Clock();

    const animate = () => {
      if (cleanup.isDisposed() || contextLost) return;
      animId = requestAnimationFrame(animate);
      cleanup.setAnimationFrame(animId);
      const elapsedTime = clock.getElapsedTime();
      const activeLayers = layersRef.current;

      if (controlsRef.current && cameraRef.current) {
        controlsRef.current.autoRotate = autoRotateRef.current;

        // Marker clustering at low zoom (only active when simulated units layer is enabled)
        const isZoomedOut = camera.position.y > 32;
        if (clusterGroupRef.current) {
          clusterGroupRef.current.visible = isZoomedOut && Boolean(activeLayers.units);
        }
        if (unitsGroupRef.current) unitsGroupRef.current.visible = activeLayers.units && !isZoomedOut;
        if (sensorsGroupRef.current) sensorsGroupRef.current.visible = activeLayers.sensors;

        // Smooth Camera Fly-To Lerp
        if (targetCamPosRef.current && targetLookAtRef.current) {
          camera.position.lerp(targetCamPosRef.current, 0.08);
          controls.target.lerp(targetLookAtRef.current, 0.08);

          if (camera.position.distanceTo(targetCamPosRef.current) < 0.5) {
            targetCamPosRef.current = null;
            targetLookAtRef.current = null;
          }
        }

        controls.update();

        // Keep the minimap marker and the scale bar true to the current camera.
        const { x: lookX, z: lookZ } = controls.target;
        const heading = THREE.MathUtils.radToDeg(
          Math.atan2(lookX - camera.position.x, camera.position.z - lookZ),
        );
        minimapCameraRef.current?.setAttribute(
          "transform",
          `translate(${lookX.toFixed(1)} ${lookZ.toFixed(1)}) rotate(${heading.toFixed(0)})`,
        );
        const pixelsPerKm =
          (renderer.domElement.clientHeight * 1000 * WORLD_SCALE) /
          (2 * camera.position.distanceTo(controls.target) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
        const barKm =
          SCALE_BAR_STEPS_KM.filter((km) => km * pixelsPerKm <= SCALE_BAR_MAX_PX).pop() ?? SCALE_BAR_STEPS_KM[0];
        if (scaleBarRef.current) scaleBarRef.current.style.width = `${(barKm * pixelsPerKm).toFixed(0)}px`;
        const scaleText = barKm < 1 ? `${barKm * 1000} m` : `${barKm} km`;
        if (scaleLabelRef.current && scaleLabelRef.current.textContent !== scaleText) {
          scaleLabelRef.current.textContent = scaleText;
        }
      }

      // Animate River Flow Particles (Static under prefers-reduced-motion)
      if (!prefersReducedMotion && riverCurveRef.current) {
        const riverCurve = riverCurveRef.current;
        const flowCount = flowParticles.length || 12;
        for (let idx = 0; idx < flowParticles.length; idx++) {
          const arrow = flowParticles[idx];
          const t = (elapsedTime * 0.08 + idx / flowCount) % 1;
          riverCurve.getPoint(t, flowPos);
          riverCurve.getTangent(t, flowTangent);
          arrow.position.set(flowPos.x, flowPos.y + TRANSPORT_PARTICLE_SURFACE_OFFSET, flowPos.z);
          flowLookTarget.copy(flowPos).add(flowTangent);
          arrow.lookAt(flowLookTarget);
        }

        // SIMULATED SOURCE-TO-RIVER TRANSPORT VISUALIZATION (single InstancedMesh matrix update; illustrative speed only)
        if (
          activeLayers.pollution &&
          hydroRes.isRiverCurveGrounded &&
          sourceTransportInstancedMesh &&
          simulatedTransportParticles.length > 0
        ) {
          for (let idx = 0; idx < simulatedTransportParticles.length; idx++) {
            const { instanceIndex, connection, phase } = simulatedTransportParticles[idx];
            const cycle = (elapsedTime * 0.12 + phase) % 1;
            if (cycle < 0.2) {
              transportPos.lerpVectors(connection.outfallPosition, connection.route.points[0], cycle / 0.2);
            } else {
              pointOnRoute(connection.route, (cycle - 0.2) / 0.8, transportPos);
            }
            transportPos.y += TRANSPORT_PARTICLE_SURFACE_OFFSET;
            transportMatrix.makeTranslation(transportPos.x, transportPos.y, transportPos.z);
            sourceTransportInstancedMesh.setMatrixAt(instanceIndex, transportMatrix);
          }
          sourceTransportInstancedMesh.instanceMatrix.needsUpdate = true;
        }
      }

      // Animate pulse rings ONLY for stations that actually have live measurements available.
      if (!prefersReducedMotion && sensorPulseRingBatch && sensorPulseRingAnchors.length > 0 && sensorPulseRingBatch.visible) {
        const pulse = (elapsedTime * 1.5) % 1;
        const ringScale = 1 + pulse * 0.5;
        const ringOpacity = 0.5 * (1 - pulse);
        for (let idx = 0; idx < sensorPulseRingAnchors.length; idx++) {
          const st = sensorRes.renderedStations[idx];
          if (st?.measurementsAvailable) {
            pulseDummy.position.copy(sensorPulseRingAnchors[idx]);
            pulseDummy.scale.set(ringScale, 1, ringScale);
          } else {
            pulseDummy.position.copy(sensorPulseRingAnchors[idx]);
            pulseDummy.scale.set(0, 0, 0);
          }
          pulseDummy.updateMatrix();
          sensorPulseRingBatch.setMatrixAt(idx, pulseDummy.matrix);
        }
        sensorPulseRingBatch.instanceMatrix.needsUpdate = true;
        (sensorPulseRingBatch.material as THREE.MeshBasicMaterial).opacity = ringOpacity;
      }

      renderer.render(scene, camera);
    };

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
        cleanup.setAnimationFrame(null);
      }
    };

    const handleContextRestored = () => {
      if (cleanup.isDisposed()) return;
      contextLost = false;
      syncViewportAndRender();
      animate();
    };

    cleanup.addListener(renderer.domElement, "webglcontextlost", handleContextLost);
    cleanup.addListener(renderer.domElement, "webglcontextrestored", handleContextRestored);

    animate();

    const handleExportFigure = () => {
      if (!rendererRef.current) return;
      const webglCanvas = rendererRef.current.domElement;
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = webglCanvas.width;
      exportCanvas.height = webglCanvas.height;
      const ctx = exportCanvas.getContext("2d");
      if (!ctx) return;

      const exportMeta = buildFigureExportMetadata({
        layers: layersRef.current,
        interactionMode: interactionModeRef.current,
        terrainProvenance: activeTerrainGridRef.current ? describeTerrainSource(activeTerrainGridRef.current) : null,
      });

      // 1. Draw WebGL 3D Canvas
      ctx.drawImage(webglCanvas, 0, 0);

      // 2. Burn in Dynamic Provenance-Accurate Header Label (Top Left)
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.fillRect(20, 20, 520, 56);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 2;
      ctx.strokeRect(20, 20, 520, 56);

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 15px sans-serif";
      ctx.fillText("TIRUPPUR ENVIRONMENTAL DIGITAL TWIN", 34, 44);
      ctx.fillStyle = "#0d9488";
      ctx.font = "bold 11px monospace";
      ctx.fillText(exportMeta.subtitle, 34, 62);

      // 3. Burn in Context-Accurate Legend Box (Bottom Left)
      const legendHeight = exportMeta.includeRiskLegend ? 110 : 72;
      const legendTop = exportCanvas.height - legendHeight - 20;
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.fillRect(20, legendTop, 420, legendHeight);
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 2;
      ctx.strokeRect(20, legendTop, 420, legendHeight);

      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 10.5px sans-serif";
      ctx.fillText(exportMeta.legendTitle, 34, legendTop + 22);

      if (exportMeta.includeRiskLegend) {
        const grad = ctx.createLinearGradient(34, 0, 360, 0);
        grad.addColorStop(0, "#86efac");
        grad.addColorStop(0.25, "#fde68a");
        grad.addColorStop(0.5, "#fdba74");
        grad.addColorStop(0.75, "#f87171");
        grad.addColorStop(1, "#b91c1c");
        ctx.fillStyle = grad;
        ctx.fillRect(34, legendTop + 32, 330, 10);

        ctx.fillStyle = "#475569";
        ctx.font = "10px sans-serif";
        ctx.fillText("Low (0.0)", 34, legendTop + 56);
        ctx.fillText("Moderate", 110, legendTop + 56);
        ctx.fillText("High", 190, legendTop + 56);
        ctx.fillText("Critical (1.0)", 290, legendTop + 56);
      }

      ctx.fillStyle = "#475569";
      ctx.font = "10px sans-serif";
      ctx.fillText(exportMeta.stationSummaryLine, 34, exportCanvas.height - 34);

      // 4. Trigger PNG Download
      const dataUrl = exportCanvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `Tiruppur_Digital_Twin_Figure_${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
    };

    let lastViewportWidth = width;
    let lastViewportHeight = height;
    let lastPixelRatio = initialPixelRatio;

    const syncViewportAndRender = (forcedWidth?: number, forcedHeight?: number) => {
      if (!threeHostRef.current || !rendererRef.current || !cameraRef.current || !sceneRef.current || contextLost) return;
      const hostEl = threeHostRef.current;
      const w = Math.max(1, Math.round(forcedWidth ?? hostEl.clientWidth));
      const h = Math.max(1, Math.round(forcedHeight ?? hostEl.clientHeight));
      if (w <= 0 || h <= 0) return;

      const nextPixelRatio = computeBoundedPixelRatio(w);
      if (w !== lastViewportWidth || h !== lastViewportHeight || nextPixelRatio !== lastPixelRatio) {
        lastViewportWidth = w;
        lastViewportHeight = h;
        lastPixelRatio = nextPixelRatio;
        cameraRef.current.aspect = w / h;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setPixelRatio(nextPixelRatio);
        rendererRef.current.setSize(w, h, false);
        rendererRef.current.domElement.dataset.cameraAspect = cameraRef.current.aspect.toFixed(6);
        rendererRef.current.domElement.dataset.pixelRatio = String(nextPixelRatio);
      }
      if (controlsRef.current) controlsRef.current.update();
      rendererRef.current.render(sceneRef.current, cameraRef.current);
    };

    const handleResize = () => {
      syncViewportAndRender();
    };

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width: w, height: h } = entry.contentRect;
        syncViewportAndRender(w > 0 ? w : undefined, h > 0 ? h : undefined);
      }
    });
    resizeObserver.observe(host);
    cleanup.setObserver(resizeObserver);

    // Initial post-layout settlement render frame
    const settleFrameId = requestAnimationFrame(() => {
      syncViewportAndRender();
    });
    cleanup.addCustomCleanup(() => {
      cancelAnimationFrame(settleFrameId);
    });

    cleanup.addListener(window, "resize", handleResize);
    cleanup.addListener(window, "export-dt-figure", handleExportFigure);
    } catch {
      cleanup.dispose();
      setWebglUnavailable(true);
    }

    return () => {
      cleanup.dispose();
    };
  }, [gisDatasets]);

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        background: "#f8fafc",
      }}
    >
      {/* Dedicated Three.js WebGL canvas host element (isolated from React JSX children) */}
      <div
        ref={threeHostRef}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: "100%",
          overflow: "hidden",
        }}
      />
      {!gisDatasets && !webglUnavailable && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 40,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(248, 250, 252, 0.96)",
            color: "#334155",
            pointerEvents: "none",
          }}
        >
          <div style={{ textAlign: "center", padding: "16px" }}>
            <div style={{ fontSize: "14px", fontWeight: 700 }}>Loading Tiruppur map…</div>
            <div style={{ marginTop: "6px", fontSize: "12px", color: "#64748b" }}>
              Preparing river, roads and building layers
            </div>
          </div>
        </div>
      )}
      {webglUnavailable && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 45,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(248, 250, 252, 0.96)",
            color: "#334155",
            padding: "24px",
          }}
        >
          <div style={{ textAlign: "center", maxWidth: "420px" }}>
            <div style={{ fontSize: "14px", fontWeight: 700 }}>3D WebGL Viewport Unavailable</div>
            <div style={{ marginTop: "6px", fontSize: "12px", color: "#64748b" }}>
              Hardware or browser WebGL context initialization failed. Switch to Table view to inspect features safely.
            </div>
          </div>
        </div>
      )}
      {/* Active Task Focus Caption Bar */}
      {traceActive && (
        <div className="dt-trace-caption">
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ fontWeight: 800, color: "#0d9488", letterSpacing: "0.5px" }}>TRACE POLLUTION</span>
            <SourceBadge type="SIMULATED" />
          </div>
          <div style={{ height: "14px", width: "1px", background: "#cbd5e1" }} />
          <span role="status" data-testid="dt-trace-note" style={{ fontSize: "12px", color: "#1f2933", flex: "1 1 300px" }}>
            {traceNote}
          </span>
          <div style={{ height: "14px", width: "1px", background: "#cbd5e1" }} />
          <button
            type="button"
            onClick={onExitTrace}
            style={{
              background: "#f1f5f9",
              border: "1px solid #cbd5e1",
              borderRadius: "4px",
              padding: "4px 8px",
              fontSize: "10.5px",
              fontWeight: 700,
              color: "#0f766e",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "4px",
            }}
            aria-label="Exit Task Focus Mode (Esc)"
          >
            <span>✕ Exit Focus (Esc)</span>
          </button>
        </div>
      )}

      {/* Hover Tooltip Overlay */}
      {hoveredTooltip && (
        <div
          data-testid="dt-hover-tooltip"
          style={{
            position: "absolute",
            top: hoveredTooltip.y + 12,
            left: hoveredTooltip.x + 12,
            pointerEvents: "none",
            zIndex: 100,
            background: "rgba(255, 255, 255, 0.96)",
            border: "1px solid var(--hairline)",
            borderRadius: "var(--radius-sm)",
            boxShadow: "var(--shadow-md)",
            backdropFilter: "blur(8px)",
            padding: "6px 10px",
            fontSize: "11px",
            color: "var(--ink)",
            display: "flex",
            flexDirection: "column",
            gap: "2px",
          }}
        >
          <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: "6px" }}>
            <span>{hoveredTooltip.name}</span>
            <SourceBadge type={hoveredTooltip.badgeType} />
          </div>
          <div style={{ color: "var(--ink-soft)", fontSize: "10px", fontFamily: "JetBrains Mono, monospace" }}>
            {hoveredTooltip.value}
          </div>
        </div>
      )}

      {/* Floating Camera Presets Bar (Item #7) */}
      <div className="dt-camera-presets">
        <span style={{ fontWeight: 700, color: "#64748b", fontSize: "10px", textTransform: "uppercase", paddingRight: "4px" }}>
          Camera Presets:
        </span>
        {[
          { label: "City Overview", pos: new THREE.Vector3(0.5, 22.0, 16.0), lookAt: new THREE.Vector3(0.5, 0.5, -2.5) },
          { label: "Urban Core", pos: new THREE.Vector3(0.5, 9.5, 8.5), lookAt: new THREE.Vector3(0.5, 0.5, -2.5) },
          { label: "Noyyal Corridor", pos: new THREE.Vector3(-12.0, 8.0, 2.0), lookAt: new THREE.Vector3(2.0, 0.5, -1.5) },
          { label: "Industrial Zone", pos: new THREE.Vector3(14.0, 9.0, -4.0), lookAt: new THREE.Vector3(4.0, 0.5, -4.0) },
          { label: "Flood Exposure", pos: new THREE.Vector3(0.0, 24.0, 0.5), lookAt: new THREE.Vector3(0.0, 0.0, 0.0) },
        ].map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              targetCamPosRef.current = preset.pos;
              targetLookAtRef.current = preset.lookAt;
            }}
            style={{
              background: "#f1f5f9",
              border: "1px solid #e2e8f0",
              borderRadius: "4px",
              padding: "3px 8px",
              fontSize: "10.5px",
              fontWeight: 600,
              color: "#0f172a",
              cursor: "pointer",
              transition: "all 0.15s ease",
            }}
          >
            {preset.label}
          </button>
        ))}
        <div style={{ width: "1px", height: "14px", background: "#cbd5e1", margin: "0 2px" }} />
        <button
          type="button"
          onClick={() => {
            targetCamPosRef.current = new THREE.Vector3(0.5, 15.0, 13.0);
            targetLookAtRef.current = new THREE.Vector3(0.5, 1.2, -2.5);
          }}
          style={{
            background: "#0d9488",
            border: "1px solid #0f766e",
            borderRadius: "4px",
            padding: "3px 8px",
            fontSize: "10.5px",
            fontWeight: 700,
            color: "#ffffff",
            cursor: "pointer",
          }}
        >
          Fit City
        </button>
      </div>

      {/* Compact Minimap Overlay (Item #8) */}
      <div className="dt-minimap">
        <div style={{ fontSize: "9.5px", fontWeight: 700, color: "#475569", letterSpacing: "0.5px" }}>
          SUB-BASIN MINIMAP
        </div>
        {/* Same ground units as the 3D scene: x east, y south. */}
        <svg
          width="120"
          height="75"
          viewBox="-70 -44 140 88"
          role="img"
          aria-label="Mapped waterways and current view"
          style={{ background: "#f8fafc", borderRadius: "4px", border: "1px solid #e2e8f0" }}
        >
          {minimapPaths.map((path) => (
            <path key={path.key} d={path.d} fill="none" stroke={path.main ? "#0b6aa8" : "#7fb2d2"} strokeWidth={path.main ? 2.4 : 1.2} />
          ))}
          <g ref={minimapCameraRef}>
            <polygon points="0,0 -10,-20 10,-20" fill="rgba(13, 148, 136, 0.28)" />
            <circle r="3.4" fill="#0d9488" />
          </g>
        </svg>
      </div>

      {/* Map Orientation, Area Label & Graphic Scale Bar Overlay Box */}
      <div className="dt-scale-box">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <div
            style={{
              width: "22px",
              height: "22px",
              borderRadius: "50%",
              background: "#0f766e",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontWeight: 800,
              fontSize: "11px",
              boxShadow: "0 1px 2px rgba(0,0,0,0.15)",
            }}
            title="North Pointer"
          >
            N
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "11px", lineHeight: 1.2 }}>Tiruppur Urban Center</div>
            <div style={{ fontSize: "9.5px", color: "#64748b" }}>Noyyal Sub-Basin • 11.1085°N, 77.3411°E</div>
            <div style={{ fontSize: "9px", color: activeTerrainDataset?.sourceType === "REAL" ? "#0f766e" : "#64748b", fontWeight: 600 }}>
              {describeTerrainSource(activeTerrainDataset).shortLabel}
            </div>
          </div>
        </div>

        {/* Scale bar, measured at the centre of the view */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "2px" }} title="Scale at the centre of the view">
          <div ref={scaleBarRef} style={{ height: "7px", border: "2px solid #0f172a", borderTop: "none" }} />
          <div ref={scaleLabelRef} style={{ fontSize: "10.5px", color: "#1f2933", fontWeight: 600 }} />
          <span style={{ fontSize: "10px", color: "#64748b" }}>Heights ×{getVerticalExaggeration()}</span>
        </div>
      </div>
    </div>
  );
}
