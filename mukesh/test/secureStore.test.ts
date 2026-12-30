import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AesCipher } from '../src/main/aesCipher';
import { CREDENTIAL_KEYS, SecureStore, keyHint, type Cipher } from '../src/main/secureStore';
import { Logger, redact } from '../src/main/logger';
import { cleanup, tempDir } from './helpers';

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) cleanup(directories.pop() as string);
});

function makeStore(): { store: SecureStore; file: string; directory: string } {
  const directory = tempDir('creds');
  directories.push(directory);
  const cipher = new AesCipher(path.join(directory, 'storage.key'));
  const file = path.join(directory, 'credentials.enc.json');
  const store = new SecureStore({
    filePath: file,
    cipher: {
      backend: cipher.backend,
      osBacked: false,
      encrypt: (value) => cipher.encrypt(value),
      decrypt: (value) => cipher.decrypt(value),
    },
  });
  return { store, file, directory };
}

describe('AES fallback cipher', () => {
  it('round-trips values and produces a fresh IV each time', () => {
    const directory = tempDir('cipher');
    directories.push(directory);
    const cipher = new AesCipher(path.join(directory, 'storage.key'));
    const first = cipher.encrypt('sk-secret-value');
    const second = cipher.encrypt('sk-secret-value');
    expect(first).not.toBe(second);
    expect(cipher.decrypt(first)).toBe('sk-secret-value');
    expect(cipher.decrypt(second)).toBe('sk-secret-value');
  });

  it('rejects tampered ciphertext (GCM authentication)', () => {
    const directory = tempDir('cipher-tamper');
    directories.push(directory);
    const cipher = new AesCipher(path.join(directory, 'storage.key'));
    const payload = cipher.encrypt('hello');
    const parts = payload.split('.');
    const data = Buffer.from(parts[3] as string, 'base64');
    data[0] = (data[0] ?? 0) ^ 0xff;
    parts[3] = data.toString('base64');
    expect(() => cipher.decrypt(parts.join('.'))).toThrow();
  });

  it('creates the key file with owner-only permissions', () => {
    const directory = tempDir('cipher-key');
    directories.push(directory);
    const keyPath = path.join(directory, 'storage.key');
    new AesCipher(keyPath);
    const mode = fs.statSync(keyPath).mode & 0o777;
    if (process.platform !== 'win32') expect(mode).toBe(0o600);
    expect(fs.readFileSync(keyPath)).toHaveLength(32);
  });

  it('reuses an existing key so values survive restarts', () => {
    const directory = tempDir('cipher-reuse');
    directories.push(directory);
    const keyPath = path.join(directory, 'storage.key');
    const payload = new AesCipher(keyPath).encrypt('persisted');
    expect(new AesCipher(keyPath).decrypt(payload)).toBe('persisted');
  });
});

describe('SecureStore', () => {
  it('never writes plaintext credentials to disk', () => {
    const { store, file } = makeStore();
    store.set(CREDENTIAL_KEYS.apiKey('p1'), 'sk-live-super-secret');
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw).not.toContain('sk-live-super-secret');
    expect(raw).not.toContain('super-secret');
    expect(store.get(CREDENTIAL_KEYS.apiKey('p1'))).toBe('sk-live-super-secret');
  });

  it('survives a reload with the same cipher', () => {
    const { store, file, directory } = makeStore();
    store.set('a', 'value-a');
    const cipher = new AesCipher(path.join(directory, 'storage.key'));
    const reopened = new SecureStore({
      filePath: file,
      cipher: {
        backend: cipher.backend,
        osBacked: false,
        encrypt: (value) => cipher.encrypt(value),
        decrypt: (value) => cipher.decrypt(value),
      },
    });
    expect(reopened.get('a')).toBe('value-a');
  });

  it('supports delete, prefix deletion and clear', () => {
    const { store } = makeStore();
    store.setMany({
      [CREDENTIAL_KEYS.apiKey('p1')]: 'k1',
      [CREDENTIAL_KEYS.oauthAccessToken('p1')]: 'at',
      [CREDENTIAL_KEYS.oauthRefreshToken('p1')]: 'rt',
      'other:key': 'x',
    });
    store.deletePrefix('oauth-');
    expect(store.keys().sort()).toEqual([CREDENTIAL_KEYS.apiKey('p1'), 'other:key'].sort());
    store.delete(CREDENTIAL_KEYS.apiKey('p1'));
    expect(store.has(CREDENTIAL_KEYS.apiKey('p1'))).toBe(false);
    store.clear();
    expect(store.keys()).toEqual([]);
  });

  it('drops entries it cannot decrypt instead of failing the whole store', () => {
    const { file, directory } = makeStore();
    const cipher = new AesCipher(path.join(directory, 'storage.key'));
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        entries: {
          good: cipher.encrypt('kept'),
          foreign: 'v1.AAAA.BBBB.CCCC',
        },
      }),
    );
    const warnings: string[] = [];
    const store = new SecureStore({
      filePath: file,
      cipher: {
        backend: cipher.backend,
        osBacked: false,
        encrypt: (value) => cipher.encrypt(value),
        decrypt: (value) => cipher.decrypt(value),
      },
      onWarning: (message) => warnings.push(message),
    });
    expect(store.get('good')).toBe('kept');
    expect(store.get('foreign')).toBeNull();
    expect(warnings).toHaveLength(1);
  });

  it('sets owner-only permissions on the store file', () => {
    const { store, file } = makeStore();
    store.set('x', 'y');
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('reports key hints without revealing the secret', () => {
    expect(keyHint(null)).toBeUndefined();
    expect(keyHint('short')).toBe('••••');
    expect(keyHint('sk-abcdefghijklmnop')).toBe('sk-…mnop');
    expect(keyHint('sk-abcdefghijklmnop')).not.toContain('defgh');
  });

  it('describes itself for diagnostics without values', () => {
    const { store } = makeStore();
    store.set(CREDENTIAL_KEYS.apiKey('p1'), 'sk-secret');
    const diagnostics = store.toDiagnosticsJSON();
    expect(diagnostics).toContain('apikey:p1');
    expect(diagnostics).not.toContain('sk-secret');
  });
});

describe('logger redaction', () => {
  it('redacts credential-shaped tokens', () => {
    expect(redact('key sk-1234567890abcdef rest')).toContain('sk-1234…[redacted]');
    expect(redact('Authorization: Bearer abc.def.ghi')).toContain('Bearer [redacted]');
    expect(redact('{"access_token":"ya29.secret"}')).not.toContain('ya29.secret');
    expect(redact('{"apiKey":"AIzaSyABCDEFG"}')).not.toContain('AIzaSyABCDEFG');
    expect(redact('sk-ant-api03-abcdefghijkl')).not.toContain('abcdefghijkl');
    expect(redact('sk-or-v1-deadbeefdeadbeef')).not.toContain('deadbeef');
  });

  it('writes lines to disk and rotates when the file grows', () => {
    const directory = tempDir('logs');
    directories.push(directory);
    const logger = new Logger({ directory, maxBytes: 400, maxFiles: 2 });
    for (let index = 0; index < 60; index += 1) logger.info(`line ${index} with padding ${'x'.repeat(40)}`);
    logger.error('failure', { code: 'auth' });
    const files = fs.readdirSync(directory).sort();
    expect(files[0]).toBe('mukesh.log');
    expect(files.some((name) => name.startsWith('mukesh.log.'))).toBe(true);
    expect(logger.recent(5).at(-1)).toContain('ERROR');
  });

  it('respects the configured level', () => {
    const directory = tempDir('logs-level');
    directories.push(directory);
    const logger = new Logger({ directory, level: 'info' });
    logger.debug('should not appear');
    logger.info('visible');
    expect(logger.recent().some((line) => line.includes('should not appear'))).toBe(false);
    logger.setLevel('debug');
    logger.debug('now visible');
    expect(logger.recent().some((line) => line.includes('now visible'))).toBe(true);
  });
});
