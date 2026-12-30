import { BrowserWindow, ipcMain, shell, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { IPC, toSerializedError } from '../shared/ipc';
import type {
  AddProviderArgs,
  InterviewGenerateArgs,
  InterviewEvaluateArgs,
  UpdateProviderArgs,
} from '../shared/ipc';
import { ProviderError } from './llm/errors';
import { HotkeyManager } from './hotkeys';
import { PRIVACY_VERSION, TERMS_VERSION } from '../shared/legal';
import type {
  AppInfo,
  ChatSendArgs,
  HotkeyConfig,
  InterviewSession,
  LegalConsent,
  Result,
  Settings,
} from '../shared/types';
import type { Services } from './services';

export interface IpcContext {
  services: Services;
  hotkeys: HotkeyManager;
  appInfo: () => AppInfo;
  quit: () => void;
  openLogsFolder: () => Promise<void>;
  writeDiagnostics: () => Promise<string>;
  onDataWiped: (scope: 'credentials' | 'conversations' | 'all') => void;
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: unknown, fallbackCode: 'unknown' | 'bad_request' = 'unknown'): Result<never> => ({
  ok: false,
  error: toSerializedError(error, { code: fallbackCode }),
});

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload);
  }
}

export const broadcastEvent = broadcast;

export function registerIpc(context: IpcContext): void {
  const { services, hotkeys } = context;
  const pendingChats = new Map<string, AbortController>();

  // ------------------------------------------------------------------ app
  ipcMain.handle(IPC.appInfo, () => context.appInfo());

  ipcMain.handle(IPC.appOpenExternal, async (_event, url: unknown) => {
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) {
      return fail(new ProviderError('bad_request', 'Only https links can be opened.'));
    }
    await shell.openExternal(url);
    return ok(true);
  });

  ipcMain.handle(IPC.appShowLogs, async () => {
    await context.openLogsFolder();
    return ok(true);
  });

  ipcMain.handle(IPC.appWindow, (event, action: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    if (action === 'minimize') window.minimize();
    else if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    } else if (action === 'close') window.close();
  });

  ipcMain.handle(IPC.appQuit, () => context.quit());

  ipcMain.handle(IPC.appDiagnostics, async () => {
    try {
      const file = await context.writeDiagnostics();
      return ok(file);
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.appWipeData, (_event, scope: unknown) => {
    if (scope !== 'credentials' && scope !== 'conversations' && scope !== 'all') {
      return fail(new ProviderError('bad_request', 'Unknown data scope.'));
    }
    try {
      services.wipe(scope);
      context.onDataWiped(scope);
      return ok(true);
    } catch (error) {
      return fail(error);
    }
  });

  // ------------------------------------------------------------- settings
  ipcMain.handle(IPC.settingsGet, () => services.publicSettings());

  ipcMain.handle(IPC.settingsUpdate, (_event, patch: unknown) => {
    try {
      const sanitized = sanitizeSettingsPatch(patch);
      services.settings.update(sanitized);
      if (sanitized.logLevel) services.logger.setLevel(sanitized.logLevel);
      return services.publicSettings();
    } catch (error) {
      services.logger.warn('settings update rejected', { error: (error as Error).message });
      return services.publicSettings();
    }
  });

  ipcMain.handle(IPC.settingsReset, () => {
    services.settings.reset();
    return services.publicSettings();
  });

  ipcMain.handle(IPC.consentAccept, (_event, consent: unknown) => {
    try {
      const parsed = parseConsent(consent);
      const settings = services.settings.update({
        consent: parsed,
        onboardingComplete: true,
      });
      services.logger.info('consent recorded', {
        terms: parsed.termsVersion,
        privacy: parsed.privacyVersion,
        autotype: parsed.acknowledgedAutotype,
      });
      return ok(services.publicSettings());
    } catch (error) {
      return fail(error, 'bad_request');
    }
  });

  ipcMain.handle(IPC.hotkeysUpdate, (_event, config: unknown) => {
    try {
      const hotkeysConfig = parseHotkeys(config);
      const result = hotkeys.apply(hotkeysConfig);
      if (result.conflicts.length === 0) {
        services.settings.update({ hotkeys: hotkeysConfig });
      }
      return ok(result);
    } catch (error) {
      return fail(error, 'bad_request');
    }
  });

  // ------------------------------------------------------------ providers
  ipcMain.handle(IPC.providersList, () => services.listProviders());

  ipcMain.handle(IPC.providersCatalogue, async () => {
    const { PROVIDER_CATALOGUE } = await import('../shared/providers');
    return PROVIDER_CATALOGUE;
  });

  ipcMain.handle(IPC.providersAdd, (_event, args: AddProviderArgs) => {
    try {
      services.requireConsent();
      return ok(services.addProvider(args));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersUpdate, (_event, args: UpdateProviderArgs) => {
    try {
      return ok(services.updateProvider(args));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersRemove, (_event, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      return ok(services.removeProvider(id));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersSetApiKey, (_event, args: { id: string; apiKey: string }) => {
    try {
      services.requireConsent();
      return ok(services.setApiKey(args.id, args.apiKey ?? ''));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersClearApiKey, (_event, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      return ok(services.clearApiKey(id));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersTest, async (_event, id: unknown) => {
    try {
      services.requireConsent();
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      return ok(await services.testProvider(id));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.providersModels, async (_event, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      return ok(await services.refreshModels(id));
    } catch (error) {
      return fail(error);
    }
  });

  // ---------------------------------------------------------------- oauth
  ipcMain.handle(IPC.oauthStart, async (_event, id: unknown) => {
    try {
      services.requireConsent();
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      const state = await services.oauth.start(id);
      return ok(state);
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.oauthCancel, (_event, id: unknown) => {
    if (typeof id !== 'string') return fail(new ProviderError('bad_request', 'Invalid provider id.'));
    return ok(services.oauth.cancel(id));
  });

  ipcMain.handle(IPC.oauthStatus, (_event, id: unknown) =>
    typeof id === 'string' ? services.oauth.status(id) : { providerId: '', status: 'idle' as const },
  );

  ipcMain.handle(IPC.oauthDisconnect, (_event, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid provider id.');
      services.oauth.disconnect(id);
      const provider = services.settings.getProvider(id);
      if (!provider) throw new ProviderError('not_configured', 'Unknown provider.');
      return ok(services.toPublicProvider(provider));
    } catch (error) {
      return fail(error);
    }
  });

  // ----------------------------------------------------------------- chat
  ipcMain.handle(IPC.chatSend, async (event, args: ChatSendArgs) => {
    try {
      services.requireConsent();
      if (!args || typeof args.requestId !== 'string' || typeof args.providerId !== 'string') {
        throw new ProviderError('bad_request', 'Malformed chat request.');
      }
      const controller = new AbortController();
      pendingChats.set(args.requestId, controller);
      const sender = event.sender;

      void (async () => {
        try {
          const result = await services.chat.streamChat({
            providerId: args.providerId,
            messages: args.messages,
            systemPrompt: args.systemPrompt,
            temperature: args.temperature,
            maxTokens: args.maxTokens,
            signal: controller.signal,
            onDelta: (text) => {
              if (!sender.isDestroyed()) sender.send(IPC.chatEvent, { requestId: args.requestId, type: 'delta', text });
            },
          });
          services.markStatus(args.providerId, 'ok');
          if (!sender.isDestroyed()) {
            sender.send(IPC.chatEvent, {
              requestId: args.requestId,
              type: 'done',
              text: result.text,
              model: result.model,
              usage: result.usage,
              elapsedMs: result.elapsedMs,
            });
          }
        } catch (error) {
          const serialized = toSerializedError(error, { providerId: args.providerId });
          if (serialized.code === 'auth' || serialized.code === 'quota' || serialized.code === 'rate_limit') {
            services.markStatus(args.providerId, 'error', serialized.message);
          }
          if (!sender.isDestroyed()) {
            sender.send(IPC.chatEvent, { requestId: args.requestId, type: 'error', error: serialized });
          }
        } finally {
          pendingChats.delete(args.requestId);
        }
      })();

      return ok({ requestId: args.requestId });
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.chatAbort, (_event, requestId: unknown) => {
    if (typeof requestId !== 'string') return fail(new ProviderError('bad_request', 'Invalid request id.'));
    pendingChats.get(requestId)?.abort();
    return ok(true);
  });

  // -------------------------------------------------------- conversations
  ipcMain.handle(IPC.conversationsList, () => services.conversations.list());
  ipcMain.handle(IPC.conversationsGet, (_event, id: unknown) =>
    typeof id === 'string' ? services.conversations.get(id) : null,
  );
  ipcMain.handle(IPC.conversationsSave, (_event, conversation: unknown) => {
    try {
      const parsed = conversation as Parameters<typeof services.conversations.save>[0];
      return ok(services.conversations.save(parsed));
    } catch (error) {
      return fail(error, 'bad_request');
    }
  });
  ipcMain.handle(IPC.conversationsDelete, (_event, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new ProviderError('bad_request', 'Invalid conversation id.');
      services.conversations.remove(id);
      return ok(true);
    } catch (error) {
      return fail(error, 'bad_request');
    }
  });

  // ----------------------------------------------------------------- duel
  ipcMain.handle(IPC.duelRun, async (_event, args: unknown) => {
    try {
      services.requireConsent();
      const parsed = args as Parameters<typeof services.duel.run>[0];
      if (!parsed?.leftProviderId || !parsed?.rightProviderId || !parsed?.question?.trim()) {
        throw new ProviderError('bad_request', 'Pick two providers and type a question.');
      }
      return ok(await services.duel.run(parsed));
    } catch (error) {
      return fail(error);
    }
  });

  // ------------------------------------------------------------ interview
  ipcMain.handle(IPC.interviewGenerate, async (_event, args: InterviewGenerateArgs) => {
    try {
      services.requireConsent();
      if (!args?.providerId) throw new ProviderError('bad_request', 'Select the model that will run the interview.');
      return ok(await services.interview.generate(args));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.interviewEvaluate, async (_event, args: InterviewEvaluateArgs) => {
    try {
      services.requireConsent();
      return ok(await services.interview.evaluate(args));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.interviewSummary, async (_event, session: InterviewSession) => {
    try {
      services.requireConsent();
      return ok(await services.interview.summary(session));
    } catch (error) {
      return fail(error);
    }
  });

  // ------------------------------------------------------------- autotype
  ipcMain.handle(IPC.autotypeStatus, () => services.autotypeStatus());

  ipcMain.handle(IPC.autotypeArm, (_event, text: unknown) => {
    try {
      services.requireConsent();
      if (typeof text !== 'string') throw new ProviderError('bad_request', 'No text supplied.');
      return ok(services.autotype.arm(text));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.autotypeStart, () => {
    try {
      const status = services.autotype.start();
      hotkeys.holdAbort(() => services.autotype.stop());
      return ok(status);
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle(IPC.autotypePause, () => ok(services.autotype.pause()));
  ipcMain.handle(IPC.autotypeResume, () => ok(services.autotype.resume()));

  ipcMain.handle(IPC.autotypeStop, () => {
    const status = services.autotype.stop();
    hotkeys.releaseAbort();
    return ok(status);
  });

  services.logger.info('ipc handlers registered');
}

// --------------------------------------------------------------- validators

function sanitizeSettingsPatch(patch: unknown): Partial<Settings> {
  if (!patch || typeof patch !== 'object') return {};
  const allowed: (keyof Settings)[] = [
    'theme',
    'accent',
    'uiScale',
    'minimizeToTray',
    'closeToTray',
    'launchMinimized',
    'logLevel',
    'defaultProviderId',
    'hotkeys',
    'autotype',
    'duel',
    'interview',
    'hasSeenTour',
    'onboardingComplete',
  ];
  const source = patch as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in source) result[key] = source[key];
  }
  return result as Partial<Settings>;
}

function parseConsent(value: unknown): LegalConsent {
  if (!value || typeof value !== 'object') throw new ProviderError('bad_request', 'Missing consent payload.');
  const consent = value as Partial<LegalConsent>;
  if (consent.termsVersion !== TERMS_VERSION || consent.privacyVersion !== PRIVACY_VERSION) {
    throw new ProviderError('bad_request', 'The terms shown are out of date. Reload and read the current version.');
  }
  if (consent.acknowledgedAutotype !== true) {
    throw new ProviderError('bad_request', 'The autotype safety rules must be acknowledged.');
  }
  return {
    termsVersion: TERMS_VERSION,
    privacyVersion: PRIVACY_VERSION,
    acknowledgedAutotype: true,
    acceptedAt: Date.now(),
  };
}

function parseHotkeys(value: unknown): HotkeyConfig {
  const source = (value ?? {}) as Partial<HotkeyConfig>;
  const keys: (keyof HotkeyConfig)[] = ['toggleWindow', 'newChat', 'autotypePause', 'autotypeStop'];
  const result = {} as HotkeyConfig;
  for (const key of keys) {
    const raw = source[key];
    if (typeof raw !== 'string') throw new ProviderError('bad_request', `Missing shortcut for ${key}.`);
    result[key] = raw.trim();
  }
  return result;
}

export interface RuntimeSnapshot {
  hotkeysRegistered: string[];
  hotkeyConflicts: number;
  trayCreated: boolean;
  indicatorCreated: boolean;
  windows: number;
}

export function diagnosticsPayload(services: Services, info: AppInfo, runtime?: RuntimeSnapshot): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      app: info,
      runtime: runtime ?? null,
      settings: services.publicSettings(),
      credentialStore: services.credentials.toDiagnosticsJSON(),
      paths: services.paths,
      recentLog: services.logger.recent(200),
    },
    null,
    2,
  );
}

export function ensureFile(filePath: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return filePath;
}

export function appVersion(): string {
  return app.getVersion();
}
