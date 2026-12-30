#!/usr/bin/env node
/**
 * Preload scripts run in a sandboxed renderer, where `require` can only resolve
 * 'electron' and a handful of builtins — a relative import such as
 * `require("../shared/ipc")` throws at runtime and leaves the bridge undefined.
 * So the preloads are bundled into single self-contained files here, and the
 * output is verified to require nothing but 'electron'.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build, context } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const outdir = path.join(root, 'dist/preload');

const watch = process.argv.includes('--watch');

const options = {
  entryPoints: {
    index: path.join(root, 'src/preload/index.ts'),
    indicator: path.join(root, 'src/preload/indicator.ts'),
  },
  outdir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'warning',
};

function verify() {
  const ALLOWED = new Set(['electron']);
  let failed = false;
  for (const name of fs.readdirSync(outdir).filter((file) => file.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(outdir, name), 'utf8');
    const required = [...source.matchAll(/require\(["']([^"']+)["']\)/g)].map((match) => match[1]);
    const foreign = required.filter((specifier) => !ALLOWED.has(specifier));
    if (foreign.length > 0) {
      console.error(`[preload] ${name} must be self-contained, but requires: ${foreign.join(', ')}`);
      failed = true;
      continue;
    }
    console.log(`[preload] ${name} bundled (${(source.length / 1024).toFixed(1)} kB, requires: electron only)`);
  }

  if (failed) {
    if (!watch) process.exit(1);
    return;
  }
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  verify();
  console.log('[preload] watching src/preload for changes');
} else {
  await build(options);
  verify();
}
