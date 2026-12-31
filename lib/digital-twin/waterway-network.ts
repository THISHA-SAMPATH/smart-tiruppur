/** Mean Earth radius of 6,371 km, as in the 2D map, so both views report the same distance. */
const METERS_PER_DEGREE = (6_371_000 * Math.PI) / 180;

/**
 * Fail-closed limit for drawing a pathway from an outfall to a mapped waterway.
 * Shared by the 2D analysis map, the 3D twin and the offline showcase.
 */
export const MAX_OUTFALL_SNAP_METERS = 2500;

/** Two mapped lines are treated as connected when an endpoint lies within this distance. */
const JOIN_TOLERANCE_METERS = 60;

export type LonLatPoint = [lon: number, lat: number];

export interface WaterwayLine {
  id: string;
  name: string;
  /** Vertices in mapped order. OSM draws waterways in the direction of flow. */
  points: LonLatPoint[];
}

export interface WaterwaySnap {
  lineIndex: number;
  /** Index of the vertex that starts the snapped segment. */
  segmentIndex: number;
  point: LonLatPoint;
  distanceMeters: number;
}

export interface DownstreamRoute {
  /** Snapped point followed by every mapped vertex downstream of it. */
  points: LonLatPoint[];
  lengthMeters: number;
  /** Lines followed, in order. */
  lineIndexes: number[];
  /** Position in `points` where each followed line begins. */
  lineStarts: number[];
}

export type OutfallTrace =
  | { status: "AVAILABLE"; snap: WaterwaySnap; route: DownstreamRoute }
  | { status: "TOO_FAR"; snap: WaterwaySnap; limitMeters: number }
  | { status: "NO_WATERWAY" };

/** Local equirectangular distance; adequate at basin scale. */
export function distanceMeters(a: LonLatPoint, b: LonLatPoint): number {
  const lonScale = METERS_PER_DEGREE * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * lonScale, (b[1] - a[1]) * METERS_PER_DEGREE);
}

function isLonLat(value: unknown): value is LonLatPoint {
  return Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

/** Reads LineString/MultiLineString features. Invalid geometry is skipped, never repaired. */
export function parseWaterwayLines(geojson: unknown): WaterwayLine[] {
  const features = (geojson as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const lines: WaterwayLine[] = [];
  for (const raw of features) {
    const feature = raw as {
      properties?: { id?: unknown; name?: unknown } | null;
      geometry?: { type?: string; coordinates?: unknown } | null;
    };
    const { type, coordinates } = feature.geometry ?? {};
    const parts =
      type === "LineString" ? [coordinates] : type === "MultiLineString" ? (coordinates as unknown[]) : [];
    for (const part of Array.isArray(parts) ? parts : []) {
      if (!Array.isArray(part) || part.length < 2 || !part.every(isLonLat)) continue;
      lines.push({
        id: String(feature.properties?.id ?? lines.length),
        name: String(feature.properties?.name ?? "Unnamed waterway"),
        points: part.map((p) => [p[0], p[1]] as LonLatPoint),
      });
    }
  }
  return lines;
}

/** Nearest point on any mapped waterway, measured to segments rather than vertices. */
export function snapToWaterway(lines: readonly WaterwayLine[], origin: LonLatPoint): WaterwaySnap | null {
  const lonScale = METERS_PER_DEGREE * Math.cos((origin[1] * Math.PI) / 180);
  let best: WaterwaySnap | null = null;
  lines.forEach((line, lineIndex) => {
    for (let i = 0; i < line.points.length - 1; i++) {
      const ax = (line.points[i][0] - origin[0]) * lonScale;
      const ay = (line.points[i][1] - origin[1]) * METERS_PER_DEGREE;
      const dx = (line.points[i + 1][0] - origin[0]) * lonScale - ax;
      const dy = (line.points[i + 1][1] - origin[1]) * METERS_PER_DEGREE - ay;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq));
      const px = ax + t * dx;
      const py = ay + t * dy;
      const distance = Math.hypot(px, py);
      if (!best || distance < best.distanceMeters) {
        best = {
          lineIndex,
          segmentIndex: i,
          point: [origin[0] + px / lonScale, origin[1] + py / METERS_PER_DEGREE],
          distanceMeters: distance,
        };
      }
    }
  });
  return best;
}

function remainingLength(points: readonly LonLatPoint[], from: number): number {
  let total = 0;
  for (let i = from; i < points.length - 1; i++) total += distanceMeters(points[i], points[i + 1]);
  return total;
}

/**
 * Follows the mapped line downstream, joining the next line where it ends on one.
 * Stops where the mapped network stops; it never bridges a gap.
 */
export function routeDownstream(lines: readonly WaterwayLine[], snap: WaterwaySnap): DownstreamRoute {
  const points: LonLatPoint[] = [snap.point];
  const lineIndexes: number[] = [];
  const lineStarts: number[] = [];
  const visited = new Set<number>();
  let lineIndex = snap.lineIndex;
  let from = snap.segmentIndex + 1;

  for (;;) {
    visited.add(lineIndex);
    lineIndexes.push(lineIndex);
    lineStarts.push(points.length - 1);
    for (let i = from; i < lines[lineIndex].points.length; i++) points.push(lines[lineIndex].points[i]);

    const end = points[points.length - 1];
    let next: { line: number; vertex: number; remaining: number } | null = null;
    lines.forEach((candidate, index) => {
      if (visited.has(index)) return;
      let vertex = -1;
      let nearest = JOIN_TOLERANCE_METERS;
      candidate.points.forEach((p, i) => {
        const d = distanceMeters(end, p);
        if (d <= nearest) {
          nearest = d;
          vertex = i;
        }
      });
      if (vertex < 0) return;
      const remaining = remainingLength(candidate.points, vertex);
      if (remaining > 0 && (!next || remaining > next.remaining)) next = { line: index, vertex, remaining };
    });
    if (!next) break;
    lineIndex = (next as { line: number }).line;
    from = (next as { vertex: number }).vertex;
  }

  return { points, lengthMeters: remainingLength(points, 0), lineIndexes, lineStarts };
}

/** Applies the fail-closed rule: beyond the limit there is a distance to report but no route. */
export function traceOutfall(
  lines: readonly WaterwayLine[],
  outfall: LonLatPoint,
  limitMeters: number = MAX_OUTFALL_SNAP_METERS,
): OutfallTrace {
  const snap = snapToWaterway(lines, outfall);
  if (!snap) return { status: "NO_WATERWAY" };
  if (snap.distanceMeters > limitMeters) return { status: "TOO_FAR", snap, limitMeters };
  return { status: "AVAILABLE", snap, route: routeDownstream(lines, snap) };
}
