/**
 * Verifies Visa Acceptance (Cybersource) webhook signatures.
 *
 * Header:  v-c-signature: t=<unix ms>;keyId=<key id>;sig=<base64 HMAC>
 * Signed:  `${t}.${rawBody}`  with HMAC-SHA256, key = base64-decoded shared secret.
 *
 * The raw request bytes must be used: re-serialised JSON would not match.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'v-c-signature';
/** Reject signatures older than this (replay protection). */
export const DEFAULT_TOLERANCE_MS = 60 * 60 * 1000;

export interface ParsedSignature {
  timestamp: string;
  keyId: string | null;
  signature: string;
}

export function parseSignatureHeader(header: string | undefined | null): ParsedSignature | null {
  if (!header) return null;
  const parts = new Map<string, string>();
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0) parts.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  const timestamp = parts.get('t');
  const signature = parts.get('sig');
  if (!timestamp || !/^\d+$/.test(timestamp) || !signature) return null;
  return { timestamp, keyId: parts.get('keyId') ?? null, signature };
}

export function computeSignature(
  secretBase64: string,
  timestamp: string,
  rawBody: Buffer | string,
) {
  return createHmac('sha256', Buffer.from(secretBase64, 'base64'))
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest('base64');
}

export type SignatureCheck =
  | { valid: true; keyId: string | null }
  | { valid: false; reason: 'MISSING' | 'MALFORMED' | 'EXPIRED' | 'MISMATCH' };

export function verifyWebhookSignature(options: {
  header: string | undefined | null;
  rawBody: Buffer | string;
  secretBase64: string;
  now?: number;
  toleranceMs?: number;
}): SignatureCheck {
  if (!options.header) return { valid: false, reason: 'MISSING' };
  const parsed = parseSignatureHeader(options.header);
  if (!parsed) return { valid: false, reason: 'MALFORMED' };

  const now = options.now ?? Date.now();
  const tolerance = options.toleranceMs ?? DEFAULT_TOLERANCE_MS;
  if (Math.abs(now - Number(parsed.timestamp)) > tolerance) {
    return { valid: false, reason: 'EXPIRED' };
  }

  const expected = Buffer.from(
    computeSignature(options.secretBase64, parsed.timestamp, options.rawBody),
    'base64',
  );
  const received = Buffer.from(parsed.signature, 'base64');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { valid: false, reason: 'MISMATCH' };
  }
  return { valid: true, keyId: parsed.keyId };
}
