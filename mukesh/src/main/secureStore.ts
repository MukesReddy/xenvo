import fs from 'node:fs';
import path from 'node:path';
import { redact } from './logger';

export interface Cipher {
  /** Short description shown in the UI. */
  readonly backend: string;
  /** True when encryption is backed by the operating system's protected storage. */
  readonly osBacked: boolean;
  encrypt(plaintext: string): string;
  decrypt(payload: string): string;
}

export interface SecureStoreOptions {
  filePath: string;
  cipher: Cipher;
  onWarning?: (message: string) => void;
}

interface StoreFile {
  version: 1;
  entries: Record<string, string>;
}

/**
 * Encrypted key/value store for API keys and OAuth tokens. Values are encrypted
 * individually, written atomically with 0600 permissions, and never leave the
 * main process — the renderer only ever receives booleans and masked hints.
 */
export class SecureStore {
  private readonly filePath: string;
  private readonly cipher: Cipher;
  private readonly onWarning?: (message: string) => void;
  private cache: Record<string, string> | null = null;

  constructor(options: SecureStoreOptions) {
    this.filePath = options.filePath;
    this.cipher = options.cipher;
    this.onWarning = options.onWarning;
  }

  get encryption(): { osBacked: boolean; backend: string } {
    return { osBacked: this.cipher.osBacked, backend: this.cipher.backend };
  }

  private load(): Record<string, string> {
    if (this.cache) return this.cache;
    let parsed: StoreFile | null = null;
    try {
      parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as StoreFile;
    } catch {
      parsed = null;
    }
    const entries: Record<string, string> = {};
    if (parsed && parsed.version === 1 && parsed.entries) {
      for (const [key, value] of Object.entries(parsed.entries)) {
        if (typeof value !== 'string') continue;
        try {
          entries[key] = this.cipher.decrypt(value);
        } catch {
          // A payload written by another machine or user account cannot be
          // decrypted. Drop it instead of failing the whole store.
          this.onWarning?.(`Dropped undecryptable credential entry "${key}".`);
        }
      }
    }
    this.cache = entries;
    return entries;
  }

  private persist(entries: Record<string, string>): void {
    const payload: StoreFile = { version: 1, entries: {} };
    for (const [key, value] of Object.entries(entries)) {
      payload.entries[key] = this.cipher.encrypt(value);
    }
    const directory = path.dirname(this.filePath);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      /* best effort */
    }
    this.cache = entries;
  }

  get(key: string): string | null {
    const entries = this.load();
    return Object.prototype.hasOwnProperty.call(entries, key) ? (entries[key] as string) : null;
  }

  has(key: string): boolean {
    const value = this.get(key);
    return typeof value === 'string' && value.length > 0;
  }

  set(key: string, value: string): void {
    const entries = { ...this.load(), [key]: value };
    this.persist(entries);
  }

  setMany(values: Record<string, string>): void {
    this.persist({ ...this.load(), ...values });
  }

  delete(key: string): void {
    const entries = { ...this.load() };
    if (!(key in entries)) return;
    delete entries[key];
    this.persist(entries);
  }

  deletePrefix(prefix: string): void {
    const entries = { ...this.load() };
    let changed = false;
    for (const key of Object.keys(entries)) {
      if (key.startsWith(prefix)) {
        delete entries[key];
        changed = true;
      }
    }
    if (changed) this.persist(entries);
  }

  keys(): string[] {
    return Object.keys(this.load());
  }

  clear(): void {
    this.persist({});
  }

  /** Redacted view used by diagnostics exports. */
  describe(): string {
    const keys = this.keys().map((key) => redact(key));
    return `${keys.length} credential entr${keys.length === 1 ? 'y' : 'ies'} [${keys.join(', ')}]`;
  }

  /** JSON with values removed, for diagnostics and bug reports. */
  toDiagnosticsJSON(): string {
    return JSON.stringify({ backend: this.cipher.backend, keys: this.keys() }, null, 2);
  }
}

export function keyHint(secret: string | null): string | undefined {
  if (!secret) return undefined;
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return '••••';
  const head = trimmed.slice(0, 3);
  const tail = trimmed.slice(-4);
  return `${head}…${tail}`;
}

export const CREDENTIAL_KEYS = {
  apiKey: (providerId: string) => `apikey:${providerId}`,
  oauthClientSecret: (providerId: string) => `oauth-client-secret:${providerId}`,
  oauthAccessToken: (providerId: string) => `oauth-access:${providerId}`,
  oauthRefreshToken: (providerId: string) => `oauth-refresh:${providerId}`,
  oauthExpiresAt: (providerId: string) => `oauth-expires:${providerId}`,
  oauthScope: (providerId: string) => `oauth-scope:${providerId}`,
  oauthAccount: (providerId: string) => `oauth-account:${providerId}`,
} as const;
