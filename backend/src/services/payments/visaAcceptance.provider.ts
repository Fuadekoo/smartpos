/**
 * Visa Acceptance Solutions (Cybersource) REST provider.
 *
 * Card entry: Microform v2 hosted fields. The browser exchanges the card for a
 * transient token JWT; only that token reaches this server.
 *
 * Response mapping (Cybersource → ProviderOutcome):
 *   201 AUTHORIZED                    → APPROVED
 *   201 DECLINED                      → DECLINED (errorInformation.reason)
 *   201 PARTIAL_AUTHORIZED / *REVIEW* → DECLINED, and the hold is voided at once
 *   201/400 INVALID_REQUEST, 401/403  → ERROR   (nothing was charged)
 *   5xx, network error, timeout       → UNKNOWN (resolve with getStatus, never retry)
 */
import { withTimeout, GatewayTimeoutError, retryWithBackoff } from './reliability.js';
import {
  CybersourceHttpError,
  CybersourceNetworkError,
  type CybersourceApi,
  type CybersourceResponse,
} from './cybersourceClient.js';
import type {
  CaptureContext,
  CreatePaymentRequest,
  PaymentProvider,
  ProviderResult,
  StatusRequest,
  StatusResult,
  TransactionRequest,
} from './types.js';

export interface BillToDefaults {
  address1?: string | undefined;
  locality?: string | undefined;
  administrativeArea?: string | undefined;
  postalCode?: string | undefined;
  country?: string | undefined;
  email?: string | undefined;
}

export interface VisaAcceptanceOptions {
  api: CybersourceApi;
  /** Origins allowed to embed the card fields. */
  targetOrigins: string[];
  commerceIndicator: 'internet' | 'moto';
  timeoutMs: number;
  statusRetries: number;
  billTo?: BillToDefaults;
  /** Injected in tests to skip backoff delays. */
  sleep?: (ms: number) => Promise<void>;
}

export const ALLOWED_CARD_NETWORKS = ['VISA', 'MASTERCARD', 'AMEX', 'DISCOVER'];

/** Cybersource card type codes (transient token detectedCardTypes). */
const CARD_TYPES: Record<string, string> = {
  '001': 'VISA',
  '002': 'MASTERCARD',
  '003': 'AMEX',
  '004': 'DISCOVER',
  '005': 'DINERS',
  '007': 'JCB',
  '042': 'MAESTRO',
  '062': 'CUP',
};

/** Statuses where the issuer reserved money we cannot use: void them immediately. */
const HOLD_WITHOUT_SALE = new Set([
  'PARTIAL_AUTHORIZED',
  'AUTHORIZED_PENDING_REVIEW',
  'AUTHORIZED_RISK_DECLINED',
  'PENDING_REVIEW',
  'PENDING_AUTHENTICATION',
]);

/** Decodes a JWT payload WITHOUT verifying it (display data only). */
export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const part = jwt.split('.')[1];
  if (!part) return null;
  try {
    const json = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Last four digits and brand from a Microform transient token. */
export function describeTransientToken(token: string): {
  last4: string | null;
  brand: string | null;
} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const payload = decodeJwtPayload(token) as any;
  const number = payload?.content?.paymentInformation?.card?.number;
  const masked: unknown = number?.maskedValue;
  const last4 = typeof masked === 'string' && /\d{4}$/.test(masked) ? masked.slice(-4) : null;
  const types: unknown = number?.detectedCardTypes;
  const code = Array.isArray(types) && typeof types[0] === 'string' ? types[0] : null;
  return { last4, brand: code ? (CARD_TYPES[code] ?? null) : null };
}

/** Merchant transaction id for timeout voids: unique, ≤ 30 characters. */
export function merchantTransactionId(reference: string): string {
  return reference.replace(/-/g, '').slice(0, 30);
}

export class VisaAcceptanceProvider implements PaymentProvider {
  readonly name = 'visa-acceptance' as const;

  constructor(private readonly options: VisaAcceptanceOptions) {}

  async createCaptureContext(): Promise<CaptureContext> {
    const response = await this.send('generateCaptureContext', () =>
      this.options.api.generateCaptureContext({
        clientVersion: 'v2',
        targetOrigins: this.options.targetOrigins,
        allowedCardNetworks: ALLOWED_CARD_NETWORKS,
        allowedPaymentTypes: ['CARD'],
      }),
    );
    const jwt = typeof response.data === 'string' ? response.data : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = jwt ? (decodeJwtPayload(jwt) as any) : null;
    const data = Array.isArray(payload?.ctx) ? payload.ctx[0]?.data : null;
    const clientLibrary: unknown = data?.clientLibrary;
    if (!jwt || typeof clientLibrary !== 'string' || !clientLibrary.startsWith('https://')) {
      throw new Error('Unexpected capture context from the gateway');
    }
    const integrity: unknown = data?.clientLibraryIntegrity;
    return {
      provider: 'visa-acceptance',
      captureContext: jwt,
      clientLibrary,
      clientLibraryIntegrity: typeof integrity === 'string' ? integrity : null,
    };
  }

  async createPayment(request: CreatePaymentRequest): Promise<ProviderResult> {
    const card = describeTransientToken(request.token);
    const cardFields = { last4: card.last4, cardBrand: card.brand };
    const body = {
      clientReferenceInformation: {
        code: request.reference,
        transactionId: merchantTransactionId(request.reference),
      },
      processingInformation: {
        capture: request.capture,
        commerceIndicator: this.options.commerceIndicator,
      },
      tokenInformation: { transientTokenJwt: request.token },
      orderInformation: {
        amountDetails: { totalAmount: request.amount, currency: request.currency },
        billTo: this.billTo(request.cardholder),
      },
    };

    let response: CybersourceResponse;
    try {
      response = await this.send('createPayment', () => this.options.api.createPayment(body));
    } catch (error) {
      return { ...failure(error), ...cardFields };
    }

    const data = response.data ?? {};
    const status: string = String(data.status ?? '');
    const providerTxnId: string | null = typeof data.id === 'string' ? data.id : null;
    const authCode: string | null = data.processorInformation?.approvalCode ?? null;

    if (status === 'AUTHORIZED') {
      return {
        outcome: 'APPROVED',
        providerTxnId,
        authCode,
        providerStatus: status,
        ...cardFields,
      };
    }
    if (HOLD_WITHOUT_SALE.has(status)) {
      if (providerTxnId) {
        await this.void({
          reference: request.reference,
          providerTxnId,
          amount: request.amount,
          currency: request.currency,
        }).catch(() => undefined);
      }
      return {
        outcome: 'DECLINED',
        providerTxnId,
        providerStatus: status,
        errorCode: status,
        message: 'The payment needs review or was only partly approved; it was not accepted',
        ...cardFields,
      };
    }
    if (status === 'DECLINED') {
      return {
        outcome: 'DECLINED',
        providerTxnId,
        providerStatus: status,
        errorCode: data.errorInformation?.reason ?? 'DECLINED',
        message: data.errorInformation?.message ?? 'The card was declined',
        ...cardFields,
      };
    }
    return {
      outcome: 'ERROR',
      providerTxnId,
      providerStatus: status || null,
      errorCode: data.errorInformation?.reason ?? (status || 'UNEXPECTED_RESPONSE'),
      message: data.errorInformation?.message ?? 'The gateway did not accept the request',
      ...cardFields,
    };
  }

  async capture(request: TransactionRequest): Promise<ProviderResult> {
    return this.moneyCall('capturePayment', 'PENDING', () =>
      this.options.api.capturePayment(request.providerTxnId, {
        clientReferenceInformation: { code: request.reference },
        orderInformation: {
          amountDetails: { totalAmount: request.amount, currency: request.currency },
        },
      }),
    );
  }

  async void(request: TransactionRequest): Promise<ProviderResult> {
    if (!request.providerTxnId) {
      // Timeout void: we never learned the gateway id, so void by our own
      // merchant transaction id (sent with the original request).
      return this.moneyCall('timeoutVoid', 'VOIDED', () =>
        this.options.api.timeoutVoid({
          clientReferenceInformation: { transactionId: merchantTransactionId(request.reference) },
        }),
      );
    }
    return this.moneyCall('voidPayment', 'VOIDED', () =>
      this.options.api.voidPayment(request.providerTxnId, {
        clientReferenceInformation: { code: request.reference },
      }),
    );
  }

  async refund(request: TransactionRequest): Promise<ProviderResult> {
    return this.moneyCall('refundPayment', 'PENDING', () =>
      this.options.api.refundPayment(request.providerTxnId, {
        clientReferenceInformation: { code: request.reference },
        orderInformation: {
          amountDetails: { totalAmount: request.amount, currency: request.currency },
        },
      }),
    );
  }

  /** Status checks are safe to repeat, so they are retried with backoff. */
  async getStatus(request: StatusRequest): Promise<StatusResult> {
    return retryWithBackoff(() => this.lookup(request), {
      retries: this.options.statusRetries,
      shouldRetry: isTransient,
      ...(this.options.sleep ? { sleep: this.options.sleep } : {}),
    });
  }

  private async lookup(request: StatusRequest): Promise<StatusResult> {
    let id = request.providerTxnId ?? null;
    if (!id) {
      const search = await this.send('searchTransactions', () =>
        this.options.api.searchTransactions({
          save: false,
          name: 'pos-reconciliation',
          timezone: 'UTC',
          query: `clientReferenceInformation.code:${request.reference} AND submitTimeUtc:[NOW/DAY-7DAYS TO NOW/DAY+1DAY}`,
          offset: 0,
          limit: 10,
          sort: 'submitTimeUtc:desc',
        }),
      );
      const summaries: unknown = search.data?._embedded?.transactionSummaries;
      const first = Array.isArray(summaries) ? summaries[0] : null;
      id = typeof first?.id === 'string' ? first.id : null;
      if (!id) return { state: 'NOT_FOUND' };
    }
    let response: CybersourceResponse;
    try {
      response = await this.send('getTransaction', () => this.options.api.getTransaction(id!));
    } catch (error) {
      if (error instanceof CybersourceHttpError && error.status === 404)
        return { state: 'NOT_FOUND' };
      throw error;
    }
    return { ...transactionState(response.data), providerTxnId: id };
  }

  private async moneyCall(
    operation: string,
    successStatus: string,
    invoke: () => Promise<CybersourceResponse>,
  ): Promise<ProviderResult> {
    try {
      const response = await this.send(operation, invoke);
      const data = response.data ?? {};
      const status = String(data.status ?? '');
      const providerTxnId = typeof data.id === 'string' ? data.id : null;
      if (status === successStatus || (response.status === 201 && status === 'PENDING')) {
        return { outcome: 'APPROVED', providerTxnId, providerStatus: status };
      }
      return {
        outcome: status === 'DECLINED' ? 'DECLINED' : 'ERROR',
        providerTxnId,
        providerStatus: status || null,
        errorCode: data.errorInformation?.reason ?? (status || 'UNEXPECTED_RESPONSE'),
        message: data.errorInformation?.message ?? `${operation} was not accepted`,
      };
    } catch (error) {
      return failure(error);
    }
  }

  private send(operation: string, invoke: () => Promise<CybersourceResponse>) {
    return withTimeout(invoke(), this.options.timeoutMs, operation);
  }

  private billTo(cardholder: CreatePaymentRequest['cardholder']) {
    const defaults = this.options.billTo ?? {};
    const entries = Object.entries({
      firstName: cardholder?.firstName?.trim() || undefined,
      lastName: cardholder?.lastName?.trim() || undefined,
      address1: defaults.address1,
      locality: defaults.locality,
      administrativeArea: defaults.administrativeArea,
      postalCode: defaults.postalCode,
      country: defaults.country,
      email: defaults.email,
    }).filter(([, value]) => value);
    return Object.fromEntries(entries);
  }
}

/** Maps a thrown error to a result. Anything without a clear answer is UNKNOWN. */
function failure(error: unknown): ProviderResult {
  if (error instanceof CybersourceHttpError) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (error.body ?? {}) as any;
    const reason: string | null = body.reason ?? body.errorInformation?.reason ?? null;
    const message: string | null = body.message ?? body.errorInformation?.message ?? null;
    if (error.status >= 500) {
      return {
        outcome: 'UNKNOWN',
        providerStatus: body.status ?? 'SERVER_ERROR',
        errorCode: reason ?? `HTTP_${error.status}`,
        message: message ?? 'The gateway had a problem; the result is not known yet',
      };
    }
    return {
      outcome: 'ERROR',
      providerStatus: body.status ?? null,
      errorCode: reason ?? `HTTP_${error.status}`,
      message: message ?? 'The gateway rejected the request',
    };
  }
  if (error instanceof GatewayTimeoutError) {
    return { outcome: 'UNKNOWN', errorCode: 'GATEWAY_TIMEOUT', message: error.message };
  }
  if (error instanceof CybersourceNetworkError) {
    return { outcome: 'UNKNOWN', errorCode: error.code ?? 'NETWORK_ERROR', message: error.message };
  }
  return { outcome: 'UNKNOWN', errorCode: 'UNEXPECTED_ERROR', message: 'Unexpected gateway error' };
}

function isTransient(error: unknown): boolean {
  if (error instanceof CybersourceHttpError) return error.status >= 500 || error.status === 429;
  return true;
}

/**
 * Reads a transaction-details response. Applications report each service run
 * on the transaction (ics_auth, ics_bill = capture, ics_void, ics_credit = refund)
 * with rCode "1" for success.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function transactionState(data: any): StatusResult {
  const apps: Array<{ name?: string; rCode?: string; reasonCode?: string }> = Array.isArray(
    data?.applicationInformation?.applications,
  )
    ? data.applicationInformation.applications
    : [];
  const succeeded = (name: string) => apps.some((a) => a.name === name && String(a.rCode) === '1');
  const failed = (name: string) => apps.some((a) => a.name === name && String(a.rCode) === '0');
  const masked: unknown = data?.paymentInformation?.card?.suffix;
  const base = {
    authCode: data?.processorInformation?.approvalCode ?? null,
    last4: typeof masked === 'string' && /^\d{4}$/.test(masked) ? masked : null,
    providerStatus: data?.applicationInformation?.status ?? null,
  };
  if (succeeded('ics_void') || succeeded('ics_auth_reversal')) return { state: 'VOIDED', ...base };
  if (succeeded('ics_credit')) return { state: 'REFUNDED', ...base };
  if (succeeded('ics_auth')) return { state: 'APPROVED', ...base };
  if (failed('ics_auth')) return { state: 'DECLINED', ...base };
  return { state: 'PENDING', ...base };
}
