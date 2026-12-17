// Build an ODbL-only snapshot. No NaijaPages data, contact fields, addresses,
// descriptions, user IDs or contributor metadata go into the archive.
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import { brotliCompressSync, constants } from 'node:zlib';
import type { SnapshotRow } from '../worker/src/services/discovery/sources/osmSnapshot';
import { nationalGrid, nigeriaStateAt, compareMarkers } from '../worker/src/services/discovery/nationalScan';
import { classifyOsmBusinessTags } from '../worker/src/services/discovery/sources/osmMapping';

const index = new Map(nationalGrid.map((b, i) => [b.south + ',' + b.west, i]));
const cells = nationalGrid.map(({ south, west }) => ({ south, west, rows: [] as SnapshotRow[] }));
let asOf = '';
let count = 0;
let complete = false;
for await (const line of createInterface({ input: process.stdin })) {
  const entry = JSON.parse(line);
  if (!asOf) {
    asOf = new Date(entry.asOf).toISOString();
    continue;
  }
  if (entry.complete === true) {
    complete = true;
    break;
  }
  const { type, id, lat, lon, tags } = entry;
  const category = classifyOsmBusinessTags(tags);
  if (!category || !tags.name.trim() || (tags['addr:country'] && !/^(Nigeria|NG|NGA)$/i.test(tags['addr:country']))) continue;
  const key = category.matchedTagKey;
  if (/@|https?:|(?:\d[ .-]*){8}/i.test(tags.name + ' ' + tags[key])) continue;
  const cell = index.get(Math.floor(lat * 2) / 2 + ',' + Math.floor(lon * 2) / 2);
  if (cell === undefined || !nigeriaStateAt(lat, lon)) continue;
  const rows = cells[cell].rows;
  const prev = rows.at(-1);
  if (compareMarkers({ type, id }, prev ? { type: prev[0], id: prev[1] } : null) <= 0) {
    throw new Error('Unordered OSM extract');
  }
  rows.push([type, id, lat, lon, tags.name, key, tags[key]]);
  count++;
}
if (!complete || !asOf || count < 10000 || cells.filter(c => c.rows.length).length < 100) {
  throw new Error('Incomplete Nigeria extract. Existing snapshot unchanged.');
}
const data = JSON.stringify({
  attribution: '© OpenStreetMap contributors, ODbL 1.0 — https://www.openstreetmap.org/copyright',
  source: 'https://download.geofabrik.de/africa/nigeria/', asOf, cells,
});
const bytes = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
fs.writeFileSync('worker/osm/nigeria.json.br', bytes);
console.log({ asOf, count, bytes: bytes.length, cells: cells.length, first: cells[0].rows.length,
  largest: Math.max(...cells.map(c => c.rows.length)) });
