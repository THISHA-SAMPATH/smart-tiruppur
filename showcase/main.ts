import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { METERS_PER_DEG_LAT, METERS_PER_DEG_LON, TIRUPPUR_CENTER_LAT, TIRUPPUR_CENTER_LON } from "../lib/geo/projection";
import { INDUSTRIAL_OUTFALLS, INDUSTRIAL_UNITS_GEO } from "../lib/digital-twin/industrial";
import {
  MAX_OUTFALL_SNAP_METERS,
  distanceMeters,
  parseWaterwayLines,
  snapToWaterway,
  traceOutfall,
  type LonLatPoint,
} from "../lib/digital-twin/waterway-network";
import { EVIDENCE_LABEL, STEPS, STORY_SECONDS, type Pose, type Step } from "./story";

interface BasinData {
  dem: {
    width: number;
    height: number;
    bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number };
    decimetres: string;
  };
  waterways: unknown[];
  roads: { major: number[][]; minor: number[][] };
  buildings: number[][];
  stations: Array<{ name: string; lon: number; lat: number }>;
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const data = JSON.parse($("#basin-data").textContent!) as BasinData;

// --- Geography: 1 scene unit = 1 km, x east, z south. -----------------------
const HEIGHT_EXAGGERATION = 10;
const ESTIMATED_BUILDING_METRES = 6;
const { width: demW, height: demH, bounds } = data.dem;
const demBytes = Uint8Array.from(atob(data.dem.decimetres), (c) => c.charCodeAt(0));
const dem = new Int16Array(demBytes.buffer);
let demMin = Infinity;
let demMax = -Infinity;
for (const v of dem) {
  demMin = Math.min(demMin, v / 10);
  demMax = Math.max(demMax, v / 10);
}

const toX = (lon: number) => ((lon - TIRUPPUR_CENTER_LON) * METERS_PER_DEG_LON) / 1000;
const toZ = (lat: number) => (-(lat - TIRUPPUR_CENTER_LAT) * METERS_PER_DEG_LAT) / 1000;
const toY = (metres: number) => ((metres - demMin) / 1000) * HEIGHT_EXAGGERATION;
const insideDem = (p: LonLatPoint) =>
  p[0] >= bounds.minLon && p[0] <= bounds.maxLon && p[1] >= bounds.minLat && p[1] <= bounds.maxLat;

/** Height of the drawn surface, using the same triangle split as the terrain mesh. */
function groundY(lon: number, lat: number): number {
  const fx = THREE.MathUtils.clamp(((lon - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * (demW - 1), 0, demW - 1.001);
  const fz = THREE.MathUtils.clamp(((bounds.maxLat - lat) / (bounds.maxLat - bounds.minLat)) * (demH - 1), 0, demH - 1.001);
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const a = dem[iz * demW + ix];
  const b = dem[(iz + 1) * demW + ix];
  const c = dem[(iz + 1) * demW + ix + 1];
  const d = dem[iz * demW + ix + 1];
  const decimetres = u + v <= 1 ? a + u * (d - a) + v * (b - a) : c + (1 - u) * (b - c) + (1 - v) * (d - c);
  return toY(decimetres / 10);
}
const place = (lon: number, lat: number, lift = 0) => new THREE.Vector3(toX(lon), groundY(lon, lat) + lift, toZ(lat));

/** Adds points so a line follows the terrain instead of cutting through it. */
function densify(points: LonLatPoint[], stepMetres = 60): LonLatPoint[] {
  const out: LonLatPoint[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const n = Math.max(1, Math.ceil(distanceMeters(points[i], points[i + 1]) / stepMetres));
    for (let k = 0; k < n; k++) {
      out.push([
        points[i][0] + ((points[i + 1][0] - points[i][0]) * k) / n,
        points[i][1] + ((points[i + 1][1] - points[i][1]) * k) / n,
      ]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Splits a line where it leaves the terrain; nothing is clamped to the edge. */
function clipToDem(points: LonLatPoint[]): LonLatPoint[][] {
  const parts: LonLatPoint[][] = [];
  let current: LonLatPoint[] = [];
  for (const p of densify(points)) {
    if (insideDem(p)) current.push(p);
    else {
      if (current.length > 1) parts.push(current);
      current = [];
    }
  }
  if (current.length > 1) parts.push(current);
  return parts;
}
const unflatten = (flat: number[]): LonLatPoint[] =>
  Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]] as LonLatPoint);

// --- Terrain ----------------------------------------------------------------
function buildTerrain(): THREE.Group {
  const group = new THREE.Group();
  const positions = new Float32Array(demW * demH * 3);
  const colors = new Float32Array(demW * demH * 3);
  const ramp: Array<[number, THREE.Color]> = [
    [0, new THREE.Color(0xa9c2a0)],
    [0.22, new THREE.Color(0xc7d3ae)],
    [0.45, new THREE.Color(0xe6dfc4)],
    [0.7, new THREE.Color(0xd9c09c)],
    [1, new THREE.Color(0xb98e6c)],
  ];
  const color = new THREE.Color();
  for (let r = 0; r < demH; r++) {
    const z = toZ(bounds.maxLat - (r / (demH - 1)) * (bounds.maxLat - bounds.minLat));
    for (let c = 0; c < demW; c++) {
      const i = (r * demW + c) * 3;
      const metres = dem[r * demW + c] / 10;
      positions[i] = toX(bounds.minLon + (c / (demW - 1)) * (bounds.maxLon - bounds.minLon));
      positions[i + 1] = toY(metres);
      positions[i + 2] = z;
      const t = THREE.MathUtils.clamp((metres - demMin) / (430 - demMin), 0, 1);
      const k = Math.max(1, ramp.findIndex(([stop]) => stop >= t));
      color.copy(ramp[k - 1][1]).lerp(ramp[k][1], (t - ramp[k - 1][0]) / (ramp[k][0] - ramp[k - 1][0]));
      colors.set([color.r, color.g, color.b], i);
    }
  }
  const index = new Uint32Array((demW - 1) * (demH - 1) * 6);
  let n = 0;
  for (let r = 0; r < demH - 1; r++) {
    for (let c = 0; c < demW - 1; c++) {
      const a = r * demW + c;
      index.set([a, a + demW, a + 1, a + demW, a + demW + 1, a + 1], n);
      n += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  group.add(new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true })));

  // Cut sides, so the basin reads as a physical relief model.
  const base = -0.9;
  const edge: number[] = [];
  const wall = (indices: number[]) => {
    for (let i = 0; i < indices.length - 1; i++) {
      const p = indices[i] * 3;
      const q = indices[i + 1] * 3;
      const [ax, ay, az, bx, by, bz] = [positions[p], positions[p + 1], positions[p + 2], positions[q], positions[q + 1], positions[q + 2]];
      edge.push(ax, ay, az, ax, base, az, bx, by, bz, bx, by, bz, ax, base, az, bx, base, bz);
    }
  };
  const row = (r: number) => Array.from({ length: demW }, (_, c) => r * demW + c);
  const column = (c: number) => Array.from({ length: demH }, (_, r) => r * demW + c);
  wall(row(demH - 1));
  wall(row(0).reverse());
  wall(column(0));
  wall(column(demW - 1).reverse());
  const sides = new THREE.BufferGeometry();
  sides.setAttribute("position", new THREE.Float32BufferAttribute(edge, 3));
  sides.computeVertexNormals();
  group.add(new THREE.Mesh(sides, new THREE.MeshLambertMaterial({ color: 0xc3ae92, side: THREE.DoubleSide })));
  return group;
}

// --- Ribbons: lines with a width that stays readable at any zoom -------------
interface RibbonOptions {
  color: number;
  /** Width as a fraction of camera distance, so a projector shows it clearly. */
  width: number;
  flow?: boolean;
  dash?: number;
  layer?: number;
}
class Ribbon {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly length: number;
  constructor(lines: LonLatPoint[][], options: RibbonOptions) {
    const position: number[] = [];
    const side: number[] = [];
    const along: number[] = [];
    const index: number[] = [];
    let longest = 0;
    for (const line of lines) {
      const pts = line.map((p) => place(p[0], p[1]));
      const start = position.length / 3;
      let distance = 0;
      pts.forEach((p, i) => {
        const before = pts[Math.max(0, i - 1)];
        const after = pts[Math.min(pts.length - 1, i + 1)];
        const dx = after.x - before.x;
        const dz = after.z - before.z;
        const len = Math.hypot(dx, dz) || 1;
        if (i > 0) distance += Math.hypot(p.x - before.x, p.z - before.z);
        for (const s of [-1, 1]) {
          position.push(p.x, p.y, p.z);
          side.push((-dz / len) * s, (dx / len) * s);
          along.push(distance);
        }
        if (i < pts.length - 1) {
          const k = start + i * 2;
          index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      });
      longest = Math.max(longest, distance);
    }
    this.length = longest;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("side", new THREE.Float32BufferAttribute(side, 2));
    geometry.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
    geometry.setIndex(index);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(options.color) },
        uWidth: { value: options.width },
        uDistance: { value: 10 },
        uTime: { value: 0 },
        uReveal: { value: 1e6 },
        uOpacity: { value: 1 },
        uFlow: { value: options.flow ? 1 : 0 },
        uDash: { value: options.dash ?? 0 },
      },
      vertexShader: `
        attribute vec2 side; attribute float along;
        uniform float uWidth, uDistance;
        varying float vAlong;
        void main() {
          vAlong = along;
          vec3 p = position;
          p.xz += side * uWidth * uDistance * 0.5;
          p.y += 0.004 + 0.0012 * uDistance;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          gl_Position.z -= 0.0004 * gl_Position.w;
        }`,
      fragmentShader: `
        uniform vec3 uColor; uniform float uTime, uReveal, uOpacity, uFlow, uDash, uDistance;
        varying float vAlong;
        void main() {
          if (vAlong > uReveal) discard;
          if (uDash > 0.0 && fract(vAlong / uDash) > 0.55) discard;
          float period = 0.16 * uDistance;
          float wave = fract(vAlong / period - uTime * 0.45);
          float light = uFlow * smoothstep(0.35, 0.85, wave) * (1.0 - smoothstep(0.85, 1.0, wave));
          gl_FragColor = vec4(mix(uColor, vec3(1.0), light * 0.34), uOpacity);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.renderOrder = options.layer ?? 1;
    this.mesh.frustumCulled = false;
  }
  set(values: Partial<Record<"uReveal" | "uOpacity" | "uDistance" | "uTime", number>>) {
    for (const [key, value] of Object.entries(values)) this.mesh.material.uniforms[key].value = value;
    this.mesh.visible = this.mesh.material.uniforms.uOpacity.value > 0.01 && this.mesh.material.uniforms.uReveal.value > 0;
  }
}

function buildStreets(): THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> {
  const position: number[] = [];
  for (const flat of data.roads.minor) {
    const pts = densify(unflatten(flat)).map((p) => place(p[0], p[1], 0.012));
    for (let i = 0; i < pts.length - 1; i++) position.push(...pts[i].toArray(), ...pts[i + 1].toArray());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x5f6f7d, transparent: true, opacity: 0.6 }));
}

function buildBuildings(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> {
  const parts: THREE.BufferGeometry[] = [];
  for (const flat of data.buildings) {
    const ring = unflatten(flat);
    if (ring.length < 4) continue;
    const shape = new THREE.Shape(ring.slice(0, -1).map((p) => new THREE.Vector2(toX(p[0]), -toZ(p[1]))));
    const ground = Math.min(...ring.map((p) => groundY(p[0], p[1])));
    const height = (ESTIMATED_BUILDING_METRES / 1000) * HEIGHT_EXAGGERATION;
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height + 0.02, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, ground - 0.01, 0);
    geometry.deleteAttribute("uv");
    parts.push(geometry);
  }
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ color: 0xffffff }));
}

/** Demo factory, drawn as a symbol: it is scaled with the camera and is not a real building. */
function buildFacility(): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.MeshLambertMaterial({ color: 0xf6f1ea });
  const accent = new THREE.MeshLambertMaterial({ color: 0xd55e00 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  add(new THREE.CylinderGeometry(1.15, 1.15, 0.9, 48), accent, 0, -0.33, 0);
  add(new THREE.BoxGeometry(1.3, 0.55, 0.85), body, -0.05, 0.35, 0);
  for (let i = 0; i < 3; i++) {
    const roof = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.43, 0), new THREE.Vector2(0, 0.26)]);
    const geometry = new THREE.ExtrudeGeometry(roof, { depth: 0.85, bevelEnabled: false });
    add(geometry, accent, -0.7 + i * 0.433, 0.62, -0.425);
  }
  add(new THREE.CylinderGeometry(0.08, 0.11, 1.15, 20), body, 0.75, 0.6, 0.15);
  add(new THREE.CylinderGeometry(0.085, 0.085, 0.14, 20), accent, 0.75, 1.1, 0.15);
  return group;
}

// --- Facts the story shows, all computed from the data -----------------------
const waterways = parseWaterwayLines({ features: data.waterways });
const outfallOf = (unitId: string): LonLatPoint => {
  const outfall = INDUSTRIAL_OUTFALLS.find((o) => o.unit_id === unitId)!;
  return [outfall.lon, outfall.lat];
};
const unitOf = (unitId: string) => INDUSTRIAL_UNITS_GEO.find((u) => u.unit_id === unitId)!;
const facilityA = unitOf("sim_unit_004");
const facilityB = unitOf("sim_unit_009");
const traceA = traceOutfall(waterways, outfallOf(facilityA.unit_id));
const traceB = traceOutfall(waterways, outfallOf(facilityB.unit_id));
if (traceA.status !== "AVAILABLE" || traceB.status !== "TOO_FAR") {
  throw new Error("The story no longer matches the routing rule.");
}
const stationNames = ["Mangalam", "Kasipalayam", "Orathapalayam"];
const stations = data.stations.map((s, i) => ({ ...s, label: stationNames[i] ?? s.name }));

// --- Scene -------------------------------------------------------------------
const canvas = $<HTMLCanvasElement>("#view");
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
} catch (error) {
  $("#fail").hidden = false;
  throw error;
}
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);
scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc6b8, 1.7));
const sun = new THREE.DirectionalLight(0xfff4e2, 2.3);
sun.position.set(-30, 26, -22);
scene.add(sun);
scene.add(buildTerrain());

const mainIndex = waterways.findIndex((l) => l.name === "Noyyal");
const river = new Ribbon(clipToDem(waterways[mainIndex].points), { color: 0x0b6aa8, width: 0.0095, flow: true, layer: 3 });
const tributaries = new Ribbon(
  waterways.filter((_, i) => i !== mainIndex).flatMap((l) => clipToDem(l.points)),
  { color: 0x4d93bf, width: 0.0045, layer: 2 },
);
const majorRoads = new Ribbon(data.roads.major.map((r) => densify(unflatten(r))), { color: 0x4f5d6a, width: 0.0022, layer: 1 });
const streets = buildStreets();
const buildings = buildBuildings();

const routeInDem = clipToDem(traceA.route.points)[0];
const outfallA = outfallOf(facilityA.unit_id);
const route = new Ribbon([densify([outfallA, traceA.snap.point], 10).concat(routeInDem.slice(1))], {
  color: 0xd55e00,
  width: 0.013,
  flow: true,
  layer: 5,
});
const outfallB = outfallOf(facilityB.unit_id);
const limitRing = new Ribbon(
  [
    Array.from({ length: 181 }, (_, i) => {
      const angle = (i / 180) * Math.PI * 2;
      const lonScale = METERS_PER_DEG_LAT * Math.cos((outfallB[1] * Math.PI) / 180);
      return [
        outfallB[0] + (Math.sin(angle) * MAX_OUTFALL_SNAP_METERS) / lonScale,
        outfallB[1] + (Math.cos(angle) * MAX_OUTFALL_SNAP_METERS) / METERS_PER_DEG_LAT,
      ] as LonLatPoint;
    }),
  ],
  { color: 0xd55e00, width: 0.0062, layer: 5 },
);
const measure = new Ribbon([densify([outfallB, traceB.snap.point])], { color: 0x1f2933, width: 0.0045, dash: 0.24, layer: 6 });
const ribbons = [river, tributaries, majorRoads, route, limitRing, measure];
scene.add(streets, buildings, ...ribbons.map((r) => r.mesh));

const facilities = [facilityA, facilityB].map((unit) => {
  const group = buildFacility();
  group.position.copy(place(unit.lon, unit.lat));
  scene.add(group);
  return group;
});
const stationRings = stations.map((s) => {
  const material = new THREE.MeshBasicMaterial({ color: 0x0b4f7d, side: THREE.DoubleSide, transparent: true, depthTest: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.95, 48).rotateX(-Math.PI / 2), material);
  ring.position.copy(place(s.lon, s.lat, 0.05));
  ring.renderOrder = 7;
  scene.add(ring);
  return ring;
});

// --- Labels ------------------------------------------------------------------
type StepId = Step["id"];
interface Label {
  element: HTMLElement;
  position: THREE.Vector3;
  steps: StepId[];
  after: number;
  /** Clears the facility symbol, which grows with camera distance. */
  overSymbol: boolean;
}
const labels: Label[] = [];
function addLabel(point: LonLatPoint, kind: string, steps: StepId[], text: [string, string], note?: [string, string], after = 0) {
  const element = document.createElement("div");
  element.className = `label ${kind}`;
  const box = element.appendChild(document.createElement("span"));
  const render = (ja: boolean) => {
    box.textContent = text[ja ? 1 : 0];
    if (note) box.appendChild(document.createElement("small")).textContent = note[ja ? 1 : 0];
  };
  render(false);
  relabel.push(render);
  $("#labels").appendChild(element);
  labels.push({ element, position: place(point[0], point[1]), steps, after, overSymbol: kind === "sim" });
}
const relabel: Array<(ja: boolean) => void> = [];
const km = (metres: number) => (metres / 1000).toFixed(1);
const middleOf = (index: number, fraction: number) => {
  const inside = waterways[index].points.filter(insideDem);
  return inside[Math.floor(inside.length * fraction)];
};
const lineNamed = (name: string) => waterways.findIndex((l) => l.name.startsWith(name));
addLabel([TIRUPPUR_CENTER_LON, TIRUPPUR_CENTER_LAT], "", ["basin", "check"], ["Tiruppur", "ティルプール"]);
addLabel(middleOf(mainIndex, 0.27), "water", ["basin"], ["Noyyal River", "ノイヤル川"]);
addLabel(middleOf(mainIndex, 0.54), "water", ["city", "river"], ["Noyyal River", "ノイヤル川"]);
addLabel(middleOf(lineNamed("Nallaru"), 0.8), "water", ["river"], ["Nallaru", "ナッラル川"]);
addLabel(middleOf(lineNamed("Chinnakarai"), 0.62), "water", ["river"], ["Chinnakarai Nadhi", "チンナカライ川"]);
addLabel([facilityA.lon, facilityA.lat], "sim", ["trace"], ["Demo facility A", "架空の施設A"], [
  `${Math.round(traceA.snap.distanceMeters)} m from the river`,
  `川まで${Math.round(traceA.snap.distanceMeters)} m`,
]);
addLabel([facilityB.lon, facilityB.lat], "sim", ["refuse"], ["Demo facility B", "架空の施設B"], ["No route drawn", "経路なし"]);
addLabel(traceB.snap.point, "water", ["refuse"], ["Nearest mapped water", "最も近い水路"], [
  `${km(traceB.snap.distanceMeters)} km away`,
  `${km(traceB.snap.distanceMeters)} km先`,
], 3.4);
addLabel(
  [outfallB[0] + MAX_OUTFALL_SNAP_METERS / (METERS_PER_DEG_LAT * Math.cos((outfallB[1] * Math.PI) / 180)), outfallB[1]],
  "ghost",
  ["refuse"],
  ["2.5 km limit", "上限 2.5 km"],
  undefined,
  2.2,
);
stations.forEach((s, i) => {
  addLabel([s.lon, s.lat], "ghost", ["sensor"], [s.label, ["マンガラム", "カシパラヤム", "オラタパラヤム"][i]], ["No live reading", "測定値なし"]);
});
const finalStation = stations[2];
const downstreamEnd = snapToWaterway(waterways, [finalStation.lon, finalStation.lat])!;
const routeToStation = (() => {
  const end = routeInDem.reduce(
    (best, p, i) => {
      const d = distanceMeters(p, downstreamEnd.point);
      return d < best.d ? { d, i } : best;
    },
    { d: Infinity, i: 0 },
  ).i;
  let metres = 0;
  for (let i = 0; i < end; i++) metres += distanceMeters(routeInDem[i], routeInDem[i + 1]);
  return metres;
})();
addLabel([finalStation.lon, finalStation.lat], "ghost", ["trace"], ["Orathapalayam station", "オラタパラヤム観測地点"], [
  `about ${Math.round(routeToStation / 1000)} km downstream`,
  `約${Math.round(routeToStation / 1000)} km下流`,
], 12);

// --- Interface ---------------------------------------------------------------
const stage = $("#stage");
const dots = $("#dots");
for (let i = 0; i < 33; i++) dots.appendChild(document.createElement("i")).className = i === 16 ? "match" : "";
const progress = $("#progress");
STEPS.forEach((step, i) => {
  const button = progress.appendChild(document.createElement("button"));
  button.type = "button";
  button.addEventListener("click", () => {
    go(i);
    canvas.focus();
  });
  button.setAttribute("aria-label", `${i + 1}. ${step.title}`);
});

/** The public web page has on-screen buttons. The offline file for talks uses the keyboard or a clicker. */
const web = document.body.classList.contains("web");
if (web) $("#caption").insertBefore(progress, $("#buttons"));

let japanese = false;
let current = 0;
let stepStart = 0;
let playing = false;
/** Set when the presenter drags the view; the camera is theirs until the next step. */
let manual = false;
let from: Pose = STEPS[0].camera[0].pose;

function showButtons() {
  if (!web) return;
  $("#site").textContent = japanese ? "← サイトへ" : "← Website";
  $("#hint").textContent = japanese ? "ドラッグで視点を変更" : "Drag to look around";
  $("#back").textContent = japanese ? "戻る" : "Back";
  $("#next").textContent = japanese ? "次へ" : "Next";
  $("#play").textContent = playing ? (japanese ? "停止" : "Stop") : japanese ? "自動再生" : "Play all";
  $("#language").textContent = japanese ? "English" : "日本語";
  $("#language").lang = japanese ? "en" : "ja";
  $<HTMLButtonElement>("#back").disabled = current === 0;
  $<HTMLButtonElement>("#next").disabled = current === STEPS.length - 1;
}

function showText() {
  const step = STEPS[current];
  document.documentElement.lang = japanese ? "ja" : "en";
  stage.dataset.evidence = step.evidence;
  $("#evidence").textContent = EVIDENCE_LABEL[step.evidence][japanese ? 1 : 0];
  $("h1").textContent = japanese ? step.titleJa : step.title;
  $("#text").textContent = japanese ? step.textJa : step.text;
  $("#check p").innerHTML = japanese ? "33件中<b>1件</b>が一致" : "<b>1</b> of 33 records matched";
  $("#credits").textContent = japanese
    ? `地図 © OpenStreetMap contributors。地形 © DLR e.V. 2010–2014, © Airbus Defence and Space GmbH 2014–2018, Copernicus。高さ${HEIGHT_EXAGGERATION}倍、建物の高さは推定、川幅と流れの速さは説明用。`
    : `Map © OpenStreetMap contributors. Terrain © DLR e.V. 2010–2014, © Airbus Defence and Space GmbH 2014–2018, Copernicus. Heights ×${HEIGHT_EXAGGERATION}. Building heights estimated. River width and flow speed illustrative.`;
  showButtons();
  progress.querySelectorAll("button").forEach((b, i) => {
    if (i === current) b.setAttribute("aria-current", "step");
    else b.removeAttribute("aria-current");
  });
}

// --- Camera ------------------------------------------------------------------
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const ramp = (t: number, start: number, duration: number) => ease(clamp01((t - start) / duration));
function mixPose(a: Pose, b: Pose, t: number): Pose {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    lon: mix(a.lon, b.lon),
    lat: mix(a.lat, b.lat),
    // Logarithmic, so zooming feels even.
    distance: Math.exp(mix(Math.log(a.distance), Math.log(b.distance))),
    azimuth: mix(a.azimuth, b.azimuth),
    elevation: mix(a.elevation, b.elevation),
  };
}
function poseAt(step: Step, t: number, start: Pose): Pose {
  const keys = step.camera;
  if (t <= keys[0].at) return keys[0].at === 0 ? keys[0].pose : mixPose(start, keys[0].pose, ease(clamp01(t / keys[0].at)));
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].at) {
      const k = (t - keys[i - 1].at) / (keys[i].at - keys[i - 1].at);
      return mixPose(keys[i - 1].pose, keys[i].pose, Math.abs(keys[i].pose.distance - keys[i - 1].pose.distance) > 5 ? ease(k) : k);
    }
  }
  return keys[keys.length - 1].pose;
}
const target = new THREE.Vector3();
/** A tall phone screen sees less from side to side, so the camera stands further back. */
let fit = 1;
function applyPose(pose: Pose) {
  target.copy(place(pose.lon, pose.lat));
  const distance = pose.distance * fit;
  const e = THREE.MathUtils.degToRad(pose.elevation);
  const a = THREE.MathUtils.degToRad(pose.azimuth);
  camera.position.set(
    target.x + Math.sin(a) * Math.cos(e) * distance,
    target.y + Math.sin(e) * distance,
    target.z + Math.cos(a) * Math.cos(e) * distance,
  );
  camera.lookAt(target);
}
function readPose(): Pose {
  const offset = camera.position.clone().sub(controls.target);
  const distance = offset.length();
  return {
    lon: TIRUPPUR_CENTER_LON + (controls.target.x * 1000) / METERS_PER_DEG_LON,
    lat: TIRUPPUR_CENTER_LAT - (controls.target.z * 1000) / METERS_PER_DEG_LAT,
    distance: distance / fit,
    azimuth: THREE.MathUtils.radToDeg(Math.atan2(offset.x, offset.z)),
    elevation: THREE.MathUtils.radToDeg(Math.asin(offset.y / distance)),
  };
}

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.08;
controls.minDistance = 1.5;
controls.maxDistance = 90;
controls.addEventListener("start", () => {
  manual = true;
  playing = false;
  showButtons();
});

// --- One frame, a pure function of step and time (the video uses this too) ----
const ndc = new THREE.Vector3();
function drawFrame(t: number, clock: number) {
  const id = STEPS[current].id;
  const distance = camera.position.distanceTo(manual ? controls.target : target);
  for (const ribbon of ribbons) ribbon.set({ uTime: clock, uDistance: distance });
  const near = 1 - THREE.MathUtils.smoothstep(distance, 14, 34);
  streets.material.opacity = 0.62 * near;
  streets.visible = near > 0.01;
  majorRoads.set({ uOpacity: 0.35 + 0.5 * near });
  buildings.visible = distance < 40;

  route.set({ uReveal: id === "trace" ? ramp(t, 3.4, 9) * route.length : 0 });
  limitRing.set({ uReveal: id === "refuse" ? ramp(t, 2, 1.8) * limitRing.length : 0 });
  measure.set({ uReveal: id === "refuse" ? ramp(t, 3, 1.4) * measure.length * 1.01 : 0 });

  const symbol = THREE.MathUtils.clamp(distance * 0.028, 0.08, 0.7);
  facilities.forEach((group, i) => {
    group.visible = id === (i === 0 ? "trace" : "refuse");
    group.scale.setScalar(symbol * (0.001 + ramp(t, 0.6, 1.1)));
  });
  stationRings.forEach((ring, i) => {
    const appear = id === "sensor" ? ramp(t, 1.2 + i * 0.6, 0.8) : id === "trace" && i === 2 ? ramp(t, 11.6, 0.8) : 0;
    ring.visible = appear > 0;
    ring.scale.setScalar(0.001 + appear * distance * 0.016);
  });
  $("#check").classList.toggle("on", id === "check" && t > 1);
  if (id === "check") {
    dots.childNodes.forEach((dot, i) => (dot as HTMLElement).style.setProperty("--o", String(clamp01((t - 1.4 - i * 0.045) / 0.25))));
  }

  renderer.render(scene, camera);
  for (const label of labels) {
    ndc.copy(label.position);
    if (label.overSymbol) ndc.y += symbol * 1.15;
    ndc.project(camera);
    const on = label.steps.includes(id) && t > Math.max(1.4, label.after) && ndc.z < 1 && Math.abs(ndc.x) < 0.98 && Math.abs(ndc.y) < 0.96;
    label.element.classList.toggle("on", on);
    if (ndc.z < 1) {
      label.element.style.transform = `translate(${((ndc.x + 1) / 2) * stage.clientWidth}px,${((1 - ndc.y) / 2) * stage.clientHeight}px)`;
    }
  }
}

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Shift the view so the subject sits up and right of the caption.
  const tall = web && w < h;
  fit = tall ? 1.45 : 1;
  controls.maxDistance = 90 * fit;
  if (tall) camera.setViewOffset(w, h, 0, h * 0.17, w, h);
  else camera.setViewOffset(w, h, -w * 0.09, h * 0.11, w, h);
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

const now = () => performance.now() / 1000;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function go(index: number, replay = false) {
  const next = THREE.MathUtils.clamp(index, 0, STEPS.length - 1);
  if (next === current && !replay) return;
  from = readPose();
  current = next;
  stepStart = now();
  manual = false;
  showText();
}
function frame() {
  // With reduced motion, each step opens on its final view.
  const t = reducedMotion ? STEPS[current].seconds : now() - stepStart;
  if (playing && now() - stepStart >= STEPS[current].seconds) {
    if (current < STEPS.length - 1) go(current + 1);
    else {
      playing = false;
      showButtons();
    }
  }
  const time = reducedMotion ? STEPS[current].seconds : now() - stepStart;
  if (manual) controls.update();
  else {
    applyPose(poseAt(STEPS[current], time, from));
    controls.target.copy(target);
  }
  drawFrame(time, reducedMotion ? 0 : now());
}

/** Shows the story at an exact second. Used to record the backup video frame by frame. */
function seek(seconds: number) {
  renderer.setAnimationLoop(null);
  stage.classList.add("recording");
  let remaining = THREE.MathUtils.clamp(seconds, 0, STORY_SECONDS - 1e-3);
  let index = 0;
  while (remaining >= STEPS[index].seconds) remaining -= STEPS[index++].seconds;
  let start = STEPS[0].camera[0].pose;
  for (let i = 0; i < index; i++) start = poseAt(STEPS[i], STEPS[i].seconds, start);
  current = index;
  manual = false;
  showText();
  applyPose(poseAt(STEPS[index], remaining, start));
  drawFrame(remaining, seconds);
}

function togglePlay() {
  playing = !playing;
  if (playing) go(0, true);
  showButtons();
}
function toggleLanguage() {
  japanese = !japanese;
  relabel.forEach((render) => render(japanese));
  showText();
}
$("#back").addEventListener("click", () => {
  playing = false;
  go(current - 1);
});
$("#next").addEventListener("click", () => {
  playing = false;
  go(current + 1);
});
$("#play").addEventListener("click", togglePlay);
$("#language").addEventListener("click", toggleLanguage);

window.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  // Enter and Space must still press a focused button or link.
  if ((event.key === "Enter" || event.key === " ") && (event.target as Element).closest("button, a")) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) {
    playing = false;
    go(current + 1);
  } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) {
    playing = false;
    go(current - 1);
  } else if (/^[1-7]$/.test(key)) go(Number(key) - 1, true);
  else if (key === "Home") go(0, true);
  else if (key === "r") go(current, true);
  else if (key === "p") {
    playing = false;
    togglePlay();
  } else if (key === "f") {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  } else if (key === "j") toggleLanguage();
  else if (key === "c") stage.classList.toggle("bare");
  else if (key === "h" || key === "?") $("#help").hidden = !$("#help").hidden;
  else return;
  event.preventDefault();
});
canvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  $("#fail").hidden = false;
});
canvas.addEventListener("webglcontextrestored", () => ($("#fail").hidden = true));

resize();
showText();
applyPose(STEPS[0].camera[0].pose);
controls.target.copy(target);
stepStart = now();
renderer.setAnimationLoop(frame);
Object.assign(window, { showcase: { seek, seconds: STORY_SECONDS, renderer } });
