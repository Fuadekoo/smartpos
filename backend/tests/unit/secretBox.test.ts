import { describe, expect, it } from 'vitest';
import { secretBox } from '../../src/utils/secretBox.js';

describe('secretBox', () => {
  it('round-trips a secret and never stores it in clear', () => {
    const sealed = secretBox.seal('my-secret-value');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('my-secret-value');
    expect(secretBox.open(sealed)).toBe('my-secret-value');
  });

  it('uses a new random IV each time', () => {
    expect(secretBox.seal('same')).not.toBe(secretBox.seal('same'));
  });

  it('refuses a changed value', () => {
    const [v, iv, tag, data] = secretBox.seal('secret').split('.');
    const flipped = Buffer.from(data!, 'base64');
    flipped[0] = flipped[0]! ^ 1;
    expect(() => secretBox.open([v, iv, tag, flipped.toString('base64')].join('.'))).toThrow();
    expect(() => secretBox.open('plain-text')).toThrow();
  });
});
