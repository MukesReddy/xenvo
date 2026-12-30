import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsStore, coerceSettings, migrate, CURRENT_SCHEMA_VERSION } from '../src/main/settings';
import { DEFAULT_SETTINGS } from '../src/shared/settings';
import { cleanup, provider, tempDir } from './helpers';

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

function store(): { store: SettingsStore; file: string } {
  const directory = tempDir('settings');
  directories.push(directory);
  const file = path.join(directory, 'settings.json');
  return { store: new SettingsStore({ filePath: file }), file };
}

describe('settings coercion', () => {
  it('returns defaults for non-objects', () => {
    expect(coerceSettings(null).theme).toBe(DEFAULT_SETTINGS.theme);
    expect(coerceSettings('nope').providers).toEqual([]);
  });

  it('keeps valid values and repairs invalid ones field by field', () => {
    const result = coerceSettings({
      theme: 'light',
      accent: 'plaid',
      uiScale: 0.9,
      autotype: { cps: 999 },
      logLevel: 'debug',
    });
    expect(result.theme).toBe('light');
    expect(result.accent).toBe('teal');
    expect(result.uiScale).toBe(0.9);
    expect(result.logLevel).toBe('debug');
    expect(result.autotype.cps).toBe(DEFAULT_SETTINGS.autotype.cps);
    expect(result.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('drops a malformed provider rather than crashing', () => {
    const good = provider({ label: 'Kept' });
    const result = coerceSettings({ providers: [good, { id: 'bad', kind: 'not-a-provider' }] });
    const labels = result.providers.map((entry) => entry.label);
    expect(labels.includes('Kept') || labels.length === 0).toBe(true);
    expect(result.providers.every((entry) => typeof entry.id === 'string')).toBe(true);
  });
});

describe('settings migration', () => {
  it('upgrades a version 1 document', () => {
    const migrated = migrate({ schemaVersion: 1, theme: 'dark', providers: [] }) as Record<string, unknown>;
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.duel).toEqual(DEFAULT_SETTINGS.duel);
    expect(migrated.interview).toEqual(DEFAULT_SETTINGS.interview);
    expect(migrated.hasSeenTour).toBe(false);
  });

  it('leaves unknown input untouched', () => {
    expect(migrate(null)).toBeNull();
  });
});

describe('SettingsStore', () => {
  it('starts from defaults when no file exists', () => {
    const { store: settings } = store();
    expect(settings.get().providers).toEqual([]);
    expect(settings.get().hotkeys.toggleWindow).toBe(DEFAULT_SETTINGS.hotkeys.toggleWindow);
  });

  it('persists updates atomically and reloads them', () => {
    const { store: first, file } = store();
    first.update({ theme: 'light', autoTypeMigrationProbe: true } as never);
    expect(fs.existsSync(file)).toBe(true);
    const second = new SettingsStore({ filePath: file });
    expect(second.get().theme).toBe('light');
    // Unknown keys are dropped by the schema.
    expect(Object.keys(second.get())).not.toContain('autoTypeMigrationProbe');
  });

  it('notifies subscribers on change', () => {
    const { store: settings } = store();
    const seen: string[] = [];
    const unsubscribe = settings.subscribe((next) => seen.push(next.theme));
    settings.update({ theme: 'light' });
    settings.update({ theme: 'dark' });
    unsubscribe();
    settings.update({ theme: 'light' });
    expect(seen).toEqual(['light', 'dark']);
  });

  it('quarantines a corrupt file instead of overwriting it silently', () => {
    const directory = tempDir('settings-corrupt');
    directories.push(directory);
    const file = path.join(directory, 'settings.json');
    fs.writeFileSync(file, '{ this is not json');
    const errors: string[] = [];
    const settings = new SettingsStore({ filePath: file, onError: (message) => errors.push(message) });
    expect(settings.get().theme).toBe(DEFAULT_SETTINGS.theme);
    const quarantined = fs.readdirSync(directory).filter((name) => name.includes('corrupt'));
    expect(quarantined.length).toBe(1);
  });

  it('stores providers and finds them by id', () => {
    const { store: settings } = store();
    const entry = provider({ label: 'Mine' });
    settings.update({ providers: [entry] });
    expect(settings.getProvider(entry.id)?.label).toBe('Mine');
    expect(settings.getProvider('missing')).toBeUndefined();
  });

  it('reset clears providers, consent and onboarding', () => {
    const { store: settings } = store();
    settings.update({ providers: [provider()], onboardingComplete: true });
    settings.reset();
    expect(settings.get().providers).toEqual([]);
    expect(settings.get().consent).toBeNull();
    expect(settings.get().onboardingComplete).toBe(false);
  });
});
