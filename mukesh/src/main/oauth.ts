import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ProviderError, fromHttpResponse, fromUnknown } from './llm/errors';
import { CREDENTIAL_KEYS, type SecureStore } from './secureStore';
import type { OAuthState, ProviderRecord } from '../shared/types';

export interface OAuthManagerDeps {
  credentials: SecureStore;
  getProvider: (id: string) => ProviderRecord | undefined;
  openExternal: (url: string) => Promise<void> | void;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onStateChange?: (state: OAuthState) => void;
  logger?: {
    info: (message: string, meta?: Record<string, unknown>) => void;
    warn: (message: string, meta?: Record<string, unknown>) => void;
  };
  /** Flow timeout, default 5 minutes. */
  flowTimeoutMs?: number;
}

interface PendingFlow {
  providerId: string;
  state: string;
  verifier: string;
  redirectUri: string;
  server: http.Server;
  timer: NodeJS.Timeout;
  resolve: (state: OAuthState) => void;
  settled: boolean;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  tokenType?: string;
}

export function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64Url(crypto.randomBytes(48));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/** Reads the `email`/`preferred_username`/`sub` claim for display only. */
export function accountHintFromIdToken(idToken: string | undefined): string | undefined {
  if (!idToken) return undefined;
  const parts = idToken.split('.');
  if (parts.length < 2) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    for (const key of ['email', 'preferred_username', 'upn', 'sub']) {
      const value = payload[key];
      if (typeof value === 'string' && value.length > 0) return value;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseTokenResponse(payload: unknown, now: number): TokenSet {
  if (!payload || typeof payload !== 'object') {
    throw new ProviderError('parse', 'The provider returned a malformed token response.');
  }
  const record = payload as Record<string, unknown>;
  const accessToken = record.access_token;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    const message =
      typeof record.error_description === 'string'
        ? record.error_description
        : typeof record.error === 'string'
          ? record.error
          : 'No access token in the provider response.';
    throw new ProviderError('auth', message);
  }
  const expiresIn = typeof record.expires_in === 'number' ? record.expires_in : undefined;
  return {
    accessToken,
    refreshToken: typeof record.refresh_token === 'string' ? record.refresh_token : undefined,
    expiresAt: expiresIn ? now + expiresIn * 1000 : undefined,
    scope: typeof record.scope === 'string' ? record.scope : undefined,
    tokenType: typeof record.token_type === 'string' ? record.token_type : 'Bearer',
  };
}

const SUCCESS_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Mukesh — connected</title>
<style>body{font:15px/1.6 system-ui,sans-serif;background:#0f1115;color:#e6e8ee;display:grid;place-items:center;height:100vh;margin:0}
.card{max-width:420px;padding:32px;border:1px solid #262a33;border-radius:16px;background:#151821;text-align:center}
h1{font-size:18px;margin:0 0 8px}p{margin:0;color:#9aa3b2}</style></head>
<body><div class="card"><h1>Connected to Mukesh</h1><p>You can close this tab and return to the application.</p></div></body></html>`;

const ERROR_HTML = (message: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Mukesh — failed</title>
<style>body{font:15px/1.6 system-ui,sans-serif;background:#0f1115;color:#e6e8ee;display:grid;place-items:center;height:100vh;margin:0}
.card{max-width:480px;padding:32px;border:1px solid #3a2630;border-radius:16px;background:#1a1418;text-align:center}
h1{font-size:18px;margin:0 0 8px;color:#ff9da8}p{margin:0;color:#9aa3b2}</style></head>
<body><div class="card"><h1>Authorisation failed</h1><p>${escapeHtml(message)}</p></div></body></html>`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/**
 * OAuth 2.0 authorisation-code + PKCE with a loopback redirect (RFC 8252), which
 * is the only flow suitable for a desktop application: no client secret is
 * required for public clients, and the browser never hands tokens to the app
 * directly — only a single-use code on 127.0.0.1.
 */
export class OAuthManager {
  private readonly deps: OAuthManagerDeps;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingFlow>();
  private readonly lastError = new Map<string, string>();

  constructor(deps: OAuthManagerDeps) {
    this.deps = deps;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
    this.now = deps.now ?? (() => Date.now());
  }

  status(providerId: string): OAuthState {
    const pending = this.pending.get(providerId);
    if (pending) return { providerId, status: 'pending', startedAt: pending.timer ? this.now() : this.now() };
    const accessToken = this.deps.credentials.get(CREDENTIAL_KEYS.oauthAccessToken(providerId));
    const refreshToken = this.deps.credentials.get(CREDENTIAL_KEYS.oauthRefreshToken(providerId));
    const account = this.deps.credentials.get(CREDENTIAL_KEYS.oauthAccount(providerId));
    const error = this.lastError.get(providerId);
    if (accessToken || refreshToken) {
      return {
        providerId,
        status: 'success',
        message: 'Connected',
        accountHint: account ?? undefined,
      };
    }
    if (error) return { providerId, status: 'error', message: error };
    return { providerId, status: 'idle' };
  }

  private emit(state: OAuthState): OAuthState {
    this.deps.onStateChange?.(state);
    return state;
  }

  async start(providerId: string): Promise<OAuthState> {
    const provider = this.deps.getProvider(providerId);
    if (!provider) throw new ProviderError('not_configured', 'Unknown provider.', { providerId });
    if (provider.authMethod !== 'oauth') {
      throw new ProviderError('unsupported', 'This provider is configured for API-key authentication.', {
        providerId,
      });
    }
    const settings = provider.oauth;
    if (!settings || !settings.authorizeUrl || !settings.tokenUrl || !settings.clientId) {
      throw new ProviderError(
        'not_configured',
        'Fill in the authorisation URL, token URL and client ID before connecting.',
        { providerId },
      );
    }
    this.cancel(providerId);

    const { verifier, challenge } = createPkcePair();
    const stateToken = base64Url(crypto.randomBytes(24));
    const server = http.createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as AddressInfo;
    const redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;

    const result = new Promise<OAuthState>((resolve) => {
      const timer = setTimeout(
        () => {
          this.finishFlow(providerId, {
            providerId,
            status: 'error',
            message: 'The authorisation window timed out. Try again.',
          });
        },
        this.deps.flowTimeoutMs ?? 300_000,
      );
      this.pending.set(providerId, {
        providerId,
        state: stateToken,
        verifier,
        redirectUri,
        server,
        timer,
        resolve,
        settled: false,
      });
    });

    server.on('request', (request, response) => {
      void this.handleCallback(providerId, request, response);
    });

    const authorizeUrl = new URL(settings.authorizeUrl);
    authorizeUrl.searchParams.set('client_id', settings.clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('state', stateToken);
    authorizeUrl.searchParams.set('code_challenge', challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    if (settings.scopes.length > 0) authorizeUrl.searchParams.set('scope', settings.scopes.join(' '));
    for (const [key, value] of Object.entries(settings.extraAuthParams ?? {})) {
      authorizeUrl.searchParams.set(key, value);
    }

    this.emit({ providerId, status: 'pending', startedAt: this.now() });
    this.deps.logger?.info('oauth flow started', { providerId, redirectUri });
    try {
      await this.deps.openExternal(authorizeUrl.toString());
    } catch (error) {
      const message = (error as Error).message;
      this.finishFlow(providerId, { providerId, status: 'error', message: `Could not open the browser: ${message}` });
    }
    return result;
  }

  private async handleCallback(
    providerId: string,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const flow = this.pending.get(providerId);
    if (!flow) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('No authorisation in progress.');
      return;
    }
    const url = new URL(request.url ?? '/', flow.redirectUri);
    if (url.pathname !== '/oauth/callback') {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found.');
      return;
    }
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    const returnedState = url.searchParams.get('state');

    if (error) {
      const description = url.searchParams.get('error_description') ?? error;
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(ERROR_HTML(description));
      this.finishFlow(providerId, { providerId, status: 'error', message: description });
      return;
    }
    if (!code) {
      response.writeHead(400, { 'Content-Type': 'text/html' }).end(ERROR_HTML('Missing authorisation code.'));
      return;
    }
    if (returnedState !== flow.state) {
      response.writeHead(400, { 'Content-Type': 'text/html' }).end(ERROR_HTML('State mismatch — request rejected.'));
      this.finishFlow(providerId, {
        providerId,
        status: 'error',
        message: 'Security check failed (state mismatch). Start the connection again.',
      });
      return;
    }

    try {
      const tokens = await this.exchangeCode(providerId, flow, code);
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(SUCCESS_HTML);
      this.finishFlow(providerId, {
        providerId,
        status: 'success',
        message: 'Connected',
        accountHint: tokens.accountHint,
      });
    } catch (exchangeError) {
      const providerError = fromUnknown(exchangeError, providerId);
      response
        .writeHead(400, { 'Content-Type': 'text/html' })
        .end(ERROR_HTML(providerError.message));
      this.finishFlow(providerId, { providerId, status: 'error', message: providerError.message });
    }
  }

  private async exchangeCode(
    providerId: string,
    flow: PendingFlow,
    code: string,
  ): Promise<{ accountHint?: string }> {
    const provider = this.deps.getProvider(providerId);
    const settings = provider?.oauth;
    if (!provider || !settings) throw new ProviderError('not_configured', 'Provider disappeared mid-flow.');
    const clientSecret = this.deps.credentials.get(CREDENTIAL_KEYS.oauthClientSecret(providerId));
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: flow.redirectUri,
      client_id: settings.clientId,
      code_verifier: flow.verifier,
    });
    if (clientSecret) body.set('client_secret', clientSecret);

    const response = await this.fetchImpl(settings.tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw fromHttpResponse(response.status, await response.text(), providerId);
    }
    const payload = (await response.json()) as unknown;
    const tokens = parseTokenResponse(payload, this.now());
    this.storeTokens(providerId, tokens, accountHintFromIdToken((payload as { id_token?: string }).id_token));
    this.deps.logger?.info('oauth tokens stored', { providerId });
    return { accountHint: accountHintFromIdToken((payload as { id_token?: string }).id_token) };
  }

  private storeTokens(providerId: string, tokens: TokenSet, accountHint?: string): void {
    const values: Record<string, string> = {
      [CREDENTIAL_KEYS.oauthAccessToken(providerId)]: tokens.accessToken,
    };
    if (tokens.refreshToken) values[CREDENTIAL_KEYS.oauthRefreshToken(providerId)] = tokens.refreshToken;
    if (tokens.expiresAt) values[CREDENTIAL_KEYS.oauthExpiresAt(providerId)] = String(tokens.expiresAt);
    if (tokens.scope) values[CREDENTIAL_KEYS.oauthScope(providerId)] = tokens.scope;
    if (accountHint) values[CREDENTIAL_KEYS.oauthAccount(providerId)] = accountHint;
    this.deps.credentials.setMany(values);
    this.lastError.delete(providerId);
  }

  private finishFlow(providerId: string, state: OAuthState): void {
    const flow = this.pending.get(providerId);
    if (!flow) return;
    if (flow.settled) return;
    flow.settled = true;
    clearTimeout(flow.timer);
    this.pending.delete(providerId);
    flow.server.close();
    if (state.status === 'error' && state.message) this.lastError.set(providerId, state.message);
    flow.resolve(this.emit(state));
  }

  cancel(providerId: string): OAuthState {
    const flow = this.pending.get(providerId);
    if (!flow) return this.status(providerId);
    this.finishFlow(providerId, { providerId, status: 'cancelled', message: 'Authorisation cancelled.' });
    return { providerId, status: 'cancelled', message: 'Authorisation cancelled.' };
  }

  cancelAll(): void {
    for (const providerId of [...this.pending.keys()]) this.cancel(providerId);
  }

  /**
   * Returns a usable access token, refreshing it when it is within 60 seconds of
   * expiry. Returns null when the provider must be reconnected.
   */
  async ensureAccessToken(providerId: string): Promise<string | null> {
    const accessToken = this.deps.credentials.get(CREDENTIAL_KEYS.oauthAccessToken(providerId));
    const expiresAtRaw = this.deps.credentials.get(CREDENTIAL_KEYS.oauthExpiresAt(providerId));
    const expiresAt = expiresAtRaw ? Number(expiresAtRaw) : undefined;
    if (accessToken && (!expiresAt || expiresAt - this.now() > 60_000)) return accessToken;

    const refreshToken = this.deps.credentials.get(CREDENTIAL_KEYS.oauthRefreshToken(providerId));
    if (!refreshToken) {
      if (accessToken && !expiresAt) return accessToken;
      return null;
    }
    const provider = this.deps.getProvider(providerId);
    const settings = provider?.oauth;
    if (!provider || !settings) return null;
    try {
      const clientSecret = this.deps.credentials.get(CREDENTIAL_KEYS.oauthClientSecret(providerId));
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: settings.clientId,
      });
      if (clientSecret) body.set('client_secret', clientSecret);
      const response = await this.fetchImpl(settings.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: body.toString(),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        throw fromHttpResponse(response.status, await response.text(), providerId);
      }
      const tokens = parseTokenResponse(await response.json(), this.now());
      if (!tokens.refreshToken) tokens.refreshToken = refreshToken;
      this.storeTokens(providerId, tokens);
      this.deps.logger?.info('oauth token refreshed', { providerId });
      return tokens.accessToken;
    } catch (error) {
      const providerError = fromUnknown(error, providerId);
      this.lastError.set(providerId, providerError.message);
      this.deps.logger?.warn('oauth refresh failed', { providerId, code: providerError.code });
      return null;
    }
  }

  disconnect(providerId: string): void {
    this.cancel(providerId);
    for (const key of [
      CREDENTIAL_KEYS.oauthAccessToken(providerId),
      CREDENTIAL_KEYS.oauthRefreshToken(providerId),
      CREDENTIAL_KEYS.oauthExpiresAt(providerId),
      CREDENTIAL_KEYS.oauthScope(providerId),
      CREDENTIAL_KEYS.oauthAccount(providerId),
      CREDENTIAL_KEYS.oauthClientSecret(providerId),
    ]) {
      this.deps.credentials.delete(key);
    }
    this.lastError.delete(providerId);
    this.emit({ providerId, status: 'idle' });
  }
}
