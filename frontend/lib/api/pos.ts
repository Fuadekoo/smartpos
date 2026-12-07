/** Point-of-sale endpoints: product lookup, quotes, checkout, held carts, receipts, shifts. */
import type { ProductPackaging } from "@/lib/api/catalog";
import { api, type QueryParams } from "@/lib/api/client";
import type { OfflinePack } from "@/lib/offline/types";

type Money = string;

export type DiscountType = "PERCENTAGE" | "FIXED";
export interface Discount {
  type: DiscountType;
  value: string;
}

export const PAYMENT_METHODS = [
  "CASH",
  "MOBILE_MONEY",
  "CARD",
  "BANK_TRANSFER",
  "CHEQUE",
  "CUSTOMER_CREDIT",
  "OTHER",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods where the API requires a transaction reference. */
export const REFERENCE_REQUIRED: ReadonlySet<PaymentMethod> = new Set([
  "BANK_TRANSFER",
  "MOBILE_MONEY",
]);

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------
export interface ProductSummary {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  sellingPrice: Money;
  imageUrl: string | null;
  isActive: boolean;
  unit: { id: string; name: string; abbreviation: string; allowDecimal: boolean };
  category: { id: string; name: string };
  taxCategory: { id: string; name: string; code: string; rate: string } | null;
  /** Bulk packagings (Crate = 24); only `canSell` ones can be rung up. */
  packagings: ProductPackaging[];
}

export interface ProductLookup {
  product: ProductSummary;
  price: { quantity: string; unitPrice: Money; priceType: string; source: string };
  /** Set when the scanned code is a package barcode (crate, carton…). */
  packaging: {
    id: string;
    name: string;
    factor: string;
    barcode: string | null;
    /** Packages looked up. */
    quantity: string;
    /** Price of one package. */
    price: Money;
    priceType: string;
  } | null;
  stock: { quantity: string; available: boolean } | null;
}

/** How a line was sold as a package; `factor` = base units per package. */
export interface LinePackaging {
  id: string | null;
  name: string;
  factor: string;
}

// ---------------------------------------------------------------------------
// Quotes and sales
// ---------------------------------------------------------------------------
export interface LineInput {
  productId: string;
  /** Sell whole packages; `quantity` then counts packages. */
  packagingId?: string | null;
  quantity: string;
  discount?: Discount | null;
}

export interface QuoteLine {
  productId: string;
  productName: string;
  sku: string;
  packaging: { id: string; name: string; factor: string } | null;
  /** As requested: packages for a package line. */
  quantity: string;
  /** Base units taken from stock. */
  baseQuantity: string;
  /** Price of one requested unit (one package for a package line). */
  unitPrice: Money;
  priceType: string;
  discountAmount: Money;
  taxRate: string;
  taxAmount: Money;
  lineSubtotal: Money;
  lineTotal: Money;
  stock: { available: string; sufficient: boolean };
}

export interface Totals {
  subtotal: Money;
  itemDiscountTotal: Money;
  orderDiscountAmount: Money;
  discountTotal: Money;
  taxableAmount: Money;
  taxTotal: Money;
  grandTotal: Money;
}

export interface Quote {
  branchId: string;
  items: QuoteLine[];
  totals: Totals;
  taxBreakdown: Array<{ rate: string; taxableAmount: Money; taxAmount: Money }>;
  pricesIncludeTax: boolean;
}

export interface Tender {
  method: PaymentMethod;
  amount: Money;
  reference?: string;
  provider?: string;
}

export interface SaleLine {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  barcode: string | null;
  packaging: LinePackaging | null;
  /** Packages sold (for display); null for loose lines. */
  packageQuantity: string | null;
  /** Price of one package; null for loose lines. */
  packagePrice: Money | null;
  /** Always base units (1 crate of 24 → 24). */
  quantity: string;
  /** Per base unit (rounded for package lines). */
  unitPrice: Money;
  priceType: string;
  discount: Discount | null;
  discountAmount: Money;
  taxRate: string;
  taxAmount: Money;
  lineSubtotal: Money;
  lineTotal: Money;
  returnedQuantity: string;
}

export interface SalePayment {
  id: string;
  direction: "PAYMENT" | "REFUND";
  method: PaymentMethod;
  amount: Money;
  tenderedAmount: Money | null;
  changeAmount: Money;
  reference: string | null;
  provider: string | null;
  status: "COMPLETED" | "VOIDED";
  paidAt: string;
}

export interface Sale {
  id: string;
  invoiceNumber: string | null;
  receiptNumber: string | null;
  status: "HELD" | "COMPLETED" | "PARTIALLY_RETURNED" | "RETURNED" | "CANCELLED";
  paymentStatus: string;
  branch: { id: string; code: string; name: string };
  cashier: { id: string; name: string };
  customer: { id: string; code: string; name: string } | null;
  items: SaleLine[];
  orderDiscount: Discount | null;
  totals: Totals & {
    amountPaid: Money;
    changeDue: Money;
    amountDue: Money;
    refundedAmount: Money;
    costTotal: Money | null;
  };
  payments: SalePayment[];
  isCreditSale: boolean;
  holdLabel: string | null;
  note: string | null;
  heldAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
}

/** Row in sale lists and the held-sales list (no line items). */
export interface SaleSummary {
  id: string;
  invoiceNumber: string | null;
  receiptNumber: string | null;
  status: Sale["status"];
  paymentStatus: string;
  grandTotal: Money;
  amountPaid: Money;
  amountDue: Money;
  refundedAmount: Money;
  isCreditSale: boolean;
  itemCount: number;
  holdLabel: string | null;
  heldAt: string | null;
  completedAt: string | null;
  createdAt: string;
  branch: { id: string; code: string; name: string };
  cashier: { id: string; name: string };
  customer: { id: string; code: string; name: string } | null;
}

export interface Receipt {
  business: {
    name: string;
    legalName: string | null;
    tinNumber: string | null;
    address: string | null;
    phone: string | null;
  };
  branch: { code: string; name: string };
  header: string | null;
  footer: string | null;
  currency: string;
  receiptNumber: string | null;
  invoiceNumber: string | null;
  status: string;
  date: string;
  cashier: string;
  customer: { name: string; tinNumber: string | null } | null;
  lines: Array<{
    /** Includes the package, e.g. "Coca-Cola 330ml — Crate ×24". */
    name: string;
    productName: string;
    sku: string;
    packaging: { name: string; factor: string } | null;
    /** Packages for a package line, base units otherwise. */
    quantity: string;
    baseQuantity: string;
    /** Per package for a package line. */
    unitPrice: Money;
    discount: Money | null;
    total: Money;
  }>;
  totals: {
    subtotal: Money;
    discount: Money;
    tax: Money;
    total: Money;
    paid: Money;
    change: Money;
    balanceDue: Money;
  };
  taxBreakdown: Array<{ rate: string; taxable: Money; tax: Money }>;
  payments: Array<{
    method: string;
    amount: Money;
    tendered: Money | null;
    reference: string | null;
  }>;
}

// ---------------------------------------------------------------------------
// Customers (picker) and cash shifts
// ---------------------------------------------------------------------------
export interface CustomerSummary {
  id: string;
  code: string;
  type: "INDIVIDUAL" | "BUSINESS";
  name: string;
  phone: string | null;
  tinNumber: string | null;
  creditLimit: Money;
  currentBalance: Money;
  availableCredit: Money;
  loyaltyPoints: string;
  isActive: boolean;
}

export interface CashRegister {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  branch: { id: string; code: string; name: string };
  openShift: {
    id: string;
    shiftNumber: string;
    cashier: { id: string; name: string };
    openedAt: string;
  } | null;
}

export interface ShiftReport {
  id: string;
  shiftNumber: string;
  status: "OPEN" | "CLOSED";
  register: { id: string; code: string; name: string };
  branch: { id: string; code: string };
  cashier: { id: string; name: string };
  openedAt: string;
  closedAt: string | null;
  closedBy: { id: string; name: string } | null;
  cash: {
    openingBalance: Money;
    cashSales: Money;
    cashRefunds: Money;
    cashIn: Money;
    cashOut: Money;
    customerPayments: Money;
    supplierPayments: Money;
    expenses: Money;
    expectedCash: Money;
    actualCash: Money | null;
    difference: Money | null;
  };
  sales: { completed: number; cancelled: number; grossSales: Money; refunds: Money };
  paymentsByMethod: Array<{ method: string; received: Money; refunded: Money; net: Money }>;
  transactions?: Array<{
    type: string;
    amount: Money;
    balanceAfter: Money;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface SaleContext {
  branchId: string;
  customerId: string | null;
  orderDiscount: Discount | null;
  items: LineInput[];
}

// ---------------------------------------------------------------------------
export const posApi = {
  searchProducts: (search: string, signal?: AbortSignal) =>
    api.list<ProductSummary>(
      "/products",
      { search, isActive: true, limit: 8, sortBy: "name", sortOrder: "asc" },
      { signal },
    ),
  lookup: (code: string, branchId: string) =>
    api.get<ProductLookup>("/products/lookup", { code, branchId }),

  /** Catalog, prices, customers and settings for selling while offline. */
  offlinePack: (branchId: string) => api.get<OfflinePack>("/pos/offline-pack", { branchId }),

  quote: (ctx: SaleContext, signal?: AbortSignal) => api.post<Quote>("/pos/quote", ctx, { signal }),
  checkout: (
    ctx: SaleContext & { payments: Tender[]; note?: string | null },
    idempotencyKey: string,
  ) => api.post<Sale>("/pos/checkout", ctx, { idempotencyKey }),

  /** Saves the cart server-side (an open order), e.g. before a card payment. */
  createCart: (ctx: SaleContext & { note?: string | null }) => api.post<Sale>("/pos/carts", ctx),
  heldCarts: (branchId: string) =>
    api.list<SaleSummary>("/pos/carts", { branchId, held: true, limit: 50 }),
  holdCart: async (ctx: SaleContext & { note?: string | null }, label?: string) => {
    const cart = await api.post<Sale>("/pos/carts", ctx);
    return api.post<Sale>(`/pos/carts/${cart.id}/hold`, label ? { label } : {});
  },
  resumeCart: (id: string) => api.post<Sale>(`/pos/carts/${id}/resume`, {}),
  discardCart: (id: string) => api.delete<null>(`/pos/carts/${id}`),

  receipt: (saleId: string) => api.get<Receipt>(`/sales/${saleId}/receipt`, { format: "json" }),

  searchCustomers: (search: string) =>
    api.list<CustomerSummary>("/customers", {
      search,
      isActive: true,
      limit: 8,
      sortOrder: "asc",
    } satisfies QueryParams),

  currentShift: () => api.get<ShiftReport | null>("/cash-shifts/current"),
  registers: (branchId: string) =>
    api.list<CashRegister>("/cash-registers", { branchId, isActive: true }),
  openShift: (body: { cashRegisterId: string; openingBalance: string; note?: string | null }) =>
    api.post<ShiftReport>("/cash-shifts/open", body),
};
