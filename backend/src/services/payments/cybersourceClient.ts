/**
 * Thin promise wrapper around the official `cybersource-rest-client` SDK
 * (CommonJS, callback style, no TypeScript types).
 *
 * Only this file touches the SDK. VisaAcceptanceProvider depends on the
 * CybersourceApi interface, so unit tests inject a fake instead.
 *
 * Secrets: the configuration object holds the shared secret; it is never
 * logged, and SDK logging is switched off.
 */
import { createRequire } from 'node:module';

export interface CybersourceResponse {
  status: number;
  // The SDK returns untyped JSON.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

/** The gateway answered with an HTTP error status (4xx/5xx). */
export class CybersourceHttpError extends Error {
  constructor(
    public readonly status: number,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public readonly body: any,
  ) {
    super(`Cybersource HTTP ${status}`);
    this.name = 'CybersourceHttpError';
  }
}

/** No HTTP answer at all (timeout, connection reset, DNS): outcome unknown. */
export class CybersourceNetworkError extends Error {
  constructor(public readonly code: string | null) {
    super(`Cybersource network error${code ? ` (${code})` : ''}`);
    this.name = 'CybersourceNetworkError';
  }
}

type Body = Record<string, unknown>;

export interface CybersourceApi {
  generateCaptureContext(body: Body): Promise<CybersourceResponse>;
  createPayment(body: Body): Promise<CybersourceResponse>;
  capturePayment(id: string, body: Body): Promise<CybersourceResponse>;
  voidPayment(id: string, body: Body): Promise<CybersourceResponse>;
  /** Timeout void by clientReferenceInformation.transactionId (POST /pts/v2/voids). */
  timeoutVoid(body: Body): Promise<CybersourceResponse>;
  refundPayment(id: string, body: Body): Promise<CybersourceResponse>;
  getTransaction(id: string): Promise<CybersourceResponse>;
  searchTransactions(body: Body): Promise<CybersourceResponse>;
}

export interface CybersourceConfig {
  host: string;
  merchantId: string;
  keyId: string;
  secretKey: string;
  timeoutMs: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Callback = (error: any, data: any, response: any) => void;

/** Adapts one callback-style SDK call; exported for tests. */
export function callSdk(invoke: (cb: Callback) => void): Promise<CybersourceResponse> {
  return new Promise((resolve, reject) => {
    invoke((error, data, response) => {
      if (error) {
        if (typeof error.status === 'number') {
          let body: unknown = null;
          try {
            body = error.response?.text ? JSON.parse(error.response.text) : null;
          } catch {
            body = null;
          }
          reject(new CybersourceHttpError(error.status, body));
        } else {
          reject(new CybersourceNetworkError(typeof error.code === 'string' ? error.code : null));
        }
        return;
      }
      resolve({ status: Number(response?.status ?? 200), data });
    });
  });
}

export function createCybersourceApi(config: CybersourceConfig): CybersourceApi {
  const require = createRequire(import.meta.url);
  const sdk = require('cybersource-rest-client');
  const merchantConfig = {
    authenticationType: 'http_signature',
    runEnvironment: config.host,
    merchantID: config.merchantId,
    merchantKeyId: config.keyId,
    merchantsecretKey: config.secretKey,
    logConfiguration: { enableLog: false },
  };
  const client = () => {
    const apiClient = new sdk.ApiClient();
    apiClient.timeout = config.timeoutMs;
    return apiClient;
  };
  const microform = new sdk.MicroformIntegrationApi(merchantConfig, client());
  const payments = new sdk.PaymentsApi(merchantConfig, client());
  const captures = new sdk.CaptureApi(merchantConfig, client());
  const voids = new sdk.VoidApi(merchantConfig, client());
  const refunds = new sdk.RefundApi(merchantConfig, client());
  const details = new sdk.TransactionDetailsApi(merchantConfig, client());
  const search = new sdk.SearchTransactionsApi(merchantConfig, client());

  return {
    generateCaptureContext: (body) => callSdk((cb) => microform.generateCaptureContext(body, cb)),
    createPayment: (body) => callSdk((cb) => payments.createPayment(body, cb)),
    capturePayment: (id, body) => callSdk((cb) => captures.capturePayment(body, id, cb)),
    voidPayment: (id, body) => callSdk((cb) => voids.voidPayment(body, id, cb)),
    timeoutVoid: (body) => callSdk((cb) => voids.mitVoid(body, cb)),
    refundPayment: (id, body) => callSdk((cb) => refunds.refundPayment(body, id, cb)),
    getTransaction: (id) => callSdk((cb) => details.getTransaction(id, cb)),
    searchTransactions: (body) => callSdk((cb) => search.createSearch(body, cb)),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
