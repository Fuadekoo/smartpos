/** Suppliers, purchase orders, goods receipts, purchase returns and supplier payments. */
import { api } from "@/lib/api/client";

type Money = string;

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------
export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  alternatePhone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  tinNumber: string | null;
  vatRegistrationNo: string | null;
  paymentTermsDays: number;
  /** What we owe the supplier (negative = advance / supplier owes us). */
  currentBalance: Money;
  notes: string | null;
  isActive: boolean;
  purchaseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierInput {
  code?: string;
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  alternatePhone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  tinNumber?: string | null;
  vatRegistrationNo?: string | null;
  paymentTermsDays?: number;
  notes?: string | null;
  openingBalance?: Money;
}

export type SupplierUpdate = Partial<Omit<SupplierInput, "code" | "openingBalance">> & {
  isActive?: boolean;
};

export interface SuppliersQuery {
  page?: number;
  limit?: number;
  search?: string;
  isActive?: boolean;
  hasBalance?: boolean;
  sortBy?: "name" | "code" | "currentBalance" | "createdAt";
  sortOrder?: "asc" | "desc";
}

export const SUPPLIER_PAYMENT_METHODS = [
  "CASH",
  "BANK_TRANSFER",
  "MOBILE_MONEY",
  "CARD",
  "CHEQUE",
  "OTHER",
] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];

export interface SupplierPayment {
  id: string;
  paymentNumber: string;
  amount: Money;
  method: string;
  reference: string | null;
  paidAt: string;
  purchase: { id: string; purchaseNumber: string } | null;
  branch: { id: string; code: string };
  createdBy: { id: string; name: string };
  note: string | null;
}

export interface SupplierPaymentInput {
  amount: Money;
  method: SupplierPaymentMethod;
  reference?: string;
  branchId?: string;
  purchaseId?: string;
  paidAt?: string;
  note?: string | null;
}

export interface SupplierStatement {
  supplier: { id: string; code: string; name: string };
  from: string | null;
  to: string | null;
  openingBalance: Money;
  totalDebit: Money;
  totalCredit: Money;
  closingBalance: Money;
  entries: Array<{
    date: string;
    type: string;
    referenceNo: string | null;
    description: string | null;
    debit: Money;
    credit: Money;
    balance: Money;
  }>;
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------
export const PURCHASE_STATUSES = [
  "DRAFT",
  "ORDERED",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
  "CLOSED",
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

interface Ref {
  id: string;
  code: string;
  name: string;
}

export interface PurchaseSummary {
  id: string;
  purchaseNumber: string;
  status: PurchaseStatus;
  paymentStatus: string;
  supplier: Ref;
  branch: Ref;
  supplierInvoiceNumber: string | null;
  orderDate: string;
  expectedDate: string | null;
  itemCount: number;
  grandTotal: Money;
  receivedTotal: Money;
  amountPaid: Money;
  amountDue: Money;
}

/** A packaging the product can be bought in (from the purchase line's product). */
export interface PurchasablePackaging {
  id: string;
  name: string;
  factor: string;
  /** Usual cost of one package. */
  purchasePrice: string | null;
  isDefaultPurchase: boolean;
}

export interface PurchaseLine {
  id: string;
  product: {
    id: string;
    name: string;
    sku: string;
    trackBatches: boolean;
    trackExpiry: boolean;
    unit: { id: string; name: string; abbreviation: string; allowDecimal: boolean };
    packagings: PurchasablePackaging[];
  };
  /** Packaging the line was ordered in (snapshot); null = base units. */
  packaging: { id: string | null; name: string; factor: string } | null;
  /** Quantities and unitCost are in the product's base unit (stock unit). */
  quantityOrdered: string;
  quantityReceived: string;
  quantityReturned: string;
  quantityOutstanding: string;
  unitCost: string;
  /** The same quantities in packages (equal to the base figures without packaging). */
  packageQuantityOrdered: string;
  packageQuantityReceived: string;
  packageQuantityReturned: string;
  packageQuantityOutstanding: string;
  /** Cost of one package as ordered (= unitCost without packaging). */
  packageUnitCost: string;
  discountAmount: Money;
  taxRate: string;
  taxAmount: Money;
  lineTotal: Money;
  landedUnitCost: string;
}

export interface Purchase {
  id: string;
  purchaseNumber: string;
  status: PurchaseStatus;
  paymentStatus: string;
  supplier: Ref;
  branch: Ref;
  supplierInvoiceNumber: string | null;
  supplierInvoiceDate: string | null;
  orderDate: string;
  expectedDate: string | null;
  items: PurchaseLine[];
  totals: {
    subtotal: Money;
    discountAmount: Money;
    taxTotal: Money;
    shippingCost: Money;
    otherCharges: Money;
    grandTotal: Money;
    receivedTotal: Money;
    returnedTotal: Money;
    amountPaid: Money;
    amountDue: Money;
  };
  receipts: Array<{ id: string; receiptNumber: string; totalCost: Money; receivedAt: string }>;
  returns: Array<{ id: string; returnNumber: string; totalAmount: Money; createdAt: string }>;
  payments: Array<{
    id: string;
    paymentNumber: string;
    amount: Money;
    method: string;
    paidAt: string;
  }>;
  note: string | null;
  createdBy: { id: string; name: string };
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface PurchasesQuery {
  page?: number;
  search?: string;
  status?: string;
  paymentStatus?: string;
  supplierId?: string;
  branchId?: string | null;
  from?: string;
  to?: string;
}

export interface PurchaseLineInput {
  productId: string;
  /** Buy in this packaging: quantity and unitCost are then per package. */
  packagingId?: string | null;
  quantity: string;
  unitCost: string;
  discountAmount?: Money;
  taxRate?: string;
}

export interface PurchaseInput {
  supplierId: string;
  branchId?: string;
  expectedDate?: string;
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate?: string | null;
  shippingCost?: Money;
  otherCharges?: Money;
  discountAmount?: Money;
  note?: string | null;
  items: PurchaseLineInput[];
}

export type PurchaseUpdate = Partial<Omit<PurchaseInput, "branchId">>;

export interface ReceiveInput {
  items: Array<{
    purchaseItemId: string;
    /** Base units. */
    quantity: string;
    batchNumber?: string;
    lotNumber?: string | null;
    expiryDate?: string;
    manufactureDate?: string;
  }>;
  deliveryNote?: string | null;
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate?: string;
  note?: string | null;
}

export interface PurchaseReturnInput {
  reason: string;
  /** quantity in base units. */
  items: Array<{ purchaseItemId: string; quantity: string }>;
}

// ---------------------------------------------------------------------------
export const suppliersApi = {
  list: (q: SuppliersQuery) => api.list<Supplier>("/suppliers", { limit: 20, ...q }),
  get: (id: string) => api.get<Supplier>(`/suppliers/${id}`),
  create: (body: SupplierInput) => api.post<Supplier>("/suppliers", body),
  update: (id: string, body: SupplierUpdate) => api.patch<Supplier>(`/suppliers/${id}`, body),
  remove: (id: string) => api.delete<{ mode: "soft" | "hard" } | null>(`/suppliers/${id}`),
  statement: (id: string, range: { from?: string; to?: string }) =>
    api.get<SupplierStatement>(`/suppliers/${id}/statement`, range),
  payments: (id: string, q: { page?: number; from?: string; to?: string }) =>
    api.list<SupplierPayment>(`/suppliers/${id}/payments`, { limit: 20, ...q }),
  pay: (id: string, body: SupplierPaymentInput) =>
    api.post<SupplierPayment>(`/suppliers/${id}/payments`, body),
};

export const purchasesApi = {
  list: (q: PurchasesQuery) =>
    api.list<PurchaseSummary>("/purchases", { ...q, branchId: q.branchId ?? undefined, limit: 20 }),
  get: (id: string) => api.get<Purchase>(`/purchases/${id}`),
  create: (body: PurchaseInput) => api.post<Purchase>("/purchases", body),
  update: (id: string, body: PurchaseUpdate) => api.patch<Purchase>(`/purchases/${id}`, body),
  approve: (id: string) => api.post<Purchase>(`/purchases/${id}/approve`),
  cancel: (id: string, reason: string) => api.post<Purchase>(`/purchases/${id}/cancel`, { reason }),
  close: (id: string, reason: string) => api.post<Purchase>(`/purchases/${id}/close`, { reason }),
  /** Keep `idempotencyKey` the same across retries of one delivery. */
  receive: (id: string, body: ReceiveInput, idempotencyKey: string) =>
    api.post<Purchase>(`/purchases/${id}/receive`, body, { idempotencyKey }),
  returnGoods: (id: string, body: PurchaseReturnInput) =>
    api.post<Purchase>(`/purchases/${id}/returns`, body),
};
