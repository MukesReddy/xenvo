#!/usr/bin/env node
/**
 * Verifies the *packaged* file set without needing Electron or Windows:
 *
 *  - every entry point electron-builder ships exists;
 *  - the compiled main process only requires files that were actually emitted,
 *    so the packaged app cannot fail on a missing module;
 *  - preloads are self-contained (a sandboxed preload cannot resolve local files);
 *  - every `extraResources` source exists in the repository;
 *  - package.json `main` points at the compiled entry point.
 *
 * Run after `npm run build`: `npm run verify:bundle`.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const failures = [];
const notes = [];

function requireFile(relative, label) {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) failures.push(`${label} missing: ${relative}`);
  else notes.push(`${label}: ${relative} (${(fs.statSync(absolute).size / 1024).toFixed(1)} kB)`);
}

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath ?? directory, entry.name));
}

// ---- entry points -----------------------------------------------------------
requireFile('dist/main/index.js', 'main entry');
requireFile('dist/preload/index.js', 'main preload');
requireFile('dist/preload/indicator.js', 'indicator preload');
requireFile('dist/renderer/index.html', 'renderer html');
requireFile('dist/renderer/indicator.html', 'indicator html');

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.main !== 'dist/main/index.js') failures.push(`package.json main is "${pkg.main}", expected "dist/main/index.js"`);

// ---- relative requires in the compiled main process -------------------------
const mainFiles = walk(path.join(root, 'dist/main')).filter((file) => file.endsWith('.js'));
const sharedFiles = walk(path.join(root, 'dist/shared')).filter((file) => file.endsWith('.js'));
const rendererFiles = walk(path.join(root, 'dist/renderer'));

for (const file of [...mainFiles, ...sharedFiles]) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
    const target = path.resolve(path.dirname(file), match[1]);
    const candidates = [target, `${target}.js`, path.join(target, 'index.js')];
    if (!candidates.some((candidate) => fs.existsSync(candidate))) {
      failures.push(`${path.relative(root, file)} requires missing module ${match[1]}`);
    }
  }
}

// ---- preloads must not require local modules --------------------------------
for (const name of ['index.js', 'indicator.js']) {
  const file = path.join(root, 'dist/preload', name);
  if (!fs.existsSync(file)) continue;
  const required = [...fs.readFileSync(file, 'utf8').matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
  const foreign = required.filter((specifier) => specifier !== 'electron');
  if (foreign.length > 0) failures.push(`preload ${name} requires ${foreign.join(', ')} (must be self-contained)`);
}

// ---- renderer assets referenced by the HTML ---------------------------------
for (const page of ['index.html', 'indicator.html']) {
  const file = path.join(root, 'dist/renderer', page);
  if (!fs.existsSync(file)) continue;
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) {
    const target = path.join(root, 'dist/renderer', match[1]);
    if (!fs.existsSync(target)) failures.push(`${page} references missing asset ${match[1]}`);
  }
}

// ---- extraResources sources -------------------------------------------------
const builderConfig = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
const extraSources = [...builderConfig.matchAll(/from:\s*([^\s#]+)/g)].map((match) => match[1]);
for (const source of extraSources) {
  if (!fs.existsSync(path.join(root, source))) failures.push(`extraResources source missing: ${source}`);
}
for (const required of ['build/icon.png', 'build/icon.ico', 'docs/legal/terms.md', 'docs/legal/privacy.md']) {
  if (!fs.existsSync(path.join(root, required))) failures.push(`packaging input missing: ${required}`);
}

// ---- summary ----------------------------------------------------------------
const packagedBytes = [...mainFiles, ...sharedFiles, ...rendererFiles].reduce(
  (total, file) => total + fs.statSync(file).size,
  0,
);
console.log(`packaged payload: ${rendererFiles.length + mainFiles.length + sharedFiles.length} files, ${(packagedBytes / 1024).toFixed(0)} kB`);
for (const note of notes) console.log(`  ok   ${note}`);

if (failures.length > 0) {
  console.error(`\n${failures.length} packaging problem(s):`);
  for (const failure of failures) console.error(`  !!   ${failure}`);
  process.exit(1);
}
console.log('\nbundle verified: entry points, requires, preloads, assets and packaging inputs are consistent');
