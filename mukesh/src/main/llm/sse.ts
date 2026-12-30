/**
 * Minimal Server-Sent Events reader. Works on the web ReadableStream returned by
 * Node's fetch (undici), so no extra dependency is needed.
 */
export interface SseEvent {
  event?: string;
  data: string;
}

export async function* readSse(
  stream: ReadableStream<Uint8Array> | null,
): AsyncGenerator<SseEvent, void, unknown> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator = findSeparator(buffer);
      while (separator) {
        const rawEvent = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator.length);
        const parsed = parseEventBlock(rawEvent);
        if (parsed && parsed.data.length > 0) yield parsed;
        separator = findSeparator(buffer);
      }
    }
    buffer += decoder.decode();
    const trailing = parseEventBlock(buffer);
    if (trailing && trailing.data.length > 0) yield trailing;
  } finally {
    reader.releaseLock();
  }
}

function findSeparator(buffer: string): { index: number; length: number } | null {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (lf === -1 && crlf === -1) return null;
  if (lf === -1) return { index: crlf, length: 4 };
  if (crlf === -1) return { index: lf, length: 2 };
  return lf < crlf ? { index: lf, length: 2 } : { index: crlf, length: 4 };
}

export function parseEventBlock(block: string): SseEvent | null {
  const lines = block.split(/\r?\n/);
  const dataLines: string[] = [];
  let event: string | undefined;
  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') dataLines.push(value);
    else if (field === 'event') event = value;
  }
  if (dataLines.length === 0) return null;
  return event ? { event, data: dataLines.join('\n') } : { data: dataLines.join('\n') };
}
