import { describe, expect, it } from 'vitest';
import {
  callSdk,
  createCybersourceApi,
  CybersourceHttpError,
  CybersourceNetworkError,
} from '../../src/services/payments/cybersourceClient.js';

describe('Cybersource SDK adapter', () => {
  it('resolves with the HTTP status and data', async () => {
    await expect(callSdk((cb) => cb(null, { id: '1' }, { status: 201 }))).resolves.toEqual({
      status: 201,
      data: { id: '1' },
    });
  });

  it('turns HTTP errors into CybersourceHttpError with the parsed body', async () => {
    const error = await callSdk((cb) =>
      cb({ status: 400, response: { text: '{"reason":"MISSING_FIELD"}' } }, null, null),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CybersourceHttpError);
    expect(error).toMatchObject({ status: 400, body: { reason: 'MISSING_FIELD' } });

    const unparsable = await callSdk((cb) =>
      cb({ status: 502, response: { text: '<html>' } }, null, null),
    ).catch((e: unknown) => e);
    expect(unparsable).toMatchObject({ status: 502, body: null });
  });

  it('turns errors without an HTTP status into network errors (unknown outcome)', async () => {
    const error = await callSdk((cb) => cb({ code: 'ECONNRESET' }, null, null)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CybersourceNetworkError);
    expect(error).toMatchObject({ code: 'ECONNRESET' });
    await expect(callSdk((cb) => cb(new Error('boom'), null, null))).rejects.toMatchObject({
      code: null,
    });
  });

  // Loading the official SDK takes several seconds.
  it('builds every API on the official SDK without network access', { timeout: 60_000 }, () => {
    const api = createCybersourceApi({
      host: 'apitest.cybersource.com',
      merchantId: 'merchant',
      keyId: 'key',
      secretKey: Buffer.from('secret').toString('base64'),
      timeoutMs: 5000,
    });
    expect(Object.keys(api).sort()).toEqual([
      'capturePayment',
      'createPayment',
      'generateCaptureContext',
      'getTransaction',
      'refundPayment',
      'searchTransactions',
      'timeoutVoid',
      'voidPayment',
    ]);
  });
});
