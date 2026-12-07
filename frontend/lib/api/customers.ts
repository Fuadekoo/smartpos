/** Customer accounts: profiles, credit, purchase history, statements and payments. */
import { api, type QueryParams } from "@/lib/api/client";
import type { SaleSummary } from "@/lib/api/pos";

type Money = string;

export type CustomerType = "INDIVIDUAL" | "BUSINESS";

export interface Customer {
  id: string;
  code: string;
  type: CustomerType;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  tinNumber: string | null;
  loyaltyCardNo: string | null;
  creditLimit: Money;
  /** Amount owed by the customer (negative = store credit). */
  currentBalance: Money;
  availableCredit: Money;
  loyaltyPoints: string;
  notes: string | null;
  isActive: boolean;
  registeredBranch: { id: string; code: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerDetail extends Customer {
  stats: {
    saleCount: number;
    totalSpent: Money;
    totalRefunded: Money;
    lastPurchaseAt: string | null;
  };
}

export const CUSTOMER_PAYMENT_METHODS = [
  "CASH",
  "BANK_TRANSFER",
  "MOBILE_MONEY",
  "CARD",
  "CHEQUE",
  "OTHER",
] as const;
export type CustomerPaymentMethod = (typeof CUSTOMER_PAYMENT_METHODS)[number];
/** Methods the API requires a transaction reference for. */
export const REFERENCE_REQUIRED: readonly string[] = ["BANK_TRANSFER", "MOBILE_MONEY", "CHEQUE"];

export interface CustomerPayment {
  id: string;
  paymentNumber: string;
  amount: Money;
  method: CustomerPaymentMethod;
  reference: string | null;
  provider: string | null;
  note: string | null;
  paidAt: string;
  sale: { id: string; invoiceNumber: string | null } | null;
  branch: { id: string; code: string };
  receivedBy: { id: string; name: string };
}

export interface CustomerPaymentResult extends CustomerPayment {
  appliedTo: Array<{ saleId: string; invoiceNumber: string; amount: Money }>;
  /** Left on the account as store credit. */
  unapplied: Money;
}

export interface StatementEntry {
  date: string;
  type: string;
  referenceNo: string | null;
  description: string | null;
  debit: Money;
  credit: Money;
  balance: Money;
}

export interface CustomerStatement {
  customer: { id: string; code: string; name: string };
  from: string | null;
  to: string | null;
  openingBalance: Money;
  totalDebit: Money;
  totalCredit: Money;
  closingBalance: Money;
  entries: StatementEntry[];
}

export interface CustomersQuery {
  page?: number;
  search?: string;
  isActive?: boolean;
  type?: CustomerType;
  hasBalance?: boolean;
  sortBy?: "name" | "code" | "currentBalance" | "loyaltyPoints" | "createdAt";
  sortOrder?: "asc" | "desc";
}

export interface HistoryQuery {
  page?: number;
  from?: string;
  to?: string;
}

export interface CustomerInput {
  code?: string;
  type?: CustomerType;
  name?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  tinNumber?: string | null;
  loyaltyCardNo?: string | null;
  creditLimit?: Money;
  notes?: string | null;
  isActive?: boolean;
  /** Create only: existing debt (requires customers:credit). */
  openingBalance?: Money;
  branchId?: string;
}

export interface CustomerPaymentInput {
  amount: Money;
  method: CustomerPaymentMethod;
  reference?: string;
  provider?: string;
  branchId?: string;
  saleId?: string;
  note?: string | null;
}

const PAGE_SIZE = 20;

export const customersApi = {
  list: (q: CustomersQuery) =>
    api.list<Customer>("/customers", { ...q, limit: PAGE_SIZE } satisfies QueryParams),
  get: (id: string) => api.get<CustomerDetail>(`/customers/${id}`),
  create: (body: CustomerInput) => api.post<CustomerDetail>("/customers", body),
  update: (id: string, body: CustomerInput) => api.patch<Customer>(`/customers/${id}`, body),
  remove: (id: string) => api.delete<{ mode: "soft" | "hard" }>(`/customers/${id}`),

  sales: (id: string, q: HistoryQuery & { limit?: number }) =>
    api.list<SaleSummary>(`/customers/${id}/sales`, { limit: PAGE_SIZE, ...q }),
  payments: (id: string, q: HistoryQuery) =>
    api.list<CustomerPayment>(`/customers/${id}/payments`, { ...q, limit: PAGE_SIZE }),
  statement: (id: string, q: { from?: string; to?: string }) =>
    api.get<CustomerStatement>(`/customers/${id}/statement`, q),
  createPayment: (id: string, body: CustomerPaymentInput) =>
    api.post<CustomerPaymentResult>(`/customers/${id}/payments`, body),
};
