/**
 * Automatic, idempotent Cloudflare Worker D1 self-seeder for the verified Nigerian
 * business directory catalog deployed in Workers Static Assets (`env.ASSETS`).
 *
 * Why this exists:
 * - Cloudflare Workers Git Builds deploys `./dist` (Static Assets) and the Worker
 *   automatically on every GitHub push, even when the Deploy command is simply
 *   `npx wrangler deploy`.
 * - This service reads the compact JSON chunks from `env.ASSETS` and imports them
 *   into D1 (`businesses` table) in small, CPU-safe `db.batch()` increments (1 chunk
 *   = 1,000 rows per step, < 5ms Worker CPU), tracking completion in `_seed_history`.
 * - Once all chunks are synced into D1, an in-isolate flag short-circuits future checks
 *   to 0ms and 0 D1 queries.
 */
import type { Bindings } from '../types';

export const VERIFIED_DIRECTORY_OWNER_ID = 'naijapages_verified_directory';
const VERIFIED_DIRECTORY_OWNER_NAME = 'NaijaPages Directory';
const VERIFIED_DIRECTORY_OWNER_EMAIL = 'directory@naijapages.com.ng';

export interface VerifiedChunkMeta {
  file: string;
  count: number;
  sha256: string;
}

export interface VerifiedManifest {
  version: string;
  total: number;
  chunkSize: number;
  chunks: VerifiedChunkMeta[];
}

export type CompactVerifiedRow = [
  string, // 0: id
  string, // 1: name
  string, // 2: category
  string, // 3: state
  string, // 4: lga
  string, // 5: address
  string, // 6: phone
  string | null, // 7: email
  string | null, // 8: website
  string, // 9: googleMapUrl
  number | null, // 10: yearEstablished
  string, // 11: socialsJson
  string, // 12: tagsJson
  string | null, // 13: description
  string | null, // 14: sourceAttribution
  number, // 15: createdAt
];

export interface SeedSyncStatus {
  available: boolean;
  version: string | null;
  total: number;
  totalChunks: number;
  remainingChunks: number;
  synced: boolean;
}

export interface SeedSyncStepResult extends SeedSyncStatus {
  importedChunks: number;
  importedRows: number;
}

let cachedManifest: VerifiedManifest | null = null;
let syncedVersionInIsolate: string | null = null;

async function fetchManifestFromAssets(env: Bindings): Promise<VerifiedManifest | null> {
  if (cachedManifest) return cachedManifest;
  if (!env.ASSETS) return null;
  try {
    const res = await env.ASSETS.fetch(
      new Request('https://assets.local/data/verified-businesses/manifest.json', { method: 'GET' }),
    );
    if (!res.ok) return null;
    const parsed = (await res.json()) as VerifiedManifest;
    if (!parsed || typeof parsed.version !== 'string' || !Array.isArray(parsed.chunks)) {
      return null;
    }
    cachedManifest = parsed;
    return parsed;
  } catch {
    return null;
  }
}

async function ensureSeedHistoryTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS _seed_history (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL)',
    )
    .run();
}

async function readAppliedChunks(db: D1Database): Promise<Map<string, string>> {
  await ensureSeedHistoryTable(db);
  const res = await db
    .prepare("SELECT name, sha256 FROM _seed_history WHERE name LIKE 'asset:%'")
    .all<{ name: string; sha256: string }>();
  const map = new Map<string, string>();
  for (const row of res.results ?? []) {
    map.set(row.name, row.sha256);
  }
  return map;
}

async function countSeededBusinesses(db: D1Database): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM businesses WHERE owner_id = ?')
      .bind(VERIFIED_DIRECTORY_OWNER_ID)
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  } catch {
    return 0;
  }
}

export async function getSeedSyncStatus(env: Bindings): Promise<SeedSyncStatus> {
  const manifest = await fetchManifestFromAssets(env);
  if (!manifest) {
    return {
      available: false,
      version: null,
      total: 0,
      totalChunks: 0,
      remainingChunks: 0,
      synced: true,
    };
  }

  if (syncedVersionInIsolate === manifest.version) {
    return {
      available: true,
      version: manifest.version,
      total: manifest.total,
      totalChunks: manifest.chunks.length,
      remainingChunks: 0,
      synced: true,
    };
  }

  // Fast check: if D1 already holds all verified businesses (e.g. via CLI sync-d1.mjs),
  // mark complete in-isolate without re-importing.
  const existingCount = await countSeededBusinesses(env.DB);
  if (existingCount >= manifest.total) {
    syncedVersionInIsolate = manifest.version;
    return {
      available: true,
      version: manifest.version,
      total: manifest.total,
      totalChunks: manifest.chunks.length,
      remainingChunks: 0,
      synced: true,
    };
  }

  const applied = await readAppliedChunks(env.DB);
  const pending = manifest.chunks.filter((c) => applied.get(`asset:${c.file}`) !== c.sha256);
  if (pending.length === 0) {
    syncedVersionInIsolate = manifest.version;
  }

  return {
    available: true,
    version: manifest.version,
    total: manifest.total,
    totalChunks: manifest.chunks.length,
    remainingChunks: pending.length,
    synced: pending.length === 0,
  };
}

/**
 * Imports up to `maxChunks` unapplied verified-business chunks from `env.ASSETS`
 * into D1 `businesses` using small, idempotent `INSERT OR IGNORE` batches.
 */
export async function syncVerifiedDirectoryStep(
  env: Bindings,
  maxChunks = 1,
): Promise<SeedSyncStepResult> {
  const manifest = await fetchManifestFromAssets(env);
  if (!manifest) {
    return {
      available: false,
      version: null,
      total: 0,
      totalChunks: 0,
      remainingChunks: 0,
      synced: true,
      importedChunks: 0,
      importedRows: 0,
    };
  }

  if (syncedVersionInIsolate === manifest.version) {
    return {
      available: true,
      version: manifest.version,
      total: manifest.total,
      totalChunks: manifest.chunks.length,
      remainingChunks: 0,
      synced: true,
      importedChunks: 0,
      importedRows: 0,
    };
  }

  const existingCount = await countSeededBusinesses(env.DB);
  if (existingCount >= manifest.total) {
    syncedVersionInIsolate = manifest.version;
    return {
      available: true,
      version: manifest.version,
      total: manifest.total,
      totalChunks: manifest.chunks.length,
      remainingChunks: 0,
      synced: true,
      importedChunks: 0,
      importedRows: 0,
    };
  }

  const applied = await readAppliedChunks(env.DB);
  const pending = manifest.chunks.filter((c) => applied.get(`asset:${c.file}`) !== c.sha256);
  if (pending.length === 0) {
    syncedVersionInIsolate = manifest.version;
    return {
      available: true,
      version: manifest.version,
      total: manifest.total,
      totalChunks: manifest.chunks.length,
      remainingChunks: 0,
      synced: true,
      importedChunks: 0,
      importedRows: 0,
    };
  }

  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT OR IGNORE INTO user (id, name, email, email_verified, role, banned, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'admin', 0, ?, ?)`,
    )
    .bind(
      VERIFIED_DIRECTORY_OWNER_ID,
      VERIFIED_DIRECTORY_OWNER_NAME,
      VERIFIED_DIRECTORY_OWNER_EMAIL,
      now,
      now,
    )
    .run();

  const toProcess = pending.slice(0, Math.max(1, maxChunks));
  let importedChunks = 0;
  let importedRows = 0;

  const insertRowSql = `INSERT OR IGNORE INTO businesses (
    id, owner_id, owner_name, name, category, category_id, state, lga, address,
    phone, email, website, google_map_url, year_established,
    payment_methods_json, socials_json, tags_json, opening_hours, description,
    rating, reviews_count, status, is_verified, claimed,
    origin_type, verification_tier, source_attribution, created_at, updated_at
  ) VALUES (
    ?, '${VERIFIED_DIRECTORY_OWNER_ID}', '${VERIFIED_DIRECTORY_OWNER_NAME}',
    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
    '[]', ?, ?, NULL, ?,
    0, 0, 'approved', 1, 0,
    'owner_claimed', 'listing_verified', ?, ?, ?
  )`;

  // 4 rows per multi-row INSERT => 4 * 18 = 72 bound params (under D1's 100-param limit)
  const ROW_PLACEHOLDER = `(?, '${VERIFIED_DIRECTORY_OWNER_ID}', '${VERIFIED_DIRECTORY_OWNER_NAME}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, NULL, ?, 0, 0, 'approved', 1, 0, 'owner_claimed', 'listing_verified', ?, ?, ?)`;
  const INSERT_HEADER = `INSERT OR IGNORE INTO businesses (
    id, owner_id, owner_name, name, category, category_id, state, lga, address,
    phone, email, website, google_map_url, year_established,
    payment_methods_json, socials_json, tags_json, opening_hours, description,
    rating, reviews_count, status, is_verified, claimed,
    origin_type, verification_tier, source_attribution, created_at, updated_at
  ) VALUES `;

  const ROWS_PER_STMT = 4;
  const STMTS_PER_BATCH = 50; // 200 rows per db.batch() => 5 batches per 1,000-row chunk

  const bindRowParams = (r: CompactVerifiedRow): unknown[] => [
    r[0], // id
    r[1], // name
    r[2], // category
    `dir_${r[2]}`, // category_id
    r[3], // state
    r[4], // lga
    r[5], // address
    r[6], // phone
    r[7], // email
    r[8], // website
    r[9], // google_map_url
    r[10], // year_established
    r[11] || '{}', // socials_json
    r[12] || '[]', // tags_json
    r[13], // description
    r[14], // source_attribution
    r[15], // created_at
    r[15], // updated_at
  ];

  for (const chunk of toProcess) {
    const res = await env.ASSETS!.fetch(
      new Request(`https://assets.local/data/verified-businesses/${chunk.file}`, { method: 'GET' }),
    );
    if (!res.ok) {
      throw new Error(`Unable to read static seed chunk ${chunk.file} (HTTP ${res.status})`);
    }
    const rows = (await res.json()) as CompactVerifiedRow[];
    const statements: D1PreparedStatement[] = [];

    for (let i = 0; i < rows.length; i += ROWS_PER_STMT) {
      const group = rows.slice(i, i + ROWS_PER_STMT);
      if (group.length === 1) {
        statements.push(env.DB.prepare(insertRowSql).bind(...bindRowParams(group[0])));
      } else {
        const sql = INSERT_HEADER + group.map(() => ROW_PLACEHOLDER).join(',');
        const params: unknown[] = [];
        for (const row of group) {
          params.push(...bindRowParams(row));
        }
        statements.push(env.DB.prepare(sql).bind(...params));
      }
    }

    for (let i = 0; i < statements.length; i += STMTS_PER_BATCH) {
      await env.DB.batch(statements.slice(i, i + STMTS_PER_BATCH));
    }

    await env.DB
      .prepare('INSERT OR REPLACE INTO _seed_history (name, sha256, applied_at) VALUES (?, ?, ?)')
      .bind(`asset:${chunk.file}`, chunk.sha256, Date.now())
      .run();

    importedChunks += 1;
    importedRows += rows.length;
  }

  const remainingChunks = Math.max(0, pending.length - importedChunks);
  if (remainingChunks === 0) {
    syncedVersionInIsolate = manifest.version;
  }

  return {
    available: true,
    version: manifest.version,
    total: manifest.total,
    totalChunks: manifest.chunks.length,
    remainingChunks,
    synced: remainingChunks === 0,
    importedChunks,
    importedRows,
  };
}
