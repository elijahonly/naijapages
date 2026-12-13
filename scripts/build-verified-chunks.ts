/**
 * Generates compact, chunked JSON files in `public/data/verified-businesses/` from
 * the verified SQL seed datasets in `worker/seeds/*.sql`.
 *
 * These static chunks are deployed automatically with `./dist` via Cloudflare
 * Workers Static Assets (`env.ASSETS`) on every GitHub push:
 * 1. The frontend loads them directly from Cloudflare's edge CDN (zero Worker CPU)
 *    and merges them with live D1 member/edited/reviewed businesses.
 * 2. The Worker automatically seeds `env.DB` (D1) from `env.ASSETS` in small,
 *    CPU-safe batches so sitemaps, `/business/:id` SSR SEO, search APIs, and
 *    Admin moderation have all 17,664 listings in D1 with zero manual CLI steps.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SEEDS_DIR = path.join(ROOT, 'worker', 'seeds');
const OUT_DIR = path.join(ROOT, 'public', 'data', 'verified-businesses');
const CHUNK_SIZE = 1000;

/**
 * Compact tuple schema for each verified business row:
 * [0] id
 * [1] name
 * [2] category
 * [3] state
 * [4] lga
 * [5] address
 * [6] phone
 * [7] email (string | null)
 * [8] website (string | null)
 * [9] googleMapUrl
 * [10] yearEstablished (number | null)
 * [11] socialsJson (string)
 * [12] tagsJson (string)
 * [13] description (string | null)
 * [14] sourceAttribution (string | null)
 * [15] createdAt (number)
 */
type CompactRow = [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string | null,
  string | null,
  string,
  number | null,
  string,
  string,
  string | null,
  string | null,
  number,
];

function parseSqlTuple(line: string): (string | number | null)[] {
  const values: (string | number | null)[] = [];
  let i = 0;
  const n = line.length;

  // Skip leading '('
  while (i < n && line[i] !== '(') i += 1;
  i += 1;

  while (i < n) {
    while (i < n && (line[i] === ' ' || line[i] === '\t')) i += 1;
    if (i >= n || line[i] === ')') break;

    if (line[i] === "'") {
      i += 1;
      let str = '';
      while (i < n) {
        if (line[i] === "'") {
          if (i + 1 < n && line[i + 1] === "'") {
            str += "'";
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          str += line[i];
          i += 1;
        }
      }
      values.push(str);
    } else if (line.slice(i, i + 4) === 'NULL') {
      values.push(null);
      i += 4;
    } else {
      let numStr = '';
      while (i < n && line[i] !== ',' && line[i] !== ')') {
        numStr += line[i];
        i += 1;
      }
      values.push(Number(numStr.trim()));
    }

    while (i < n && (line[i] === ' ' || line[i] === '\t')) i += 1;
    if (line[i] === ',') i += 1;
    else if (line[i] === ')') break;
  }

  return values;
}

function main() {
  const seedFiles = readdirSync(SEEDS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const seen = new Set<string>();
  const rows: CompactRow[] = [];

  for (const file of seedFiles) {
    const content = readFileSync(path.join(SEEDS_DIR, file), 'utf8');
    const lines = content.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("('ngb_")) continue;
      const vals = parseSqlTuple(line);
      // Column indices from worker/seeds/*.sql INSERT INTO businesses:
      // 0:id, 1:owner_id, 2:owner_name, 3:name, 4:category, 5:category_id,
      // 6:state, 7:lga, 8:address, 9:phone, 10:email, 11:website, 12:google_map_url,
      // 13:year_established, 14:payment_methods_json, 15:socials_json, 16:tags_json,
      // 17:opening_hours, 18:description, 19:rating, 20:reviews_count, 21:status,
      // 22:is_verified, 23:claimed, 24:origin_type, 25:verification_tier,
      // 26:source_attribution, 27:created_at, 28:updated_at
      if (vals.length < 28) {
        throw new Error(`Unexpected SQL tuple column count (${vals.length}) in ${file}: ${line.slice(0, 120)}`);
      }
      const id = String(vals[0]);
      if (seen.has(id)) continue;
      seen.add(id);

      rows.push([
        id,
        String(vals[3] ?? ''),
        String(vals[4] ?? 'Services'),
        String(vals[6] ?? 'Nigeria'),
        String(vals[7] ?? ''),
        String(vals[8] ?? ''),
        String(vals[9] ?? ''),
        vals[10] === null ? null : String(vals[10]),
        vals[11] === null ? null : String(vals[11]),
        String(vals[12] ?? ''),
        typeof vals[13] === 'number' && Number.isFinite(vals[13]) ? vals[13] : null,
        String(vals[15] ?? '{}'),
        String(vals[16] ?? '[]'),
        vals[18] === null ? null : String(vals[18]),
        vals[26] === null ? null : String(vals[26]),
        typeof vals[27] === 'number' && Number.isFinite(vals[27]) ? vals[27] : Date.now(),
      ]);
    }
  }

  // Sort newest first to match D1 `ORDER BY created_at DESC`.
  rows.sort((a, b) => b[15] - a[15]);

  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  const chunks: { file: string; count: number; sha256: string }[] = [];
  let totalBytes = 0;

  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const slice = rows.slice(i, i + CHUNK_SIZE);
    const num = String(Math.floor(i / CHUNK_SIZE) + 1).padStart(2, '0');
    const file = `chunk-${num}.json`;
    const json = JSON.stringify(slice);
    const sha256 = createHash('sha256').update(json).digest('hex').slice(0, 16);
    writeFileSync(path.join(OUT_DIR, file), json, 'utf8');
    totalBytes += Buffer.byteLength(json);
    chunks.push({ file, count: slice.length, sha256 });
  }

  const versionHash = createHash('sha256')
    .update(chunks.map((c) => `${c.file}:${c.sha256}`).join('|'))
    .digest('hex')
    .slice(0, 12);

  const manifest = {
    version: `v1-${rows.length}-${versionHash}`,
    total: rows.length,
    chunkSize: CHUNK_SIZE,
    chunks,
  };

  writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `Generated ${chunks.length} verified business chunks (${rows.length} listings, ${(totalBytes / 1024 / 1024).toFixed(2)} MB total) in public/data/verified-businesses/`,
  );
}

main();
