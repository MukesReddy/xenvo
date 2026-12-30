import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DEFAULT_SETTINGS } from '../shared/settings';
import type { ProviderRecord, Settings } from '../shared/types';

export const CURRENT_SCHEMA_VERSION = 2;

const providerSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['openai', 'anthropic', 'google', 'openrouter', 'deepseek', 'custom']),
  label: z.string().min(1).max(60),
  authMethod: z.enum(['apiKey', 'oauth']),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1),
  models: z.array(z.string()).max(200),
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(1).max(200_000),
  systemPrompt: z.string().max(20_000),
  oauth: z
    .object({
      authorizeUrl: z.union([z.string().url(), z.literal('')]),
      tokenUrl: z.union([z.string().url(), z.literal('')]),
      scopes: z.array(z.string()),
      clientId: z.string(),
      hasClientSecret: z.boolean().optional(),
      extraAuthParams: z.record(z.string()).optional(),
    })
    .optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const hotkeysSchema = z.object({
  toggleWindow: z.string(),
  newChat: z.string(),
  autotypePause: z.string(),
  autotypeStop: z.string(),
});

const settingsSchema = z.object({
  schemaVersion: z.number().int(),
  theme: z.enum(['dark', 'light']),
  accent: z.enum(['teal', 'violet', 'amber']),
  uiScale: z.number().min(0.8).max(1.4),
  minimizeToTray: z.boolean(),
  closeToTray: z.boolean(),
  launchMinimized: z.boolean(),
  logLevel: z.enum(['info', 'debug']),
  defaultProviderId: z.string().nullable(),
  hotkeys: hotkeysSchema,
  autotype: z.object({
    cps: z.number().min(1).max(40),
    jitterPct: z.number().min(0).max(100),
    startDelayMs: z.number().int().min(0).max(30_000),
    linePauseMs: z.number().int().min(0).max(5_000),
    typoRate: z.number().min(0).max(10),
  }),
  duel: z.object({
    rounds: z.number().int().min(1).max(4),
    judgeProviderId: z.string().nullable(),
  }),
  interview: z.object({
    category: z.enum(['technical', 'behavioral', 'system-design', 'coding', 'hr']),
    difficulty: z.enum(['junior', 'mid', 'senior']),
    questionsPerSession: z.number().int().min(3).max(10),
  }),
  consent: z
    .object({
      termsVersion: z.string(),
      privacyVersion: z.string(),
      acceptedAt: z.number(),
      acknowledgedAutotype: z.boolean(),
    })
    .nullable(),
  onboardingComplete: z.boolean(),
  providers: z.array(providerSchema),
  hasSeenTour: z.boolean(),
});

/** Field-by-field fallback so one corrupt value never wipes the whole file. */
export function coerceSettings(raw: unknown): Settings {
  const defaults: Settings = { ...DEFAULT_SETTINGS, providers: [] };
  if (!raw || typeof raw !== 'object') return defaults;
  const parsed = settingsSchema.safeParse({ ...defaults, ...(raw as object) });
  if (parsed.success) {
    return { ...parsed.data, schemaVersion: CURRENT_SCHEMA_VERSION } as Settings;
  }
  const partial = raw as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...defaults };
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    if (!(key in partial)) continue;
    const value = partial[key];
    const single = settingsSchema.partial().safeParse({ [key]: value });
    if (single.success && single.data[key as never] !== undefined) {
      merged[key] = single.data[key as never];
    }
  }
  const retry = settingsSchema.safeParse({ ...defaults, ...merged });
  const base = retry.success ? (retry.data as Settings) : defaults;
  return { ...base, schemaVersion: CURRENT_SCHEMA_VERSION };
}

/** Migrates older files forward. Version 1 → 2 added the Duel/Interview blocks. */
export function migrate(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const document = { ...(raw as Record<string, unknown>) };
  const version = typeof document.schemaVersion === 'number' ? document.schemaVersion : 1;
  if (version < 2) {
    document.duel = { ...DEFAULT_SETTINGS.duel, ...(document.duel as object | undefined) };
    document.interview = { ...DEFAULT_SETTINGS.interview, ...(document.interview as object | undefined) };
    document.providers = document.providers ?? [];
    document.hasSeenTour = document.hasSeenTour ?? false;
    document.schemaVersion = 2;
  }
  return document;
}

export interface SettingsStoreOptions {
  filePath: string;
  onError?: (message: string) => void;
}

/**
 * JSON-backed settings with atomic writes. A malformed file is quarantined
 * rather than silently overwritten, so support can inspect what went wrong.
 */
export class SettingsStore {
  private readonly filePath: string;
  private readonly onError?: (message: string) => void;
  private data: Settings;
  private listeners = new Set<(settings: Settings) => void>();

  constructor(options: SettingsStoreOptions) {
    this.filePath = options.filePath;
    this.onError = options.onError;
    this.data = this.load();
  }

  private load(): Settings {
    let raw: unknown;
    const contents = (() => {
      try {
        return fs.readFileSync(this.filePath, 'utf8');
      } catch {
        return null;
      }
    })();
    if (contents === null) return { ...DEFAULT_SETTINGS, providers: [] };
    try {
      raw = JSON.parse(contents);
    } catch (error) {
      // Keep the unreadable file for support instead of silently overwriting it.
      this.quarantine();
      this.onError?.(`Settings file could not be parsed: ${(error as Error).message}`);
      return { ...DEFAULT_SETTINGS, providers: [] };
    }
    try {
      const migrated = migrate(raw);
      const coerced = coerceSettings(migrated);
      return coerced;
    } catch (error) {
      this.quarantine();
      this.onError?.(`Settings file could not be read: ${(error as Error).message}`);
      return { ...DEFAULT_SETTINGS, providers: [] };
    }
  }

  private quarantine(): void {
    try {
      fs.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
    } catch {
      /* ignore */
    }
  }

  get(): Settings {
    return { ...this.data, providers: [...this.data.providers] };
  }

  getProvider(id: string): ProviderRecord | undefined {
    return this.data.providers.find((provider) => provider.id === id);
  }

  subscribe(listener: (settings: Settings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Shallow-per-block merge; nested blocks are replaced atomically. */
  update(patch: Partial<Settings>): Settings {
    const next = coerceSettings({ ...this.data, ...patch, schemaVersion: CURRENT_SCHEMA_VERSION });
    this.data = next;
    this.persist();
    for (const listener of this.listeners) listener(this.get());
    return this.get();
  }

  replace(next: Settings): Settings {
    this.data = coerceSettings(next);
    this.persist();
    for (const listener of this.listeners) listener(this.get());
    return this.get();
  }

  reset(): Settings {
    this.data = { ...DEFAULT_SETTINGS, providers: [], consent: null, onboardingComplete: false };
    this.persist();
    for (const listener of this.listeners) listener(this.get());
    return this.get();
  }

  private persist(): void {
    const directory = path.dirname(this.filePath);
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2), { mode: 0o600 });
      fs.renameSync(temporary, this.filePath);
    } catch (error) {
      this.onError?.(`Failed to save settings: ${(error as Error).message}`);
    }
  }
}
