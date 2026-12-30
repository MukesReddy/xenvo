import type { ErrorCode } from '../../shared/types';

export class ProviderError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly providerId?: string;
  readonly detail?: string;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; status?: number; providerId?: string; detail?: string } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.providerId = options.providerId;
    this.detail = options.detail;
  }
}

const FRIENDLY: Record<ErrorCode, string> = {
  auth: 'The provider rejected these credentials. Check the API key or reconnect the account.',
  not_configured: 'This provider is not fully configured yet.',
  rate_limit: 'The provider is rate limiting requests. Wait a moment and try again.',
  quota: 'The provider reports that this account is out of quota or credit.',
  bad_request: 'The provider rejected the request.',
  server: 'The provider had a server error. This is usually temporary.',
  network: 'Could not reach the provider. Check your internet connection or proxy settings.',
  timeout: 'The provider took too long to respond.',
  aborted: 'Request cancelled.',
  parse: 'The provider returned a response that could not be parsed.',
  unsupported: 'This provider does not support that operation.',
  consent_required: 'Accept the terms and privacy policy to continue.',
  blocked: 'Blocked by a safety rule.',
  unavailable: 'This feature is not available on this system.',
  unknown: 'Something went wrong talking to the provider.',
};

export function friendlyMessage(code: ErrorCode): string {
  return FRIENDLY[code];
}

/** Pulls the most human-readable message out of a provider error body. */
export function extractProviderMessage(bodyText: string): string | undefined {
  const trimmed = bodyText.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return messageFromJson(parsed);
  } catch {
    return trimmed.slice(0, 400);
  }
}

function messageFromJson(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  // OAuth 2.0 and Google APIs put the human-readable text in error_description.
  const description = record.error_description;
  if (typeof description === 'string' && description.trim().length > 0) return description;
  const error = record.error;
  if (typeof error === 'string') return error;
  if (Array.isArray(error)) {
    const first = error[0];
    if (first && typeof first === 'object' && 'message' in first) {
      const message = (first as { message?: unknown }).message;
      if (typeof message === 'string') return message;
    }
  }
  if (error && typeof error === 'object') {
    const nested = (error as Record<string, unknown>).message;
    if (typeof nested === 'string') return nested;
    const nestedReason = (error as Record<string, unknown>).status;
    if (typeof nestedReason === 'string') return nestedReason;
  }
  if (typeof record.message === 'string') return record.message;
  if (Array.isArray(record.details)) return undefined;
  return undefined;
}

export function statusToCode(status: number): { code: ErrorCode; retryable: boolean } {
  if (status === 401) return { code: 'auth', retryable: false };
  if (status === 402) return { code: 'quota', retryable: false };
  if (status === 403) return { code: 'auth', retryable: false };
  if (status === 404) return { code: 'bad_request', retryable: false };
  if (status === 408) return { code: 'timeout', retryable: true };
  if (status === 409) return { code: 'server', retryable: true };
  if (status === 413) return { code: 'bad_request', retryable: false };
  if (status === 422) return { code: 'bad_request', retryable: false };
  if (status === 429) return { code: 'rate_limit', retryable: true };
  if (status >= 500) return { code: 'server', retryable: true };
  if (status >= 400) return { code: 'bad_request', retryable: false };
  return { code: 'unknown', retryable: false };
}

const QUOTA_HINTS = /insufficient_quota|exceeded your current quota|billing|credit balance/i;

export function fromHttpResponse(status: number, bodyText: string, providerId?: string): ProviderError {
  const mapped = statusToCode(status);
  const detail = extractProviderMessage(bodyText);
  const code = detail && QUOTA_HINTS.test(detail) ? 'quota' : mapped.code;
  return new ProviderError(code, detail ?? friendlyMessage(code), {
    retryable: mapped.retryable,
    status,
    providerId,
    detail,
  });
}

export function fromUnknown(error: unknown, providerId?: string): ProviderError {
  if (error instanceof ProviderError) {
    return providerId ? new ProviderError(error.code, error.message, { ...error, providerId }) : error;
  }
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return new ProviderError('aborted', friendlyMessage('aborted'), { providerId, detail: error.message });
    }
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|certificate/i.test(error.message)) {
      return new ProviderError('network', friendlyMessage('network'), {
        retryable: true,
        providerId,
        detail: error.message,
      });
    }
    return new ProviderError('unknown', error.message, { providerId, detail: error.message });
  }
  return new ProviderError('unknown', friendlyMessage('unknown'), { providerId });
}
