import { describe, expect, it, vi } from 'vitest';
import {
  CybersourceHttpError,
  CybersourceNetworkError,
  type CybersourceApi,
  type CybersourceResponse,
} from '../../src/services/payments/cybersourceClient.js';
import {
  decodeJwtPayload,
  describeTransientToken,
  merchantTransactionId,
  transactionState,
  VisaAcceptanceProvider,
} from '../../src/services/payments/visaAcceptance.provider.js';

const REF = '0b6f3c1e-9d4a-4f6e-8a1b-2c3d4e5f6a7b';

/** Unsigned JWT with the given payload (the provider only decodes it). */
function jwt(payload: unknown): string {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${part({ alg: 'RS256', kid: 'k1' })}.${part(payload)}.signature`;
}

const transientToken = jwt({
  iss: 'Flex/08',
  content: {
    paymentInformation: {
      card: {
        number: { maskedValue: 'XXXXXXXXXXXX1111', bin: '411111', detectedCardTypes: ['001'] },
      },
    },
  },
});

const ok = (status: number, data: unknown): Promise<CybersourceResponse> =>
  Promise.resolve({ status, data });

function fakeApi(overrides: Partial<CybersourceApi> = {}): CybersourceApi {
  const unexpected = () => Promise.reject(new Error('unexpected call'));
  return {
    generateCaptureContext: vi.fn(unexpected),
    createPayment: vi.fn(unexpected),
    capturePayment: vi.fn(unexpected),
    voidPayment: vi.fn(unexpected),
    timeoutVoid: vi.fn(unexpected),
    refundPayment: vi.fn(unexpected),
    getTransaction: vi.fn(unexpected),
    searchTransactions: vi.fn(unexpected),
    ...overrides,
  };
}

function provider(api: CybersourceApi, timeoutMs = 1000) {
  return new VisaAcceptanceProvider({
    api,
    targetOrigins: ['https://pos.example.com'],
    commerceIndicator: 'internet',
    timeoutMs,
    statusRetries: 2,
    billTo: { address1: '1 Market St', locality: 'San Francisco', country: 'US' },
    sleep: () => Promise.resolve(),
  });
}

const sale = {
  reference: REF,
  amount: '25.00',
  currency: 'USD',
  token: transientToken,
  capture: true,
  cardholder: { firstName: 'Abebe', lastName: 'Kebede' },
};

describe('VisaAcceptanceProvider.createPayment', () => {
  it('sends a token-based sale and maps AUTHORIZED to APPROVED', async () => {
    const createPayment = vi.fn(() =>
      ok(201, {
        id: '7000000000000000000001',
        status: 'AUTHORIZED',
        processorInformation: { approvalCode: '831000' },
      }),
    );
    const result = await provider(fakeApi({ createPayment })).createPayment(sale);

    expect(result).toMatchObject({
      outcome: 'APPROVED',
      providerTxnId: '7000000000000000000001',
      authCode: '831000',
      last4: '1111',
      cardBrand: 'VISA',
    });
    const body = (createPayment.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body).toEqual({
      clientReferenceInformation: { code: REF, transactionId: merchantTransactionId(REF) },
      processingInformation: { capture: true, commerceIndicator: 'internet' },
      tokenInformation: { transientTokenJwt: transientToken },
      orderInformation: {
        amountDetails: { totalAmount: '25.00', currency: 'USD' },
        billTo: {
          firstName: 'Abebe',
          lastName: 'Kebede',
          address1: '1 Market St',
          locality: 'San Francisco',
          country: 'US',
        },
      },
    });
    // No card number anywhere in what we send — only the token.
    expect(JSON.stringify(body)).not.toMatch(/4111111111111111/);
  });

  it('maps a 201 DECLINED with its reason', async () => {
    const api = fakeApi({
      createPayment: () =>
        ok(201, {
          id: 'tx-declined',
          status: 'DECLINED',
          errorInformation: {
            reason: 'INSUFFICIENT_FUND',
            message: 'Decline - Insufficient funds',
          },
        }),
    });
    expect(await provider(api).createPayment(sale)).toMatchObject({
      outcome: 'DECLINED',
      providerTxnId: 'tx-declined',
      errorCode: 'INSUFFICIENT_FUND',
      message: 'Decline - Insufficient funds',
    });
  });

  it('voids a partial or under-review authorization at once and reports a decline', async () => {
    const voidPayment = vi.fn(() => ok(201, { id: 'void-1', status: 'VOIDED' }));
    const api = fakeApi({
      createPayment: () => ok(201, { id: 'tx-partial', status: 'PARTIAL_AUTHORIZED' }),
      voidPayment,
    });
    const result = await provider(api).createPayment(sale);
    expect(result).toMatchObject({ outcome: 'DECLINED', errorCode: 'PARTIAL_AUTHORIZED' });
    expect(voidPayment).toHaveBeenCalledWith('tx-partial', {
      clientReferenceInformation: { code: REF },
    });
  });

  it('treats a 400 INVALID_REQUEST as an error (nothing charged)', async () => {
    const api = fakeApi({
      createPayment: () =>
        Promise.reject(
          new CybersourceHttpError(400, {
            status: 'INVALID_REQUEST',
            reason: 'MISSING_FIELD',
            message: 'Missing billTo',
          }),
        ),
    });
    expect(await provider(api).createPayment(sale)).toMatchObject({
      outcome: 'ERROR',
      errorCode: 'MISSING_FIELD',
      message: 'Missing billTo',
    });
  });

  it('treats 502 SERVER_TIMEOUT, network errors and client timeouts as UNKNOWN', async () => {
    const serverTimeout = fakeApi({
      createPayment: () =>
        Promise.reject(
          new CybersourceHttpError(502, { status: 'SERVER_ERROR', reason: 'SERVER_TIMEOUT' }),
        ),
    });
    expect(await provider(serverTimeout).createPayment(sale)).toMatchObject({
      outcome: 'UNKNOWN',
      errorCode: 'SERVER_TIMEOUT',
    });

    const reset = fakeApi({
      createPayment: () => Promise.reject(new CybersourceNetworkError('ECONNRESET')),
    });
    expect(await provider(reset).createPayment(sale)).toMatchObject({
      outcome: 'UNKNOWN',
      errorCode: 'ECONNRESET',
    });

    const createPayment = vi.fn(() => new Promise<CybersourceResponse>(() => undefined));
    const slow = fakeApi({ createPayment });
    expect(await provider(slow, 20).createPayment(sale)).toMatchObject({
      outcome: 'UNKNOWN',
      errorCode: 'GATEWAY_TIMEOUT',
    });
    // Never retried: a second attempt could charge the customer twice.
    expect(createPayment).toHaveBeenCalledTimes(1);
  });
});

describe('VisaAcceptanceProvider void / refund / capture', () => {
  const tx = { reference: REF, providerTxnId: 'tx-1', amount: '25.00', currency: 'USD' };

  it('voids by payment id', async () => {
    const voidPayment = vi.fn(() => ok(201, { id: 'void-1', status: 'VOIDED' }));
    const result = await provider(fakeApi({ voidPayment })).void(tx);
    expect(result).toMatchObject({ outcome: 'APPROVED', providerTxnId: 'void-1' });
    expect(voidPayment).toHaveBeenCalledWith('tx-1', { clientReferenceInformation: { code: REF } });
  });

  it('sends a timeout void by merchant transaction id when the payment id is unknown', async () => {
    const timeoutVoid = vi.fn(() => ok(201, { id: 'void-2', status: 'VOIDED' }));
    const result = await provider(fakeApi({ timeoutVoid })).void({ ...tx, providerTxnId: '' });
    expect(result.outcome).toBe('APPROVED');
    expect(timeoutVoid).toHaveBeenCalledWith({
      clientReferenceInformation: { transactionId: merchantTransactionId(REF) },
    });
  });

  it('reports a void the gateway refuses (e.g. already settled) as an error', async () => {
    const api = fakeApi({
      voidPayment: () =>
        Promise.reject(
          new CybersourceHttpError(400, { status: 'INVALID_REQUEST', reason: 'NOT_VOIDABLE' }),
        ),
    });
    expect(await provider(api).void(tx)).toMatchObject({
      outcome: 'ERROR',
      errorCode: 'NOT_VOIDABLE',
    });
  });

  it('refunds an amount and accepts the PENDING refund status', async () => {
    const refundPayment = vi.fn(() => ok(201, { id: 'refund-1', status: 'PENDING' }));
    const result = await provider(fakeApi({ refundPayment })).refund({ ...tx, amount: '10.00' });
    expect(result).toMatchObject({ outcome: 'APPROVED', providerTxnId: 'refund-1' });
    expect(refundPayment).toHaveBeenCalledWith('tx-1', {
      clientReferenceInformation: { code: REF },
      orderInformation: { amountDetails: { totalAmount: '10.00', currency: 'USD' } },
    });
  });

  it('captures an authorization', async () => {
    const capturePayment = vi.fn(() => ok(201, { id: 'cap-1', status: 'PENDING' }));
    expect(await provider(fakeApi({ capturePayment })).capture(tx)).toMatchObject({
      outcome: 'APPROVED',
      providerTxnId: 'cap-1',
    });
  });
});

describe('VisaAcceptanceProvider.getStatus', () => {
  const approvedDetails = {
    id: 'tx-1',
    applicationInformation: {
      status: 'PENDING',
      applications: [
        { name: 'ics_auth', rCode: '1', reasonCode: '100' },
        { name: 'ics_bill', rCode: '1', reasonCode: '100' },
      ],
    },
    processorInformation: { approvalCode: '831000' },
  };

  it('reads a transaction by id', async () => {
    const getTransaction = vi.fn(() => ok(200, approvedDetails));
    const status = await provider(fakeApi({ getTransaction })).getStatus({
      reference: REF,
      providerTxnId: 'tx-1',
    });
    expect(status).toMatchObject({ state: 'APPROVED', providerTxnId: 'tx-1', authCode: '831000' });
  });

  it('finds a payment by our reference when the gateway id is unknown (timeout)', async () => {
    const searchTransactions = vi.fn(() =>
      ok(201, { _embedded: { transactionSummaries: [{ id: 'tx-found' }] } }),
    );
    const getTransaction = vi.fn(() => ok(200, approvedDetails));
    const status = await provider(fakeApi({ searchTransactions, getTransaction })).getStatus({
      reference: REF,
    });
    expect(status).toMatchObject({ state: 'APPROVED', providerTxnId: 'tx-found' });
    expect(((searchTransactions.mock.calls[0] as unknown[])[0] as { query: string }).query).toContain(
      `clientReferenceInformation.code:${REF}`,
    );
  });

  it('reports NOT_FOUND when the gateway has no such payment', async () => {
    const api = fakeApi({ searchTransactions: () => ok(201, { _embedded: {} }) });
    expect(await provider(api).getStatus({ reference: REF })).toEqual({ state: 'NOT_FOUND' });
    const missing = fakeApi({
      getTransaction: () => Promise.reject(new CybersourceHttpError(404, null)),
    });
    expect(await provider(missing).getStatus({ reference: REF, providerTxnId: 'x' })).toEqual({
      state: 'NOT_FOUND',
    });
  });

  it('retries status checks with backoff on transient errors only', async () => {
    const getTransaction = vi
      .fn<() => Promise<CybersourceResponse>>()
      .mockRejectedValueOnce(new CybersourceHttpError(503, null))
      .mockRejectedValueOnce(new CybersourceNetworkError('ETIMEDOUT'))
      .mockResolvedValue({ status: 200, data: approvedDetails });
    const status = await provider(fakeApi({ getTransaction })).getStatus({
      reference: REF,
      providerTxnId: 'tx-1',
    });
    expect(status.state).toBe('APPROVED');
    expect(getTransaction).toHaveBeenCalledTimes(3);

    const forbidden = vi.fn(() => Promise.reject(new CybersourceHttpError(401, null)));
    await expect(
      provider(fakeApi({ getTransaction: forbidden })).getStatus({
        reference: REF,
        providerTxnId: 'tx-1',
      }),
    ).rejects.toBeInstanceOf(CybersourceHttpError);
    expect(forbidden).toHaveBeenCalledTimes(1);
  });
});

describe('VisaAcceptanceProvider.createCaptureContext', () => {
  it('requests a Microform v2 session and returns the client library from the JWT', async () => {
    const context = jwt({
      ctx: [
        {
          data: {
            clientLibrary:
              'https://testflex.cybersource.com/microform/bundle/v2/flex-microform.min.js',
            clientLibraryIntegrity: 'sha256-abc',
          },
        },
      ],
    });
    const generateCaptureContext = vi.fn(() => ok(201, context));
    const result = await provider(fakeApi({ generateCaptureContext })).createCaptureContext();
    expect(result).toEqual({
      provider: 'visa-acceptance',
      captureContext: context,
      clientLibrary: 'https://testflex.cybersource.com/microform/bundle/v2/flex-microform.min.js',
      clientLibraryIntegrity: 'sha256-abc',
    });
    expect(generateCaptureContext).toHaveBeenCalledWith({
      clientVersion: 'v2',
      targetOrigins: ['https://pos.example.com'],
      allowedCardNetworks: ['VISA', 'MASTERCARD', 'AMEX', 'DISCOVER'],
      allowedPaymentTypes: ['CARD'],
    });
  });

  it('rejects a capture context without an https client library', async () => {
    const api = fakeApi({
      generateCaptureContext: () =>
        ok(201, jwt({ ctx: [{ data: { clientLibrary: 'http://evil' } }] })),
    });
    await expect(provider(api).createCaptureContext()).rejects.toThrow(/capture context/);
  });
});

describe('token and transaction helpers', () => {
  it('extracts only the last four digits and the brand from a transient token', () => {
    expect(describeTransientToken(transientToken)).toEqual({ last4: '1111', brand: 'VISA' });
    expect(describeTransientToken('not-a-jwt')).toEqual({ last4: null, brand: null });
    expect(decodeJwtPayload('a.!!!.c')).toBeNull();
  });

  it('builds a ≤30 character merchant transaction id', () => {
    expect(merchantTransactionId(REF)).toHaveLength(30);
    expect(merchantTransactionId(REF)).toMatch(/^[0-9a-f]+$/);
  });

  it('maps transaction applications to a state', () => {
    const apps = (...list: Array<[string, string]>) => ({
      applicationInformation: { applications: list.map(([name, rCode]) => ({ name, rCode })) },
    });
    expect(transactionState(apps(['ics_auth', '1'], ['ics_void', '1'])).state).toBe('VOIDED');
    expect(transactionState(apps(['ics_auth', '1'], ['ics_credit', '1'])).state).toBe('REFUNDED');
    expect(transactionState(apps(['ics_auth', '0'])).state).toBe('DECLINED');
    expect(transactionState(apps()).state).toBe('PENDING');
    expect(transactionState({ paymentInformation: { card: { suffix: '4444' } } }).last4).toBe(
      '4444',
    );
  });
});
