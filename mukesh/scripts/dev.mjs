#!/usr/bin/env node
/**
 * Development runner: starts the Vite dev server for the renderer, waits for it
 * to answer, then launches Electron pointed at it. The main process is compiled
 * by tsc in watch mode so restarts pick up changes.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const isWindows = process.platform === 'win32';
const npmCommand = isWindows ? 'npm.cmd' : 'npm';

const children = [];
let shuttingDown = false;

function run(command, args, extraEnv = {}, label = command) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    stdio: 'inherit',
    shell: isWindows,
  });
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.log(`[dev] ${label} exited (code=${code ?? 'null'} signal=${signal ?? 'none'}).`);
    shutdown(code ?? 0);
  });
  children.push(child);
  return child;
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function waitForServer(url, timeoutMs = 30_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url, { method: 'GET' });
      if (response.ok || response.status === 404) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const vite = run(npmCommand, ['exec', '--', 'vite', '--port', '5173', '--strictPort'], {}, 'vite');

// Main process: one compile so dist/ exists, then watch. Preloads are bundled
// separately because a sandboxed preload cannot require local modules.
run(npmCommand, ['exec', '--', 'tsc', '-p', 'tsconfig.main.json'], {}, 'tsc (initial)');
run(npmCommand, ['exec', '--', 'tsc', '-p', 'tsconfig.main.json', '--watch', '--preserveWatchOutput'], {}, 'tsc');
run(process.execPath, ['scripts/build-preload.mjs', '--watch'], {}, 'preload');

const ready = await waitForServer('http://localhost:5173');
if (!ready) {
  console.error('[dev] Vite did not start within 30s.');
  shutdown(1);
}

const mainEntry = path.join(root, 'dist/main/index.js');
for (let attempt = 0; attempt < 120 && !existsSync(mainEntry); attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 250));
}
if (!existsSync(mainEntry)) {
  console.error('[dev] dist/main/index.js was not produced. Fix the TypeScript errors above.');
  shutdown(1);
}

console.log('[dev] renderer ready — launching Electron');
run(
  npmCommand,
  ['exec', '--', 'electron', '.'],
  { MUKESH_DEV_SERVER: 'http://localhost:5173', NODE_ENV: 'development' },
  'electron',
);

// Keep a reference so the linter does not treat `vite` as unused.
void vite;
