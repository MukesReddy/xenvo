import { catalogueFor } from '../../shared/providers';
import type { ChatMessage, ProviderKind, TokenUsage } from '../../shared/types';

export interface AdapterCredentials {
  apiKey?: string;
  accessToken?: string;
}

export interface ChatRequestOptions {
  model: string;
  /** System prompt, sent through each API's native system channel. */
  system: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  jsonMode?: boolean;
}

export interface AdapterCall {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface DecodedChunk {
  delta?: string;
  usage?: TokenUsage;
  error?: string;
  finishReason?: string;
}

export interface Adapter {
  kind: ProviderKind;
  defaultBaseUrl: string | null;
  requiresApiKey: boolean;
  buildChatRequest(baseUrl: string, credentials: AdapterCredentials, options: ChatRequestOptions): AdapterCall;
  decodeChunk(payload: unknown): DecodedChunk;
  buildModelsRequest(baseUrl: string, credentials: AdapterCredentials): AdapterCall;
  parseModels(payload: unknown): string[];
}

export function joinUrl(base: string, suffix: string): string {
  const trimmedBase = base.replace(/\/+$/, '');
  const trimmedSuffix = suffix.replace(/^\/+/, '');
  return `${trimmedBase}/${trimmedSuffix}`;
}

function bearer(credentials: AdapterCredentials): string | null {
  const token = credentials.accessToken ?? credentials.apiKey;
  return token ? `Bearer ${token}` : null;
}

function authHeader(credentials: AdapterCredentials): Record<string, string> {
  const header = bearer(credentials);
  return header ? { Authorization: header } : {};
}

/**
 * OpenAI reasoning models reject `temperature` and require
 * `max_completion_tokens`; everything else uses the classic fields.
 */
function isReasoningModel(model: string): boolean {
  return /^(o\d|gpt-5)/i.test(model);
}

const openAiCompatible = (kind: ProviderKind, requiresApiKey: boolean): Adapter => ({
  kind,
  defaultBaseUrl: catalogueFor(kind).defaultBaseUrl,
  requiresApiKey,
  buildChatRequest(baseUrl, credentials, options) {
    const messages: { role: string; content: string }[] = [];
    if (options.system.trim()) messages.push({ role: 'system', content: options.system });
    for (const message of options.messages) {
      if (message.role === 'system') continue;
      messages.push({ role: message.role, content: message.content });
    }
    const reasoning = isReasoningModel(options.model);
    const body: Record<string, unknown> = {
      model: options.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: options.maxTokens,
    };
    if (reasoning) {
      delete body.max_tokens;
      body.max_completion_tokens = options.maxTokens;
    } else {
      body.temperature = options.temperature;
    }
    if (options.jsonMode) body.response_format = { type: 'json_object' };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...authHeader(credentials),
    };
    if (kind === 'openrouter') {
      headers['HTTP-Referer'] = 'https://localhost/mukesh';
      headers['X-Title'] = 'Mukesh';
    }
    return { url: joinUrl(baseUrl, 'chat/completions'), headers, body };
  },
  decodeChunk(payload) {
    if (!isRecord(payload)) return {};
    if (payload.error) return { error: describeError(payload.error) };
    const choices = payload.choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const choice = choices[0] as Record<string, unknown>;
      const delta = choice.delta as Record<string, unknown> | undefined;
      const content =
        (typeof delta?.content === 'string' ? delta.content : undefined) ??
        (typeof choice.text === 'string' ? choice.text : undefined);
      const usage = isRecord(payload.usage) ? mapOpenAiUsage(payload.usage) : undefined;
      return {
        delta: content,
        usage,
        finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : undefined,
      };
    }
    if (isRecord(payload.usage)) return { usage: mapOpenAiUsage(payload.usage) };
    return {};
  },
  buildModelsRequest(baseUrl, credentials) {
    return { url: joinUrl(baseUrl, 'models'), headers: { ...authHeader(credentials) }, body: undefined };
  },
  parseModels(payload) {
    if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
    return payload.data
      .map((entry) => (isRecord(entry) && typeof entry.id === 'string' ? entry.id : null))
      .filter((id): id is string => Boolean(id))
      .sort();
  },
});

const anthropic: Adapter = {
  kind: 'anthropic',
  defaultBaseUrl: catalogueFor('anthropic').defaultBaseUrl,
  requiresApiKey: true,
  buildChatRequest(baseUrl, credentials, options) {
    const messages = options.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({ role: message.role === 'assistant' ? 'assistant' : 'user', content: message.content }));
    const system = options.jsonMode
      ? `${options.system}\n\nRespond with a single valid JSON object and nothing else.`
      : options.system;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
    };
    if (credentials.apiKey) headers['x-api-key'] = credentials.apiKey;
    else if (credentials.accessToken) headers.Authorization = `Bearer ${credentials.accessToken}`;
    return {
      url: joinUrl(baseUrl, 'messages'),
      headers,
      body: {
        model: options.model,
        max_tokens: options.maxTokens,
        temperature: options.temperature,
        ...(system.trim() ? { system } : {}),
        messages: messages.length > 0 ? messages : [{ role: 'user', content: '(empty)' }],
        stream: true,
      },
    };
  },
  decodeChunk(payload) {
    if (!isRecord(payload)) return {};
    const type = typeof payload.type === 'string' ? payload.type : '';
    if (type === 'error') return { error: describeError(payload.error ?? payload) };
    if (type === 'content_block_delta') {
      const delta = payload.delta as Record<string, unknown> | undefined;
      const text = delta && typeof delta.text === 'string' ? delta.text : undefined;
      return text ? { delta: text } : {};
    }
    if (type === 'message_start') {
      const message = payload.message as Record<string, unknown> | undefined;
      const usage = message && isRecord(message.usage) ? mapAnthropicUsage(message.usage) : undefined;
      return usage ? { usage } : {};
    }
    if (type === 'message_delta') {
      const usage = isRecord(payload.usage) ? mapAnthropicUsage(payload.usage) : undefined;
      const delta = payload.delta as Record<string, unknown> | undefined;
      return {
        usage,
        finishReason: delta && typeof delta.stop_reason === 'string' ? delta.stop_reason : undefined,
      };
    }
    return {};
  },
  buildModelsRequest(baseUrl, credentials) {
    const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
    if (credentials.apiKey) headers['x-api-key'] = credentials.apiKey;
    else if (credentials.accessToken) headers.Authorization = `Bearer ${credentials.accessToken}`;
    return { url: joinUrl(baseUrl, 'models?limit=100'), headers, body: undefined };
  },
  parseModels(payload) {
    if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
    return payload.data
      .map((entry) => (isRecord(entry) && typeof entry.id === 'string' ? entry.id : null))
      .filter((id): id is string => Boolean(id))
      .sort();
  },
};

const gemini: Adapter = {
  kind: 'google',
  defaultBaseUrl: catalogueFor('google').defaultBaseUrl,
  requiresApiKey: true,
  buildChatRequest(baseUrl, credentials, options) {
    const contents = options.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (credentials.accessToken) headers.Authorization = `Bearer ${credentials.accessToken}`;
    else if (credentials.apiKey) headers['x-goog-api-key'] = credentials.apiKey;
    const generationConfig: Record<string, unknown> = {
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
    };
    if (options.jsonMode) generationConfig.responseMimeType = 'application/json';
    const body: Record<string, unknown> = {
      contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: '(empty)' }] }],
      generationConfig,
    };
    if (options.system.trim()) body.systemInstruction = { parts: [{ text: options.system }] };
    const model = options.model.replace(/^models\//, '');
    return {
      url: joinUrl(
        baseUrl,
        `models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      ),
      headers,
      body,
    };
  },
  decodeChunk(payload) {
    if (!isRecord(payload)) return {};
    if (payload.error) return { error: describeError(payload.error) };
    const usage = isRecord(payload.usageMetadata) ? mapGeminiUsage(payload.usageMetadata) : undefined;
    const candidates = payload.candidates;
    if (!Array.isArray(candidates) || candidates.length === 0) return usage ? { usage } : {};
    const candidate = candidates[0] as Record<string, unknown>;
    const content = candidate.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    let text = '';
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (isRecord(part) && typeof part.text === 'string') text += part.text;
      }
    }
    const finishReason = typeof candidate.finishReason === 'string' ? candidate.finishReason : undefined;
    return { delta: text || undefined, usage, finishReason };
  },
  buildModelsRequest(baseUrl, credentials) {
    const headers: Record<string, string> = {};
    if (credentials.accessToken) headers.Authorization = `Bearer ${credentials.accessToken}`;
    else if (credentials.apiKey) headers['x-goog-api-key'] = credentials.apiKey;
    return { url: joinUrl(baseUrl, 'models?pageSize=200'), headers, body: undefined };
  },
  parseModels(payload) {
    if (!isRecord(payload) || !Array.isArray(payload.models)) return [];
    return payload.models
      .filter((entry) => {
        if (!isRecord(entry) || typeof entry.name !== 'string') return false;
        const methods = entry.supportedGenerationMethods;
        return !Array.isArray(methods) || methods.includes('generateContent');
      })
      .map((entry) => (entry as { name: string }).name.replace(/^models\//, ''))
      .sort();
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function describeError(value: unknown): string {
  if (typeof value === 'string') return value;
  if (isRecord(value)) {
    if (typeof value.message === 'string') return value.message;
    if (typeof value.status === 'string') return value.status;
  }
  return 'The provider reported an error mid-stream.';
}

function mapOpenAiUsage(usage: Record<string, unknown>): TokenUsage {
  return {
    promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
    completionTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
    totalTokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined,
  };
}

function mapAnthropicUsage(usage: Record<string, unknown>): TokenUsage {
  const prompt = typeof usage.input_tokens === 'number' ? usage.input_tokens : undefined;
  const completion = typeof usage.output_tokens === 'number' ? usage.output_tokens : undefined;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: prompt !== undefined || completion !== undefined ? (prompt ?? 0) + (completion ?? 0) : undefined,
  };
}

function mapGeminiUsage(usage: Record<string, unknown>): TokenUsage {
  return {
    promptTokens: typeof usage.promptTokenCount === 'number' ? usage.promptTokenCount : undefined,
    completionTokens: typeof usage.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : undefined,
    totalTokens: typeof usage.totalTokenCount === 'number' ? usage.totalTokenCount : undefined,
  };
}

export function adapterFor(kind: ProviderKind): Adapter {
  switch (kind) {
    case 'openai':
      return openAiCompatible('openai', true);
    case 'openrouter':
      return openAiCompatible('openrouter', true);
    case 'deepseek':
      return openAiCompatible('deepseek', true);
    case 'custom':
      return openAiCompatible('custom', false);
    case 'anthropic':
      return anthropic;
    case 'google':
      return gemini;
    default: {
      const exhaustive: never = kind;
      throw new Error(`Unsupported provider kind: ${String(exhaustive)}`);
    }
  }
}
