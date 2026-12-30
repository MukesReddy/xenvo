// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/renderer/App';
import { AppProvider } from '../src/renderer/state/store';
import { PRIVACY_VERSION, TERMS_VERSION } from '../src/shared/legal';
import type { MukeshBridge } from '../src/shared/ipc';
import type {
  AppInfo,
  AutotypeStatus,
  ChatEvent,
  ProviderCatalogueEntry,
  PublicProvider,
  PublicSettings,
} from '../src/shared/types';
import { PROVIDER_CATALOGUE } from '../src/shared/providers';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

function publicProvider(overrides: Partial<PublicProvider> = {}): PublicProvider {
  return {
    id: 'prov-1',
    kind: 'openai',
    label: 'OpenAI',
    authMethod: 'apiKey',
    model: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4o-mini'],
    temperature: 0.7,
    maxTokens: 1024,
    systemPrompt: '',
    hasApiKey: true,
    keyHint: 'sk-…abcd',
    oauthConnected: false,
    status: { state: 'ok', message: 'Connected. 2 models available.' },
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function publicSettings(overrides: Partial<PublicSettings> = {}): PublicSettings {
  return {
    ...DEFAULT_SETTINGS,
    providers: [],
    consent: {
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION,
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    },
    onboardingComplete: true,
    ...overrides,
  } as PublicSettings;
}

const appInfo: AppInfo = {
  name: 'Mukesh',
  version: '1.0.0',
  platform: 'linux',
  electron: '33.0.0',
  chrome: '130.0.0',
  node: '20.0.0',
  isPackaged: false,
  userDataPath: '/tmp/mukesh',
  logPath: '/tmp/mukesh/logs/mukesh.log',
  encryption: { osBacked: true, backend: 'test-backend' },
  autotype: { available: true, backend: 'test-driver', detail: 'test backend ready' },
};

interface MockOptions {
  settings?: PublicSettings;
  info?: AppInfo;
  autotypeStatus?: AutotypeStatus;
  chatStream?: string[];
}

function installBridge(options: MockOptions = {}) {
  let settings = options.settings ?? publicSettings();
  const chatListeners: ((event: ChatEvent) => void)[] = [];
  const autotypeListeners: ((event: unknown) => void)[] = [];
  const navigators: ((payload: { view: string; newChat?: boolean }) => void)[] = [];
  const savedConversations: unknown[] = [];

  const bridge = {
    app: {
      info: async () => options.info ?? appInfo,
      openExternal: async () => ({ ok: true, value: true }),
      showLogs: async () => ({ ok: true, value: true }),
      windowAction: async () => undefined,
      quit: async () => undefined,
      diagnostics: async () => ({ ok: true, value: '/tmp/diagnostics.json' }),
      wipeData: async () => ({ ok: true, value: true }),
      onNavigate: (handler: (payload: { view: string; newChat?: boolean }) => void) => {
        navigators.push(handler);
        return () => undefined;
      },
      onDataWiped: () => () => undefined,
    },
    settings: {
      get: async () => settings,
      update: async (patch: Partial<typeof settings>) => {
        settings = { ...settings, ...patch } as PublicSettings;
        return settings;
      },
      reset: async () => settings,
      acceptConsent: async (consent: { acceptedAt: number }) => {
        settings = { ...settings, consent: consent as PublicSettings['consent'], onboardingComplete: true };
        return { ok: true as const, value: settings };
      },
      setHotkeys: async (hotkeys: unknown) => ({
        ok: true as const,
        value: { hotkeys, conflicts: [] },
      }),
    },
    providers: {
      list: async () => settings.providers,
      catalogue: async () => PROVIDER_CATALOGUE as ProviderCatalogueEntry[],
      add: async (args: { label?: string }) => ({
        ok: true as const,
        value: publicProvider({ id: 'prov-new', label: args.label ?? 'New provider' }),
      }),
      update: async () => ({ ok: true as const, value: publicProvider() }),
      remove: async () => ({ ok: true as const, value: [] }),
      setApiKey: async () => ({ ok: true as const, value: publicProvider() }),
      clearApiKey: async () => ({ ok: true as const, value: publicProvider({ hasApiKey: false }) }),
      test: async () => ({ ok: true as const, value: publicProvider() }),
      refreshModels: async () => ({ ok: true as const, value: ['gpt-4o'] }),
    },
    oauth: {
      start: async (id: string) => ({ ok: true as const, value: { providerId: id, status: 'pending' as const } }),
      cancel: async (id: string) => ({ ok: true as const, value: { providerId: id, status: 'cancelled' as const } }),
      status: async (id: string) => ({ providerId: id, status: 'idle' as const }),
      disconnect: async () => ({ ok: true as const, value: publicProvider() }),
      onEvent: () => () => undefined,
    },
    chat: {
      send: async (args: { requestId: string }) => {
        const parts = options.chatStream ?? ['Hello', ' from', ' the model'];
        setTimeout(() => {
          for (const part of parts) chatListeners.forEach((listener) => listener({ requestId: args.requestId, type: 'delta', text: part }));
          chatListeners.forEach((listener) =>
            listener({
              requestId: args.requestId,
              type: 'done',
              text: parts.join(''),
              model: 'gpt-4o',
              elapsedMs: 1200,
              usage: { totalTokens: 42 },
            }),
          );
        }, 0);
        return { ok: true as const, value: { requestId: args.requestId } };
      },
      abort: async () => ({ ok: true as const, value: true }),
      onEvent: (handler: (event: ChatEvent) => void) => {
        chatListeners.push(handler);
        return () => undefined;
      },
    },
    conversations: {
      list: async () => [],
      get: async () => null,
      save: async (conversation: unknown) => {
        savedConversations.push(conversation);
        return { ok: true as const, value: conversation as never };
      },
      remove: async () => ({ ok: true as const, value: true }),
    },
    duel: { run: async () => ({ ok: true as const, value: { turns: [], evaluation: null, judgeProviderId: null } }) },
    interview: {
      generate: async () => ({ ok: true as const, value: [] }),
      evaluate: async () => ({ ok: true as const, value: null }),
      summary: async () => ({ ok: true as const, value: '' }),
    },
    autotype: {
      status: async () => options.autotypeStatus ?? { state: 'idle' as const, progress: 0, total: 0, backend: 'test-driver' },
      arm: async (text: string) => ({
        ok: true as const,
        value: { state: 'armed' as const, progress: 0, total: text.length, backend: 'test-driver' },
      }),
      start: async () => ({ ok: true as const, value: { state: 'running' as const, progress: 0, total: 3, backend: 'test-driver' } }),
      pause: async () => ({ ok: true as const, value: { state: 'paused' as const, progress: 1, total: 3, backend: 'test-driver' } }),
      resume: async () => ({ ok: true as const, value: { state: 'running' as const, progress: 1, total: 3, backend: 'test-driver' } }),
      stop: async () => ({ ok: true as const, value: { state: 'cancelled' as const, progress: 1, total: 3, backend: 'test-driver' } }),
      onEvent: (handler: (event: unknown) => void) => {
        autotypeListeners.push(handler);
        return () => undefined;
      },
    },
  };

  (window as unknown as { mukesh: MukeshBridge }).mukesh = bridge as unknown as MukeshBridge;
  return { bridge, getSettings: () => settings, savedConversations, navigators };
}

function renderApp() {
  return render(
    <AppProvider>
      <App />
    </AppProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('first-run consent gate', () => {
  it('shows the welcome flow and blocks until terms, privacy and autotype rules are accepted', async () => {
    installBridge({ settings: publicSettings({ consent: null, onboardingComplete: false }) });
    renderApp();

    expect(await screen.findByText(/Welcome to Mukesh/i)).toBeTruthy();
    const continueButton = screen.getByRole('button', { name: 'Continue' });
    fireEvent.click(continueButton);

    // Terms step: the accept checkbox must be ticked before continuing.
    expect(await screen.findByText('Terms and conditions')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I have read and accept the terms/i));

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Privacy policy')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/I understand what is stored locally/i));

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Autotype safety rules')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/I will not use autotype in exams/i));

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Connect a provider')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }));

    // After consent the shell renders and the empty-provider state is shown.
    expect(await screen.findByText(/No providers connected yet/i)).toBeTruthy();
  });
});

describe('shell navigation', () => {
  it('renders every primary destination without crashing', async () => {
    installBridge({ settings: publicSettings({ providers: [publicProvider(), publicProvider({ id: 'prov-2', label: 'DeepSeek', kind: 'deepseek' })] }) });
    renderApp();
    await screen.findByRole('navigation', { name: /main navigation/i });

    const destinations: [string, string][] = [
      ['Duel', 'Duel'],
      ['Interview', 'Interview'],
      ['Autotype', 'Autotype'],
      ['Providers', 'Providers'],
      ['Settings', 'Settings'],
      ['About', 'About Mukesh'],
      ['Chat', 'Chat'],
    ];
    for (const [label, heading] of destinations) {
      fireEvent.click(within(screen.getByRole('navigation', { name: /main navigation/i })).getByTitle(label));
      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
    }
  });
});

describe('chat mode', () => {
  it('streams a reply and saves the conversation', async () => {
    const { savedConversations } = installBridge({ settings: publicSettings({ providers: [publicProvider()] }) });
    renderApp();

    const composer = await screen.findByLabelText('Message');
    fireEvent.change(composer, { target: { value: 'What is CAP theorem?' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    expect(await screen.findByText(/What is CAP theorem\?/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Hello from the model/)).toBeTruthy());
    await waitFor(() => expect(savedConversations.length).toBeGreaterThan(0));

    // Regression: a caller-supplied className used to replace the button's own
    // classes, which stripped the styling from every icon button.
    const copy = screen.getByRole('button', { name: 'Copy message' });
    expect(copy.className).toContain('btn--icon');
    expect(copy.className).toContain('btn--ghost');
  });

  it('shows the provider empty state instead of a dead composer when nothing is connected', async () => {
    installBridge({ settings: publicSettings({ providers: [] }) });
    renderApp();
    expect(await screen.findByText(/No providers connected yet/i)).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
  });
});

describe('autotype safety surface', () => {
  it('explains unavailability and disables the run controls', async () => {
    installBridge({
      settings: publicSettings({ providers: [publicProvider()] }),
      info: { ...appInfo, autotype: { available: false, backend: 'none', detail: 'Install xdotool to enable autotype.' } },
      autotypeStatus: { state: 'unavailable', progress: 0, total: 0, backend: 'none', detail: 'Install xdotool to enable autotype.' },
    });
    renderApp();
    fireEvent.click(within(await screen.findByRole('navigation')).getByTitle('Autotype'));

    expect(await screen.findByText(/Autotype is unavailable on this system/i)).toBeTruthy();
    expect(screen.getByText(/Install xdotool to enable autotype/i)).toBeTruthy();
    const arm = screen.getByRole('button', { name: /Arm & preview/i }) as HTMLButtonElement;
    expect(arm.disabled).toBe(true);
  });

  it('arms and previews text, then shows the running panel', async () => {
    installBridge({
      settings: publicSettings({ providers: [publicProvider()] }),
      autotypeStatus: { state: 'idle', progress: 0, total: 0, backend: 'test-driver' },
    });
    renderApp();
    fireEvent.click(within(await screen.findByRole('navigation')).getByTitle('Autotype'));

    const draft = await screen.findByLabelText('Draft');
    fireEvent.change(draft, { target: { value: 'Hello there' } });
    fireEvent.click(screen.getByRole('button', { name: /Arm & preview/i }));

    expect(await screen.findByText(/exactly what will be typed/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Start typing/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Stop \(Esc\)/ })).toBeTruthy());
  });
});

describe('duel mode', () => {
  it('explains that two providers are required', async () => {
    installBridge({ settings: publicSettings({ providers: [publicProvider()] }) });
    renderApp();
    fireEvent.click(within(await screen.findByRole('navigation')).getByTitle('Duel'));
    expect(await screen.findByText(/Duel needs two providers/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open providers/i })).toBeTruthy();
  });
});

describe('settings', () => {
  it('shows global hotkeys in a readable form', async () => {
    installBridge({ settings: publicSettings({ providers: [publicProvider()] }) });
    renderApp();
    fireEvent.click(within(await screen.findByRole('navigation')).getByTitle('Settings'));
    fireEvent.click(await screen.findByRole('button', { name: 'Global hotkeys' }));
    const field = (await screen.findByDisplayValue('Ctrl+Shift+M')) as HTMLInputElement;
    expect(field.title).toBe('CommandOrControl+Shift+M');
  });

  it('switches the theme and applies it to the document', async () => {
    const { getSettings } = installBridge({ settings: publicSettings({ providers: [publicProvider()] }) });
    renderApp();
    fireEvent.click(within(await screen.findByRole('navigation')).getByTitle('Settings'));
    fireEvent.click(await screen.findByRole('button', { name: 'Light' }));
    await waitFor(() => expect(getSettings().theme).toBe('light'));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  });
});
