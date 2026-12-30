import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppPaths } from './paths';
import { ensureDir } from './fsUtils';
import { Logger } from './logger';
import { AesCipher } from './aesCipher';
import { CREDENTIAL_KEYS, SecureStore, keyHint, type Cipher } from './secureStore';
import { SettingsStore } from './settings';
import { ChatService } from './llm/service';
import { ProviderError } from './llm/errors';
import { OAuthManager } from './oauth';
import { DuelService } from './modes/duel';
import { InterviewService } from './modes/interview';
import { ConversationStore } from './conversations';
import { AutotypeController } from './autotype/controller';
import { resolveTypeDriver, defaultCommandExists, type DriverResolution } from './autotype/drivers';
import { createForegroundProbe, type ForegroundProbe } from './autotype/foreground';
import { catalogueFor } from '../shared/providers';
import { PRIVACY_VERSION, TERMS_VERSION } from '../shared/legal';
import { DEFAULT_SETTINGS } from '../shared/settings';
import type { AddProviderArgs, UpdateProviderArgs } from '../shared/ipc';
import type {
  AutotypeEvent,
  AutotypeStatus,
  ConnectionState,
  OAuthState,
  ProviderRecord,
  ProviderStatus,
  PublicProvider,
  PublicSettings,
  Settings,
} from '../shared/types';

export interface ServiceDeps {
  paths: AppPaths;
  logger: Logger;
  cipher: Cipher;
  openExternal: (url: string) => Promise<void>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  commandExists?: (command: string) => boolean;
  spawn?: typeof import('node:child_process').spawn;
  /** Overridable for the autotype indicator; defaults to a no-op. */
  onAutotypeEvent?: (event: AutotypeEvent) => void;
  onAutotypeRunState?: (running: boolean) => void;
  onOAuthState?: (state: OAuthState) => void;
  /** Disable the real OS typing driver in tests. */
  driverOverride?: DriverResolution;
  probeOverride?: ForegroundProbe;
  sleep?: (ms: number) => Promise<void>;
  countdownSeconds?: number;
  checkIntervalMs?: number;
}

export class Services {
  readonly paths: AppPaths;
  readonly logger: Logger;
  readonly settings: SettingsStore;
  readonly credentials: SecureStore;
  readonly oauth: OAuthManager;
  readonly chat: ChatService;
  readonly duel: DuelService;
  readonly interview: InterviewService;
  readonly conversations: ConversationStore;
  readonly autotype: AutotypeController;
  readonly driverInfo: DriverResolution;
  private readonly statuses = new Map<string, ProviderStatus>();
  private readonly deps: ServiceDeps;

  constructor(deps: ServiceDeps) {
    this.deps = deps;
    this.paths = deps.paths;
    this.logger = deps.logger;
    this.credentials = new SecureStore({
      filePath: deps.paths.credentials,
      cipher: deps.cipher,
      onWarning: (message) => deps.logger.warn(message),
    });
    this.settings = new SettingsStore({
      filePath: deps.paths.settings,
      onError: (message) => deps.logger.error(message),
    });
    this.logger.setLevel(this.settings.get().logLevel);

    this.oauth = new OAuthManager({
      credentials: this.credentials,
      getProvider: (id) => this.settings.getProvider(id),
      openExternal: deps.openExternal,
      fetchImpl: deps.fetchImpl,
      now: deps.now,
      logger: deps.logger,
      onStateChange: (state) => deps.onOAuthState?.(state),
    });

    this.chat = new ChatService({
      credentials: this.credentials,
      getSettings: () => this.settings.get(),
      ensureOAuthToken: (providerId) => this.oauth.ensureAccessToken(providerId),
      fetchImpl: deps.fetchImpl,
      now: deps.now,
      logger: deps.logger,
    });
    this.duel = new DuelService(this.chat);
    this.interview = new InterviewService(this.chat);
    this.conversations = new ConversationStore(deps.paths.conversations);

    const driverInfo =
      deps.driverOverride ??
      resolveTypeDriver({
        platform: deps.platform ?? process.platform,
        env: deps.env ?? process.env,
        commandExists: deps.commandExists ?? defaultCommandExists,
        spawn: deps.spawn ?? require('node:child_process').spawn,
      });
    this.driverInfo = driverInfo;
    const probe = deps.probeOverride ?? createForegroundProbe({ platform: deps.platform });

    this.autotype = new AutotypeController({
      driver: driverInfo.driver,
      driverInfo: {
        available: driverInfo.available,
        backend: driverInfo.backend,
        detail: driverInfo.detail,
      },
      probe,
      getPrefs: () => this.settings.get().autotype,
      getGuardOptions: () => ({ ownProcessNames: ['mukesh'] }),
      emit: (event) => {
        deps.onAutotypeEvent?.(event);
      },
      acknowledged: () => this.settings.get().consent?.acknowledgedAutotype === true,
      onRunStateChange: (running) => deps.onAutotypeRunState?.(running),
      sleep: deps.sleep,
      now: deps.now,
      countdownSeconds: deps.countdownSeconds,
      checkIntervalMs: deps.checkIntervalMs,
    });
  }

  // ---------------------------------------------------------------- consent

  consentIsCurrent(): boolean {
    const consent = this.settings.get().consent;
    return (
      !!consent &&
      consent.termsVersion === TERMS_VERSION &&
      consent.privacyVersion === PRIVACY_VERSION &&
      consent.acknowledgedAutotype
    );
  }

  requireConsent(): void {
    if (!this.consentIsCurrent()) {
      throw new ProviderError(
        'consent_required',
        'Accept the current terms and privacy policy, including the autotype rules, to continue.',
      );
    }
  }

  // -------------------------------------------------------------- providers

  statusFor(providerId: string): ProviderStatus {
    return this.statuses.get(providerId) ?? { state: 'unknown' };
  }

  markStatus(providerId: string, state: ConnectionState, message?: string): void {
    this.statuses.set(providerId, message ? { state, message, checkedAt: this.now() } : { state, checkedAt: this.now() });
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  toPublicProvider(record: ProviderRecord): PublicProvider {
    const apiKey = this.credentials.get(CREDENTIAL_KEYS.apiKey(record.id));
    const oauthConnected = this.oauth.status(record.id).status === 'success';
    const oauth = record.oauth
      ? {
          authorizeUrl: record.oauth.authorizeUrl,
          tokenUrl: record.oauth.tokenUrl,
          scopes: [...record.oauth.scopes],
          clientId: record.oauth.clientId,
          hasClientSecret: this.credentials.has(CREDENTIAL_KEYS.oauthClientSecret(record.id)),
          extraAuthParams: record.oauth.extraAuthParams,
        }
      : undefined;
    const publicProvider: PublicProvider = {
      id: record.id,
      kind: record.kind,
      label: record.label,
      authMethod: record.authMethod,
      model: record.model,
      models: [...record.models],
      temperature: record.temperature,
      maxTokens: record.maxTokens,
      systemPrompt: record.systemPrompt,
      hasApiKey: Boolean(apiKey),
      oauthConnected,
      status: this.statusFor(record.id),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
    if (record.baseUrl) publicProvider.baseUrl = record.baseUrl;
    if (oauth) publicProvider.oauth = oauth;
    const hint = keyHint(apiKey);
    if (hint) publicProvider.keyHint = hint;
    return publicProvider;
  }

  publicSettings(): PublicSettings {
    const settings = this.settings.get();
    return {
      ...settings,
      providers: settings.providers.map((provider) => this.toPublicProvider(provider)),
    };
  }

  listProviders(): PublicProvider[] {
    return this.settings.get().providers.map((provider) => this.toPublicProvider(provider));
  }

  addProvider(args: AddProviderArgs): PublicProvider {
    const catalogue = catalogueFor(args.kind);
    if (catalogue.requiresBaseUrl && !args.baseUrl) {
      throw new ProviderError('bad_request', 'This provider requires a base URL.');
    }
    if (args.baseUrl) this.assertHttpsUrl(args.baseUrl, 'base URL');
    const now = this.now();
    const record: ProviderRecord = {
      id: crypto.randomUUID(),
      kind: args.kind,
      label: (args.label ?? catalogue.label).slice(0, 60),
      authMethod: args.authMethod,
      model: args.model ?? catalogue.defaultModel,
      models: catalogue.models.length > 0 ? [...catalogue.models] : args.model ? [args.model] : [],
      temperature: 0.7,
      maxTokens: 2048,
      systemPrompt: '',
      createdAt: now,
      updatedAt: now,
    };
    if (args.baseUrl) record.baseUrl = args.baseUrl;
    if (args.authMethod === 'oauth') {
      const source = args.oauth ?? {
        authorizeUrl: catalogue.defaultOAuth?.authorizeUrl ?? '',
        tokenUrl: catalogue.defaultOAuth?.tokenUrl ?? '',
        scopes: catalogue.defaultOAuth?.scopes ?? [],
        clientId: '',
      };
      if (!source.authorizeUrl || !source.tokenUrl) {
        throw new ProviderError(
          'bad_request',
          'OAuth needs an authorisation URL and a token URL. See the provider notes for details.',
        );
      }
      this.assertHttpsUrl(source.authorizeUrl, 'authorisation URL');
      this.assertHttpsUrl(source.tokenUrl, 'token URL');
      if (!source.clientId.trim()) {
        throw new ProviderError('bad_request', 'OAuth needs the client ID from your own OAuth application.');
      }
      record.oauth = {
        authorizeUrl: source.authorizeUrl,
        tokenUrl: source.tokenUrl,
        scopes: source.scopes,
        clientId: source.clientId.trim(),
        extraAuthParams: source.extraAuthParams,
      };
      if (source.clientSecret) {
        this.credentials.set(CREDENTIAL_KEYS.oauthClientSecret(record.id), source.clientSecret);
      }
    }
    if (args.apiKey && args.apiKey.trim()) {
      this.credentials.set(CREDENTIAL_KEYS.apiKey(record.id), args.apiKey.trim());
    }
    const settings = this.settings.get();
    this.settings.update({
      providers: [...settings.providers, record],
      defaultProviderId: settings.defaultProviderId ?? record.id,
    });
    this.markStatus(record.id, 'unknown');
    this.logger.info('provider added', { kind: record.kind, authMethod: record.authMethod });
    return this.toPublicProvider(record);
  }

  updateProvider(args: UpdateProviderArgs): PublicProvider {
    const settings = this.settings.get();
    const existing = settings.providers.find((provider) => provider.id === args.id);
    if (!existing) throw new ProviderError('not_configured', 'Unknown provider.');
    if (args.patch.baseUrl) this.assertHttpsUrl(args.patch.baseUrl, 'base URL');
    const updated: ProviderRecord = {
      ...existing,
      ...('label' in args.patch && args.patch.label ? { label: args.patch.label.slice(0, 60) } : {}),
      ...('model' in args.patch && args.patch.model ? { model: args.patch.model } : {}),
      ...('models' in args.patch && args.patch.models ? { models: args.patch.models } : {}),
      ...('temperature' in args.patch && typeof args.patch.temperature === 'number'
        ? { temperature: Math.max(0, Math.min(2, args.patch.temperature)) }
        : {}),
      ...('maxTokens' in args.patch && typeof args.patch.maxTokens === 'number'
        ? { maxTokens: Math.max(1, Math.min(200_000, Math.round(args.patch.maxTokens))) }
        : {}),
      ...('systemPrompt' in args.patch && typeof args.patch.systemPrompt === 'string'
        ? { systemPrompt: args.patch.systemPrompt.slice(0, 20_000) }
        : {}),
      ...('authMethod' in args.patch && args.patch.authMethod ? { authMethod: args.patch.authMethod } : {}),
      updatedAt: this.now(),
    };
    if (args.patch.baseUrl !== undefined) {
      if (args.patch.baseUrl) updated.baseUrl = args.patch.baseUrl;
      else delete updated.baseUrl;
    }
    if (args.patch.oauth) {
      const oauth = args.patch.oauth;
      this.assertHttpsUrl(oauth.authorizeUrl, 'authorisation URL');
      this.assertHttpsUrl(oauth.tokenUrl, 'token URL');
      updated.oauth = {
        authorizeUrl: oauth.authorizeUrl,
        tokenUrl: oauth.tokenUrl,
        scopes: oauth.scopes,
        clientId: oauth.clientId,
        extraAuthParams: oauth.extraAuthParams,
      };
      if (oauth.clientSecret) {
        this.credentials.set(CREDENTIAL_KEYS.oauthClientSecret(args.id), oauth.clientSecret);
      }
    }
    this.settings.update({
      providers: settings.providers.map((provider) => (provider.id === args.id ? updated : provider)),
    });
    // Only a change that affects connectivity invalidates the last known status;
    // renaming a provider or editing its prompt must not clear "Connected".
    const connectionChanged =
      updated.model !== existing.model ||
      updated.baseUrl !== existing.baseUrl ||
      updated.authMethod !== existing.authMethod;
    if (connectionChanged) this.markStatus(args.id, 'unknown');
    return this.toPublicProvider(updated);
  }

  removeProvider(id: string): PublicProvider[] {
    this.oauth.disconnect(id);
    this.credentials.delete(CREDENTIAL_KEYS.apiKey(id));
    const settings = this.settings.get();
    const providers = settings.providers.filter((provider) => provider.id !== id);
    const defaultProviderId =
      settings.defaultProviderId === id ? (providers[0]?.id ?? null) : settings.defaultProviderId;
    this.settings.update({ providers, defaultProviderId });
    this.statuses.delete(id);
    this.logger.info('provider removed');
    return providers.map((provider) => this.toPublicProvider(provider));
  }

  setApiKey(id: string, apiKey: string): PublicProvider {
    const provider = this.settings.getProvider(id);
    if (!provider) throw new ProviderError('not_configured', 'Unknown provider.');
    const trimmed = apiKey.trim();
    if (trimmed.length < 8) throw new ProviderError('bad_request', 'That key looks too short to be valid.');
    this.credentials.set(CREDENTIAL_KEYS.apiKey(id), trimmed);
    this.markStatus(id, 'unknown');
    return this.toPublicProvider(provider);
  }

  clearApiKey(id: string): PublicProvider {
    const provider = this.settings.getProvider(id);
    if (!provider) throw new ProviderError('not_configured', 'Unknown provider.');
    this.credentials.delete(CREDENTIAL_KEYS.apiKey(id));
    this.markStatus(id, 'unconfigured');
    return this.toPublicProvider(provider);
  }

  async testProvider(id: string): Promise<PublicProvider> {
    const provider = this.settings.getProvider(id);
    if (!provider) throw new ProviderError('not_configured', 'Unknown provider.');
    try {
      const result = await this.chat.testConnection(id);
      this.markStatus(id, 'ok', result.detail);
      if (result.models.length > 0) {
        const merged = Array.from(new Set([...result.models, ...provider.models])).slice(0, 200);
        this.updateProvider({ id, patch: { models: merged } });
      }
    } catch (error) {
      const providerError = error as ProviderError;
      this.markStatus(id, 'error', providerError.message);
      throw error;
    }
    return this.toPublicProvider(this.settings.getProvider(id) as ProviderRecord);
  }

  async refreshModels(id: string): Promise<string[]> {
    const models = await this.chat.listModels(id);
    if (models.length === 0) {
      throw new ProviderError('unsupported', 'This endpoint did not return a model list. Type the model name manually.');
    }
    this.updateProvider({ id, patch: { models } });
    this.markStatus(id, 'ok', `${models.length} models available.`);
    return models;
  }

  // ------------------------------------------------------------------- data

  wipe(scope: 'credentials' | 'conversations' | 'all'): void {
    if (scope === 'credentials' || scope === 'all') {
      this.credentials.clear();
      for (const provider of this.settings.get().providers) {
        this.oauth.cancel(provider.id);
      }
      this.statuses.clear();
      this.logger.info('credentials wiped by user');
    }
    if (scope === 'conversations' || scope === 'all') {
      this.conversations.clear();
      try {
        fs.rmSync(ensureDir(this.paths.interviews), { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      this.logger.info('conversations wiped by user');
    }
    if (scope === 'all') {
      this.settings.reset();
      this.logger.info('settings reset by user');
    }
  }

  autotypeStatus(): AutotypeStatus {
    return this.autotype.status();
  }

  shutdown(): void {
    this.oauth.cancelAll();
    this.autotype.dispose();
    this.logger.info('services shut down');
  }

  private assertHttpsUrl(value: string, label: string): void {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new ProviderError('bad_request', `The ${label} is not a valid URL.`);
    }
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(parsed.hostname))) {
      throw new ProviderError(
        'bad_request',
        `The ${label} must use https (http is allowed only for localhost endpoints).`,
      );
    }
  }
}

export interface CreateServicesOptions extends Omit<ServiceDeps, 'paths' | 'logger' | 'cipher'> {
  rootOverride?: string;
  cipherOverride?: Cipher;
  loggerOverride?: Logger;
}

export function createServices(options: CreateServicesOptions, paths: AppPaths, logger: Logger): Services {
  const cipher =
    options.cipherOverride ??
    (() => {
      const fallback = new AesCipher(paths.passwordKey);
      return {
        backend: fallback.backend,
        osBacked: false,
        encrypt: (plaintext: string) => fallback.encrypt(plaintext),
        decrypt: (payload: string) => fallback.decrypt(payload),
      } satisfies Cipher;
    })();

  return new Services({
    ...options,
    paths,
    logger,
    cipher,
  });
}

export const DEFAULT_SETTINGS_SNAPSHOT = DEFAULT_SETTINGS;

export function settingsFilePath(paths: AppPaths): string {
  return path.join(paths.root, 'settings.json');
}

export type { Settings };
