/**
 * Local development launcher for NaijaPages.
 *
 * Ensures the local Cloudflare Worker (`wrangler dev --env development --port 8787`)
 * and local D1 migrations are ready before/alongside Vite on port 3000 so
 * Vite's `/api/*` proxy never encounters `ECONNREFUSED 127.0.0.1:8787`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const BIN_DIR = path.join(ROOT, 'node_modules', '.bin');
const WRANGLER_BIN = existsSync(path.join(BIN_DIR, 'wrangler'))
  ? path.join(BIN_DIR, 'wrangler')
  : 'wrangler';
const VITE_BIN = existsSync(path.join(BIN_DIR, 'vite'))
  ? path.join(BIN_DIR, 'vite')
  : 'vite';

const WORKER_HOST = '127.0.0.1';
const WORKER_PORT = 8787;

function isPortListening(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(400);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

async function waitForWorkerReady(host, port, timeoutMs, hasExited) {
  const deadline = Date.now() + timeoutMs;
  const healthUrl = `http://${host}:${port}/api/health`;
  while (Date.now() < deadline) {
    if (hasExited()) return false;
    if (await isPortListening(host, port)) {
      try {
        const res = await fetch(healthUrl, { signal: AbortSignal.timeout(800) });
        if (res.ok) return true;
      } catch {
        // Worker TCP socket accepted but HTTP router is still warming up
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const children = [];
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore already-exited child
      }
    }
  }
  setTimeout(() => {
    for (const child of children) {
      if (child && !child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    }
    process.exit(exitCode);
  }, 1500).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function ensureAssetsDirectory() {
  // wrangler.toml declares `assets = { directory = "./dist" }`.
  // In fresh environments (before `vite build`), `dist/` does not exist yet and
  // `wrangler dev` exits immediately with code 1 unless the directory is present.
  const distDir = path.join(ROOT, 'dist');
  if (!existsSync(distDir)) {
    mkdirSync(distDir, { recursive: true });
  }
}

async function main() {
  const workerAlreadyUp = await isPortListening(WORKER_HOST, WORKER_PORT);

  if (!workerAlreadyUp) {
    ensureAssetsDirectory();

    // Apply local D1 schema migrations and verified business seeds idempotently.
    const migrate = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'sync-d1.mjs'), '--local', '--env', 'development'],
      {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, CI: 'true' },
      },
    );
    if (migrate.status !== 0) {
      console.warn('[dev-local] Warning: local D1 sync returned non-zero exit code:', migrate.status);
    }

    let workerExited = false;
    let workerRestarts = 0;
    const MAX_WORKER_RESTARTS = 3;

    const FORWARDED_WORKER_VARS = [
      'APP_URL',
      'BETTER_AUTH_URL',
      'BETTER_AUTH_SECRET',
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'TURNSTILE_SECRET_KEY',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'BOOTSTRAP_ADMIN_EMAIL',
    ];

    const buildWorkerVarArgs = () => {
      const args = [];
      for (const key of FORWARDED_WORKER_VARS) {
        const val = process.env[key]?.trim();
        if (val) {
          args.push('--var', `${key}:${val}`);
        }
      }
      return args;
    };

    const spawnWorker = () => {
      ensureAssetsDirectory();
      workerExited = false;
      const worker = spawn(
        WRANGLER_BIN,
        [
          'dev',
          '--env',
          'development',
          '--port',
          String(WORKER_PORT),
          '--ip',
          WORKER_HOST,
          '--show-interactive-dev-session=false',
          ...buildWorkerVarArgs(),
        ],
        {
          cwd: ROOT,
          stdio: ['ignore', 'inherit', 'inherit'],
          env: { ...process.env, CI: 'true' },
        },
      );
      children.push(worker);

      worker.on('exit', (code) => {
        workerExited = true;
        if (!shuttingDown) {
          console.error(`[dev-local] Wrangler dev exited unexpectedly (code=${code ?? 'null'}).`);
          if (workerRestarts < MAX_WORKER_RESTARTS) {
            workerRestarts += 1;
            const delayMs = workerRestarts * 1500;
            console.warn(
              `[dev-local] Restarting local Worker (attempt ${workerRestarts}/${MAX_WORKER_RESTARTS}) in ${delayMs}ms...`,
            );
            setTimeout(() => {
              if (!shuttingDown) spawnWorker();
            }, delayMs).unref();
          }
        }
      });
    };

    spawnWorker();

    // Wait for the Worker HTTP server to answer /api/health so initial proxied requests succeed.
    const ready = await waitForWorkerReady(WORKER_HOST, WORKER_PORT, 20000, () => workerExited);
    if (!ready) {
      console.warn('[dev-local] Worker is still starting up on 127.0.0.1:8787; starting Vite now.');
    }
  }

  // Forward any caller-supplied Vite flags, defaulting to --port=3000 --host=0.0.0.0.
  const extraArgs = process.argv.slice(2);
  const hasPort = extraArgs.some((arg) => arg === '--port' || arg === '-p' || arg.startsWith('--port='));
  const hasHost = extraArgs.some((arg) => arg === '--host' || arg.startsWith('--host='));
  const viteArgs = [...extraArgs];
  if (!hasPort) viteArgs.push('--port=3000');
  if (!hasHost) viteArgs.push('--host=0.0.0.0');

  const vite = spawn(VITE_BIN, viteArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  children.push(vite);

  vite.on('exit', (code) => {
    shutdown(code ?? 0);
  });
}

void main();
