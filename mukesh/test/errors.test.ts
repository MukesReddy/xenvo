import { describe, expect, it } from 'vitest';
import {
  ProviderError,
  extractProviderMessage,
  fromHttpResponse,
  fromUnknown,
  statusToCode,
} from '../src/main/llm/errors';

describe('provider error normalisation', () => {
  it('maps HTTP statuses to stable error codes', () => {
    expect(statusToCode(401)).toEqual({ code: 'auth', retryable: false });
    expect(statusToCode(403)).toEqual({ code: 'auth', retryable: false });
    expect(statusToCode(402)).toEqual({ code: 'quota', retryable: false });
    expect(statusToCode(429)).toEqual({ code: 'rate_limit', retryable: true });
    expect(statusToCode(404)).toEqual({ code: 'bad_request', retryable: false });
    expect(statusToCode(500)).toEqual({ code: 'server', retryable: true });
    expect(statusToCode(503)).toEqual({ code: 'server', retryable: true });
    expect(statusToCode(418)).toEqual({ code: 'bad_request', retryable: false });
  });

  it('extracts messages from the three provider error shapes', () => {
    expect(extractProviderMessage(JSON.stringify({ error: { message: 'bad key' } }))).toBe('bad key');
    expect(extractProviderMessage(JSON.stringify({ error: [{ message: 'quota gone' }] }))).toBe('quota gone');
    expect(extractProviderMessage(JSON.stringify({ message: 'plain' }))).toBe('plain');
    expect(extractProviderMessage('not json at all')).toBe('not json at all');
    expect(extractProviderMessage('')).toBeUndefined();
  });

  it('upgrades 400s whose body reports exhausted quota', () => {
    const error = fromHttpResponse(
      400,
      JSON.stringify({ error: { message: 'You exceeded your current quota, please check your plan and billing details' } }),
      'prov-1',
    );
    expect(error.code).toBe('quota');
    expect(error.providerId).toBe('prov-1');
    expect(error.message).toContain('exceeded your current quota');
  });

  it('keeps the provider detail for support without leaking the key', () => {
    const error = fromHttpResponse(401, JSON.stringify({ error: { message: 'Incorrect API key provided' } }), 'p');
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.detail).toBe('Incorrect API key provided');
    expect(error.retryable).toBe(false);
  });

  it('classifies aborts, network failures and unknown values', () => {
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    expect(fromUnknown(abort).code).toBe('aborted');

    expect(fromUnknown(new TypeError('fetch failed')).code).toBe('network');
    expect(fromUnknown(new TypeError('fetch failed')).retryable).toBe(true);

    expect(fromUnknown(new Error('socket hang up')).code).toBe('unknown');
    expect(fromUnknown('a string').code).toBe('unknown');
  });

  it('passes ProviderError through unchanged apart from providerId tagging', () => {
    const original = new ProviderError('quota', 'no credit', { retryable: false, status: 402 });
    expect(fromUnknown(original)).toBe(original);
    const tagged = fromUnknown(original, 'prov-9');
    expect(tagged.code).toBe('quota');
    expect(tagged.providerId).toBe('prov-9');
  });
});
