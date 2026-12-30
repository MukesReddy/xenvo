import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ProviderRecord, Settings } from '../src/shared/types';
import { DEFAULT_SETTINGS } from '../src/shared/settings';

export function tempDir(prefix = 'mukesh'): string {
  const directory = path.join(os.tmpdir(), `${prefix}-${randomUUID()}`);
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

export function cleanup(directory: string): void {
  try {
    fs.rmSync(directory, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export function provider(overrides: Partial<ProviderRecord> = {}): ProviderRecord {
  const now = Date.now();
  return {
    id: overrides.id ?? randomUUID(),
    kind: 'openai',
    label: 'OpenAI',
    authMethod: 'apiKey',
    model: 'gpt-4o',
    models: ['gpt-4o', 'gpt-4o-mini'],
    temperature: 0.7,
    maxTokens: 1024,
    systemPrompt: '',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function settingsWith(providers: ProviderRecord[], overrides: Partial<Settings> = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    providers,
    consent: {
      termsVersion: '2026-01-1',
      privacyVersion: '2026-01-1',
      acceptedAt: Date.now(),
      acknowledgedAutotype: true,
    },
    onboardingComplete: true,
    ...overrides,
  };
}

/** Builds a `text/event-stream` Response from raw SSE frames. */
export function sseResponse(frames: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    ...init,
  });
}

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function openAiFrames(parts: string[], usage?: Record<string, number>): string[] {
  const frames = parts.map(
    (part) => `data: ${JSON.stringify({ choices: [{ delta: { content: part }, finish_reason: null }] })}\n\n`,
  );
  if (usage) frames.push(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
  frames.push('data: [DONE]\n\n');
  return frames;
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

/** Reversible, non-cryptographic cipher so store logic can be tested in isolation. */
export function plainCipher() {
  return {
    backend: 'test-plain',
    osBacked: false,
    encrypt: (value: string) => `t.${Buffer.from(value, 'utf8').toString('base64')}`,
    decrypt: (value: string) => {
      if (!value.startsWith('t.')) throw new Error('bad payload');
      return Buffer.from(value.slice(2), 'base64').toString('utf8');
    },
  };
}
