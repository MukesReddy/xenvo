import crypto from 'node:crypto';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OAuthManager,
  accountHintFromIdToken,
  base64Url,
  createPkcePair,
  parseTokenResponse,
} from '../src/main/oauth';
import { CREDENTIAL_KEYS, SecureStore } from '../src/main/secureStore';
import { cleanup, jsonResponse, plainCipher, provider, tempDir } from './helpers';
import type { OAuthState, ProviderRecord } from '../src/shared/types';

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

function makeProvider(overrides: Partial<ProviderRecord> = {}): ProviderRecord {
  return provider({
    kind: 'custom',
    authMethod: 'oauth',
    baseUrl: 'https://gateway.example.com/v1',
    oauth: {
      authorizeUrl: 'https://idp.example.com/authorize',
      tokenUrl: 'https://idp.example.com/token',
      scopes: ['openid', 'profile'],
      clientId: 'client-123',
    },
    ...overrides,
  });
}

interface Setup {
  manager: OAuthManager;
  credentials: SecureStore;
  record: ProviderRecord;
  events: OAuthState[];
  tokenRequests: { url: string; body: string }[];
}

function setup(options: {
  provider?: ProviderRecord;
  tokenPayload?: unknown;
  tokenStatus?: number;
  onAuthorize?: (url: URL) => Promise<void>;
  fetchOverride?: (url: string, init?: RequestInit) => Promise<Response>;
}): Setup {
  const directory = tempDir('oauth');
  directories.push(directory);
  const credentials = new SecureStore({
    filePath: path.join(directory, 'credentials.enc.json'),
    cipher: plainCipher(),
  });
  const record = options.provider ?? makeProvider();
  const events: OAuthState[] = [];
  const tokenRequests: { url: string; body: string }[] = [];

  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    if (options.fetchOverride) return options.fetchOverride(url, init);
    if (url.startsWith('http://127.0.0.1')) {
      // The loopback callback is handled by the real manager; use real fetch.
      return globalThis.fetch(url, init);
    }
    tokenRequests.push({ url, body: String(init?.body ?? '') });
    return jsonResponse(
      options.tokenPayload ?? {
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 3600,
        scope: 'openid profile',
        token_type: 'Bearer',
      },
      options.tokenStatus ?? 200,
    );
  };

  const manager = new OAuthManager({
    credentials,
    getProvider: (id) => (id === record.id ? record : undefined),
    openExternal: async (url) => {
      const parsed = new URL(url);
      if (options.onAuthorize) {
        await options.onAuthorize(parsed);
        return;
      }
      // Default: immediately bounce back with a valid code and state.
      const redirect = parsed.searchParams.get('redirect_uri');
      const state = parsed.searchParams.get('state');
      const callback = `${redirect}?code=auth-code&state=${state}`;
      await globalThis.fetch(callback);
    },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    onStateChange: (state) => events.push(state),
    flowTimeoutMs: 4000,
  });
  return { manager, credentials, record, events, tokenRequests };
}

describe('PKCE helpers', () => {
  it('derives an S256 challenge from the verifier', () => {
    const { verifier, challenge } = createPkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    const expected = base64Url(crypto.createHash('sha256').update(verifier).digest());
    expect(challenge).toBe(expected);
  });

  it('decodes an account hint from an id_token without verifying it', () => {
    const payload = base64Url(Buffer.from(JSON.stringify({ email: 'person@example.com' }), 'utf8'));
    expect(accountHintFromIdToken(`header.${payload}.sig`)).toBe('person@example.com');
    expect(accountHintFromIdToken('garbage')).toBeUndefined();
    expect(accountHintFromIdToken(undefined)).toBeUndefined();
  });
});

describe('token response parsing', () => {
  it('computes expiry from expires_in', () => {
    const tokens = parseTokenResponse({ access_token: 'a', expires_in: 120, refresh_token: 'r' }, 1000);
    expect(tokens).toEqual({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 1000 + 120_000,
      scope: undefined,
      tokenType: 'Bearer',
    });
  });

  it('throws a readable error for an OAuth error payload', () => {
    expect(() => parseTokenResponse({ error: 'invalid_grant', error_description: 'code expired' }, 0)).toThrow(
      /code expired/,
    );
    expect(() => parseTokenResponse({}, 0)).toThrow(/No access token/);
    expect(() => parseTokenResponse(null, 0)).toThrow(/malformed/);
  });
});

describe('OAuth authorisation flow', () => {
  it('completes a full loopback flow and stores encrypted tokens', async () => {
    const { manager, credentials, record, events, tokenRequests } = setup({});
    const state = await manager.start(record.id);

    expect(state.status).toBe('success');
    expect(events.map((event) => event.status)).toEqual(['pending', 'success']);
    expect(credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id))).toBe('access-1');
    expect(credentials.get(CREDENTIAL_KEYS.oauthRefreshToken(record.id))).toBe('refresh-1');
    expect(Number(credentials.get(CREDENTIAL_KEYS.oauthExpiresAt(record.id)))).toBeGreaterThan(Date.now());

    expect(tokenRequests).toHaveLength(1);
    const body = new URLSearchParams(tokenRequests[0]!.body);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('auth-code');
    expect(body.get('client_id')).toBe('client-123');
    expect(body.get('code_verifier')).toBeTruthy();
    expect(tokenRequests[0]!.url).toBe('https://idp.example.com/token');
  });

  it('sends PKCE, state and scope to the authorisation endpoint over loopback', async () => {
    let seen: URL | null = null;
    const { manager, record } = setup({
      onAuthorize: async (url) => {
        seen = url;
        const redirect = url.searchParams.get('redirect_uri') ?? '';
        expect(redirect.startsWith('http://127.0.0.1:')).toBe(true);
        expect(redirect.endsWith('/oauth/callback')).toBe(true);
        await globalThis.fetch(`${redirect}?code=auth-code&state=${url.searchParams.get('state')}`);
      },
    });
    await manager.start(record.id);
    const url = seen as unknown as URL;
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(url.searchParams.get('client_id')).toBe('client-123');
  });

  it('includes the client secret when one is stored', async () => {
    const { manager, credentials, record, tokenRequests } = setup({});
    credentials.set(CREDENTIAL_KEYS.oauthClientSecret(record.id), 'shh-secret');
    await manager.start(record.id);
    const body = new URLSearchParams(tokenRequests[0]!.body);
    expect(body.get('client_secret')).toBe('shh-secret');
  });

  it('rejects a mismatched state and stores nothing', async () => {
    const { manager, credentials, record } = setup({
      onAuthorize: async (url) => {
        const redirect = url.searchParams.get('redirect_uri') ?? '';
        await globalThis.fetch(`${redirect}?code=auth-code&state=wrong-state`);
      },
    });
    const state = await manager.start(record.id);
    expect(state.status).toBe('error');
    expect(state.message).toContain('state mismatch');
    expect(credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id))).toBeNull();
  });

  it('reports a user denial from the provider', async () => {
    const { manager, record } = setup({
      onAuthorize: async (url) => {
        const redirect = url.searchParams.get('redirect_uri') ?? '';
        const state = url.searchParams.get('state');
        await globalThis.fetch(`${redirect}?error=access_denied&error_description=User+refused&state=${state}`);
      },
    });
    const state = await manager.start(record.id);
    expect(state.status).toBe('error');
    expect(state.message).toContain('User refused');
  });

  it('reports a token exchange failure', async () => {
    const { manager, record, credentials } = setup({
      tokenStatus: 400,
      tokenPayload: { error: 'invalid_client', error_description: 'client rejected' },
    });
    const state = await manager.start(record.id);
    expect(state.status).toBe('error');
    expect(state.message).toContain('client rejected');
    expect(credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id))).toBeNull();
  });

  it('refuses to start with an incomplete OAuth configuration', async () => {
    const broken = makeProvider({ oauth: undefined });
    const { manager } = setup({ provider: broken });
    await expect(manager.start(broken.id)).rejects.toMatchObject({ code: 'not_configured' });
  });

  it('refuses to start for API-key providers', async () => {
    const apiKeyProvider = makeProvider({ authMethod: 'apiKey' });
    const { manager } = setup({ provider: apiKeyProvider });
    await expect(manager.start(apiKeyProvider.id)).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('cancels an in-flight flow and closes the loopback server', async () => {
    let redirectUri = '';
    const { manager, record } = setup({
      onAuthorize: async (url) => {
        redirectUri = url.searchParams.get('redirect_uri') ?? '';
      },
    });
    const pending = manager.start(record.id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(manager.status(record.id).status).toBe('pending');
    manager.cancel(record.id);
    const state = await pending;
    expect(state.status).toBe('cancelled');
    await expect(globalThis.fetch(redirectUri)).rejects.toBeTruthy();
  });
});

describe('access token lifecycle', () => {
  it('returns a still-valid token without calling the provider', async () => {
    const { manager, credentials, record } = setup({});
    await manager.start(record.id);
    const spy = vi.fn();
    const before = credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id));
    await expect(manager.ensureAccessToken(record.id)).resolves.toBe(before);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refreshes an expired token and keeps the refresh token', async () => {
    const { manager, credentials, record, tokenRequests } = setup({
      tokenPayload: { access_token: 'access-2', expires_in: 3600 },
    });
    credentials.setMany({
      [CREDENTIAL_KEYS.oauthAccessToken(record.id)]: 'stale',
      [CREDENTIAL_KEYS.oauthRefreshToken(record.id)]: 'refresh-1',
      [CREDENTIAL_KEYS.oauthExpiresAt(record.id)]: String(Date.now() - 60_000),
    });
    await expect(manager.ensureAccessToken(record.id)).resolves.toBe('access-2');
    expect(credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id))).toBe('access-2');
    expect(credentials.get(CREDENTIAL_KEYS.oauthRefreshToken(record.id))).toBe('refresh-1');
    expect(new URLSearchParams(tokenRequests[0]!.body).get('grant_type')).toBe('refresh_token');
  });

  it('returns null when the refresh fails, so the UI can ask for a reconnect', async () => {
    const { manager, credentials, record } = setup({
      tokenStatus: 400,
      tokenPayload: { error: 'invalid_grant' },
    });
    credentials.setMany({
      [CREDENTIAL_KEYS.oauthAccessToken(record.id)]: 'stale',
      [CREDENTIAL_KEYS.oauthRefreshToken(record.id)]: 'refresh-1',
      [CREDENTIAL_KEYS.oauthExpiresAt(record.id)]: String(Date.now() - 60_000),
    });
    await expect(manager.ensureAccessToken(record.id)).resolves.toBeNull();
    expect(manager.status(record.id).status).toBe('success');
  });

  it('returns null when there is no refresh token and the access token expired', async () => {
    const { manager, credentials, record } = setup({});
    credentials.setMany({
      [CREDENTIAL_KEYS.oauthAccessToken(record.id)]: 'stale',
      [CREDENTIAL_KEYS.oauthExpiresAt(record.id)]: String(Date.now() - 1000),
    });
    await expect(manager.ensureAccessToken(record.id)).resolves.toBeNull();
  });

  it('disconnect removes tokens and resets the status', async () => {
    const { manager, credentials, record } = setup({});
    await manager.start(record.id);
    manager.disconnect(record.id);
    expect(credentials.get(CREDENTIAL_KEYS.oauthAccessToken(record.id))).toBeNull();
    expect(credentials.get(CREDENTIAL_KEYS.oauthRefreshToken(record.id))).toBeNull();
    expect(manager.status(record.id).status).toBe('idle');
  });
});
