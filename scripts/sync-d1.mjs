/**
 * Idempotent Cloudflare D1 schema migration + bulk seed runner.
 *
 * Why a dedicated seed step?
 * - `wrangler d1 migrations apply --remote` sends each migration file through the
 *   D1 `/query` REST endpoint, which is built for small DDL migrations and rejects
 *   multi-megabyte bulk INSERT files.
 * - `wrangler d1 execute --remote --file=<path>` uses Cloudflare's official D1
 *   Import API (streaming upload + ingestion), which reliably imports large SQL
 *   datasets (such as the 17,664 verified Nigerian business listings in `worker/seeds/`).
 *
 * Usage:
 *   node scripts/sync-d1.mjs --local  --env development
 *   node scripts/sync-d1.mjs --remote --env production
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const BIN_DIR = path.join(ROOT, 'node_modules', '.bin');
const WRANGLER_BIN = existsSync(path.join(BIN_DIR, 'wrangler'))
  ? path.join(BIN_DIR, 'wrangler')
  : 'wrangler';

function parseArgs(argv) {
  let mode = 'local';
  let envName = '';
  let dbName = 'DB';
  let seedsDir = path.join(ROOT, 'worker', 'seeds');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--remote') {
      mode = 'remote';
    } else if (arg === '--local') {
      mode = 'local';
    } else if (arg === '--env' && argv[i + 1]) {
      envName = argv[++i];
    } else if (arg === '--db' && argv[i + 1]) {
      dbName = argv[++i];
    } else if (arg === '--seeds-dir' && argv[i + 1]) {
      seedsDir = path.resolve(ROOT, argv[++i]);
    }
  }

  if (!envName) {
    envName = mode === 'remote' ? 'production' : 'development';
  }

  return { mode, envName, dbName, seedsDir };
}

function runWrangler(args, { capture = false } = {}) {
  const res = spawnSync(WRANGLER_BIN, args, {
    cwd: ROOT,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    env: { ...process.env, CI: 'true' },
  });

  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    const detail = capture ? `\n${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim() : '';
    throw new Error(
      `wrangler ${args.join(' ')} failed with exit code ${res.status ?? 'unknown'}${detail ? `:\n${detail}` : ''}`,
    );
  }
  return capture ? (res.stdout ?? '') : '';
}

function parseWranglerJson(stdout) {
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    return [];
  }
  try {
    return JSON.parse(stdout.slice(start, end + 1));
  } catch {
    return [];
  }
}

function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

function main() {
  const { mode, envName, dbName, seedsDir } = parseArgs(process.argv.slice(2));
  const targetFlag = mode === 'remote' ? '--remote' : '--local';

  console.log(`[sync-d1] Applying D1 schema migrations (${dbName}, env=${envName}, ${mode})...`);
  runWrangler(['d1', 'migrations', 'apply', dbName, '--env', envName, targetFlag, '--force']);

  if (!existsSync(seedsDir)) {
    console.log('[sync-d1] No worker/seeds directory found; done.');
    return;
  }

  const seedFiles = readdirSync(seedsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  if (seedFiles.length === 0) {
    console.log('[sync-d1] No SQL seed files to apply; done.');
    return;
  }

  // Ensure tracking table exists so already-imported bulk seeds are skipped on subsequent deploys.
  runWrangler(
    [
      'd1',
      'execute',
      dbName,
      '--env',
      envName,
      targetFlag,
      '--yes',
      '--command',
      'CREATE TABLE IF NOT EXISTS _seed_history (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL);',
    ],
    { capture: true },
  );

  const historyOut = runWrangler(
    [
      'd1',
      'execute',
      dbName,
      '--env',
      envName,
      targetFlag,
      '--yes',
      '--json',
      '--command',
      'SELECT name, sha256 FROM _seed_history;',
    ],
    { capture: true },
  );

  const applied = new Map();
  const parsed = parseWranglerJson(historyOut);
  const rows = parsed?.[0]?.results ?? [];
  for (const row of rows) {
    if (row && typeof row.name === 'string' && typeof row.sha256 === 'string') {
      applied.set(row.name, row.sha256);
    }
  }

  let appliedCount = 0;
  for (const name of seedFiles) {
    const filePath = path.join(seedsDir, name);
    const hash = sha256File(filePath);
    if (applied.get(name) === hash) {
      console.log(`[sync-d1] ✓ Seed already applied: ${name}`);
      continue;
    }

    console.log(`[sync-d1] Importing seed file via D1 ${mode === 'remote' ? 'Import API' : 'local SQLite'}: ${name}...`);
    runWrangler([
      'd1',
      'execute',
      dbName,
      '--env',
      envName,
      targetFlag,
      '--yes',
      '--file',
      filePath,
    ]);

    const now = Date.now();
    runWrangler(
      [
        'd1',
        'execute',
        dbName,
        '--env',
        envName,
        targetFlag,
        '--yes',
        '--command',
        `INSERT OR REPLACE INTO _seed_history (name, sha256, applied_at) VALUES (${sqlLiteral(name)}, ${sqlLiteral(hash)}, ${now});`,
      ],
      { capture: true },
    );
    appliedCount += 1;
    console.log(`[sync-d1] ✅ Applied seed: ${name}`);
  }

  if (appliedCount === 0) {
    console.log('[sync-d1] All D1 migrations and business seeds are already up to date.');
  } else {
    console.log(`[sync-d1] ✅ Finished applying ${appliedCount} seed file(s).`);
  }
}

try {
  main();
} catch (err) {
  console.error('[sync-d1] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
}
