import { api } from "./client";
import type { Tender } from "./pos";

/**
 * Card payments: through the payment gateway (Visa Acceptance or the mock), or
 * charged on an Android phone (tap to phone, provider "tap-to-phone").
 */

export type CardPaymentStatus =
  | "PENDING"
  | "APPROVED"
  | "DECLINED"
  | "FAILED"
  | "CANCELLED"
  | "VOIDED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED";

/** What the cashier's screen shows; `processing` = keep polling. */
export type CardOutcome =
  "processing" | "paid" | "declined" | "cancelled" | "failed" | "voided" | "refunded" | "attention";

export interface CardPaymentConfig {
  enabled: boolean;
  provider: "mock" | "visa-acceptance" | null;
  environment: "sandbox" | "production";
  testMode: boolean;
  currency: string | null;
  /** An Android phone charges the card (mock = simulated taps, no real card). */
  tapToPhone: { enabled: boolean; mode: "mock" | "sdk" | null };
}

export type CaptureContext =
  | {
      provider: "visa-acceptance";
      captureContext: string;
      clientLibrary: string;
      clientLibraryIntegrity: string | null;
    }
  | { provider: "mock" };

export interface CardPayment {
  id: string;
  saleId: string;
  invoiceNumber: string | null;
  saleStatus: string;
  amount: string;
  refundedAmount: string;
  currency: string;
  status: CardPaymentStatus;
  outcome: CardOutcome;
  provider: string;
  environment: "SANDBOX" | "PRODUCTION";
  providerTxnId: string | null;
  authCode: string | null;
  maskedPan: string | null;
  last4: string | null;
  cardBrand: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  initiatedBy: { id: string; name: string };
  /** Tap to phone: the phone (and its signed-in user) charging it. */
  claimedBy: { id: string; name: string } | null;
  claimedDeviceId: string | null;
  claimedAt: string | null;
  /** Tap to phone: checked against the Business Center by a supervisor. */
  verifiedBy: { id: string; name: string } | null;
  verifiedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  events?: Array<{
    id: string;
    type: string;
    source: string;
    fromStatus: CardPaymentStatus | null;
    toStatus: CardPaymentStatus | null;
    message: string | null;
    createdAt: string;
  }>;
}

export interface CreateCardPayment {
  saleId: string;
  amount: string;
  token: string;
  cardholder?: { firstName?: string; lastName?: string };
  otherTenders: Tender[];
  note?: string | null;
}

export interface PayCardRequest {
  amount?: string;
  otherTenders: Tender[];
  note?: string | null;
}

export const TAP_TO_PHONE_PROVIDER = "tap-to-phone";

export const cardPaymentsApi = {
  config: () => api.get<CardPaymentConfig>("/card-payments/config"),
  captureContext: () => api.post<CaptureContext>("/card-payments/capture-context", {}),
  create: (body: CreateCardPayment, idempotencyKey: string) =>
    api.post<CardPayment>("/card-payments", body, { idempotencyKey }),
  get: (id: string, signal?: AbortSignal) =>
    api.get<CardPayment>(`/card-payments/${id}`, undefined, { signal }),
  list: (query: {
    page?: number;
    search?: string;
    status?: string;
    branchId?: string;
    provider?: string;
    verified?: boolean;
  }) => api.list<CardPayment>("/card-payments", { limit: 20, ...query }),
  void: (id: string, reason: string) =>
    api.post<CardPayment>(`/card-payments/${id}/void`, { reason }),
  refund: (id: string, reason: string) =>
    api.post<CardPayment>(`/card-payments/${id}/refund`, { reason }),
  /** Tap to phone: "Mark as checked" against the Business Center (daily check). */
  verify: (id: string, body: { note: string; refundedAmount?: string }) =>
    api.post<CardPayment>(`/card-payments/${id}/verify`, body),
};

/** Tap to phone: the web POS asks a phone to charge the card, then polls. */
export const tapToPhoneApi = {
  payCard: (orderId: string, body: PayCardRequest, idempotencyKey: string) =>
    api.post<CardPayment & { paymentId: string }>(`/orders/${orderId}/pay-card`, body, {
      idempotencyKey,
    }),
  get: (id: string, signal?: AbortSignal) =>
    api.get<CardPayment>(`/payments/${id}`, undefined, { signal }),
  cancel: (id: string) => api.post<CardPayment>(`/payments/${id}/cancel`, {}),
};

export const FINAL_OUTCOMES: ReadonlySet<CardOutcome> = new Set([
  "paid",
  "declined",
  "cancelled",
  "failed",
  "voided",
  "refunded",
  "attention",
]);
