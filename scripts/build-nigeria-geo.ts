/**
 * Builds `src/data/geo/nigeriaStates.json`: the boundary data behind the homepage map.
 *
 * Source: Natural Earth 1:10m Admin-1 "States and Provinces" (public domain, no permission
 * or credit required: https://www.naturalearthdata.com/about/terms-of-use/). The download is pinned to an exact
 * commit so the output is reproducible and auditable.
 *
 * What the script does:
 *   1. keeps the 37 Nigerian units (36 states + the Federal Capital Territory),
 *   2. maps each ISO 3166-2 code to the site's state key and fails loudly if any state is missing,
 *   3. projects to Web Mercator and normalises so Nigeria is 1 unit wide,
 *   4. snaps to a ~130 m grid (neighbouring states keep exactly identical shared borders),
 *   5. delta-encodes the rings and computes centroid / bbox / area / label anchor per state.
 *
 * Usage:
 *   npx tsx scripts/build-nigeria-geo.ts                      # downloads the pinned Natural Earth file
 *   npx tsx scripts/build-nigeria-geo.ts path/to/ne_10m_admin_1_states_provinces.geojson
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { STATES_DATA } from '../src/data/nigeriaData.ts';
import type { GeoStateRecord, NigeriaGeoFile } from '../src/data/geo/types.ts';
import {
  type GeoJsonGeometry,
  ISO_TO_KEY,
  deltaDecode,
  outerLoops,
  removeSpikes,
  simplifyClosed,
  type Point,
  type Ring,
  boundsOf,
  centroidOf,
  deltaEncode,
  makeNormaliser,
  mercator,
  polygonArea,
  polygonsOf,
  poleOfInaccessibility,
  quantiseRing,
  round6,
  signedArea,
} from './build-nigeria-geo-lib.ts';

const NE_COMMIT = 'ca96624a56bd078437bca8184e78163e5039ad19';
const NE_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_COMMIT}/geojson/ne_10m_admin_1_states_provinces.geojson`;
const OUT_FILE = path.join(process.cwd(), 'src', 'data', 'geo', 'nigeriaStates.json');
const PRECISION = 1e-4;

interface NeFeature {
  properties: { iso_a2?: string; iso_3166_2?: string; name?: string };
  geometry: GeoJsonGeometry;
}

async function loadSource(arg?: string): Promise<{ features: NeFeature[] }> {
  if (arg) return JSON.parse(await readFile(arg, 'utf8'));
  console.log(`Downloading ${NE_URL}`);
  const res = await fetch(NE_URL);
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  return (await res.json()) as { features: NeFeature[] };
}

export function buildDataset(features: NeFeature[]): NigeriaGeoFile {
  const nigerian = features.filter((f) => f.properties.iso_a2 === 'NG');

  // 1. Project every vertex, find the national extent.
  const projected = nigerian.map((f) => ({
    code: f.properties.iso_3166_2 ?? '',
    name: f.properties.name ?? '',
    polygons: polygonsOf(f.geometry).map((rings) => rings.map((ring) => ring.map(([lon, lat]) => mercator(lon, lat)))),
  }));
  const bounds = boundsOf(projected.flatMap((s) => s.polygons.flat(2)) as Point[]);
  const normalise = makeNormaliser(bounds);
  const mercatorCenter: [number, number] = [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
  const mercatorWidth = bounds.maxX - bounds.minX;

  // 2. Quantise, orient, encode and measure each state.
  const states: GeoStateRecord[] = projected.map((s) => {
    const key = ISO_TO_KEY[s.code];
    if (!key) throw new Error(`No state key mapped for ISO code "${s.code}" (${s.name})`);

    const gridPolygons: Ring[][] = [];
    for (const rings of s.polygons) {
      const grid = rings.map((ring) => quantiseRing(ring.map(normalise), PRECISION));
      if (grid[0].length === 0) continue; // outer ring collapsed: drop the polygon
      const kept = grid.filter((r) => r.length > 0);
      // Outer ring counter-clockwise, holes clockwise (y-up).
      gridPolygons.push(
        kept.map((ring, i) => {
          const a = signedArea(ring);
          return (i === 0 ? a < 0 : a > 0) ? [...ring].reverse() : ring;
        }),
      );
    }
    if (gridPolygons.length === 0) throw new Error(`State "${s.name}" has no usable geometry`);

    // Metrics are computed in map units (grid * precision) from the same snapped geometry that ships.
    const unitPolygons = gridPolygons.map((rings) => rings.map((ring) => ring.map(([x, y]) => [x * PRECISION, y * PRECISION] as Point)));
    const outerPoints = unitPolygons.flatMap((rings) => rings[0]);
    const b = boundsOf(outerPoints);
    const largest = unitPolygons.reduce((best, cur) => (polygonArea(cur) > polygonArea(best) ? cur : best));

    return {
      key,
      code: s.code,
      name: STATES_DATA.find((d) => d.key === key)?.name ?? s.name,
      anchor: poleOfInaccessibility(largest).map(round6) as [number, number],
      centroid: centroidOf(unitPolygons).map(round6) as [number, number],
      bbox: [b.minX, b.minY, b.maxX, b.maxY].map(round6) as [number, number, number, number],
      area: round6(unitPolygons.reduce((sum, rings) => sum + polygonArea(rings), 0)),
      polygons: gridPolygons.map((rings) => rings.map(deltaEncode)),
    };
  });

  states.sort((a, b) => a.key.localeCompare(b.key));

  // 3. Integrity: exactly the states the directory knows about, no more, no fewer.
  const expected = new Set(STATES_DATA.map((s) => s.key));
  const got = new Set(states.map((s) => s.key));
  const missing = [...expected].filter((k) => !got.has(k));
  const extra = [...got].filter((k) => !expected.has(k));
  if (missing.length || extra.length || states.length !== 37) {
    throw new Error(`State mismatch. missing=${JSON.stringify(missing)} extra=${JSON.stringify(extra)} count=${states.length}`);
  }

  const all = boundsOf(
    states.flatMap((s) => [
      [s.bbox[0], s.bbox[1]],
      [s.bbox[2], s.bbox[3]],
    ]) as Point[],
  );

  return {
    meta: {
      source: 'Natural Earth 1:10m Admin-1 States and Provinces',
      sourceUrl: 'https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/',
      sourceCommit: NE_COMMIT,
      licence: 'Public domain (https://www.naturalearthdata.com/about/terms-of-use/)',
      projection: 'Web Mercator, centred, national width = 1',
      precision: PRECISION,
      mercatorCenter: mercatorCenter.map((n) => Math.round(n * 1e8) / 1e8) as [number, number],
      mercatorWidth: Math.round(mercatorWidth * 1e8) / 1e8,
      bounds: [round6(all.minX), round6(all.minY), round6(all.maxX), round6(all.maxY)],
      count: states.length,
    },
    states,
  };
}

/**
 * The logo mark and favicon: Nigeria's real outline (shared state borders cancelled out, then simplified) in a
 * 100-unit-wide box. Emitted as source so the header can draw it without loading the 47 kB dataset.
 */
export function buildOutline(dataset: NigeriaGeoFile): { path: string; viewBox: string; width: number; height: number; capital: [number, number] } {
  const rings: Ring[] = [];
  for (const state of dataset.states) for (const polygon of state.polygons) for (const flat of polygon) rings.push(deltaDecode(flat));

  const loops = outerLoops(rings);
  const mainland = loops[0];
  // Keep real islands, drop any sliver left over by imperfect borders.
  const kept = loops.filter((l, i) => i === 0 || Math.abs(polygonArea([l])) > Math.abs(polygonArea([mainland])) * 0.0004);

  const [minX, minY, maxX, maxY] = dataset.meta.bounds;
  const toBox = ([x, y]: Point): Point => [(x * PRECISION - minX) * 100, (maxY - y * PRECISION) * 100];
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  const tolerance = 0.0075 / PRECISION; // grid units

  const path = kept
    .map((loop) => {
      const pts = removeSpikes(simplifyClosed(loop, tolerance)).map(toBox);
      return `M${pts.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join('L')}Z`;
    })
    .join('');

  const fct = dataset.states.find((s) => s.key === 'fct')!;
  const [cx, cy] = [(fct.anchor[0] - minX) * 100, (maxY - fct.anchor[1]) * 100];
  const width = (maxX - minX) * 100;
  const height = (maxY - minY) * 100;
  return { path, viewBox: `0 0 ${fmt(width)} ${fmt(height)}`, width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100, capital: [Math.round(cx * 100) / 100, Math.round(cy * 100) / 100] };
}

function outlineModule(o: ReturnType<typeof buildOutline>): string {
  return `/**
 * Nigeria's outline, for the logo mark. Generated by scripts/build-nigeria-geo.ts from the same boundary data as the
 * homepage map (Natural Earth, public domain). Do not edit by hand.
 */
export const NIGERIA_OUTLINE = {
  viewBox: '${o.viewBox}',
  width: ${o.width},
  height: ${o.height},
  /** Abuja's position within the outline. */
  capital: [${o.capital[0]}, ${o.capital[1]}] as [number, number],
  path: '${o.path}',
} as const;
`;
}

export function faviconSvg(o: ReturnType<typeof buildOutline>): string {
  const scale = 0.79;
  const w = o.width * scale;
  const h = o.height * scale;
  const tx = (100 - w) / 2;
  const ty = (100 - h) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="#071927"/>
  <defs>
    <linearGradient id="flag">
      <stop offset="0%" stop-color="#008751"/>
      <stop offset="33.333%" stop-color="#008751"/>
      <stop offset="33.333%" stop-color="#fff"/>
      <stop offset="66.667%" stop-color="#fff"/>
      <stop offset="66.667%" stop-color="#008751"/>
    </linearGradient>
  </defs>
  <path transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale})" d="${o.path}" fill="url(#flag)"/>
</svg>
`;
}

async function main() {
  const source = await loadSource(process.argv[2]);
  const dataset = buildDataset(source.features);
  await mkdir(path.dirname(OUT_FILE), { recursive: true });
  const json = JSON.stringify(dataset);
  await writeFile(OUT_FILE, json + '\n');
  const vertices = dataset.states.reduce((n, s) => n + s.polygons.reduce((m, p) => m + p.reduce((k, r) => k + r.length / 2, 0), 0), 0);
  console.log(`Wrote ${path.relative(process.cwd(), OUT_FILE)}: ${dataset.states.length} units, ${vertices} vertices, ${(json.length / 1024).toFixed(1)} kB`);

  const outline = buildOutline(dataset);
  const outlineFile = path.join(process.cwd(), 'src', 'components', 'brand', 'nigeriaOutline.ts');
  await mkdir(path.dirname(outlineFile), { recursive: true });
  await writeFile(outlineFile, outlineModule(outline));
  await writeFile(path.join(process.cwd(), 'public', 'favicon.svg'), faviconSvg(outline));
  console.log(`Wrote ${path.relative(process.cwd(), outlineFile)} (${outline.path.length} chars) and public/favicon.svg`);
}

// Only run when executed directly (the test imports buildDataset).
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
