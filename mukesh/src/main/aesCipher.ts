import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Fallback cipher for systems where the OS keyring (DPAPI / Keychain /
 * libsecret) is unavailable — headless Linux, some VMs, kiosk images.
 *
 * AES-256-GCM with a random 32-byte data key stored in a 0600 file. This is
 * tamper-evident and keeps credentials out of plaintext, but it is weaker than
 * DPAPI: anyone who can read the key file can decrypt the store. The UI states
 * which backend is in use so the difference is never hidden.
 */
export class AesCipher {
  readonly backend = 'aes-256-gcm (local key file)';
  private readonly key: Buffer;

  constructor(keyFilePath: string) {
    this.key = AesCipher.loadOrCreateKey(keyFilePath);
  }

  static loadOrCreateKey(keyFilePath: string): Buffer {
    try {
      const existing = fs.readFileSync(keyFilePath);
      if (existing.length === 32) return existing;
    } catch {
      /* create below */
    }
    const key = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(keyFilePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFilePath, key, { mode: 0o600 });
    try {
      fs.chmodSync(keyFilePath, 0o600);
    } catch {
      /* best effort on platforms without POSIX modes */
    }
    return key;
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${ciphertext.toString('base64')}`;
  }

  decrypt(payload: string): string {
    const parts = payload.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('Unrecognised credential payload');
    }
    const iv = Buffer.from(parts[1] as string, 'base64');
    const tag = Buffer.from(parts[2] as string, 'base64');
    const data = Buffer.from(parts[3] as string, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
}
