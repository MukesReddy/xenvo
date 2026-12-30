import type {
  AppInfo,
  AuthMethod,
  AutotypeEvent,
  AutotypeStatus,
  ChatEvent,
  ChatSendArgs,
  Conversation,
  DuelRunArgs,
  DuelSessionResult,
  HotkeyConfig,
  HotkeyRegistrationResult,
  InterviewAnswerFeedback,
  InterviewCategory,
  InterviewDifficulty,
  InterviewQuestion,
  InterviewSession,
  LegalConsent,
  OAuthState,
  ProviderCatalogueEntry,
  ProviderKind,
  PublicProvider,
  PublicSettings,
  Result,
  SerializedError,
  Settings,
  TokenUsage,
} from './types';

export const IPC = {
  appInfo: 'app:info',
  appOpenExternal: 'app:open-external',
  appShowLogs: 'app:show-logs',
  appWindow: 'app:window-action',
  appQuit: 'app:quit',
  appNavigate: 'app:navigate',
  appDataWiped: 'app:data-wiped',
  appDiagnostics: 'app:diagnostics',
  appWipeData: 'app:wipe-data',

  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  settingsReset: 'settings:reset',
  consentAccept: 'settings:consent',
  hotkeysUpdate: 'hotkeys:update',

  providersList: 'providers:list',
  providersCatalogue: 'providers:catalogue',
  providersAdd: 'providers:add',
  providersUpdate: 'providers:update',
  providersRemove: 'providers:remove',
  providersSetApiKey: 'providers:set-api-key',
  providersClearApiKey: 'providers:clear-api-key',
  providersTest: 'providers:test',
  providersModels: 'providers:models',

  oauthStart: 'oauth:start',
  oauthCancel: 'oauth:cancel',
  oauthStatus: 'oauth:status',
  oauthDisconnect: 'oauth:disconnect',
  oauthEvent: 'oauth:event',

  chatSend: 'chat:send',
  chatAbort: 'chat:abort',
  chatEvent: 'chat:event',

  conversationsList: 'conversations:list',
  conversationsGet: 'conversations:get',
  conversationsSave: 'conversations:save',
  conversationsDelete: 'conversations:delete',

  duelRun: 'duel:run',

  interviewGenerate: 'interview:generate',
  interviewEvaluate: 'interview:evaluate',
  interviewSummary: 'interview:summary',

  autotypeStatus: 'autotype:status',
  autotypeArm: 'autotype:arm',
  autotypeStart: 'autotype:start',
  autotypePause: 'autotype:pause',
  autotypeResume: 'autotype:resume',
  autotypeStop: 'autotype:stop',
  autotypeEvent: 'autotype:event',
} as const;

export interface AddProviderArgs {
  kind: ProviderKind;
  label?: string;
  authMethod: AuthMethod;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  oauth?: {
    authorizeUrl: string;
    tokenUrl: string;
    scopes: string[];
    clientId: string;
    clientSecret?: string;
    extraAuthParams?: Record<string, string>;
  };
}

export interface UpdateProviderArgs {
  id: string;
  patch: Partial<{
    label: string;
    baseUrl: string;
    model: string;
    models: string[];
    temperature: number;
    maxTokens: number;
    systemPrompt: string;
    authMethod: AuthMethod;
    oauth: {
      authorizeUrl: string;
      tokenUrl: string;
      scopes: string[];
      clientId: string;
      clientSecret?: string;
      extraAuthParams?: Record<string, string>;
    };
  }>;
}

export interface InterviewGenerateArgs {
  providerId: string;
  category: InterviewCategory;
  difficulty: InterviewDifficulty;
  count: number;
}

export interface InterviewEvaluateArgs {
  providerId: string;
  question: InterviewQuestion;
  answer: string;
}

export interface ChatSendResponse {
  requestId: string;
  /** Resolves when the stream finishes; the deltas arrive through `chat:event`. */
  done: Promise<Result<{ text: string; model: string; usage?: TokenUsage; elapsedMs: number }>>;
}

/** The API exposed on `window.mukesh` by the preload script. */
export interface MukeshBridge {
  app: {
    info(): Promise<AppInfo>;
    openExternal(url: string): Promise<Result<true>>;
    showLogs(): Promise<Result<true>>;
    windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>;
    quit(): Promise<void>;
    diagnostics(): Promise<Result<string>>;
    wipeData(scope: 'credentials' | 'conversations' | 'all'): Promise<Result<true>>;
    onNavigate(handler: (payload: { view: string; newChat?: boolean }) => void): () => void;
    onDataWiped(handler: (payload: { scope: string }) => void): () => void;
  };
  settings: {
    get(): Promise<PublicSettings>;
    update(patch: Partial<Settings>): Promise<PublicSettings>;
    reset(): Promise<PublicSettings>;
    acceptConsent(consent: LegalConsent): Promise<Result<PublicSettings>>;
    setHotkeys(hotkeys: HotkeyConfig): Promise<Result<HotkeyRegistrationResult>>;
  };
  providers: {
    list(): Promise<PublicProvider[]>;
    catalogue(): Promise<ProviderCatalogueEntry[]>;
    add(args: AddProviderArgs): Promise<Result<PublicProvider>>;
    update(args: UpdateProviderArgs): Promise<Result<PublicProvider>>;
    remove(id: string): Promise<Result<PublicProvider[]>>;
    setApiKey(id: string, apiKey: string): Promise<Result<PublicProvider>>;
    clearApiKey(id: string): Promise<Result<PublicProvider>>;
    test(id: string): Promise<Result<PublicProvider>>;
    refreshModels(id: string): Promise<Result<string[]>>;
  };
  oauth: {
    start(id: string): Promise<Result<OAuthState>>;
    cancel(id: string): Promise<Result<OAuthState>>;
    status(id: string): Promise<OAuthState>;
    disconnect(id: string): Promise<Result<PublicProvider>>;
    onEvent(handler: (state: OAuthState) => void): () => void;
  };
  chat: {
    send(args: ChatSendArgs): Promise<Result<{ requestId: string }>>;
    abort(requestId: string): Promise<Result<true>>;
    onEvent(handler: (event: ChatEvent) => void): () => void;
  };
  conversations: {
    list(): Promise<Conversation[]>;
    get(id: string): Promise<Conversation | null>;
    save(conversation: Conversation): Promise<Result<Conversation>>;
    remove(id: string): Promise<Result<true>>;
  };
  duel: {
    run(args: DuelRunArgs): Promise<Result<DuelSessionResult>>;
  };
  interview: {
    generate(args: InterviewGenerateArgs): Promise<Result<InterviewQuestion[]>>;
    evaluate(args: InterviewEvaluateArgs): Promise<Result<InterviewAnswerFeedback>>;
    summary(session: InterviewSession): Promise<Result<string>>;
  };
  autotype: {
    status(): Promise<AutotypeStatus>;
    arm(text: string): Promise<Result<AutotypeStatus>>;
    start(): Promise<Result<AutotypeStatus>>;
    pause(): Promise<Result<AutotypeStatus>>;
    resume(): Promise<Result<AutotypeStatus>>;
    stop(): Promise<Result<AutotypeStatus>>;
    onEvent(handler: (event: AutotypeEvent) => void): () => void;
  };
}

export function toSerializedError(
  error: unknown,
  fallback: { code?: SerializedError['code']; message?: string; providerId?: string } = {},
): SerializedError {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    const candidate = error as Partial<SerializedError>;
    return {
      code: candidate.code ?? 'unknown',
      message: candidate.message ?? 'Unexpected error',
      retryable: candidate.retryable ?? false,
      providerId: candidate.providerId,
      status: candidate.status,
      detail: candidate.detail,
    };
  }
  if (error instanceof Error) {
    return {
      code: fallback.code ?? 'unknown',
      message: fallback.message ?? error.message,
      retryable: false,
      providerId: fallback.providerId,
      detail: error.message,
    };
  }
  return {
    code: fallback.code ?? 'unknown',
    message: fallback.message ?? 'Unexpected error',
    retryable: false,
    providerId: fallback.providerId,
  };
}
