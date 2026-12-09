import * as THREE from "three";
import { WORLD_SCALE } from "../geo/projection";
import type { FirkaMetadata } from "../groundwater/firka-registry";
import type { SteriCityOverview, SpatialRiskUnit } from "../steri/types";
import type { GroundwaterZone } from "../types";
import { getTerrainSurfaceSampler, TerrainSurfaceSampler } from "./terrain";
import { LayerBuilderContext } from "./types";

/** Vertical clearances over rendered terrain triangles (strictly beneath river +0.042 & roads +0.05). */
export const STERI_FILL_CLEARANCE = 0.025;
export const STERI_OUTLINE_CLEARANCE = 0.032;
export const STERI_DELTA_OUTLINE_CLEARANCE = 0.036;
export const FIRKA_FILL_CLEARANCE = 0.022;
export const FIRKA_OUTLINE_CLEARANCE = 0.03;
export const FIRKA_REPRESENTATIVE_RADIUS_WORLD = 5.5;

export const GROUNDWATER_CATEGORY_COLOR: Record<string, number> = {
  Safe: 0x10b981,
  "Semi Critical": 0xf59e0b,
  Critical: 0xf97316,
  "Over Exploited": 0xef4444,
};

export const STERI_TIER_COLORS: Record<string, number> = {
  LOW: 0x86efac,
  MODERATE: 0xfde68a,
  HIGH: 0xfdba74,
  "VERY HIGH": 0xf87171,
  CRITICAL: 0xb91c1c,
};

export interface PointXZ {
  x: number;
  z: number;
}

export interface PolygonXZWithHoles {
  outer: PointXZ[];
  holes?: PointXZ[][];
  isConvex?: boolean;
}

export interface DrapedMeshBuffers {
  positions: number[];
  indices: number[];
  triangleCount: number;
}

export interface FirkaOverlayRecord {
  id: string;
  name: string;
  lat: number;
  lon: number;
  category: string;
  draftRatio: string;
  color: number;
  zone: GroundwaterZone;
  boundaryProvenanceNote: string;
  isConceptualBoundary: true;
}

export interface FirkaTriangleRange {
  startTriangle: number;
  endTriangle: number;
  record: FirkaOverlayRecord;
}

export interface SteriOverlayBuildResult {
  group: THREE.Group;
  interactiveMeshes: THREE.Mesh[];
  drawCalls: number;
}

export interface FirkaOverlayBuildResult {
  group: THREE.Group;
  interactiveMeshes: THREE.Mesh[];
  renderedCount: number;
  skippedCount: number;
  drawCalls: number;
}

interface TerrainTriangle2D {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  cx: number;
  cz: number;
  cy: number;
}

/** Ensures consistent counter-clockwise ring winding in XZ for polygon clipping. */
function signedAreaXZ(ring: PointXZ[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area * 0.5;
}

function normalizeConvexRingCCW(ring: PointXZ[]): PointXZ[] {
  if (ring.length < 3) return ring;
  return signedAreaXZ(ring) < 0 ? [...ring].reverse() : ring;
}

export function createCirclePolygonXZ(
  cx: number,
  cz: number,
  radius: number,
  segments = 64,
): PolygonXZWithHoles {
  const outer: PointXZ[] = [];
  for (let s = 0; s < segments; s++) {
    const theta = (s / segments) * Math.PI * 2;
    outer.push({
      x: cx + radius * Math.cos(theta),
      z: cz + radius * Math.sin(theta),
    });
  }
  return { outer: normalizeConvexRingCCW(outer), isConvex: true };
}

/** Evaluates exact linear planar height inside a specific terrain triangle at (x, z). */
function interpolateTerrainTriangleY(tri: TerrainTriangle2D, x: number, z: number): number {
  const v0x = tri.bx - tri.ax;
  const v0z = tri.bz - tri.az;
  const v1x = tri.cx - tri.ax;
  const v1z = tri.cz - tri.az;
  const v2x = x - tri.ax;
  const v2z = z - tri.az;
  const denom = v0x * v1z - v1x * v0z;
  if (Math.abs(denom) <= 1e-12) return tri.ay;
  const u = (v2x * v1z - v1x * v2z) / denom;
  const v = (v0x * v2z - v2x * v0z) / denom;
  return tri.ay + u * (tri.by - tri.ay) + v * (tri.cy - tri.ay);
}

/** Clips subject polygon against half-plane to the left of directed edge (p0 -> p1) in XZ. */
function clipPolygonHalfPlane(poly: PointXZ[], p0: PointXZ, p1: PointXZ): PointXZ[] {
  if (poly.length === 0) return [];
  const ex = p1.x - p0.x;
  const ez = p1.z - p0.z;
  const inside = (p: PointXZ) => ex * (p.z - p0.z) - ez * (p.x - p0.x) >= -1e-9;

  const out: PointXZ[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const inA = inside(a);
    const inB = inside(b);

    const intersect = (): PointXZ => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const denom = dx * ez - dz * ex;
      if (Math.abs(denom) <= 1e-12) return a;
      const t = ((p0.x - a.x) * ez - (p0.z - a.z) * ex) / denom;
      const clampedT = Math.min(1, Math.max(0, t));
      return { x: a.x + dx * clampedT, z: a.z + dz * clampedT };
    };

    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      out.push(intersect());
    } else if (!inA && inB) {
      out.push(intersect());
      out.push(b);
    }
  }
  return out;
}

/** Clips convex polygon (e.g., terrain triangle) against CCW convex clipper ring edges. */
function clipConvexByConvexClipper(subject: PointXZ[], clipperCCW: PointXZ[]): PointXZ[] {
  let current = subject;
  for (let i = 0; i < clipperCCW.length; i++) {
    const p0 = clipperCCW[i];
    const p1 = clipperCCW[(i + 1) % clipperCCW.length];
    if (Math.hypot(p1.x - p0.x, p1.z - p0.z) <= 1e-10) continue;
    current = clipPolygonHalfPlane(current, p0, p1);
    if (current.length < 3) return [];
  }
  return current;
}

function pointInConvexRingCCW(pt: PointXZ, ringCCW: PointXZ[]): boolean {
  for (let i = 0; i < ringCCW.length; i++) {
    const a = ringCCW[i];
    const b = ringCCW[(i + 1) % ringCCW.length];
    if ((b.x - a.x) * (pt.z - a.z) - (b.z - a.z) * (pt.x - a.x) < -1e-9) {
      return false;
    }
  }
  return true;
}

/**
 * Clips and drapes a polygon (with optional interior holes) onto exact valid triangles
 * of TerrainSurfaceSampler. Skips NoData triangles and out-of-bounds areas without extrapolation.
 */
export function buildTerrainDrapedPolygonMeshData(
  polygon: PolygonXZWithHoles,
  sampler: TerrainSurfaceSampler,
  clearance: number,
): DrapedMeshBuffers {
  const positions: number[] = [];
  const indices: number[] = [];

  if (polygon.outer.length < 3) {
    return { positions, indices, triangleCount: 0 };
  }

  const halfW = sampler.width * 0.5;
  const halfD = sampler.depth * 0.5;
  const segsX = sampler.segmentsX;
  const segsZ = sampler.segmentsZ;
  const stride = segsX + 1;
  const stepX = sampler.width / segsX;
  const stepZ = sampler.depth / segsZ;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const p of polygon.outer) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }

  // Strictly outside rendered canvas -> no extrapolation
  if (maxX < -halfW || minX > halfW || maxZ < -halfD || minZ > halfD) {
    return { positions, indices, triangleCount: 0 };
  }

  const ixMin = Math.max(0, Math.min(segsX - 1, Math.floor((Math.max(-halfW, minX) + halfW) / stepX)));
  const ixMax = Math.max(0, Math.min(segsX - 1, Math.floor((Math.min(halfW, maxX) + halfW) / stepX)));
  const izMin = Math.max(0, Math.min(segsZ - 1, Math.floor((Math.max(-halfD, minZ) + halfD) / stepZ)));
  const izMax = Math.max(0, Math.min(segsZ - 1, Math.floor((Math.min(halfD, maxZ) + halfD) / stepZ)));

  const hasHoles = Boolean(polygon.holes && polygon.holes.length > 0);
  const canUseConvexFastPath = Boolean(polygon.isConvex && !hasHoles);
  const convexClipperCCW = canUseConvexFastPath ? normalizeConvexRingCCW(polygon.outer) : null;

  // If general polygon or has holes, triangulate 2D shape once via earcut/THREE.ShapeUtils
  let shapeTrisXZ: Array<[PointXZ, PointXZ, PointXZ]> | null = null;
  if (!canUseConvexFastPath) {
    const contour = polygon.outer.map((p) => new THREE.Vector2(p.x, p.z));
    const holes = (polygon.holes || [])
      .filter((h) => h.length >= 3)
      .map((h) => h.map((p) => new THREE.Vector2(p.x, p.z)));
    const triIndices = THREE.ShapeUtils.triangulateShape(contour, holes);
    const allPts: PointXZ[] = [...polygon.outer];
    for (const h of polygon.holes || []) {
      if (h.length >= 3) allPts.push(...h);
    }
    shapeTrisXZ = [];
    for (const [aIdx, bIdx, cIdx] of triIndices) {
      const a = allPts[aIdx];
      const b = allPts[bIdx];
      const c = allPts[cIdx];
      if (!a || !b || !c) continue;
      // Normalize each 2D triangle CCW for clipping
      const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
      if (Math.abs(cross) <= 1e-10) continue;
      shapeTrisXZ.push(cross > 0 ? [a, b, c] : [a, c, b]);
    }
  }

  const emitConvexPolyOnTri = (poly: PointXZ[], tri: TerrainTriangle2D) => {
    if (poly.length < 3) return;
    const base = positions.length / 3;
    for (const p of poly) {
      const y = interpolateTerrainTriangleY(tri, p.x, p.z) + clearance;
      positions.push(p.x, y, p.z);
    }
    for (let k = 1; k < poly.length - 1; k++) {
      indices.push(base, base + k, base + k + 1);
    }
  };

  for (let iz = izMin; iz <= izMax; iz++) {
    const z0 = -halfD + iz * stepZ;
    const z1 = z0 + stepZ;
    for (let ix = ixMin; ix <= ixMax; ix++) {
      const x0 = -halfW + ix * stepX;
      const x1 = x0 + stepX;

      const ia = iz * stride + ix;
      const ib = (iz + 1) * stride + ix;
      const ic = (iz + 1) * stride + (ix + 1);
      const id = iz * stride + (ix + 1);

      // Shared diagonal edges b and d must be valid for either triangle in cell
      if (!sampler.vertexValid[ib] || !sampler.vertexValid[id]) continue;
      const yb = sampler.vertexWorldY[ib];
      const yd = sampler.vertexWorldY[id];

      const cellTris: TerrainTriangle2D[] = [];
      if (sampler.vertexValid[ia]) {
        const ya = sampler.vertexWorldY[ia];
        // T1: (a, b, d) ordered CCW in XZ (since (b-a)=(0,+stepZ), (d-a)=(+stepX,0) -> (b-a)x(d-a) = -stepX*stepZ, so (a,d,b) is CCW in XY/XZ standard!)
        cellTris.push({
          ax: x0,
          az: z0,
          ay: ya,
          bx: x1,
          bz: z0,
          by: yd,
          cx: x0,
          cz: z1,
          cy: yb,
        });
      }
      if (sampler.vertexValid[ic]) {
        const yc = sampler.vertexWorldY[ic];
        // T2: (b, d, c) ordered CCW in XZ
        cellTris.push({
          ax: x0,
          az: z1,
          ay: yb,
          bx: x1,
          bz: z0,
          by: yd,
          cx: x1,
          cz: z1,
          cy: yc,
        });
      }

      for (const tri of cellTris) {
        if (convexClipperCCW) {
          const pA = { x: tri.ax, z: tri.az };
          const pB = { x: tri.bx, z: tri.bz };
          const pC = { x: tri.cx, z: tri.cz };
          if (
            pointInConvexRingCCW(pA, convexClipperCCW) &&
            pointInConvexRingCCW(pB, convexClipperCCW) &&
            pointInConvexRingCCW(pC, convexClipperCCW)
          ) {
            const base = positions.length / 3;
            positions.push(
              tri.ax,
              tri.ay + clearance,
              tri.az,
              tri.bx,
              tri.by + clearance,
              tri.bz,
              tri.cx,
              tri.cy + clearance,
              tri.cz,
            );
            indices.push(base, base + 1, base + 2);
          } else {
            const clipped = clipConvexByConvexClipper([pA, pB, pC], convexClipperCCW);
            emitConvexPolyOnTri(clipped, tri);
          }
        } else if (shapeTrisXZ) {
          const tMinX = Math.min(tri.ax, tri.bx, tri.cx);
          const tMaxX = Math.max(tri.ax, tri.bx, tri.cx);
          const tMinZ = Math.min(tri.az, tri.bz, tri.cz);
          const tMaxZ = Math.max(tri.az, tri.bz, tri.cz);
          const triClipper = [
            { x: tri.ax, z: tri.az },
            { x: tri.bx, z: tri.bz },
            { x: tri.cx, z: tri.cz },
          ];
          for (const st of shapeTrisXZ) {
            const sMinX = Math.min(st[0].x, st[1].x, st[2].x);
            const sMaxX = Math.max(st[0].x, st[1].x, st[2].x);
            const sMinZ = Math.min(st[0].z, st[1].z, st[2].z);
            const sMaxZ = Math.max(st[0].z, st[1].z, st[2].z);
            if (sMaxX < tMinX || sMinX > tMaxX || sMaxZ < tMinZ || sMinZ > tMaxZ) continue;
            const clipped = clipConvexByConvexClipper(st, triClipper);
            emitConvexPolyOnTri(clipped, tri);
          }
        }
      }
    }
  }

  return { positions, indices, triangleCount: indices.length / 3 };
}

/** Liang-Barsky clip of a single XZ segment to [-halfW, halfW] x [-halfD, halfD]. */
function clipSegmentToCanvasXZ(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  halfW: number,
  halfD: number,
): [number, number, number, number] | null {
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dx, ax + halfW],
    [dx, halfW - ax],
    [-dz, az + halfD],
    [dz, halfD - az],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) <= 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [ax + dx * t0, az + dz * t0, ax + dx * t1, az + dz * t1];
}

/**
 * Clips closed or open XZ ring/polyline against terrain bounds, subdivides across exact terrain
 * triangle boundaries (fx=k, fz=m, fx+fz=d), omits NoData cells, and emits THREE.LineSegments positions.
 */
export function buildTerrainDrapedOutlineSegments(
  ringXZ: PointXZ[],
  sampler: TerrainSurfaceSampler,
  clearance: number,
  closed = true,
  dashPattern?: { dashWorld: number; gapWorld: number },
): number[] {
  if (ringXZ.length < 2) return [];
  const halfW = sampler.width * 0.5;
  const halfD = sampler.depth * 0.5;
  const stepX = sampler.width / sampler.segmentsX;
  const stepZ = sampler.depth / sampler.segmentsZ;

  const pushCrossings = (v0: number, v1: number, ts: number[]) => {
    const dv = v1 - v0;
    if (Math.abs(dv) <= 1e-8) return;
    const lo = Math.min(v0, v1);
    const hi = Math.max(v0, v1);
    const kStart = Math.floor(lo) + 1;
    const kEnd = Math.ceil(hi) - 1;
    for (let k = kStart; k <= kEnd; k++) {
      const t = (k - v0) / dv;
      if (t > 1e-6 && t < 1 - 1e-6) ts.push(t);
    }
  };

  const outPositions: number[] = [];
  const count = closed ? ringXZ.length : ringXZ.length - 1;
  let arcDist = 0;
  const period = dashPattern ? dashPattern.dashWorld + dashPattern.gapWorld : 0;

  for (let i = 0; i < count; i++) {
    const a = ringXZ[i];
    const b = ringXZ[(i + 1) % ringXZ.length];
    const clipped = clipSegmentToCanvasXZ(a.x, a.z, b.x, b.z, halfW, halfD);
    if (!clipped) continue;

    const [ax, az, bx, bz] = clipped;
    const dx = bx - ax;
    const dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    if (segLen <= 1e-7) continue;

    const ts: number[] = [0, 1];
    const fx0 = (ax + halfW) / stepX;
    const fz0 = (az + halfD) / stepZ;
    const fx1 = (bx + halfW) / stepX;
    const fz1 = (bz + halfD) / stepZ;

    pushCrossings(fx0, fx1, ts);
    pushCrossings(fz0, fz1, ts);
    pushCrossings(fx0 + fz0, fx1 + fz1, ts);
    if (dashPattern && period > 0) {
      const nSub = Math.min(16, Math.max(1, Math.ceil(segLen / (dashPattern.dashWorld * 0.5))));
      for (let s = 1; s < nSub; s++) ts.push(s / nSub);
    }
    ts.sort((u, v) => u - v);

    let prevPt: { x: number; y: number; z: number; arc: number } | null = null;
    let lastT = -1;
    for (const t of ts) {
      if (t - lastT <= 1e-5) continue;
      lastT = t;
      const sx = ax + dx * t;
      const sz = az + dz * t;
      const sArc = arcDist + segLen * t;
      if (prevPt) {
        const midY = sampler.sampleWorldY((prevPt.x + sx) * 0.5, (prevPt.z + sz) * 0.5);
        const curY = sampler.sampleWorldY(sx, sz);
        if (midY !== null && curY !== null) {
          const midArc = 0.5 * (prevPt.arc + sArc);
          const emit = !dashPattern || period <= 0 || (midArc % period) < dashPattern.dashWorld;
          if (emit) {
            outPositions.push(
              prevPt.x,
              prevPt.y + clearance,
              prevPt.z,
              sx,
              curY + clearance,
              sz,
            );
          }
          prevPt = { x: sx, y: curY, z: sz, arc: sArc };
        } else {
          prevPt = curY !== null ? { x: sx, y: curY, z: sz, arc: sArc } : null;
        }
      } else {
        const curY = sampler.sampleWorldY(sx, sz);
        prevPt = curY !== null ? { x: sx, y: curY, z: sz, arc: sArc } : null;
      }
    }
    arcDist += segLen;
  }

  return outPositions;
}

export interface BuildSteriOverlayOptions {
  steriOverview: SteriCityOverview | null | undefined;
  steriBaseline?: SteriCityOverview | null | undefined;
  selectedSectorId?: string | null;
}

/**
 * Builds terrain-draped STERI modelled spatial risk sectors and terrain-conforming
 * perimeter & scenario-delta outlines without fabricating observed environmental data.
 */
export function buildSteriRiskOverlay(
  ctx: Pick<LayerBuilderContext, "geoTo3D" | "terrainGrid">,
  options: BuildSteriOverlayOptions,
): SteriOverlayBuildResult {
  const group = new THREE.Group();
  group.name = "Layer_STERI_Risk_Modelled";
  const interactiveMeshes: THREE.Mesh[] = [];
  let drawCalls = 0;

  const { steriOverview, steriBaseline, selectedSectorId = null } = options;
  if (!steriOverview || !Array.isArray(steriOverview.units) || steriOverview.units.length === 0) {
    return { group, interactiveMeshes, drawCalls: 0 };
  }

  const sampler = getTerrainSurfaceSampler(ctx.terrainGrid);
  const isAnySectorSelected = Boolean(selectedSectorId);
  const baselineById = new Map<string, SpatialRiskUnit>(
    steriBaseline?.units.map((unit) => [unit.id, unit]) || [],
  );

  for (const sector of steriOverview.units) {
    if (sector.steriScore === null || !Number.isFinite(sector.steriScore) || sector.riskCategory === "UNAVAILABLE") {
      continue;
    }
    const centerGround = ctx.geoTo3D(sector.lat, sector.lon, 0);
    const radius = Math.sqrt(sector.areaKm2 / Math.PI) * 1000 * WORLD_SCALE;
    const circle = createCirclePolygonXZ(centerGround.x, centerGround.z, radius, 64);
    const fillData = buildTerrainDrapedPolygonMeshData(circle, sampler, STERI_FILL_CLEARANCE);
    if (fillData.triangleCount === 0) continue;

    const baseline = baselineById.get(sector.id);
    const scenarioDelta =
      baseline && typeof baseline.steriScore === "number"
        ? Number((sector.steriScore - baseline.steriScore).toFixed(3))
        : 0;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(fillData.positions, 3));
    geometry.setIndex(fillData.indices);
    geometry.computeVertexNormals();

    const color = STERI_TIER_COLORS[sector.riskCategory] || 0x86efac;
    const isSelected = selectedSectorId === sector.id;
    let targetOpacity = sector.steriScore * 0.04 + 0.04;
    if (isAnySectorSelected) {
      targetOpacity = isSelected ? 0.22 : 0.02;
    }

    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: targetOpacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -0.25,
        polygonOffsetUnits: -0.25,
      }),
    );
    mesh.name = `STERI_Sector_${sector.id}`;

    // Terrain-draped perimeter outline (LineSegments cleanly handles terrain canvas clipping & NoData)
    const outlinePositions = buildTerrainDrapedOutlineSegments(
      circle.outer,
      sampler,
      STERI_OUTLINE_CLEARANCE,
      true,
    );
    if (outlinePositions.length >= 6) {
      const outlineGeo = new THREE.BufferGeometry();
      outlineGeo.setAttribute("position", new THREE.Float32BufferAttribute(outlinePositions, 3));
      const hairlineOutline = new THREE.LineSegments(
        outlineGeo,
        new THREE.LineBasicMaterial({
          color: isSelected ? 0x0d9488 : 0x94a3b8,
          transparent: true,
          opacity: isSelected ? 0.9 : 0.45,
        }),
      );
      hairlineOutline.name = `STERI_Sector_Outline_${sector.id}`;
      mesh.add(hairlineOutline);
      drawCalls++;
    }

    // Terrain-draped baseline comparison outline when scenario delta exists
    if (baseline && scenarioDelta !== 0) {
      const baselineRadius = Math.sqrt((baseline.areaKm2 || sector.areaKm2) / Math.PI) * 1000 * WORLD_SCALE;
      const deltaRadius = Math.max(0.25, baselineRadius + scenarioDelta * 2);
      const deltaCircle = createCirclePolygonXZ(centerGround.x, centerGround.z, deltaRadius, 64);
      const deltaPositions = buildTerrainDrapedOutlineSegments(
        deltaCircle.outer,
        sampler,
        STERI_DELTA_OUTLINE_CLEARANCE,
        true,
      );
      if (deltaPositions.length >= 6) {
        const deltaGeo = new THREE.BufferGeometry();
        deltaGeo.setAttribute("position", new THREE.Float32BufferAttribute(deltaPositions, 3));
        const deltaOutline = new THREE.LineSegments(
          deltaGeo,
          new THREE.LineBasicMaterial({
            color: scenarioDelta > 0 ? 0xb91c1c : 0x15803d,
            transparent: true,
            opacity: 0.55,
          }),
        );
        deltaOutline.name = `STERI_Sector_Delta_${sector.id}`;
        mesh.add(deltaOutline);
        drawCalls++;
      }
    }

    mesh.userData = {
      type: "steri_risk",
      provenance: sector.outputProvenance ?? "MODELLED",
      data: {
        ...sector,
        sector_id: sector.id,
        sector_name: sector.name,
        risk_tier: sector.riskCategory,
        scenario: steriOverview.scenario,
        baselineSteriScore: baseline?.steriScore ?? null,
        scenarioDelta,
        buildingCount: sector.buildingExposure.buildingCount,
        buildingExposure: sector.buildingExposure,
        industrialUnitCount: sector.metrics.industrialUnits,
        simulatedSensorAssociations: sector.metrics.activeSensors,
        outputProvenance: sector.outputProvenance ?? "MODELLED",
        inputBasis: sector.inputBasis ?? steriOverview.inputBasis,
        hasSyntheticInputs: sector.hasSyntheticInputs ?? steriOverview.hasSyntheticInputs ?? false,
        hasMeasuredSensorInputs: sector.hasMeasuredSensorInputs ?? steriOverview.hasMeasuredSensorInputs ?? false,
        boundaryProvenanceNote:
          "Modelled equivalent-area circular analysis sector draped onto rendered Copernicus GLO-30 terrain; not an administrative boundary or observed environmental measurement.",
      },
    };

    interactiveMeshes.push(mesh);
    group.add(mesh);
    drawCalls++;
  }

  return { group, interactiveMeshes, drawCalls };
}

export interface BuildFirkaOverlayOptions {
  groundwaterZones: GroundwaterZone[];
  firkaMetadataList: FirkaMetadata[];
  radiusWorld?: number;
}

/**
 * Binary-searches sorted triangle-range metadata on the batched FIRKA groundwater mesh.
 */
export function resolveFirkaHitByFaceIndex(
  object: THREE.Object3D | null | undefined,
  faceIndex: number | null | undefined,
  instanceId?: number | null,
): FirkaOverlayRecord | null {
  if (!object) return null;
  const ranges = object.userData?.triangleRanges as FirkaTriangleRange[] | undefined;
  if (Array.isArray(ranges) && typeof faceIndex === "number" && Number.isInteger(faceIndex) && faceIndex >= 0) {
    let lo = 0;
    let hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const r = ranges[mid];
      if (faceIndex < r.startTriangle) {
        hi = mid - 1;
      } else if (faceIndex > r.endTriangle) {
        lo = mid + 1;
      } else {
        return r.record;
      }
    }
  }
  const legacyRecords = object.userData?.firkaRecords as FirkaOverlayRecord[] | undefined;
  if (Array.isArray(legacyRecords) && typeof instanceId === "number") {
    return legacyRecords[instanceId] ?? null;
  }
  return (object.userData?.data as FirkaOverlayRecord | undefined) ?? null;
}

/**
 * Builds a 2-draw-call terrain-draped FIRKA groundwater zone overlay anchored at CGWB
 * representative centroids without fabricating official FIRKA revenue boundaries.
 */
export function buildFirkaGroundwaterOverlay(
  ctx: Pick<LayerBuilderContext, "geoTo3D" | "terrainGrid">,
  options: BuildFirkaOverlayOptions,
): FirkaOverlayBuildResult {
  const group = new THREE.Group();
  group.name = "Layer_FIRKA_Groundwater_Modelled";

  const {
    groundwaterZones,
    firkaMetadataList,
    radiusWorld = FIRKA_REPRESENTATIVE_RADIUS_WORLD,
  } = options;

  if (!Array.isArray(groundwaterZones) || groundwaterZones.length === 0) {
    return {
      group,
      interactiveMeshes: [],
      renderedCount: 0,
      skippedCount: 0,
      drawCalls: 0,
    };
  }

  const sampler = getTerrainSurfaceSampler(ctx.terrainGrid);
  const firkaMetaById = new Map(firkaMetadataList.map((f) => [f.zone_id, f]));

  const batchedPositions: number[] = [];
  const batchedColors: number[] = [];
  const batchedIndices: number[] = [];
  const outlinePositions: number[] = [];
  const triangleRanges: FirkaTriangleRange[] = [];
  const firkaRecords: FirkaOverlayRecord[] = [];
  const tempCol = new THREE.Color();

  let renderedCount = 0;
  let skippedCount = 0;

  for (const zone of groundwaterZones) {
    const meta = firkaMetaById.get(zone.zone_id);
    if (!meta) {
      skippedCount++;
      continue;
    }

    const centerGround = ctx.geoTo3D(meta.cy, meta.cx, 0);
    // Require valid terrain ground sample at centroid before rendering conceptual zone indicator
    if (sampler.sampleWorldY(centerGround.x, centerGround.z) === null) {
      skippedCount++;
      continue;
    }

    const circle = createCirclePolygonXZ(centerGround.x, centerGround.z, radiusWorld, 64);
    const fillData = buildTerrainDrapedPolygonMeshData(circle, sampler, FIRKA_FILL_CLEARANCE);
    if (fillData.triangleCount === 0) {
      skippedCount++;
      continue;
    }

    const colorHex = GROUNDWATER_CATEGORY_COLOR[meta.baseline.category] ?? 0xf59e0b;
    tempCol.setHex(colorHex);

    const record: FirkaOverlayRecord = {
      id: zone.zone_id,
      name: `${zone.name} (${meta.taluk})`,
      lat: meta.cy,
      lon: meta.cx,
      category: meta.baseline.category,
      draftRatio: `${meta.baseline.stage_percent.toFixed(1)}%`,
      color: colorHex,
      zone,
      isConceptualBoundary: true,
      boundaryProvenanceNote:
        "Conceptual circular zone centered at CGWB FIRKA reference coordinates; authoritative FIRKA boundary polygons (tiruppur-firka-boundaries.geojson is empty) and live piezometer telemetry are unavailable.",
    };
    firkaRecords.push(record);
    renderedCount++;

    const baseVertexIndex = batchedPositions.length / 3;
    const startTriangle = batchedIndices.length / 3;

    for (let i = 0; i < fillData.positions.length; i += 3) {
      batchedPositions.push(
        fillData.positions[i],
        fillData.positions[i + 1],
        fillData.positions[i + 2],
      );
      batchedColors.push(tempCol.r, tempCol.g, tempCol.b);
    }
    for (let i = 0; i < fillData.indices.length; i++) {
      batchedIndices.push(baseVertexIndex + fillData.indices[i]);
    }
    const endTriangle = batchedIndices.length / 3 - 1;
    if (endTriangle >= startTriangle) {
      triangleRanges.push({ startTriangle, endTriangle, record });
    }

    const perimPositions = buildTerrainDrapedOutlineSegments(
      circle.outer,
      sampler,
      FIRKA_OUTLINE_CLEARANCE,
      true,
      { dashWorld: 0.45, gapWorld: 0.25 },
    );
    for (let i = 0; i < perimPositions.length; i++) {
      outlinePositions.push(perimPositions[i]);
    }
  }

  const interactiveMeshes: THREE.Mesh[] = [];
  let drawCalls = 0;

  if (batchedIndices.length > 0) {
    const fillGeo = new THREE.BufferGeometry();
    fillGeo.setAttribute("position", new THREE.Float32BufferAttribute(batchedPositions, 3));
    fillGeo.setAttribute("color", new THREE.Float32BufferAttribute(batchedColors, 3));
    fillGeo.setIndex(batchedIndices);
    fillGeo.computeVertexNormals();

    const fillMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.25,
      polygonOffsetUnits: -0.25,
    });

    const firkaMesh = new THREE.Mesh(fillGeo, fillMat);
    firkaMesh.name = "Groundwater_Firkas_Batch";
    firkaMesh.userData = {
      type: "groundwater",
      provenance: "MODELLED",
      isBatchedGroundwater: true,
      firkaRecords,
      triangleRanges,
    };

    group.add(firkaMesh);
    interactiveMeshes.push(firkaMesh);
    drawCalls++;
  }

  if (outlinePositions.length >= 6) {
    const outlineGeo = new THREE.BufferGeometry();
    outlineGeo.setAttribute("position", new THREE.Float32BufferAttribute(outlinePositions, 3));
    const outlineLines = new THREE.LineSegments(
      outlineGeo,
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.85 }),
    );
    outlineLines.name = "Groundwater_Firkas_Outlines_Batch";
    group.add(outlineLines);
    drawCalls++;
  }

  return {
    group,
    interactiveMeshes,
    renderedCount,
    skippedCount,
    drawCalls,
  };
}
