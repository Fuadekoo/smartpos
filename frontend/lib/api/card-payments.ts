import { api } from "./client";
import type { Tender } from "./pos";

/** Card payments through the payment gateway (Visa Acceptance or the mock). */

export type CardPaymentStatus =
  "PENDING" | "APPROVED" | "DECLINED" | "FAILED" | "VOIDED" | "PARTIALLY_REFUNDED" | "REFUNDED";

/** What the cashier's screen shows; `processing` = keep polling. */
export type CardOutcome =
  "processing" | "paid" | "declined" | "failed" | "voided" | "refunded" | "attention";

export interface CardPaymentConfig {
  enabled: boolean;
  provider: "mock" | "visa-acceptance" | null;
  environment: "sandbox" | "production";
  testMode: boolean;
  currency: string | null;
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

export const cardPaymentsApi = {
  config: () => api.get<CardPaymentConfig>("/card-payments/config"),
  captureContext: () => api.post<CaptureContext>("/card-payments/capture-context", {}),
  create: (body: CreateCardPayment, idempotencyKey: string) =>
    api.post<CardPayment>("/card-payments", body, { idempotencyKey }),
  get: (id: string, signal?: AbortSignal) =>
    api.get<CardPayment>(`/card-payments/${id}`, undefined, { signal }),
  list: (query: { page?: number; search?: string; status?: string; branchId?: string }) =>
    api.list<CardPayment>("/card-payments", { limit: 20, ...query }),
  void: (id: string, reason: string) =>
    api.post<CardPayment>(`/card-payments/${id}/void`, { reason }),
  refund: (id: string, reason: string) =>
    api.post<CardPayment>(`/card-payments/${id}/refund`, { reason }),
};

export const FINAL_OUTCOMES: ReadonlySet<CardOutcome> = new Set([
  "paid",
  "declined",
  "failed",
  "voided",
  "refunded",
  "attention",
]);
