/**
 * Pure geometry helpers for `scripts/build-nigeria-geo.ts`.
 *
 * Everything here is deterministic and side-effect free so it can be unit-tested
 * (`scripts/build-nigeria-geo.test.ts`) without touching the network or the file system.
 *
 * Coordinate conventions used by the generated map data:
 *   - Web Mercator, translated so the national bounding box is centred on (0, 0)
 *     and scaled so Nigeria is exactly 1 unit wide.
 *   - x grows to the east, y grows to the north.
 *   - Coordinates are stored as integers in units of `precision` (1e-4 of the national width,
 *     roughly 130 m) and delta-encoded to keep the shipped JSON small.
 */

export type Point = [number, number];
export type Ring = Point[];

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface GeoJsonGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

/** ISO 3166-2:NG subdivision codes mapped to the site's state keys (`src/data/nigeriaData.ts`). */
export const ISO_TO_KEY: Readonly<Record<string, string>> = {
  'NG-AB': 'abia',
  'NG-AD': 'adamawa',
  'NG-AK': 'akwa-ibom',
  'NG-AN': 'anambra',
  'NG-BA': 'bauchi',
  'NG-BY': 'bayelsa',
  'NG-BE': 'benue',
  'NG-BO': 'borno',
  'NG-CR': 'cross-river',
  'NG-DE': 'delta',
  'NG-EB': 'ebonyi',
  'NG-ED': 'edo',
  'NG-EK': 'ekiti',
  'NG-EN': 'enugu',
  'NG-FC': 'fct',
  'NG-GO': 'gombe',
  'NG-IM': 'imo',
  'NG-JI': 'jigawa',
  'NG-KD': 'kaduna',
  'NG-KN': 'kano',
  'NG-KT': 'katsina',
  'NG-KE': 'kebbi',
  'NG-KO': 'kogi',
  'NG-KW': 'kwara',
  'NG-LA': 'lagos',
  'NG-NA': 'nasarawa',
  'NG-NI': 'niger',
  'NG-OG': 'ogun',
  'NG-ON': 'ondo',
  'NG-OS': 'osun',
  'NG-OY': 'oyo',
  'NG-PL': 'plateau',
  'NG-RI': 'rivers',
  'NG-SO': 'sokoto',
  'NG-TA': 'taraba',
  'NG-YO': 'yobe',
  'NG-ZA': 'zamfara',
};

/** Web Mercator (spherical). Longitude/latitude in degrees in, unitless planar coordinates out. */
export function mercator(lon: number, lat: number): Point {
  const x = (lon * Math.PI) / 180;
  const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [x, y];
}

/** Normalises any GeoJSON (Multi)Polygon to `polygons -> rings -> points`. */
export function polygonsOf(geometry: GeoJsonGeometry): Ring[][] {
  const polys = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) as number[][][][];
  return polys.map((poly) => poly.map((ring) => ring.map((p) => [p[0], p[1]] as Point)));
}

export function boundsOf(points: Iterable<Point>): Bounds {
  const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [x, y] of points) {
    if (x < b.minX) b.minX = x;
    if (y < b.minY) b.minY = y;
    if (x > b.maxX) b.maxX = x;
    if (y > b.maxY) b.maxY = y;
  }
  return b;
}

/** Returns a function that maps projected coordinates into the normalised map space (width = 1, centred). */
export function makeNormaliser(bounds: Bounds): (p: Point) => Point {
  const width = bounds.maxX - bounds.minX;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return ([x, y]) => [(x - cx) / width, (y - cy) / width];
}

/**
 * Snaps a ring to the precision grid, removes the duplicated closing vertex that GeoJSON adds,
 * and drops consecutive duplicates created by snapping. Output is integer grid units.
 * Returns an empty array when fewer than three distinct vertices survive.
 */
export function quantiseRing(ring: Ring, precision: number): Ring {
  const out: Ring = [];
  for (const [x, y] of ring) {
    const q: Point = [Math.round(x / precision), Math.round(y / precision)];
    const prev = out[out.length - 1];
    if (!prev || prev[0] !== q[0] || prev[1] !== q[1]) out.push(q);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.length >= 3 ? out : [];
}

/** `[[x0,y0],[x1,y1],…]` → `[x0,y0,dx1,dy1,…]` (integers). */
export function deltaEncode(ring: Ring): number[] {
  const flat: number[] = [];
  let px = 0;
  let py = 0;
  ring.forEach(([x, y], i) => {
    flat.push(i === 0 ? x : x - px, i === 0 ? y : y - py);
    px = x;
    py = y;
  });
  return flat;
}

/** Inverse of {@link deltaEncode}. */
export function deltaDecode(flat: readonly number[]): Ring {
  const out: Ring = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < flat.length; i += 2) {
    x += flat[i];
    y += flat[i + 1];
    out.push([x, y]);
  }
  return out;
}

/** Signed area (shoelace). Positive for counter-clockwise rings in a y-up system. */
export function signedArea(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

/** Area of a polygon: outer ring minus holes. */
export function polygonArea(rings: Ring[]): number {
  return rings.reduce((sum, ring, i) => sum + (i === 0 ? Math.abs(signedArea(ring)) : -Math.abs(signedArea(ring))), 0);
}

/** Area-weighted centroid of a set of polygons (holes subtract). */
export function centroidOf(polygons: Ring[][]): Point {
  let ax = 0;
  let ay = 0;
  let total = 0;
  for (const rings of polygons) {
    rings.forEach((ring, i) => {
      const sign = i === 0 ? 1 : -1;
      const a = signedArea(ring);
      if (a === 0) return;
      let cx = 0;
      let cy = 0;
      for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
        const f = ring[j][0] * ring[k][1] - ring[k][0] * ring[j][1];
        cx += (ring[j][0] + ring[k][0]) * f;
        cy += (ring[j][1] + ring[k][1]) * f;
      }
      cx /= 6 * a;
      cy /= 6 * a;
      const w = Math.abs(a) * sign;
      ax += cx * w;
      ay += cy * w;
      total += w;
    });
  }
  return total === 0 ? [0, 0] : [ax / total, ay / total];
}

/**
 * Signed distance from a point to a polygon's boundary (outer ring + holes).
 * Positive when the point is inside the polygon, negative when outside.
 */
export function signedDistance(px: number, py: number, rings: Ring[]): number {
  let inside = false;
  let minSq = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;

      const dx = xj - xi;
      const dy = yj - yi;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq === 0 ? 0 : ((px - xi) * dx + (py - yi) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const ex = xi + t * dx - px;
      const ey = yi + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d < minSq) minSq = d;
    }
  }
  const dist = Math.sqrt(minSq);
  return inside ? dist : -dist;
}

/**
 * Pole of inaccessibility: the interior point furthest from any edge. A far better label anchor than the
 * centroid for concave states (Kogi, Niger, Kwara…). Coarse grid search, then repeated local refinement.
 */
export function poleOfInaccessibility(rings: Ring[], gridSteps = 48, refinements = 7): Point {
  const outer = rings[0];
  const b = boundsOf(outer);
  let cell = Math.max(b.maxX - b.minX, b.maxY - b.minY) / gridSteps;
  let best: Point = centroidOf([rings]);
  let bestD = signedDistance(best[0], best[1], rings);

  const scan = (x0: number, y0: number, x1: number, y1: number, step: number) => {
    for (let x = x0; x <= x1; x += step) {
      for (let y = y0; y <= y1; y += step) {
        const d = signedDistance(x, y, rings);
        if (d > bestD) {
          bestD = d;
          best = [x, y];
        }
      }
    }
  };

  scan(b.minX, b.minY, b.maxX, b.maxY, cell);
  for (let i = 0; i < refinements; i++) {
    const [cx, cy] = best;
    scan(cx - cell, cy - cell, cx + cell, cy + cell, cell / 4);
    cell /= 2;
  }
  return best;
}

/** Round to a sensible number of decimals for JSON output (the grid is already 1e-4, so 6 is plenty). */
export function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------------------------------------------------
// National outline (for the logo and favicon)
// ---------------------------------------------------------------------------------------------------------------------

const edgeKey = (a: Point, b: Point) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;

/**
 * The outer boundary of a set of polygons that share exact vertices along their borders.
 * Every shared border appears twice, once in each direction, so those edges cancel and only the coastline and
 * international frontier remain. Returns closed loops (not repeating the first vertex), largest first.
 */
export function outerLoops(rings: readonly Ring[]): Ring[] {
  const edges = new Map<string, [Point, Point]>();
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const reverse = edgeKey(b, a);
      if (edges.has(reverse)) edges.delete(reverse);
      else edges.set(edgeKey(a, b), [a, b]);
    }
  }

  const outgoing = new Map<string, Array<[Point, Point]>>();
  for (const edge of edges.values()) {
    const k = `${edge[0][0]},${edge[0][1]}`;
    (outgoing.get(k) ?? outgoing.set(k, []).get(k)!).push(edge);
  }

  const loops: Ring[] = [];
  const used = new Set<[Point, Point]>();
  for (const start of edges.values()) {
    if (used.has(start)) continue;
    const loop: Ring = [];
    let edge: [Point, Point] | undefined = start;
    while (edge && !used.has(edge)) {
      used.add(edge);
      loop.push(edge[0]);
      const next: Array<[Point, Point]> = outgoing.get(`${edge[1][0]},${edge[1][1]}`) ?? [];
      edge = next.find((e) => !used.has(e));
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
}

function distToSegmentSq(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const ex = a[0] + t * dx - p[0];
  const ey = a[1] + t * dy - p[1];
  return ex * ex + ey * ey;
}

/** Douglas-Peucker simplification of an open polyline (endpoints are always kept). */
function simplifyOpen(points: Ring, tolerance: number): Ring {
  if (points.length < 3) return points;
  const tolSq = tolerance * tolerance;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = distToSegmentSq(points[i], points[lo], points[hi]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tolSq) {
      keep[idx] = 1;
      stack.push([lo, idx], [idx, hi]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Simplifies a closed loop by splitting it at its two most distant vertices, so no corner is arbitrarily privileged. */
export function simplifyClosed(loop: Ring, tolerance: number): Ring {
  if (loop.length < 8) return loop;
  let far = 0;
  let best = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = (loop[i][0] - loop[0][0]) ** 2 + (loop[i][1] - loop[0][1]) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const first = simplifyOpen(loop.slice(0, far + 1), tolerance);
  const second = simplifyOpen([...loop.slice(far), loop[0]], tolerance);
  return [...first, ...second.slice(1, -1)];
}

/**
 * Removes needle-thin spikes: vertices whose interior angle is smaller than `minAngleDeg` (the outline running out along a
 * creek mouth and straight back). Repeats until none remain, since removing one tip can expose the next.
 */
export function removeSpikes(loop: Ring, minAngleDeg = 24): Ring {
  const cosLimit = Math.cos((minAngleDeg * Math.PI) / 180);
  let pts = loop;
  for (let pass = 0; pass < 12; pass++) {
    const next: Ring = [];
    let removed = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[(i - 1 + pts.length) % pts.length];
      const v = pts[i];
      const n = pts[(i + 1) % pts.length];
      const ax = p[0] - v[0];
      const ay = p[1] - v[1];
      const bx = n[0] - v[0];
      const by = n[1] - v[1];
      const la = Math.hypot(ax, ay);
      const lb = Math.hypot(bx, by);
      const cos = la && lb ? (ax * bx + ay * by) / (la * lb) : 1;
      if (cos > cosLimit && pts.length > 8) removed = true;
      else next.push(v);
    }
    pts = next;
    if (!removed) break;
  }
  return pts;
}
