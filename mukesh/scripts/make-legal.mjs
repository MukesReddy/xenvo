#!/usr/bin/env node
/**
 * Generates docs/legal/*.md from src/shared/legal.ts so the published documents
 * and the text shown in the app can never drift apart.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'src/shared/legal.ts');
const outDir = path.join(root, 'docs/legal');

const result = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: 'node20',
});

const code = result.outputFiles[0].text;
const module = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const { TERMS_SECTIONS, PRIVACY_SECTIONS, TERMS_VERSION, PRIVACY_VERSION } = module;

function render(name, title, version, sections) {
  const lines = [
    `# ${title}`,
    '',
    `Version: **${version}**`,
    '',
    'This document is generated from `src/shared/legal.ts`, the same text the application displays and the',
    'version stored with your consent record. Changing the version forces every user to accept the new text.',
    '',
  ];
  for (const section of sections) {
    lines.push(`## ${section.heading}`, '');
    for (const paragraph of section.paragraphs) lines.push(paragraph, '');
  }
  fs.writeFileSync(path.join(outDir, name), `${lines.join('\n').trimEnd()}\n`);
  console.log(`[legal] wrote docs/legal/${name} (${sections.length} sections, version ${version})`);
}

fs.mkdirSync(outDir, { recursive: true });
render('terms.md', 'Mukesh terms and conditions', TERMS_VERSION, TERMS_SECTIONS);
render('privacy.md', 'Mukesh privacy policy', PRIVACY_VERSION, PRIVACY_SECTIONS);
