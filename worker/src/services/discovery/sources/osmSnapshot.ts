import type { Bindings } from '../../../types';
import { compareMarkers, nationalGrid, type ScanCursor } from '../nationalScan';
import type { OsmRawElement } from './osmMapping';
import type { BoundingBox } from './types';

export type SnapshotRow = [string, number, number, number, string, string, string];
export interface SnapshotTile {
  schema: 1;
  asOf: string;
  south: number;
  west: number;
  rows: SnapshotRow[];
}

// This is a deployment asset, never a URL supplied by a job or a public caller.
// Missing assets (including SPA fallback HTML) must not look like exhausted tiles.
export async function readSnapshotPage(
  assets: NonNullable<Bindings['ASSETS']>, scan: ScanCursor,
  bbox: BoundingBox, limit: number, now: number,
) {
  const box = nationalGrid[scan.cell];
  if (!box || box.south !== bbox.south || box.west !== bbox.west ||
      box.north !== bbox.north || box.east !== bbox.east) throw new Error('Unexpected scan area.');
  const path = 'https://assets.local/api/osm-snapshot/' + scan.cell + '.json';
  const res = await assets.fetch(new Request(path));
  if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Missing OpenStreetMap snapshot tile.');
  }
  const tile = await res.json<SnapshotTile>();
  const asOf = Date.parse(tile.asOf);
  if (tile.schema !== 1 || !Number.isFinite(asOf) || asOf > now ||
      tile.south !== box.south || tile.west !== box.west || !Array.isArray(tile.rows)) {
    throw new Error('Invalid OpenStreetMap snapshot tile.');
  }

  // The extract generator validates ordering. Resume even
  // when the last live ID has since disappeared or is absent in the extract.
  const elements: OsmRawElement[] = [];
  for (const [type, id, lat, lon, name, key, value] of tile.rows) {
    if (scan.after && compareMarkers({ type, id }, scan.after) <= 0) continue;
    if (!(lat >= box.south && lat < box.north && lon >= box.west && lon < box.east)) {
      throw new Error('OpenStreetMap snapshot point outside its tile.');
    }
    const geometry = type === 'node' ? { lat, lon } : { center: { lat, lon } };
    elements.push({ type, id, ...geometry, tags: { name, [key]: value } });
    if (elements.length === limit) break;
  }
  return { elements, sourceDataTimestamp: asOf };
}
