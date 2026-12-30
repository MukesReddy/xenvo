import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatService } from '../src/main/llm/service';
import { CREDENTIAL_KEYS, SecureStore } from '../src/main/secureStore';
import { cleanup, jsonResponse, openAiFrames, plainCipher, provider, settingsWith, sseResponse, tempDir } from './helpers';
import type { Settings } from '../src/shared/types';

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

interface Harness {
  service: ChatService;
  credentials: SecureStore;
  providerId: string;
  setSettings: (next: Settings) => void;
  fetchMock: ReturnType<typeof vi.fn>;
}

function harness(options: {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  providerOverrides?: Record<string, unknown>;
  ensureOAuthToken?: (providerId: string) => Promise<string | null>;
  timeoutMs?: number;
}): Harness {
  const directory = tempDir('chat');
  directories.push(directory);
  const credentials = new SecureStore({
    filePath: path.join(directory, 'credentials.enc.json'),
    cipher: plainCipher(),
  });
  const record = provider(options.providerOverrides ?? {});
  credentials.set(CREDENTIAL_KEYS.apiKey(record.id), 'sk-test-key');
  let current = settingsWith([record]);
  const fetchMock = vi.fn(options.fetchImpl);
  const service = new ChatService({
    credentials,
    getSettings: () => current,
    ensureOAuthToken: options.ensureOAuthToken ?? (async () => null),
    fetchImpl: fetchMock as unknown as typeof fetch,
    timeoutMs: options.timeoutMs ?? 5000,
  });
  return {
    service,
    credentials,
    providerId: record.id,
    fetchMock,
    setSettings: (next) => {
      current = next;
    },
  };
}

const userMessage = { id: 'm1', role: 'user' as const, content: 'Hi', createdAt: 0 };

describe('ChatService streaming', () => {
  it('streams deltas, accumulates text and reports usage', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () =>
        sseResponse(openAiFrames(['Hello', ', ', 'world'], { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 })),
    });
    const deltas: string[] = [];
    const result = await service.streamChat({
      providerId,
      messages: [userMessage],
      onDelta: (text) => deltas.push(text),
    });
    expect(deltas).toEqual(['Hello', ', ', 'world']);
    expect(result.text).toBe('Hello, world');
    expect(result.usage).toEqual({ promptTokens: 7, completionTokens: 3, totalTokens: 10 });
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(result.model).toBe('gpt-4o');
  });

  it('sends the stored API key and the configured system prompt', async () => {
    const { service, providerId, fetchMock } = harness({
      fetchImpl: async () => sseResponse(openAiFrames(['ok'])),
      providerOverrides: { systemPrompt: 'Be brief.' },
    });
    await service.streamChat({ providerId, messages: [userMessage] });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-key');
    const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] };
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
  });

  it('rejects an unknown provider', async () => {
    const { service, providerId } = harness({ fetchImpl: async () => sseResponse(openAiFrames(['x'])) });
    await expect(service.streamChat({ providerId: 'nope', messages: [userMessage] })).rejects.toMatchObject({
      code: 'not_configured',
    });
  });

  it('rejects a provider with no stored key', async () => {
    const { service, providerId, credentials } = harness({ fetchImpl: async () => sseResponse(openAiFrames(['x'])) });
    credentials.clear();
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({
      code: 'not_configured',
    });
  });

  it('maps an invalid key to an auth error carrying the provider message', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => jsonResponse({ error: { message: 'Incorrect API key provided' } }, 401),
    });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({
      code: 'auth',
      message: 'Incorrect API key provided',
      providerId,
    });
  });

  it('marks rate limits as retryable', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => jsonResponse({ error: { message: 'Rate limit reached' } }, 429),
    });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({
      code: 'rate_limit',
      retryable: true,
    });
  });

  it('accepts a gateway that ignores stream:true', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => jsonResponse({ choices: [{ message: { content: 'non-streamed answer' } }] }),
    });
    const result = await service.streamChat({ providerId, messages: [userMessage] });
    expect(result.text).toBe('non-streamed answer');
  });

  it('parses Anthropic-shaped streams through the same service', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () =>
        sseResponse([
          `data: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 4, output_tokens: 0 } } })}\n\n`,
          `data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude says hi' } })}\n\n`,
          `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 6 } })}\n\n`,
        ]),
      providerOverrides: { kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' },
    });
    const result = await service.streamChat({ providerId, messages: [userMessage] });
    expect(result.text).toBe('Claude says hi');
    expect(result.usage?.completionTokens).toBe(6);
  });

  it('reports a parse error for a malformed stream frame', async () => {
    const { service, providerId } = harness({ fetchImpl: async () => sseResponse(['data: {not json}\n\n']) });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({ code: 'parse' });
  });

  it('reports a parse error when the provider streams nothing', async () => {
    const { service, providerId } = harness({ fetchImpl: async () => sseResponse(['data: [DONE]\n\n']) });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({ code: 'parse' });
  });

  it('surfaces a mid-stream provider error frame', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => sseResponse([`data: ${JSON.stringify({ error: { message: 'upstream exploded' } })}\n\n`]),
    });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({
      code: 'server',
      message: 'upstream exploded',
    });
  });

  it('honours caller cancellation', async () => {
    const controller = new AbortController();
    const { service, providerId } = harness({
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
          setTimeout(() => controller.abort(), 5);
        }),
    });
    await expect(
      service.streamChat({ providerId, messages: [userMessage], signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'aborted' });
  });

  it('enforces the request timeout', async () => {
    const { service, providerId } = harness({
      timeoutMs: 30,
      fetchImpl: (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('ChatService OAuth credentials', () => {
  it('uses the access token and no API key header', async () => {
    const { service, providerId, fetchMock } = harness({
      fetchImpl: async () => sseResponse(openAiFrames(['ok'])),
      providerOverrides: { authMethod: 'oauth', kind: 'custom', baseUrl: 'https://gateway.example.com/v1' },
      ensureOAuthToken: async () => 'oauth-access-token',
    });
    await service.streamChat({ providerId, messages: [userMessage] });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer oauth-access-token');
  });

  it('fails with an auth error when the account must be reconnected', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => sseResponse(openAiFrames(['ok'])),
      providerOverrides: { authMethod: 'oauth', kind: 'custom', baseUrl: 'https://gateway.example.com/v1' },
      ensureOAuthToken: async () => null,
    });
    await expect(service.streamChat({ providerId, messages: [userMessage] })).rejects.toMatchObject({ code: 'auth' });
  });
});

describe('ChatService model discovery and probes', () => {
  it('lists models from the provider', async () => {
    const { service, providerId } = harness({
      fetchImpl: async () => jsonResponse({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] }),
    });
    await expect(service.listModels(providerId)).resolves.toEqual(['gpt-4o', 'gpt-4o-mini']);
  });

  it('maps a 401 while listing models', async () => {
    const { service, providerId } = harness({ fetchImpl: async () => jsonResponse({ error: { message: 'bad key' } }, 401) });
    await expect(service.listModels(providerId)).rejects.toMatchObject({ code: 'auth' });
  });

  it('falls back to a completion probe when /models is unsupported', async () => {
    let call = 0;
    const { service, providerId } = harness({
      fetchImpl: async () => {
        call += 1;
        if (call === 1) return new Response('not found', { status: 404 });
        return sseResponse(openAiFrames(['ok']));
      },
    });
    const result = await service.testConnection(providerId);
    expect(result.models).toEqual([]);
    expect(result.detail).toContain('ok');
    expect(call).toBe(2);
  });

  it('requires a base URL for custom providers', async () => {
    const directory = tempDir('chat-custom');
    directories.push(directory);
    const credentials = new SecureStore({ filePath: path.join(directory, 'c.json'), cipher: plainCipher() });
    const record = provider({ kind: 'custom', baseUrl: undefined, label: 'Gateway' });
    const service = new ChatService({
      credentials,
      getSettings: () => settingsWith([record]),
      ensureOAuthToken: async () => null,
      fetchImpl: (async () => jsonResponse({})) as unknown as typeof fetch,
    });
    await expect(service.streamChat({ providerId: record.id, messages: [userMessage] })).rejects.toMatchObject({
      code: 'not_configured',
    });
  });
});
