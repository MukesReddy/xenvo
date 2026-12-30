import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerIpc, type IpcContext } from '../src/main/ipc';
import { Services } from '../src/main/services';
import { Logger } from '../src/main/logger';
import { HotkeyManager } from '../src/main/hotkeys';
import { IPC } from '../src/shared/ipc';
import { PRIVACY_VERSION, TERMS_VERSION } from '../src/shared/legal';
import { cleanup, jsonResponse, openAiFrames, plainCipher, sseResponse, tempDir } from './helpers';
import type { AppPaths } from '../src/main/paths';
import type { AppInfo } from '../src/shared/types';

/**
 * These tests drive the real IPC handlers through a stubbed `ipcMain`, so the
 * wiring between the bridge and the services is exercised rather than mocked:
 * argument validation, the consent gate, event fan-out to the window and the
 * shape of what the renderer receives.
 */

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const handlers = new Map<string, Handler>();
const sent: { channel: string; payload: unknown }[] = [];

const fakeWebContents = {
  id: 1,
  isDestroyed: () => false,
  send: (channel: string, payload: unknown) => sent.push({ channel, payload }),
};

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: fakeWebContents }],
    fromWebContents: () => ({
      minimize: vi.fn(),
      maximize: vi.fn(),
      unmaximize: vi.fn(),
      isMaximized: () => false,
      close: vi.fn(),
    }),
  },
  shell: { openExternal: vi.fn(async () => undefined), openPath: vi.fn(async () => '') },
  app: { getPath: () => '/tmp/mukesh-ipc', getVersion: () => '1.0.0' },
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

interface Harness {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  services: Services;
  paths: AppPaths;
  quit: ReturnType<typeof vi.fn>;
  wiped: string[];
}

function setup(options: { fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> } = {}): Harness {
  const root = tempDir('ipc');
  directories.push(root);
  const paths = buildPaths(root);
  const logger = new Logger({ directory: path.join(root, 'logs') });
  const services = new Services({
    paths,
    logger,
    cipher: plainCipher(),
    openExternal: async () => undefined,
    fetchImpl: (options.fetchImpl ?? (async () => jsonResponse({}))) as unknown as typeof fetch,
    platform: 'win32',
    env: {},
    commandExists: () => true,
    driverOverride: {
      available: true,
      backend: 'test-driver',
      detail: 'test driver',
      driver: {
        backend: 'test-driver',
        detail: 'test',
        typeChar: async () => undefined,
        pressBackspace: async () => undefined,
        dispose: () => undefined,
      },
    },
    probeOverride: { backend: 'test', read: async () => ({ processName: 'notepad.exe', title: 'Untitled' }), dispose: () => undefined },
    onAutotypeEvent: (event) => sent.push({ channel: IPC.autotypeEvent, payload: event }),
    countdownSeconds: 0,
  });

  const info: AppInfo = {
    name: 'Mukesh',
    version: '1.0.0',
    platform: 'win32',
    electron: '33.4.11',
    chrome: '130',
    node: '20',
    isPackaged: false,
    userDataPath: root,
    logPath: logger.filePath,
    encryption: { osBacked: false, backend: 'test-plain' },
    autotype: { available: true, backend: 'test-driver', detail: 'test driver' },
  };

  const quit = vi.fn();
  const wiped: string[] = [];
  const hotkeys = new HotkeyManager({
    globalShortcut: {
      register: () => true,
      unregister: () => undefined,
      unregisterAll: () => undefined,
      isRegistered: () => true,
    },
    onAction: () => undefined,
  });

  const context: IpcContext = {
    services,
    hotkeys,
    appInfo: () => info,
    quit,
    openLogsFolder: async () => undefined,
    writeDiagnostics: async () => {
      const file = path.join(root, 'diagnostics.json');
      fs.writeFileSync(file, JSON.stringify({ runtime: { hotkeysRegistered: ['x'] } }));
      return file;
    },
    onDataWiped: (scope) => wiped.push(scope),
  };
  registerIpc(context);

  return {
    services,
    paths,
    quit,
    wiped,
    invoke: async (channel, ...args) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`No handler registered for ${channel}`);
      return handler({ sender: fakeWebContents }, ...args);
    },
  };
}

beforeEach(() => {
  handlers.clear();
  sent.length = 0;
});

afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

describe('IPC surface', () => {
  it('registers a handler for every request channel', () => {
    setup();
    const requestChannels = Object.values(IPC).filter(
      (channel) => !['oauth:event', 'chat:event', 'autotype:event', 'app:navigate', 'app:data-wiped'].includes(channel),
    );
    const missing = requestChannels.filter((channel) => !handlers.has(channel));
    expect(missing).toEqual([]);
  });

  it('returns public settings that contain no credential material', async () => {
    const { invoke, services } = setup();
    services.settings.update({
      consent: {
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: Date.now(),
        acknowledgedAutotype: true,
      },
    });
    await invoke(IPC.providersAdd, { kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-realistic-key-1234567890' });
    const settings = (await invoke(IPC.settingsGet)) as { providers: { hasApiKey: boolean; keyHint?: string }[] };
    expect(settings.providers[0]?.hasApiKey).toBe(true);
    expect(JSON.stringify(settings)).not.toContain('sk-realistic-key-1234567890');
  });

  it('blocks provider creation before consent and allows it afterwards', async () => {
    const { invoke } = setup();
    const before = (await invoke(IPC.providersAdd, { kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaaaaaa' })) as {
      ok: boolean;
      error?: { code: string };
    };
    expect(before.ok).toBe(false);
    expect(before.error?.code).toBe('consent_required');

    await invoke(IPC.consentAccept, {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    });
    const after = (await invoke(IPC.providersAdd, { kind: 'openai', authMethod: 'apiKey', apiKey: 'sk-aaaaaaaaaaaaaaaa' })) as {
      ok: boolean;
      value?: { id: string; keyHint?: string };
    };
    expect(after.ok).toBe(true);
    expect(after.value?.keyHint).toBe('sk-…aaaa');
  });

  it('rejects a malformed consent payload', async () => {
    const { invoke } = setup();
    const result = (await invoke(IPC.consentAccept, { termsVersion: 'old', privacyVersion: PRIVACY_VERSION })) as {
      ok: boolean;
    };
    expect(result.ok).toBe(false);
  });

  it('streams chat deltas to the renderer and reports completion', async () => {
    const { invoke, services } = setup({
      fetchImpl: async () => sseResponse(openAiFrames(['Hel', 'lo'])),
    });
    await invoke(IPC.consentAccept, {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    });
    const created = (await invoke(IPC.providersAdd, {
      kind: 'openai',
      authMethod: 'apiKey',
      apiKey: 'sk-aaaaaaaaaaaaaaaa',
    })) as { ok: boolean; value: { id: string } };
    const providerId = created.value.id;

    const start = (await invoke(IPC.chatSend, {
      requestId: 'req-1',
      providerId,
      messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: Date.now() }],
    })) as { ok: boolean };
    expect(start.ok).toBe(true);

    await vi.waitFor(() => {
      expect(sent.some((event) => event.channel === IPC.chatEvent && (event.payload as { type: string }).type === 'done')).toBe(
        true,
      );
    });
    const deltas = sent
      .filter((event) => event.channel === IPC.chatEvent)
      .map((event) => event.payload as { type: string; text?: string });
    expect(deltas[0]?.type).toBe('delta');
    expect(deltas.filter((delta) => delta.type === 'delta').map((delta) => delta.text)).toEqual(['Hel', 'lo']);
    expect(deltas.at(-1)?.text).toBe('Hello');
    expect(services.statusFor(providerId).state).toBe('ok');
  });

  it('reports a provider error to the requesting window', async () => {
    const { invoke } = setup({ fetchImpl: async () => jsonResponse({ error: { message: 'bad key' } }, 401) });
    await invoke(IPC.consentAccept, {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    });
    const created = (await invoke(IPC.providersAdd, {
      kind: 'openai',
      authMethod: 'apiKey',
      apiKey: 'sk-aaaaaaaaaaaaaaaa',
    })) as { value: { id: string } };
    await invoke(IPC.chatSend, {
      requestId: 'req-2',
      providerId: created.value.id,
      messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: Date.now() }],
    });
    await vi.waitFor(() => {
      const error = sent.find(
        (event) => event.channel === IPC.chatEvent && (event.payload as { type: string }).type === 'error',
      );
      expect(error).toBeTruthy();
      expect((error?.payload as { error: { code: string } }).error.code).toBe('auth');
    });
  });

  it('rejects malformed chat requests and unknown abort ids', async () => {
    const { invoke } = setup();
    await invoke(IPC.consentAccept, {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    });
    const malformed = (await invoke(IPC.chatSend, { requestId: 42 })) as { ok: boolean; error?: { code: string } };
    expect(malformed.ok).toBe(false);
    expect(malformed.error?.code).toBe('bad_request');
    // Aborting an unknown request is a harmless no-op rather than an error.
    const abort = (await invoke(IPC.chatAbort, 'missing-request')) as { ok: boolean };
    expect(abort.ok).toBe(true);
  });

  it('persists conversations through the handlers', async () => {
    const { invoke } = setup();
    const conversation = {
      id: 'c1',
      title: 'Hello',
      providerId: null,
      messages: [{ id: 'm1', role: 'user', content: 'hi', createdAt: 1 }],
      createdAt: 1,
      updatedAt: 1,
    };
    const saved = (await invoke(IPC.conversationsSave, conversation)) as { ok: boolean };
    expect(saved.ok).toBe(true);
    const list = (await invoke(IPC.conversationsList)) as { id: string }[];
    expect(list.map((entry) => entry.id)).toEqual(['c1']);
    await invoke(IPC.conversationsDelete, 'c1');
    expect(await invoke(IPC.conversationsList)).toEqual([]);
  });

  it('drives autotype through the handlers and reports events', async () => {
    const { invoke } = setup();
    await invoke(IPC.consentAccept, {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    });
    const armed = (await invoke(IPC.autotypeArm, 'Hello autotype')) as { ok: boolean; value: { total: number } };
    expect(armed.ok).toBe(true);
    expect(armed.value.total).toBe('Hello autotype'.length);
    const started = (await invoke(IPC.autotypeStart)) as { ok: boolean };
    expect(started.ok).toBe(true);
    await vi.waitFor(() => {
      expect(sent.some((event) => event.channel === IPC.autotypeEvent && (event.payload as { type: string }).type === 'done')).toBe(
        true,
      );
    }, { timeout: 5000 });
    const events = sent
      .filter((event) => event.channel === IPC.autotypeEvent)
      .map((event) => event.payload as { type: string });
    // Status transitions arrive first, then exactly one terminal 'done'.
    expect(events.filter((event) => event.type === 'status').length).toBeGreaterThan(1);
    expect(events.filter((event) => event.type === 'done')).toHaveLength(1);
    expect(events[0]?.type).toBe('status');
  });

  it('refuses autotype before the safety rules are acknowledged', async () => {
    const { invoke, services } = setup();
    services.settings.update({
      consent: {
        termsVersion: TERMS_VERSION,
        privacyVersion: PRIVACY_VERSION,
        acceptedAt: Date.now(),
        acknowledgedAutotype: false,
      },
    });
    const result = (await invoke(IPC.autotypeArm, 'hello')) as { ok: boolean; error?: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('consent_required');
  });

  it('validates the wipe scope and notifies the renderer', async () => {
    const { invoke, wiped } = setup();
    const bad = (await invoke(IPC.appWipeData, 'everything')) as { ok: boolean };
    expect(bad.ok).toBe(false);
    const good = (await invoke(IPC.appWipeData, 'credentials')) as { ok: boolean };
    expect(good.ok).toBe(true);
    expect(wiped).toEqual(['credentials']);
  });

  it('opens only https links externally', async () => {
    const { invoke } = setup();
    expect(((await invoke(IPC.appOpenExternal, 'file:///etc/passwd')) as { ok: boolean }).ok).toBe(false);
    expect(((await invoke(IPC.appOpenExternal, 'http://example.com')) as { ok: boolean }).ok).toBe(false);
    expect(((await invoke(IPC.appOpenExternal, 'https://example.com')) as { ok: boolean }).ok).toBe(true);
  });

  it('writes diagnostics and returns the path', async () => {
    const { invoke } = setup();
    const result = (await invoke(IPC.appDiagnostics)) as { ok: boolean; value: string };
    expect(result.ok).toBe(true);
    expect(fs.existsSync(result.value)).toBe(true);
  });

  it('ignores unknown settings keys instead of writing them', async () => {
    const { invoke, services } = setup();
    await invoke(IPC.settingsUpdate, { theme: 'light', arbitrary: 'value' });
    expect(services.settings.get().theme).toBe('light');
    expect(Object.keys(services.settings.get())).not.toContain('arbitrary');
  });
});
