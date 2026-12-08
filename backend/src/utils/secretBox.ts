/**
 * Encrypts secrets kept in the database (payment keys entered in Settings →
 * Payments) with AES-256-GCM and SETTINGS_ENCRYPTION_KEY. A stolen database
 * dump alone does not reveal them. Format: "v1.<iv>.<tag>.<ciphertext>" (base64).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './AppError.js';

const VERSION = 'v1';

function key(): Buffer {
  if (!env.SETTINGS_ENCRYPTION_KEY) {
    throw AppError.unprocessable(
      'ENCRYPTION_KEY_MISSING',
      'The server cannot store secret keys yet: set SETTINGS_ENCRYPTION_KEY in the backend .env (32 random bytes, base64) and restart it.',
    );
  }
  return Buffer.from(env.SETTINGS_ENCRYPTION_KEY, 'base64');
}

export const secretBox = {
  canEncrypt(): boolean {
    return !!env.SETTINGS_ENCRYPTION_KEY;
  },

  /** Throws a clear 422 when no encryption key is configured. */
  assertReady(): void {
    key();
  },

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(), iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, data]
      .map((p) => (typeof p === 'string' ? p : p.toString('base64')))
      .join('.');
  },

  /** Throws if the value was changed or the key is different. */
  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split('.');
    if (version !== VERSION || !iv || !tag || !data) throw new Error('Unknown secret format');
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
      'utf8',
    );
  },
};
