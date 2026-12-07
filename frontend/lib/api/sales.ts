/** Sales history, cancellations and returns. */
import { api } from "@/lib/api/client";
import type { PaymentMethod, Sale, SaleSummary } from "@/lib/api/pos";

type Money = string;

export interface SupervisorAuth {
  identifier: string;
  password: string;
}

export type ReturnCondition = "RESELLABLE" | "DAMAGED" | "EXPIRED";
export const REFUND_METHODS = [
  "CASH",
  "MOBILE_MONEY",
  "CARD",
  "BANK_TRANSFER",
  "CUSTOMER_CREDIT",
  "OTHER",
] as const satisfies readonly PaymentMethod[];
export type RefundMethod = (typeof REFUND_METHODS)[number];

export interface SaleReturn {
  id: string;
  returnNumber: string;
  sale: { id: string; invoiceNumber: string | null; receiptNumber: string | null };
  branch: { id: string; code: string; name: string };
  customer: { id: string; name: string } | null;
  reason: string;
  refundMethod: RefundMethod;
  totals: {
    subtotal: Money;
    discountTotal: Money;
    taxTotal: Money;
    totalRefund: Money;
    costTotal: Money | null;
  };
  items: Array<{
    id: string;
    saleItemId: string;
    productId: string;
    productName: string;
    sku: string;
    quantity: string;
    unitPrice: Money;
    taxAmount: Money;
    lineTotal: Money;
    condition: ReturnCondition;
    restocked: boolean;
  }>;
  payouts: Array<{ method: string; amount: Money; reference: string | null }>;
  processedBy: { id: string; name: string };
  authorizedBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface SalesQuery {
  page?: number;
  search?: string;
  status?: string;
  paymentStatus?: string;
  branchId?: string | null;
  from?: string;
  to?: string;
}

export interface CreateReturnInput {
  saleId: string;
  reason: string;
  refundMethod: RefundMethod;
  refundReference?: string;
  items: Array<{ saleItemId: string; quantity: string; condition: ReturnCondition }>;
  authorization?: SupervisorAuth;
  overrideReturnWindow?: boolean;
}

const scoped = (q: SalesQuery) => ({ ...q, branchId: q.branchId ?? undefined, limit: 20 });

export const salesApi = {
  list: (q: SalesQuery) => api.list<SaleSummary>("/sales", scoped(q)),
  get: (id: string) => api.get<Sale>(`/sales/${id}`),
  cancel: (id: string, reason: string, authorization?: SupervisorAuth) =>
    api.post<Sale>(`/sales/${id}/cancel`, { reason, ...(authorization ? { authorization } : {}) }),

  returns: (q: SalesQuery & { saleId?: string }) =>
    api.list<SaleReturn>("/sale-returns", scoped(q)),
  getReturn: (id: string) => api.get<SaleReturn>(`/sale-returns/${id}`),
  createReturn: (body: CreateReturnInput) => api.post<SaleReturn>("/sale-returns", body),
};
