import { describe, expect, it, vi } from 'vitest';
import { paymentConfigIssues, withoutBlankPaymentSettings } from '../../src/config/env.js';
import { MockProvider, parseMockToken } from '../../src/services/payments/mock.provider.js';
import {
  GatewayTimeoutError,
  retryWithBackoff,
  withTimeout,
} from '../../src/services/payments/reliability.js';
import {
  TerminalNotImplementedError,
  TerminalProvider,
} from '../../src/services/payments/terminal.provider.js';
import {
  computeSignature,
  parseSignatureHeader,
  verifyWebhookSignature,
} from '../../src/services/payments/webhookSignature.js';

describe('MockProvider', () => {
  const mock = () => new MockProvider({ latencyMs: 0 });
  const pay = (p: MockProvider, scenario: string, reference = `ref-${scenario}`) =>
    p.createPayment({
      reference,
      amount: '10.00',
      currency: 'USD',
      token: `mock:${scenario}:4242:VISA`,
      capture: true,
    });

  it('approves, then voids and refuses a second void', async () => {
    const p = mock();
    const approved = await pay(p, 'approved');
    expect(approved).toMatchObject({ outcome: 'APPROVED', last4: '4242', cardBrand: 'VISA' });
    expect(approved.authCode).toMatch(/^\d{6}$/);
    const tx = {
      reference: 'ref-approved',
      providerTxnId: approved.providerTxnId!,
      amount: '10.00',
      currency: 'USD',
    };
    expect((await p.void(tx)).outcome).toBe('APPROVED');
    expect((await p.getStatus({ reference: 'ref-approved' })).state).toBe('VOIDED');
    expect((await p.void(tx)).outcome).toBe('ERROR');
  });

  it('declines, including insufficient funds', async () => {
    const p = mock();
    expect(await pay(p, 'declined')).toMatchObject({
      outcome: 'DECLINED',
      errorCode: 'PROCESSOR_DECLINED',
    });
    expect(await pay(p, 'insufficient_funds')).toMatchObject({
      outcome: 'DECLINED',
      errorCode: 'INSUFFICIENT_FUND',
    });
  });

  it('simulates a lost reply: UNKNOWN now, APPROVED on a later status check', async () => {
    const p = mock();
    expect(await pay(p, 'timeout', 'ref-t')).toMatchObject({
      outcome: 'UNKNOWN',
      errorCode: 'GATEWAY_TIMEOUT',
    });
    expect(await p.getStatus({ reference: 'ref-t' })).toMatchObject({
      state: 'APPROVED',
      last4: '4242',
    });
    expect((await p.getStatus({ reference: 'unknown' })).state).toBe('NOT_FOUND');
  });

  it('rejects malformed tokens and refunds approved payments', async () => {
    const p = mock();
    expect(
      (
        await p.createPayment({
          reference: 'x',
          amount: '1.00',
          currency: 'USD',
          token: '4111111111111111',
          capture: true,
        })
      ).outcome,
    ).toBe('ERROR');
    expect((await pay(p, 'error')).outcome).toBe('ERROR');
    const ok = await pay(p, 'approved', 'r2');
    const tx = {
      reference: 'r2',
      providerTxnId: ok.providerTxnId!,
      amount: '5.00',
      currency: 'USD',
    };
    expect((await p.capture(tx)).outcome).toBe('APPROVED');
    expect((await p.refund(tx)).outcome).toBe('APPROVED');
    expect((await p.getStatus({ reference: 'r2', providerTxnId: ok.providerTxnId })).state).toBe(
      'REFUNDED',
    );
    expect(await p.createCaptureContext()).toEqual({ provider: 'mock' });
  });

  it('parses only well-formed mock tokens', () => {
    expect(parseMockToken('mock:approved:1111:VISA')).toEqual({
      scenario: 'approved',
      last4: '1111',
      brand: 'VISA',
    });
    expect(parseMockToken('mock:approved:41111111:VISA')).toBeNull();
    expect(parseMockToken('mock:steal:1111:VISA')).toBeNull();
  });
});

describe('TerminalProvider stub', () => {
  it('is not implemented yet', async () => {
    const t = new TerminalProvider();
    await expect(t.createCaptureContext()).rejects.toBeInstanceOf(TerminalNotImplementedError);
    const tx = { reference: 'r', providerTxnId: 'x', amount: '1.00', currency: 'USD' };
    await expect(
      t.createPayment({ reference: 'r', amount: '1', currency: 'USD', token: 't', capture: true }),
    ).rejects.toThrow();
    await expect(t.capture(tx)).rejects.toThrow();
    await expect(t.getStatus({ reference: 'r' })).rejects.toThrow();
    await expect(t.refund(tx)).rejects.toThrow();
    await expect(t.void(tx)).rejects.toThrow();
  });
});

describe('webhook signatures', () => {
  const secret = Buffer.from('webhook-shared-secret-for-tests').toString('base64');
  const body = Buffer.from(
    '{"eventType":"payments.capture.status.accepted","payload":{"data":{"id":"tx-1"}}}',
  );
  const now = 1_765_000_000_000;
  const header = (t: number, b: Buffer | string = body) =>
    `t=${t};keyId=key-1;sig=${computeSignature(secret, String(t), b)}`;

  it('accepts a valid signature over the raw body', () => {
    expect(
      verifyWebhookSignature({ header: header(now), rawBody: body, secretBase64: secret, now }),
    ).toEqual({
      valid: true,
      keyId: 'key-1',
    });
  });

  it('rejects tampered bodies, wrong secrets, old timestamps and malformed headers', () => {
    const tampered = Buffer.from(body.toString().replace('tx-1', 'tx-2'));
    expect(
      verifyWebhookSignature({ header: header(now), rawBody: tampered, secretBase64: secret, now }),
    ).toEqual({
      valid: false,
      reason: 'MISMATCH',
    });
    const other = Buffer.from('another-secret').toString('base64');
    expect(
      verifyWebhookSignature({ header: header(now), rawBody: body, secretBase64: other, now })
        .valid,
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        header: header(now - 2 * 60 * 60 * 1000),
        rawBody: body,
        secretBase64: secret,
        now,
      }),
    ).toEqual({ valid: false, reason: 'EXPIRED' });
    expect(
      verifyWebhookSignature({ header: undefined, rawBody: body, secretBase64: secret, now }),
    ).toEqual({
      valid: false,
      reason: 'MISSING',
    });
    expect(
      verifyWebhookSignature({ header: 'garbage', rawBody: body, secretBase64: secret, now }),
    ).toEqual({
      valid: false,
      reason: 'MALFORMED',
    });
    expect(
      verifyWebhookSignature({
        header: `t=${now};sig=c2hvcnQ=`,
        rawBody: body,
        secretBase64: secret,
        now,
      }),
    ).toEqual({ valid: false, reason: 'MISMATCH' });
  });

  it('parses the header parts', () => {
    expect(parseSignatureHeader('t=1;keyId=k;sig=abc=')).toEqual({
      timestamp: '1',
      keyId: 'k',
      signature: 'abc=',
    });
    expect(parseSignatureHeader('t=x;sig=abc')).toBeNull();
  });
});

describe('timeouts and retries', () => {
  it('times out slow calls', async () => {
    await expect(withTimeout(new Promise(() => undefined), 10, 'auth')).rejects.toBeInstanceOf(
      GatewayTimeoutError,
    );
    expect(await withTimeout(Promise.resolve(5), 1000, 'x')).toBe(5);
  });

  it('backs off exponentially and stops on non-retryable errors', async () => {
    const delays: number[] = [];
    const sleep = async (ms: number) => void delays.push(ms);
    const op = vi
      .fn()
      .mockRejectedValueOnce(new Error('a'))
      .mockRejectedValueOnce(new Error('b'))
      .mockResolvedValue('ok');
    expect(
      await retryWithBackoff(op, { retries: 3, baseDelayMs: 100, sleep, random: () => 1 }),
    ).toBe('ok');
    expect(delays).toEqual([100, 200]);

    const fatal = vi.fn().mockRejectedValue(new Error('fatal'));
    await expect(
      retryWithBackoff(fatal, { retries: 3, sleep, shouldRetry: () => false }),
    ).rejects.toThrow('fatal');
    expect(fatal).toHaveBeenCalledTimes(1);

    const always = vi.fn().mockRejectedValue(new Error('down'));
    await expect(retryWithBackoff(always, { retries: 2, sleep })).rejects.toThrow('down');
    expect(always).toHaveBeenCalledTimes(3);
  });
});

describe('payment configuration (startup validation)', () => {
  const base = {
    PAYMENT_PROVIDER: 'visa-acceptance' as const,
    PAYMENT_ENV: 'sandbox' as const,
    VA_HOST: 'apitest.cybersource.com',
    VA_MERCHANT_ID: 'm',
    VA_KEY_ID: 'k',
    VA_SECRET_KEY: 's',
    CORS_ORIGINS: ['http://localhost:3000'],
  };
  const paths = (env: Parameters<typeof paymentConfigIssues>[0]) =>
    paymentConfigIssues(env).map((i) => i.path);

  it('accepts a complete sandbox setup and a disabled gateway', () => {
    expect(paymentConfigIssues(base)).toEqual([]);
    expect(
      paymentConfigIssues({
        PAYMENT_PROVIDER: 'disabled',
        PAYMENT_ENV: 'production',
        CORS_ORIGINS: ['*'],
      }),
    ).toEqual([]);
  });

  it('requires every credential for visa-acceptance', () => {
    expect(
      paths({
        PAYMENT_PROVIDER: 'visa-acceptance',
        PAYMENT_ENV: 'sandbox',
        CORS_ORIGINS: ['http://localhost:3000'],
      }),
    ).toEqual(['VA_HOST', 'VA_MERCHANT_ID', 'VA_KEY_ID', 'VA_SECRET_KEY']);
  });

  it('refuses mixed environments and the mock in production', () => {
    expect(paths({ ...base, VA_HOST: 'api.cybersource.com' })).toEqual(['VA_HOST']);
    expect(
      paths({
        ...base,
        PAYMENT_ENV: 'production',
        VA_WEBHOOK_SECRET: 'x',
        CORS_ORIGINS: ['https://pos.example.com'],
      }),
    ).toEqual(['VA_HOST']);
    expect(
      paths({ PAYMENT_PROVIDER: 'mock', PAYMENT_ENV: 'production', CORS_ORIGINS: [] }),
    ).toEqual(['PAYMENT_PROVIDER']);
  });

  it('requires a webhook secret and https origins in production', () => {
    const prod = { ...base, PAYMENT_ENV: 'production' as const, VA_HOST: 'api.cybersource.com' };
    expect(paths({ ...prod, CORS_ORIGINS: ['http://localhost:3000'] })).toEqual([
      'VA_WEBHOOK_SECRET',
      'CORS_ORIGINS',
    ]);
    expect(
      paths({
        ...prod,
        VA_WEBHOOK_SECRET: 'x',
        VA_TARGET_ORIGINS: ['https://pos.example.com'],
        CORS_ORIGINS: ['*'],
      }),
    ).toEqual([]);
    expect(paths({ ...base, VA_TARGET_ORIGINS: ['not a url'] })).toEqual(['VA_TARGET_ORIGINS']);
  });
});

describe('blank payment settings', () => {
  it('treats empty payment values as not set, leaving other settings alone', () => {
    expect(
      withoutBlankPaymentSettings({
        VA_SECRET_KEY: '',
        VA_KEY_ID: '  ',
        PAYMENT_ENV: 'sandbox',
        PORT: '',
      }),
    ).toEqual({ PAYMENT_ENV: 'sandbox', PORT: '' });
  });
});
