/**
 * Payment gateway abstraction. The rest of the app talks to card gateways only
 * through PaymentProvider, so switching sandbox → production (or mock → Visa
 * Acceptance) is configuration, never code.
 */

export type ProviderName = 'mock' | 'visa-acceptance';

/**
 * Result of a call that moves money (authorize, capture, void, refund).
 *  - APPROVED: the gateway accepted it.
 *  - DECLINED: the gateway (or issuer) refused it; nothing happened.
 *  - ERROR:    the request was rejected before processing (bad request,
 *              authentication); nothing happened.
 *  - UNKNOWN:  timeout / network / gateway 5xx: it MAY have happened. Never
 *              retry blindly: resolve it with getStatus.
 */
export type ProviderOutcome = 'APPROVED' | 'DECLINED' | 'ERROR' | 'UNKNOWN';

export interface ProviderResult {
  outcome: ProviderOutcome;
  /** Gateway id of the transaction this call created (payment, void or refund id). */
  providerTxnId?: string | null | undefined;
  authCode?: string | null;
  /** Last four digits of the card, when the gateway reports them. */
  last4?: string | null;
  cardBrand?: string | null;
  /** Gateway status text, e.g. AUTHORIZED, DECLINED, INVALID_REQUEST. */
  providerStatus?: string | null;
  errorCode?: string | null;
  message?: string | null;
}

/** What the gateway currently knows about a payment. */
export type ProviderPaymentState =
  'APPROVED' | 'DECLINED' | 'VOIDED' | 'REFUNDED' | 'PENDING' | 'NOT_FOUND';

export interface StatusResult {
  state: ProviderPaymentState;
  providerTxnId?: string | null | undefined;
  authCode?: string | null;
  last4?: string | null;
  cardBrand?: string | null;
  providerStatus?: string | null;
}

export interface CreatePaymentRequest {
  /** Our CardPayment id: the merchant reference the gateway stores. */
  reference: string;
  /** Decimal string with two places, e.g. "12.50". */
  amount: string;
  currency: string;
  /** One-time token from the hosted card fields. Never a card number. */
  token: string;
  /** true = authorize and capture in one step (a "sale"). */
  capture: boolean;
  cardholder?: {
    firstName?: string | null | undefined;
    lastName?: string | null | undefined;
  } | null;
}

export interface TransactionRequest {
  /** Our CardPayment id. */
  reference: string;
  providerTxnId: string;
  amount: string;
  currency: string;
}

export interface StatusRequest {
  reference: string;
  providerTxnId?: string | null | undefined;
}

/** What the browser needs to show the hosted card fields. */
export type CaptureContext =
  | {
      provider: 'visa-acceptance';
      captureContext: string;
      clientLibrary: string;
      clientLibraryIntegrity: string | null;
    }
  | { provider: 'mock' };

export interface PaymentProvider {
  readonly name: ProviderName;
  /** Session for the hosted card fields (Microform). */
  createCaptureContext(): Promise<CaptureContext>;
  /** Authorize (and, with capture=true, capture) using a card token. */
  createPayment(request: CreatePaymentRequest): Promise<ProviderResult>;
  /** Capture a previous authorization. */
  capture(request: TransactionRequest): Promise<ProviderResult>;
  /** Looks a payment up by gateway id, or by our reference when the id is unknown. */
  getStatus(request: StatusRequest): Promise<StatusResult>;
  refund(request: TransactionRequest): Promise<ProviderResult>;
  void(request: TransactionRequest): Promise<ProviderResult>;
}
