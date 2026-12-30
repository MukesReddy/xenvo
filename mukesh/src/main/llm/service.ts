import { adapterFor, type AdapterCredentials } from './adapters';
import { readSse } from './sse';
import { ProviderError, fromHttpResponse, fromUnknown } from './errors';
import { CREDENTIAL_KEYS, type SecureStore } from '../secureStore';
import type { ChatMessage, ProviderRecord, Settings, TokenUsage } from '../../shared/types';

export interface ChatServiceDeps {
  credentials: SecureStore;
  getSettings: () => Settings;
  /** Returns a fresh OAuth access token, refreshing if needed, or null when disconnected. */
  ensureOAuthToken: (providerId: string) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  logger?: {
    info: (message: string, meta?: Record<string, unknown>) => void;
    warn: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
    debug: (message: string, meta?: Record<string, unknown>) => void;
  };
}

export interface StreamChatArgs {
  providerId: string;
  messages: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface StreamChatResult {
  text: string;
  model: string;
  usage?: TokenUsage;
  elapsedMs: number;
}

export function baseUrlFor(provider: ProviderRecord): string {
  const fromCatalogue = adapterFor(provider.kind).defaultBaseUrl;
  const base = provider.baseUrl ?? fromCatalogue;
  if (!base) {
    throw new ProviderError('not_configured', 'This provider needs a base URL (for example https://api.example.com/v1).', {
      providerId: provider.id,
    });
  }
  return base;
}

/**
 * Single place where provider traffic happens: credential resolution, request
 * building, SSE decoding, cancellation and error normalisation.
 */
export class ChatService {
  private readonly deps: ChatServiceDeps;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(deps: ChatServiceDeps) {
    this.deps = deps;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
    this.timeoutMs = deps.timeoutMs ?? 120_000;
    this.now = deps.now ?? (() => Date.now());
  }

  provider(providerId: string): ProviderRecord {
    const provider = this.deps.getSettings().providers.find((entry) => entry.id === providerId);
    if (!provider) {
      throw new ProviderError('not_configured', 'That provider is no longer configured.', { providerId });
    }
    return provider;
  }

  async credentialsFor(provider: ProviderRecord): Promise<AdapterCredentials> {
    if (provider.authMethod === 'oauth') {
      const accessToken = await this.deps.ensureOAuthToken(provider.id);
      if (!accessToken) {
        throw new ProviderError(
          'auth',
          'This provider is not connected. Reconnect the account in Providers, or switch it to an API key.',
          { providerId: provider.id },
        );
      }
      return { accessToken };
    }
    const apiKey = this.deps.credentials.get(CREDENTIAL_KEYS.apiKey(provider.id));
    if (!apiKey && adapterFor(provider.kind).requiresApiKey) {
      throw new ProviderError('not_configured', 'Add an API key for this provider first.', {
        providerId: provider.id,
      });
    }
    return apiKey ? { apiKey } : {};
  }

  /** Streams a completion, calling `onDelta` for each text fragment. */
  async streamChat(args: StreamChatArgs): Promise<StreamChatResult> {
    const provider = this.provider(args.providerId);
    const adapter = adapterFor(provider.kind);
    const credentials = await this.credentialsFor(provider);
    const model = provider.model;
    const system = args.systemPrompt ?? provider.systemPrompt;
    const call = adapter.buildChatRequest(baseUrlFor(provider), credentials, {
      model,
      system,
      messages: args.messages,
      temperature: args.temperature ?? provider.temperature,
      maxTokens: args.maxTokens ?? provider.maxTokens,
      jsonMode: args.jsonMode ?? false,
    });

    const controller = new AbortController();
    let abortedByTimeout = false;
    const timer = setTimeout(() => {
      abortedByTimeout = true;
      controller.abort();
    }, this.timeoutMs);
    const onAbort = () => controller.abort();
    args.signal?.addEventListener('abort', onAbort);
    const startedAt = this.now();

    try {
      this.deps.logger?.debug('provider request', {
        providerId: provider.id,
        kind: provider.kind,
        model,
        messages: args.messages.length,
      });
      const response = await this.fetchImpl(call.url, {
        method: 'POST',
        headers: call.headers,
        body: JSON.stringify(call.body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await safeText(response);
        throw fromHttpResponse(response.status, bodyText, provider.id);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('text/event-stream')) {
        // Some gateways ignore `stream: true` and return one JSON document.
        const bodyText = await safeText(response);
        const text = extractNonStreamingText(bodyText);
        if (text === null) {
          throw new ProviderError('parse', 'The provider returned an unexpected response shape.', {
            providerId: provider.id,
            detail: bodyText.slice(0, 500),
          });
        }
        args.onDelta?.(text);
        return { text, model, elapsedMs: this.now() - startedAt };
      }

      let text = '';
      let usage: TokenUsage | undefined;
      for await (const event of readSse(response.body)) {
        const data = event.data.trim();
        if (!data || data === '[DONE]') continue;
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          throw new ProviderError('parse', 'The provider sent a malformed stream event.', {
            providerId: provider.id,
            detail: data.slice(0, 300),
          });
        }
        const decoded = adapter.decodeChunk(payload);
        if (decoded.error) {
          throw new ProviderError('server', decoded.error, { providerId: provider.id, retryable: true });
        }
        if (decoded.usage) usage = mergeUsage(usage, decoded.usage);
        if (decoded.delta) {
          text += decoded.delta;
          args.onDelta?.(decoded.delta);
        }
      }

      if (!text.trim()) {
        throw new ProviderError('parse', 'The provider returned an empty response.', {
          providerId: provider.id,
        });
      }
      this.deps.logger?.debug('provider response complete', {
        providerId: provider.id,
        characters: text.length,
        elapsedMs: this.now() - startedAt,
      });
      return usage ? { text, model, usage, elapsedMs: this.now() - startedAt } : { text, model, elapsedMs: this.now() - startedAt };
    } catch (error) {
      if (abortedByTimeout) {
        throw new ProviderError('timeout', 'The provider did not respond in time.', {
          retryable: true,
          providerId: provider.id,
        });
      }
      throw fromUnknown(error, provider.id);
    } finally {
      clearTimeout(timer);
      args.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Convenience wrapper used by Duel and Interview. */
  async complete(args: StreamChatArgs): Promise<StreamChatResult> {
    return this.streamChat(args);
  }

  async listModels(providerId: string): Promise<string[]> {
    const provider = this.provider(providerId);
    const adapter = adapterFor(provider.kind);
    const credentials = await this.credentialsFor(provider);
    const call = adapter.buildModelsRequest(baseUrlFor(provider), credentials);
    try {
      const response = await this.fetchImpl(call.url, {
        method: 'GET',
        headers: call.headers,
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        throw fromHttpResponse(response.status, await safeText(response), provider.id);
      }
      const payload = (await response.json()) as unknown;
      return adapter.parseModels(payload);
    } catch (error) {
      throw fromUnknown(error, provider.id);
    }
  }

  /**
   * Verifies credentials without spending generation tokens: a model listing is
   * enough to prove the key/OAuth token is accepted. Falls back to a one-token
   * completion for gateways that do not implement /models.
   */
  async testConnection(providerId: string): Promise<{ models: string[]; detail: string }> {
    const provider = this.provider(providerId);
    try {
      const models = await this.listModels(providerId);
      if (models.length > 0) {
        return { models, detail: `Connected. ${models.length} models available.` };
      }
    } catch (error) {
      const providerError = fromUnknown(error, providerId);
      if (providerError.code === 'auth' || providerError.code === 'quota') throw providerError;
      this.deps.logger?.debug('model listing unavailable, falling back to completion probe', {
        providerId,
        code: providerError.code,
      });
    }
    const result = await this.streamChat({
      providerId,
      messages: [{ id: 'probe', role: 'user', content: 'Reply with the single word: ok', createdAt: this.now() }],
      maxTokens: 16,
      temperature: 0,
    });
    return { models: [], detail: `Connected. Probe reply: ${result.text.trim().slice(0, 60)}` };
  }
}

function mergeUsage(current: TokenUsage | undefined, next: TokenUsage): TokenUsage {
  return {
    promptTokens: next.promptTokens ?? current?.promptTokens,
    completionTokens: next.completionTokens ?? current?.completionTokens,
    totalTokens: next.totalTokens ?? current?.totalTokens,
  };
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 4000);
  } catch {
    return '';
  }
}

function extractNonStreamingText(bodyText: string): string | null {
  try {
    const payload = JSON.parse(bodyText) as Record<string, unknown>;
    const choices = payload.choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const message = (choices[0] as Record<string, unknown>).message as Record<string, unknown> | undefined;
      if (message && typeof message.content === 'string') return message.content;
    }
    const content = payload.content;
    if (Array.isArray(content)) {
      let text = '';
      for (const block of content) {
        if (block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
          text += (block as { text: string }).text;
        }
      }
      if (text) return text;
    }
    const candidates = payload.candidates;
    if (Array.isArray(candidates) && candidates.length > 0) {
      const parts = ((candidates[0] as Record<string, unknown>).content as Record<string, unknown> | undefined)
        ?.parts;
      if (Array.isArray(parts)) {
        let text = '';
        for (const part of parts) {
          if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
            text += (part as { text: string }).text;
          }
        }
        if (text) return text;
      }
    }
    return null;
  } catch {
    return null;
  }
}
