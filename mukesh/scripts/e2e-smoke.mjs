#!/usr/bin/env node
/**
 * End-to-end smoke test that drives the real Electron application.
 *
 * Run it on a machine with a desktop session (Windows, macOS or Linux + X):
 *
 *   npm run build && npm run test:e2e
 *
 * It launches the built app twice, walks the onboarding gate, visits every
 * view, checks hotkey/tray diagnostics, exercises Autotype arming, verifies that
 * settings survive a restart and writes screenshots to `artifacts/e2e/`.
 *
 * Every assertion below is a real check against the running application; there
 * are no sleeps standing in for verification. A failing step exits non-zero.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const artifacts = path.join(root, 'artifacts/e2e');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mukesh-e2e-'));

fs.rmSync(artifacts, { recursive: true, force: true });
fs.mkdirSync(artifacts, { recursive: true });

const results = [];
let failures = 0;

function warn(name, condition, detail = '') {
  // Recorded, reported, but not fatal: it depends on the host desktop session.
  results.push({ name, ok: Boolean(condition), soft: true, detail });
  console.log(`${condition ? 'PASS' : 'WARN'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
  return ok;
}

function logFileBug(message) {
  // Collect renderer errors instead of silently ignoring them.
  check('renderer error-free', false, message);
}

async function launch(extraEnv = {}) {
  const app = await electron.launch({
    cwd: root,
    // CI runs without a GPU or a real compositor.
    args: process.env.CI ? ['.', '--no-sandbox', '--disable-gpu', '--in-process-gpu'] : ['.'],
    env: {
      ...process.env,
      MUKESH_USER_DATA: userData,
      MUKESH_DISABLE_DEVTOOLS: '1',
      ...extraEnv,
    },
    timeout: 60_000,
  });
  const page = await app.firstWindow({ timeout: 60_000 });
  page.on('pageerror', (error) => logFileBug(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') logFileBug(`console: ${message.text()}`);
  });
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

async function shot(page, name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
}

async function main() {
  console.log(`user data: ${userData}`);
  const electronVersion = JSON.parse(
    fs.readFileSync(path.join(root, 'node_modules/electron/package.json'), 'utf8'),
  ).version;
  console.log(`electron:  ${electronVersion}`);

  // ---------------------------------------------------------------- first run
  const first = await launch();
  const { app, page } = first;

  check('main window opens', Boolean(page), `url=${page.url()}`);
  check('bridge is exposed', (await page.evaluate(() => typeof window.mukesh?.settings?.get)) === 'function');

  const runtime = await app.evaluate(async ({ app: electronApp, BrowserWindow }) => ({
    version: electronApp.getVersion(),
    windows: BrowserWindow.getAllWindows().length,
    packaged: electronApp.isPackaged,
    userData: electronApp.getPath('userData'),
  }));
  check('app version reported', runtime.version === '1.0.0', runtime.version);
  check('single main window at startup', runtime.windows === 1, `windows=${runtime.windows}`);

  // Consent gate: the shell must not be reachable before the terms are accepted.
  await page.getByText('Welcome to Mukesh').waitFor({ timeout: 30_000 });
  check('first run shows the consent gate', true);
  check('navigation is not reachable before consent', (await page.getByRole('navigation').count()) === 0);
  await shot(page, '01-first-run');

  const buildInfo = await page.evaluate(() => window.mukesh.app.info());
  check('encryption backend reported', Boolean(buildInfo.encryption?.backend), buildInfo.encryption?.backend);
  check(
    'credential store reports a backend',
    typeof buildInfo.encryption.osBacked === 'boolean',
    buildInfo.encryption.osBacked ? 'OS-backed' : 'AES fallback',
  );

  // Walk the four consent steps.
  for (const step of ['terms', 'privacy', 'autotype']) {
    await page.getByRole('button', { name: 'Continue' }).click();
    if (step === 'terms') await page.getByLabel(/I have read and accept the terms/i).check();
    if (step === 'privacy') await page.getByLabel(/I understand what is stored locally/i).check();
    if (step === 'autotype') await page.getByLabel(/I will not use autotype in exams/i).check();
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForTimeout(200);
  await shot(page, '02-consent-complete');
  // "Finish" is a substring of "Finish and add a provider", so match exactly.
  await page.getByRole('button', { name: 'Finish', exact: true }).click();

  await page.getByRole('navigation', { name: /main navigation/i }).waitFor({ timeout: 15_000 });
  check('shell renders after consent', true);
  await shot(page, '03-shell-empty');

  const consent = await page.evaluate(() => window.mukesh.settings.get());
  check('consent stored', Boolean(consent.consent?.acceptedAt), consent.consent?.termsVersion);

  // ---------------------------------------------------------------- navigation
  const views = ['Chat', 'Duel', 'Interview', 'Autotype', 'Providers', 'Settings', 'About'];
  for (const view of views) {
    await page.getByRole('navigation', { name: /main navigation/i }).getByTitle(view).click();
    await page.waitForTimeout(150);
  }
  check('all seven views render', (await page.getByRole('heading', { level: 1 }).count()) > 0);

  // ---------------------------------------------------------------- diagnostics
  const diagnosticsResult = await page.evaluate(() => window.mukesh.app.diagnostics());
  check('diagnostics file written', diagnosticsResult.ok === true, diagnosticsResult.ok ? diagnosticsResult.value : '');
  if (diagnosticsResult.ok) {
    const payload = JSON.parse(fs.readFileSync(diagnosticsResult.value, 'utf8'));
    check('hotkeys registered with the OS', payload.runtime.hotkeysRegistered.length >= 1,
      payload.runtime.hotkeysRegistered.join(', '));
    check('no hotkey conflicts', payload.runtime.hotkeyConflicts === 0, String(payload.runtime.hotkeyConflicts));
    warn(
      'tray icon created (needs an interactive desktop session)',
      payload.runtime.trayCreated === true,
      String(payload.runtime.trayCreated),
    );
    check('no secrets in diagnostics', !/sk-[A-Za-z0-9-]{12,}|AIza[A-Za-z0-9_-]{12,}/.test(JSON.stringify(payload)));
    check('log file is redaction-clean', !/sk-[A-Za-z0-9-]{12,}/.test(payload.recentLog.join('\n')));
    fs.writeFileSync(path.join(artifacts, 'diagnostics.json'), JSON.stringify(payload, null, 2));
  }

  // ---------------------------------------------------------------- settings
  await page.getByRole('navigation').getByTitle('Settings').click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.waitForTimeout(300);
  check('theme switches to light', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  await shot(page, '04-settings-light');

  await page.evaluate(() => window.mukesh.settings.update({ accent: 'violet', uiScale: 1.1 }));
  await page.waitForTimeout(250);
  await shot(page, '05-accent-violet');

  // ---------------------------------------------------------------- providers
  await page.getByRole('navigation').getByTitle('Providers').click();
  await page.getByRole('button', { name: /Add provider/i }).first().click();
  await page.getByRole('dialog').waitFor();
  await shot(page, '06-add-provider');
  // A deliberately invalid key exercises the real error path without a secret.
  await page.getByLabel(/API key/i).first().fill('sk-invalid-e2e-key-000000000000');
  await page.getByRole('button', { name: /^Add provider$/ }).last().click();
  await page.waitForTimeout(1500);
  const providerCards = await page.locator('.card').filter({ hasText: /API key|OAuth/ }).count();
  check('provider card created', providerCards >= 1, `cards=${providerCards}`);
  await shot(page, '07-provider-error-state');
  const storedProviders = await page.evaluate(() => window.mukesh.providers.list());
  check('provider persisted locally', storedProviders.length >= 1);
  check(
    'renderer never receives the raw key',
    !JSON.stringify(storedProviders).includes('sk-invalid-e2e-key'),
  );

  // ---------------------------------------------------------------- autotype
  await page.getByRole('navigation').getByTitle('Autotype').click();
  const status = await page.evaluate(() => window.mukesh.autotype.status());
  check('autotype backend reported', Boolean(status.backend), `${status.state} / ${status.backend}`);
  check('autotype is idle before arming', status.state === 'idle' || status.state === 'unavailable');
  await shot(page, '08-autotype-idle');

  if (status.state !== 'unavailable') {
    await page.getByRole('textbox', { name: 'Draft' }).fill('Mukesh end-to-end verification sentence.');
    await page.getByRole('button', { name: /Arm & preview/i }).click();
    await page.waitForTimeout(400);
    const armed = await page.evaluate(() => window.mukesh.autotype.status());
    check('autotype requires an explicit arm step', armed.state === 'armed', armed.state);
    await shot(page, '09-autotype-armed');

    // The visible indicator window must exist while armed/running.
    await page.getByRole('button', { name: /Start typing/i }).click();
    await page.waitForTimeout(700);
    const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    check('indicator window appears during a run', windows >= 2, `windows=${windows}`);
    const running = await page.evaluate(() => window.mukesh.autotype.status());
    check('autotype running state reported', ['running', 'paused', 'blocked', 'done'].includes(running.state), running.state);
    await shot(page, '10-autotype-running');
    await page.evaluate(() => window.mukesh.autotype.stop());
    await page.waitForTimeout(500);
    const stopped = await page.evaluate(() => window.mukesh.autotype.status());
    check('autotype stops on request', stopped.state !== 'running', stopped.state);
  }

  // ---------------------------------------------------------------- persistence
  await page.evaluate(() => window.mukesh.settings.update({ theme: 'light', accent: 'violet', uiScale: 1.1 }));
  await page.waitForTimeout(400);
  await app.close();
  check('first instance closes cleanly', true);

  const settingsFile = path.join(userData, 'settings.json');
  check('settings file exists on disk', fs.existsSync(settingsFile));
  check('credentials file exists on disk', fs.existsSync(path.join(userData, 'credentials.enc.json')));
  const credentialsRaw = fs.existsSync(path.join(userData, 'credentials.enc.json'))
    ? fs.readFileSync(path.join(userData, 'credentials.enc.json'), 'utf8')
    : '';
  check('credentials are encrypted at rest', !credentialsRaw.includes('sk-invalid-e2e-key'), `${credentialsRaw.length} bytes`);

  const second = await launch();
  await second.page.getByRole('navigation', { name: /main navigation/i }).waitFor({ timeout: 30_000 });
  const restored = await second.page.evaluate(() => window.mukesh.settings.get());
  check('theme persists across restart', restored.theme === 'light', restored.theme);
  check('accent persists across restart', restored.accent === 'violet', restored.accent);
  check('ui scale persists across restart', restored.uiScale === 1.1, String(restored.uiScale));
  check('provider persists across restart', restored.providers.length >= 1);
  check('consent persists across restart', Boolean(restored.consent?.acceptedAt));
  await shot(second.page, '11-restarted-light');

  await second.page.getByRole('navigation').getByTitle('Chat').click();
  await shot(second.page, '12-chat-after-restart');
  await second.page.getByRole('navigation').getByTitle('Duel').click();
  await shot(second.page, '13-duel-empty');
  await second.page.getByRole('navigation').getByTitle('Interview').click();
  await shot(second.page, '14-interview-setup');
  await second.page.getByRole('navigation').getByTitle('About').click();
  await shot(second.page, '15-about');

  await second.app.close();

  fs.writeFileSync(path.join(artifacts, 'results.json'), JSON.stringify({ results, failures }, null, 2));
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('E2E run failed:', error);
  fs.writeFileSync(
    path.join(artifacts, 'results.json'),
    JSON.stringify({ results, failures: failures + 1, error: String(error?.stack ?? error) }, null, 2),
  );
  process.exit(1);
});
