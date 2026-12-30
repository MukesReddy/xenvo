/**
 * Types shared between the Electron main process, the preload bridge and the
 * renderer. Nothing in here may import from `electron` or from Node builtins,
 * because the renderer bundles this file too.
 */

export type ProviderKind =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'openrouter'
  | 'deepseek'
  | 'custom';

export type AuthMethod = 'apiKey' | 'oauth';

export type ThemeMode = 'dark' | 'light';

export type ViewId =
  | 'chat'
  | 'duel'
  | 'interview'
  | 'autotype'
  | 'providers'
  | 'settings'
  | 'about';

export type LogLevel = 'info' | 'debug';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: number;
}

export interface OAuthSettings {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  clientId: string;
  /** True when a client secret is present in the encrypted credential store. */
  hasClientSecret?: boolean;
  extraAuthParams?: Record<string, string>;
}

export interface ProviderRecord {
  id: string;
  kind: ProviderKind;
  label: string;
  authMethod: AuthMethod;
  /** Overrides the catalogue default. Required for `custom`. */
  baseUrl?: string;
  model: string;
  models: string[];
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  oauth?: OAuthSettings;
  createdAt: number;
  updatedAt: number;
}

export type ConnectionState = 'unconfigured' | 'unknown' | 'ok' | 'error';

export interface ProviderStatus {
  state: ConnectionState;
  message?: string;
  checkedAt?: number;
}

/** Provider record projected for the renderer: no secrets, ever. */
export interface PublicProvider {
  id: string;
  kind: ProviderKind;
  label: string;
  authMethod: AuthMethod;
  baseUrl?: string;
  model: string;
  models: string[];
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  oauth?: OAuthSettings;
  hasApiKey: boolean;
  /** Masked, display-only hint such as `sk-…9f2a`. */
  keyHint?: string;
  oauthConnected: boolean;
  status: ProviderStatus;
  createdAt: number;
  updatedAt: number;
}

export interface ProviderCatalogueEntry {
  kind: ProviderKind;
  label: string;
  description: string;
  defaultBaseUrl: string | null;
  requiresBaseUrl: boolean;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  apiKeyDocsUrl: string;
  defaultModel: string;
  models: string[];
  /** Providers that genuinely publish an OAuth flow suitable for third parties. */
  supportsOAuth: boolean;
  oauthNote?: string;
  defaultOAuth?: Omit<OAuthSettings, 'clientId' | 'hasClientSecret'>;
}

export interface HotkeyConfig {
  toggleWindow: string;
  newChat: string;
  autotypePause: string;
  autotypeStop: string;
}

export interface AutotypePreferences {
  /** Characters per second, 1–40. */
  cps: number;
  /** ±% random variation applied to each keystroke delay. */
  jitterPct: number;
  startDelayMs: number;
  linePauseMs: number;
  /** 0–10 %. Simulated typos are corrected with a backspace, for realism in permitted contexts. */
  typoRate: number;
}

export type InterviewCategory =
  | 'technical'
  | 'behavioral'
  | 'system-design'
  | 'coding'
  | 'hr';

export type InterviewDifficulty = 'junior' | 'mid' | 'senior';

export interface InterviewPreferences {
  category: InterviewCategory;
  difficulty: InterviewDifficulty;
  questionsPerSession: number;
}

export interface DuelPreferences {
  rounds: number;
  /** Optional third model used to compare the two candidates. */
  judgeProviderId: string | null;
}

export interface LegalConsent {
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: number;
  /** Explicit, separate acknowledgement of the autotype safety rules. */
  acknowledgedAutotype: boolean;
}

export interface Settings {
  schemaVersion: number;
  theme: ThemeMode;
  accent: 'teal' | 'violet' | 'amber';
  uiScale: number;
  minimizeToTray: boolean;
  closeToTray: boolean;
  launchMinimized: boolean;
  logLevel: LogLevel;
  defaultProviderId: string | null;
  hotkeys: HotkeyConfig;
  autotype: AutotypePreferences;
  duel: DuelPreferences;
  interview: InterviewPreferences;
  consent: LegalConsent | null;
  onboardingComplete: boolean;
  providers: ProviderRecord[];
  hasSeenTour: boolean;
}

/** Settings as the renderer receives them: providers stripped of secrets. */
export interface PublicSettings extends Omit<Settings, 'providers'> {
  providers: PublicProvider[];
}

export interface AppInfo {
  name: string;
  version: string;
  platform: NodeJS.Platform | string;
  electron: string;
  chrome: string;
  node: string;
  isPackaged: boolean;
  userDataPath: string;
  logPath: string;
  encryption: {
    /** DPAPI/Keychain-backed OS encryption is available. */
    osBacked: boolean;
    backend: string;
  };
  autotype: {
    available: boolean;
    backend: string;
    detail: string;
  };
}

export interface ChatSendArgs {
  requestId: string;
  providerId: string;
  messages: ChatMessage[];
  /** Overrides the provider's system prompt for this request. */
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
}

export type ChatEvent =
  | { requestId: string; type: 'delta'; text: string }
  | {
      requestId: string;
      type: 'done';
      text: string;
      model: string;
      usage?: TokenUsage;
      elapsedMs: number;
    }
  | { requestId: string; type: 'error'; error: SerializedError };

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface SerializedError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  providerId?: string;
  status?: number;
  detail?: string;
}

export type ErrorCode =
  | 'auth'
  | 'not_configured'
  | 'rate_limit'
  | 'quota'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'parse'
  | 'unsupported'
  | 'consent_required'
  | 'blocked'
  | 'unavailable'
  | 'unknown';

export interface Conversation {
  id: string;
  title: string;
  providerId: string | null;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface DuelTurn {
  round: number;
  question: string;
  answers: { providerId: string; label: string; text: string; error?: SerializedError }[];
}

export interface DuelEvaluation {
  winner: 'left' | 'right' | 'tie' | 'unrated';
  summary: string;
  leftStrengths: string[];
  rightStrengths: string[];
  leftGaps: string[];
  rightGaps: string[];
}

export interface DuelSessionResult {
  turns: DuelTurn[];
  evaluation: DuelEvaluation | null;
  judgeProviderId: string | null;
}

export interface DuelRunArgs {
  leftProviderId: string;
  rightProviderId: string;
  question: string;
  rounds: number;
  /** Optional third model that compares the final round. */
  judgeProviderId?: string | null;
  /** Continue an existing session by posting a follow-up question. */
  history?: DuelTurn[];
}

export interface InterviewQuestion {
  id: string;
  category: InterviewCategory;
  difficulty: InterviewDifficulty;
  prompt: string;
  /** What a strong answer should cover — never shown to the model that grades it as user input. */
  rubric: string[];
}

export interface InterviewAnswerFeedback {
  score: number;
  verdict: 'weak' | 'adequate' | 'strong' | 'excellent';
  strengths: string[];
  gaps: string[];
  modelAnswer: string;
  followUp: string;
}

export interface InterviewTurn {
  question: InterviewQuestion;
  answer: string;
  feedback: InterviewAnswerFeedback | null;
  createdAt: number;
}

export interface InterviewSession {
  id: string;
  providerId: string;
  category: InterviewCategory;
  difficulty: InterviewDifficulty;
  turns: InterviewTurn[];
  summary: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AutotypeStatus {
  state: 'idle' | 'armed' | 'running' | 'paused' | 'done' | 'cancelled' | 'blocked' | 'unavailable';
  /** Characters already inserted in the current run. */
  progress: number;
  total: number;
  backend: string;
  detail?: string;
  blockedReason?: string;
  startedAt?: number;
}

export type AutotypeEvent =
  | { type: 'status'; status: AutotypeStatus }
  | { type: 'blocked'; reason: string; status: AutotypeStatus }
  | { type: 'done'; status: AutotypeStatus }
  | { type: 'error'; error: SerializedError }
  | { type: 'countdown'; seconds: number };

export interface HotkeyRegistrationResult {
  hotkeys: HotkeyConfig;
  conflicts: { action: keyof HotkeyConfig; accelerator: string; reason: string }[];
}

export interface OAuthState {
  providerId: string;
  status: 'idle' | 'pending' | 'success' | 'error' | 'cancelled';
  message?: string;
  startedAt?: number;
  accountHint?: string;
}

export interface DiagnosticsExport {
  generatedAt: string;
  app: AppInfo;
  settings: Omit<PublicSettings, never>;
  recentLogLines: string[];
}

export interface DuelJudgeResult {
  evaluation: DuelEvaluation;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: SerializedError };
