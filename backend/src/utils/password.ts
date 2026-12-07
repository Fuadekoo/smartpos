import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env.js';

/**
 * Password policy. bcrypt only uses the first 72 bytes, so longer inputs are
 * rejected instead of being silently truncated.
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password is too long (max 72 bytes)')
  .refine((value) => /[A-Za-z]/.test(value), 'Password must contain a letter')
  .refine((value) => /\d/.test(value), 'Password must contain a number');

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, env.BCRYPT_SALT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * Pre-computed hash compared against when a login identifier does not exist,
 * so response time does not reveal whether an account exists.
 */
let dummyHash: string | undefined;
export async function consumeDummyCompare(plain: string): Promise<void> {
  dummyHash ??= await bcrypt.hash('dummy-password-for-timing', env.BCRYPT_SALT_ROUNDS);
  await bcrypt.compare(plain, dummyHash);
}
