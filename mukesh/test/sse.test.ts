import { describe, expect, it } from 'vitest';
import { parseEventBlock, readSse } from '../src/main/llm/sse';
import { collect, sseResponse } from './helpers';

describe('SSE parser', () => {
  it('parses a single data line', () => {
    expect(parseEventBlock('data: {"a":1}')).toEqual({ data: '{"a":1}' });
  });

  it('joins multi-line data payloads and ignores comments', () => {
    const event = parseEventBlock('event: message\ndata: line1\ndata: line2\n: keep-alive');
    expect(event).toEqual({ event: 'message', data: 'line1\nline2' });
  });

  it('returns null for blocks without data', () => {
    expect(parseEventBlock(': comment only')).toBeNull();
    expect(parseEventBlock('')).toBeNull();
  });

  it('reassembles events split across chunk boundaries', async () => {
    const response = sseResponse(['data: {"delta":', '"he"}\n', '\ndata: {"delta":"llo"}\n\n']);
    const events = await collect(readSse(response.body));
    expect(events.map((event) => event.data)).toEqual(['{"delta":"he"}', '{"delta":"llo"}']);
  });

  it('handles CRLF framing and a trailing event without a blank line', async () => {
    const response = sseResponse(['data: one\r\n\r\ndata: two\r\n\r\n', 'data: three']);
    const events = await collect(readSse(response.body));
    expect(events.map((event) => event.data)).toEqual(['one', 'two', 'three']);
  });

  it('yields nothing for an empty body', async () => {
    expect(await collect(readSse(null))).toEqual([]);
    expect(await collect(readSse(sseResponse([]).body))).toEqual([]);
  });

  it('survives multi-byte characters split across chunks', async () => {
    const encoder = new TextEncoder();
    const bytes = encoder.encode('data: héllo\n\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 8));
        controller.enqueue(bytes.slice(8));
        controller.close();
      },
    });
    const events = await collect(readSse(stream));
    expect(events[0]?.data).toBe('héllo');
  });
});
