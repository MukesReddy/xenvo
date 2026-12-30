import { describe, expect, it } from 'vitest';
import { adapterFor, joinUrl } from '../src/main/llm/adapters';
import type { ChatMessage } from '../src/shared/types';

const messages: ChatMessage[] = [
  { id: '1', role: 'user', content: 'Hello', createdAt: 0 },
  { id: '2', role: 'assistant', content: 'Hi there', createdAt: 0 },
  { id: '3', role: 'user', content: 'Question?', createdAt: 0 },
];

const base = {
  model: 'gpt-4o',
  system: 'Be terse.',
  messages,
  temperature: 0.4,
  maxTokens: 256,
};

describe('URL joining', () => {
  it('does not duplicate or drop slashes', () => {
    expect(joinUrl('https://api.openai.com/v1/', 'chat/completions')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(joinUrl('https://host/v1', '/models')).toBe('https://host/v1/models');
  });
});

describe('OpenAI-compatible adapter', () => {
  const adapter = adapterFor('openai');

  it('builds a streaming chat request with the system message first', () => {
    const call = adapter.buildChatRequest('https://api.openai.com/v1', { apiKey: 'sk-abc' }, base) as {
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    };
    expect(call.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(call.headers.Authorization).toBe('Bearer sk-abc');
    expect(call.headers.Accept).toBe('text/event-stream');
    const bodyMessages = call.body.messages as { role: string; content: string }[];
    expect(bodyMessages[0]).toEqual({ role: 'system', content: 'Be terse.' });
    expect(bodyMessages).toHaveLength(4);
    expect(call.body.stream).toBe(true);
    expect(call.body.stream_options).toEqual({ include_usage: true });
    expect(call.body.temperature).toBe(0.4);
    expect(call.body.max_tokens).toBe(256);
  });

  it('switches to max_completion_tokens and drops temperature for reasoning models', () => {
    const call = adapter.buildChatRequest('https://api.openai.com/v1', { apiKey: 'k' }, {
      ...base,
      model: 'o4-mini',
    }) as { body: Record<string, unknown> };
    expect(call.body.max_completion_tokens).toBe(256);
    expect(call.body.max_tokens).toBeUndefined();
    expect(call.body.temperature).toBeUndefined();
  });

  it('requests a JSON object when jsonMode is set', () => {
    const call = adapter.buildChatRequest('https://api.openai.com/v1', { apiKey: 'k' }, {
      ...base,
      jsonMode: true,
    }) as { body: Record<string, unknown> };
    expect(call.body.response_format).toEqual({ type: 'json_object' });
  });

  it('adds OpenRouter attribution headers only for OpenRouter', () => {
    const openrouter = adapterFor('openrouter').buildChatRequest('https://openrouter.ai/api/v1', { apiKey: 'k' }, base) as {
      headers: Record<string, string>;
    };
    expect(openrouter.headers['X-Title']).toBe('Mukesh');
    expect(openrouter.headers['HTTP-Referer']).toContain('mukesh');
    const openai = adapter.buildChatRequest('https://api.openai.com/v1', { apiKey: 'k' }, base) as {
      headers: Record<string, string>;
    };
    expect(openai.headers['X-Title']).toBeUndefined();
  });

  it('decodes deltas, usage and mid-stream errors', () => {
    expect(
      adapter.decodeChunk({ choices: [{ delta: { content: 'hey' }, finish_reason: null }] }).delta,
    ).toBe('hey');
    expect(adapter.decodeChunk({ choices: [{ delta: {} }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } }).usage).toEqual({
      promptTokens: 10,
      completionTokens: 4,
      totalTokens: 14,
    });
    expect(adapter.decodeChunk({ error: { message: 'boom' } }).error).toBe('boom');
    expect(adapter.decodeChunk(null)).toEqual({});
  });

  it('parses model listings', () => {
    expect(adapter.parseModels({ data: [{ id: 'b' }, { id: 'a' }, { nope: true }] })).toEqual(['a', 'b']);
    expect(adapter.parseModels({})).toEqual([]);
    expect(adapter.parseModels('nonsense')).toEqual([]);
  });
});

describe('Anthropic adapter', () => {
  const adapter = adapterFor('anthropic');

  it('uses x-api-key, the version header and the native system field', () => {
    const call = adapter.buildChatRequest('https://api.anthropic.com/v1', { apiKey: 'sk-ant-x' }, base) as {
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    };
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call.headers['x-api-key']).toBe('sk-ant-x');
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.body.system).toBe('Be terse.');
    expect(call.body.max_tokens).toBe(256);
    const bodyMessages = call.body.messages as { role: string; content: string }[];
    expect(bodyMessages.every((message) => message.role !== 'system')).toBe(true);
    expect(bodyMessages[0]).toEqual({ role: 'user', content: 'Hello' });
  });

  it('falls back to a bearer header for OAuth tokens', () => {
    const call = adapter.buildChatRequest('https://api.anthropic.com/v1', { accessToken: 'oauth-token' }, base) as {
      headers: Record<string, string>;
    };
    expect(call.headers.Authorization).toBe('Bearer oauth-token');
    expect(call.headers['x-api-key']).toBeUndefined();
  });

  it('appends a JSON instruction to the system prompt in jsonMode', () => {
    const call = adapter.buildChatRequest('https://api.anthropic.com/v1', { apiKey: 'k' }, {
      ...base,
      jsonMode: true,
    }) as { body: Record<string, unknown> };
    expect(String(call.body.system)).toContain('JSON object');
  });

  it('decodes content_block_delta and usage frames', () => {
    expect(
      adapter.decodeChunk({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Cl' } }).delta,
    ).toBe('Cl');
    expect(
      adapter.decodeChunk({ type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } }).usage,
    ).toEqual({ promptTokens: 12, completionTokens: 1, totalTokens: 13 });
    expect(
      adapter.decodeChunk({ type: 'message_delta', usage: { output_tokens: 30 }, delta: { stop_reason: 'end_turn' } })
        .usage,
    ).toEqual({ promptTokens: undefined, completionTokens: 30, totalTokens: 30 });
    expect(adapter.decodeChunk({ type: 'error', error: { message: 'overloaded' } }).error).toBe('overloaded');
  });
});

describe('Gemini adapter', () => {
  const adapter = adapterFor('google');

  it('maps roles, builds the stream URL and sends the API key header', () => {
    const call = adapter.buildChatRequest('https://generativelanguage.googleapis.com/v1beta', { apiKey: 'AIza-key' }, {
      ...base,
      model: 'gemini-2.5-pro',
    }) as { url: string; headers: Record<string, string>; body: Record<string, unknown> };
    expect(call.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
    );
    expect(call.headers['x-goog-api-key']).toBe('AIza-key');
    const contents = call.body.contents as { role: string; parts: { text: string }[] }[];
    expect(contents.map((entry) => entry.role)).toEqual(['user', 'model', 'user']);
    expect(call.body.systemInstruction).toEqual({ parts: [{ text: 'Be terse.' }] });
    const config = call.body.generationConfig as Record<string, unknown>;
    expect(config.maxOutputTokens).toBe(256);
    expect(config.temperature).toBe(0.4);
  });

  it('prefers an OAuth bearer token over an API key', () => {
    const call = adapter.buildChatRequest('https://generativelanguage.googleapis.com/v1beta', { accessToken: 'ya29', apiKey: 'AIza' }, base) as {
      headers: Record<string, string>;
    };
    expect(call.headers.Authorization).toBe('Bearer ya29');
    expect(call.headers['x-goog-api-key']).toBeUndefined();
  });

  it('sets a JSON response mime type in jsonMode', () => {
    const call = adapter.buildChatRequest('https://generativelanguage.googleapis.com/v1beta', { apiKey: 'k' }, {
      ...base,
      jsonMode: true,
    }) as { body: { generationConfig: Record<string, unknown> } };
    expect(call.body.generationConfig.responseMimeType).toBe('application/json');
  });

  it('decodes candidate parts and usage metadata', () => {
    expect(
      adapter.decodeChunk({
        candidates: [{ content: { parts: [{ text: 'Gem' }, { text: 'ini' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
      }),
    ).toEqual({
      delta: 'Gemini',
      usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
      finishReason: 'STOP',
    });
    expect(adapter.decodeChunk({ error: { message: 'quota' } }).error).toBe('quota');
  });

  it('filters models that cannot generate content', () => {
    expect(
      adapter.parseModels({
        models: [
          { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
        ],
      }),
    ).toEqual(['gemini-2.5-pro']);
  });
});

describe('provider capabilities', () => {
  it('only marks providers without key requirements as optional', () => {
    expect(adapterFor('custom').requiresApiKey).toBe(false);
    expect(adapterFor('openai').requiresApiKey).toBe(true);
    expect(adapterFor('anthropic').requiresApiKey).toBe(true);
  });

  it('agrees with the shared catalogue on default base URLs', () => {
    expect(adapterFor('deepseek').defaultBaseUrl).toContain('api.deepseek.com');
    expect(adapterFor('custom').defaultBaseUrl).toBeNull();
  });
});
