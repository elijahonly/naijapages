import { STATE_CAPITALS } from '../../../../src/data/geo/capitals';
import { decodeNigeriaGeo, projectLonLat, type FlatRing } from '../../../../src/data/geo/nigeriaGeo';
import file from '../../../../src/data/geo/nigeriaStates.json' with { type: 'json' };
import type { NigeriaGeoFile } from '../../../../src/data/geo/types';
import type { BoundingBox } from './sources/types';

// Version the order together with the job namespace. The bundled Natural Earth
// boundaries are approximate. They are suitable for screening, never proof of an LGA.
const geo = decodeNigeriaGeo(file as unknown as NigeriaGeoFile);
export const SCAN_PREFIX = 'ng-grid-v1:';
const types = ['node', 'way', 'relation'] as const;
type Marker = { type: string; id: number };
export type ScanCursor = { cycle: number; cell: number; after: Marker | null };

function contains(ring: FlatRing, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const yi = ring[i + 1], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ring[i] + (ring[j] - ring[i]) * (y - yi) / (yj - yi)) {
      inside = !inside;
    }
  }
  return inside;
}

// Simplified coastlines can omit inhabited lagoon islands. Fill only a
// small gap bounded on both sides by the same state, never an open border.
export function nigeriaStateAt(lat: number, lon: number): string | null {
  const state = polygonState(lat, lon);
  if (state) return state;
  for (const [dy, dx] of [[1, 0], [0, 1]]) {
    const adjacent = (d: number) => polygonState(lat + dy * d, lon + dx * d);
    let left: string | null = null, right: string | null = null;
    for (let i = 1; i <= 5; i++) {
      left ??= adjacent(-i / 100);
      right ??= adjacent(i / 100);
      if (left && right) break;
    }
    if (left && left === right) return left;
  }
  return null;
}

function polygonState(lat: number, lon: number): string | null {
  const [x, y] = projectLonLat(geo.meta, lon, lat);
  for (const state of geo.states) {
    const [w, s, e, n] = state.bbox;
    if (x < w || x > e || y < s || y > n) continue;
    if (state.polygons.some(([outer, ...holes]) =>
      contains(outer, x, y) && !holes.some(ring => contains(ring, x, y)))) return state.name;
  }
  return null;
}

// Visit capital areas first, then every other half-degree tile intersecting
// a state extent. A tile can straddle states or borders, so classify each point.
function buildGrid(): BoundingBox[] {
  const grid = new Map<string, BoundingBox>();
  function add(lat: number, lon: number) {
    const south = Math.floor(lat * 2) / 2;
    const west = Math.floor(lon * 2) / 2;
    grid.set(`${south},${west}`, { south, west, north: south + 0.5, east: west + 0.5 });
  }
  for (const [lat, lon] of Object.values(STATE_CAPITALS)) add(lat, lon);
  for (let lat = 4; lat < 14; lat += 0.5) {
    for (let lon = 2.5; lon < 15; lon += 0.5) {
      const [left, bottom] = projectLonLat(geo.meta, lon, lat);
      const [right, top] = projectLonLat(geo.meta, lon + 0.5, lat + 0.5);
      if (geo.states.some(({ bbox: [w, s, e, n] }) =>
        left <= e && right >= w && bottom <= n && top >= s)) add(lat, lon);
    }
  }
  return Array.from(grid.values());
}

export const nationalGrid = buildGrid();

function rank(marker: Marker) {
  const index = types.findIndex(t => t === marker.type);
  if (index < 0 || !Number.isSafeInteger(marker.id) || marker.id <= 0) {
    throw new Error('Invalid OpenStreetMap page marker.');
  }
  return index;
}

export function compareMarkers(current: Marker, previous: Marker | null): number {
  const order = rank(current);
  return previous ? (order - rank(previous)) || (current.id - previous.id) : 1;
}

// Overpass orders nodes, ways and relations separately. IDs from different
// element types overlap, so a numeric offset alone would skip businesses.
export function scanSelectors(filters: string[], after: Marker | null): string[] {
  if (!after) return filters.map(filter => `  nwr${filter};`);
  return types.slice(rank(after)).flatMap(type => filters.map(filter =>
    `  ${type}${filter}${type === after.type ? `(if:id() > ${after.id})` : ''};`));
}

export function advanceScan(
  cursor: ScanCursor,
  elements: Array<{ type: string; id: string | number }>,
  limit: number,
): ScanCursor {
  let previous = cursor.after;
  if (elements.length > limit) throw new Error('Overpass page exceeds the requested limit.');
  for (const element of elements) {
    const marker = { type: element.type, id: Number(element.id) };
    if (compareMarkers(marker, previous) <= 0) {
      throw new Error('Unordered Overpass page. Scan position unchanged.');
    }
    previous = marker;
  }
  // Count raw rows including rejected or duplicate results. A short page
  // exhausts the tile. An exactly full one requires another request.
  if (elements.length === limit) return { ...cursor, after: previous };
  if (cursor.cell + 1 < nationalGrid.length) return { ...cursor, cell: cursor.cell + 1, after: null };
  return { cycle: cursor.cycle + 1, cell: 0, after: null };
}

// Completing the job and persisting nextScan are one D1 UPDATE. An interrupted
// write, failed dispatch or cancelled job leaves the current page replayable.
export async function readNationalScan(db: D1Database) {
  const last = await db.prepare(
    `SELECT status, created_at, search_parameters_json FROM discovery_jobs
     WHERE idempotency_key GLOB 'ng-grid-v1:*'
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).first<{ status: string; created_at: number; search_parameters_json: string }>();
  const params = last ? JSON.parse(last.search_parameters_json) : null;
  const cursor: ScanCursor = last
    ? params.nextScan ?? params.scan
    : { cycle: 1, cell: 0, after: null };
  if (!Number.isSafeInteger(cursor?.cell) || !nationalGrid[cursor.cell] ||
      !Number.isSafeInteger(cursor.cycle) || cursor.cycle < 1) throw new Error('Invalid national scan position.');
  if (cursor.after) rank(cursor.after);
  return {
    cursor,
    totalCells: nationalGrid.length,
    bbox: nationalGrid[cursor.cell],
    lastStatus: last?.status ?? null,
    lastRun: last?.created_at ?? null,
    pending: last?.status === 'queued' || last?.status === 'running',
  };
}
