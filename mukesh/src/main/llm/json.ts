import { ProviderError } from './errors';

/**
 * Models sometimes wrap JSON in prose or code fences. This extracts the first
 * balanced JSON object/array and parses it, and fails loudly when there is
 * nothing usable so the UI can show a real error instead of empty state.
 */
export function parseJsonLoose<T = unknown>(text: string): T {
  const withoutFences = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const candidates = [withoutFences];

  const objectStart = withoutFences.indexOf('{');
  const objectEnd = withoutFences.lastIndexOf('}');
  if (objectStart !== -1 && objectEnd > objectStart) {
    candidates.push(withoutFences.slice(objectStart, objectEnd + 1));
  }
  const arrayStart = withoutFences.indexOf('[');
  const arrayEnd = withoutFences.lastIndexOf(']');
  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    candidates.push(withoutFences.slice(arrayStart, arrayEnd + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      continue;
    }
  }
  throw new ProviderError('parse', 'The model did not return valid JSON. Try again or pick another model.', {
    detail: text.slice(0, 300),
  });
}

export function clampString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

export function stringArray(value: unknown, limit = 8): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0)
    .slice(0, limit);
}
