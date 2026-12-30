import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Services } from '../src/main/services';
import { Logger } from '../src/main/logger';
import { CREDENTIAL_KEYS } from '../src/main/secureStore';
import { TERMS_VERSION, PRIVACY_VERSION } from '../src/shared/legal';
import { cleanup, jsonResponse, plainCipher, tempDir } from './helpers';
import type { AppPaths } from '../src/main/paths';
import type { AppInfo } from '../src/shared/types';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/mukesh-test-userdata', getVersion: () => '1.0.0' },
}));

const directories: string[] = [];

function buildPaths(root: string): AppPaths {
  return {
    root,
    settings: path.join(root, 'settings.json'),
    credentials: path.join(root, 'credentials.enc.json'),
    conversations: path.join(root, 'conversations'),
    interviews: path.join(root, 'interviews'),
    logs: path.join(root, 'logs'),
    passwordKey: path.join(root, 'storage.key'),
  };
}

function makeServices(options: {
  consent?: boolean;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
} = {}): { services: Services; paths: AppPaths; root: string } {
  const root = tempDir('services');
  directories.push(root);
  const paths = buildPaths(root);
  const logger = new Logger({ directory: path.join(root, 'logs') });
  const services = new Services({
    paths,
    logger,
    cipher: plainCipher(),
    openExternal: async () => undefined,
    fetchImpl: (options.fetchImpl ?? (async () => jsonResponse({}))) as unknown as typeof fetch,
    platform: 'linux',
    env: {},
    commandExists: () => false,
    driverOverride: { available: false, backend: 'none', detail: 'disabled in tests', driver: null },
    probeOverride: { backend: 'none', read: async () => null, dispose: () => undefined },
    countdownSeconds: 0,
  });
  if (options.consent !== false) {
    services.settings.update({
      consent: {
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: Date.now(),
        acknowledgedAutotype: true,
      },
      onboardingComplete: true,
    });
  }
  return { services, paths, root };
}

afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

describe('provider management', () => {
  it('adds an API-key provider, encrypts the key and never exposes it', () => {
    const { services, paths } = makeServices();
    const created = services.addProvider({
      kind: 'openai',
      authMethod: 'apiKey',
      apiKey: 'sk-secret-abcdefghijklmnop',
      model: 'gpt-4o-mini',
    });

    expect(created.hasApiKey).toBe(true);
    expect(created.keyHint).toBe('sk-…mnop');
    expect(created.model).toBe('gpt-4o-mini');
    expect(JSON.stringify(created)).not.toContain('sk-secret-abcdefghijklmnop');
    expect(JSON.stringify(services.publicSettings())).not.toContain('sk-secret-abcdefghijklmnop');

    const raw = fs.readFileSync(paths.credentials, 'utf8');
    expect(raw).not.toContain('sk-secret-abcdefghijklmnop');
    expect(services.credentials.get(CREDENTIAL_KEYS.apiKey(created.id))).toBe('sk-secret-abcdefghijklmnop');
  });

  it('requires a base URL for custom endpoints', () => {
    const { services } = makeServices();
    expect(() => services.addProvider({ kind: 'custom', authMethod: 'apiKey' })).toThrow(/base URL/i);
  });

  it('only accepts https, or http on localhost', () => {
    const { services } = makeServices();
    expect(() =>
      services.addProvider({ kind: 'custom', authMethod: 'apiKey', baseUrl: 'http://evil.example.com/v1' }),
    ).toThrow(/https/);
    expect(() =>
      services.addProvider({ kind: 'custom', authMethod: 'apiKey', baseUrl: 'https://gateway.example.com/v1' }),
    ).not.toThrow();
    expect(() =>
      services.addProvider({ kind: 'custom', authMethod: 'apiKey', baseUrl: 'http://127.0.0.1:8080/v1' }),
    ).not.toThrow();
  });

  it('validates OAuth configuration before saving a provider', () => {
    const { services } = makeServices();
    expect(() => services.addProvider({ kind: 'google', authMethod: 'oauth' })).toThrow();
    expect(() =>
      services.addProvider({
        kind: 'google',
        authMethod: 'oauth',
        oauth: {
          authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
          tokenUrl: 'https://oauth2.googleapis.com/token',
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
          clientId: '',
        },
      }),
    ).toThrow(/client ID/i);

    const created = services.addProvider({
      kind: 'google',
      authMethod: 'oauth',
      oauth: {
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        clientId: 'client-abc',
        clientSecret: 'secret-value',
      },
    });
    expect(created.oauthConnected).toBe(false);
    expect(created.oauth?.clientId).toBe('client-abc');
    expect(created.oauth?.hasClientSecret).toBe(true);
    expect(JSON.stringify(created)).not.toContain('secret-value');
  });

  it('updates provider settings and clamps numeric values', () => {
    const { services } = makeServices();
    const created = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    const updated = services.updateProvider({
      id: created.id,
      patch: { temperature: 99, maxTokens: 999_999, label: 'My GPT', systemPrompt: 'Be nice' },
    });
    expect(updated.temperature).toBe(2);
    expect(updated.maxTokens).toBe(200000);
    expect(updated.label).toBe('My GPT');
    expect(updated.systemPrompt).toBe('Be nice');
  });

  it('replaces and clears API keys with validation', () => {
    const { services } = makeServices();
    const created = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    expect(() => services.setApiKey(created.id, 'short')).toThrow(/too short/);
    const replaced = services.setApiKey(created.id, 'sk-bbbbbbbbbbbbbbbb');
    expect(replaced.keyHint).toBe('sk-…bbbb');
    const cleared = services.clearApiKey(created.id);
    expect(cleared.hasApiKey).toBe(false);
    expect(cleared.status.state).toBe('unconfigured');
  });

  it('removes a provider together with its credentials and default pointer', () => {
    const { services } = makeServices();
    const first = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    const second = services.addProvider({ kind: 'deepseek', authMethod: 'apiKey', apiKey: 'sk-bbbbbbbbbbbb' });
    expect(services.settings.get().defaultProviderId).toBe(first.id);
    const remaining = services.removeProvider(first.id);
    expect(remaining.map((entry) => entry.id)).toEqual([second.id]);
    expect(services.credentials.get(CREDENTIAL_KEYS.apiKey(first.id))).toBeNull();
    expect(services.settings.get().defaultProviderId).toBe(second.id);
  });

  it('records connection status after a successful test and loads models', async () => {
    const { services } = makeServices({
      fetchImpl: async () => jsonResponse({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }, { id: 'o4-mini' }] }),
    });
    const created = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    const tested = await services.testProvider(created.id);
    expect(tested.status.state).toBe('ok');
    expect(tested.models).toEqual(expect.arrayContaining(['gpt-4o', 'o4-mini']));
  });

  it('records an error status when the provider rejects the key', async () => {
    const { services } = makeServices({
      fetchImpl: async () => jsonResponse({ error: { message: 'bad key' } }, 401),
    });
    const created = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    await expect(services.testProvider(created.id)).rejects.toMatchObject({ code: 'auth' });
    expect(services.statusFor(created.id).state).toBe('error');
    expect(services.statusFor(created.id).message).toBe('bad key');
  });
});

describe('consent gate', () => {
  it('is closed until the current versions are accepted', () => {
    const { services } = makeServices({ consent: false });
    expect(services.consentIsCurrent()).toBe(false);
    expect(() => services.requireConsent()).toThrow(/Accept the current terms/);
  });

  it('re-opens when the accepted version is stale', () => {
    const { services } = makeServices();
    const consent = services.settings.get().consent;
    services.settings.update({ consent: { ...consent!, termsVersion: '2020-01-0' } });
    expect(services.consentIsCurrent()).toBe(false);
  });

  it('is closed when autotype rules were not acknowledged', () => {
    const { services } = makeServices();
    services.settings.update({
      consent: {
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: Date.now(),
        acknowledgedAutotype: false,
      },
    });
    expect(services.consentIsCurrent()).toBe(false);
  });

  it('blocks autotype arming when the rules are not acknowledged', () => {
    const { services } = makeServices({ consent: false });
    expect(() => services.autotype.arm('hello')).toThrow(/Accept the terms/);
  });
});

describe('data controls', () => {
  it('wipes credentials but keeps providers configured', () => {
    const { services } = makeServices();
    const created = services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    services.wipe('credentials');
    expect(services.credentials.keys()).toEqual([]);
    expect(services.settings.get().providers.map((entry) => entry.id)).toEqual([created.id]);
    expect(services.listProviders()[0]?.hasApiKey).toBe(false);
  });

  it('wipes conversations and interview storage', () => {
    const { services, paths } = makeServices();
    services.conversations.save({
      id: 'c1',
      title: 't',
      providerId: null,
      messages: [],
      createdAt: 1,
      updatedAt: 1,
    });
    fs.mkdirSync(paths.interviews, { recursive: true });
    services.wipe('conversations');
    expect(services.conversations.list()).toEqual([]);
    expect(fs.existsSync(paths.interviews)).toBe(false);
  });

  it('reset removes providers, consent and onboarding state', () => {
    const { services } = makeServices();
    services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaa' });
    services.wipe('all');
    expect(services.settings.get().providers).toEqual([]);
    expect(services.settings.get().consent).toBeNull();
    expect(services.consentIsCurrent()).toBe(false);
  });
});

describe('app info and diagnostics', () => {
  it('describes encryption without leaking secrets', () => {
    const { services } = makeServices();
    services.addProvider({ kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-supersecretvalue' });
    const diagnostics = services.credentials.toDiagnosticsJSON();
    expect(diagnostics).not.toContain('sk-supersecretvalue');
    const info: AppInfo = {
      name: 'Mukesh',
      version: '1.0.0',
      platform: 'linux',
      electron: '33',
      chrome: '130',
      node: '20',
      isPackaged: false,
      userDataPath: services.paths.root,
      logPath: services.paths.logs,
      encryption: services.credentials.encryption,
      autotype: { available: false, backend: 'none', detail: 'disabled' },
    };
    expect(info.encryption.backend).toBe('test-plain');
  });
});
