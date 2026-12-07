/** Stock levels, adjustments, batches, transfers and the stock movement ledger. */
import { api } from "@/lib/api/client";
import type { BranchRef } from "@/lib/api/types";

type Money = string;
type Quantity = string;

interface Ref {
  id: string;
  name: string;
}
interface ProductRef {
  id: string;
  name: string;
  sku: string;
}

// --- Stock levels ------------------------------------------------------------

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";

export interface InventoryItem {
  product: ProductRef & { barcode: string | null; isActive: boolean };
  category: Ref;
  unit: string;
  /** Bulk packaging (e.g. Crate = 24) to show the quantity in, if any. */
  packaging?: { name: string; factor: string } | null;
  quantity: Quantity;
  minStockLevel: Quantity;
  reorderQuantity: Quantity | null;
  status: StockStatus;
  /** null when the user can't see cost data. */
  averageCost: Money | null;
  stockValue: Money | null;
  trackBatches: boolean;
  trackExpiry: boolean;
  binLocation: string | null;
  lastMovementAt: string | null;
}

export type InventorySort = "name" | "sku" | "quantity" | "value" | "lastMovementAt";

export interface InventoryQuery {
  page?: number;
  limit?: number;
  search?: string;
  branchId?: string | null;
  categoryId?: string;
  status?: StockStatus;
  includeInactive?: boolean;
  sortBy?: InventorySort;
  sortOrder?: "asc" | "desc";
}

export interface StockBatch {
  id: string;
  batchNumber: string;
  lotNumber: string | null;
  manufactureDate: string | null;
  expiryDate: string | null;
  daysToExpiry: number | null;
  quantityReceived: Quantity;
  quantityRemaining: Quantity;
  unitCost: Money | null;
  receivedAt: string;
  product: ProductRef;
  branch: BranchRef;
}

export interface BatchesQuery {
  page?: number;
  limit?: number;
  branchId?: string | null;
  productId?: string;
  expiringWithinDays?: number;
  expired?: boolean;
  includeEmpty?: boolean;
}

export interface InventoryAlerts {
  branchId: string;
  generatedAt: string;
  summary: {
    lowStock: number;
    outOfStock: number;
    expiringSoon: number;
    expired: number;
    expiringWithinDays: number;
  };
  lowStock: InventoryItem[];
  outOfStock: InventoryItem[];
  expiringSoon: StockBatch[];
  expired: StockBatch[];
}

export interface InventoryValuation {
  method: string;
  generatedAt: string;
  totals: { costValue: Money; retailValue: Money; potentialGrossMargin: Money };
  byBranch: Array<{ branch: BranchRef; costValue: Money; retailValue: Money }>;
  byCategory: Array<{
    category: Ref;
    products: number;
    quantity: Quantity;
    costValue: Money;
    retailValue: Money;
  }>;
}

export interface ProductStock {
  product: ProductRef & {
    unit: string;
    trackBatches: boolean;
    packagings?: Array<{ name: string; factor: string }>;
  };
  totalQuantity: Quantity;
  branches: Array<{
    branch: BranchRef;
    quantity: Quantity;
    minStockLevel: Quantity;
    status: StockStatus;
    averageCost: Money | null;
    stockValue: Money | null;
    binLocation: string | null;
    lastMovementAt: string | null;
  }>;
  batches: StockBatch[];
}

export interface StockSettingsInput {
  branchId?: string;
  /** null = use the product's default reorder level. */
  minStockLevel?: Quantity | null;
  binLocation?: string | null;
}

// --- Adjustments -------------------------------------------------------------

export const STOCK_IN_REASONS = ["OPENING_STOCK", "FOUND", "CORRECTION", "OTHER"] as const;
export const STOCK_OUT_REASONS = [
  "DAMAGE",
  "EXPIRY",
  "THEFT",
  "LOSS",
  "CORRECTION",
  "OTHER",
] as const;
export const ADJUSTMENT_REASONS = [
  "OPENING_STOCK",
  "STOCK_COUNT",
  "DAMAGE",
  "EXPIRY",
  "THEFT",
  "LOSS",
  "FOUND",
  "CORRECTION",
  "OTHER",
] as const;
export type StockInReason = (typeof STOCK_IN_REASONS)[number];
export type StockOutReason = (typeof STOCK_OUT_REASONS)[number];

export const REASON_LABELS: Record<string, string> = {
  OPENING_STOCK: "Opening stock",
  STOCK_COUNT: "Stock count",
  DAMAGE: "Damaged",
  EXPIRY: "Expired",
  THEFT: "Theft",
  LOSS: "Loss",
  FOUND: "Found",
  CORRECTION: "Correction",
  OTHER: "Other",
};

export interface StockAdjustment {
  id: string;
  adjustmentNumber: string;
  reason: string;
  note: string | null;
  branch: BranchRef;
  createdBy: Ref;
  createdAt: string;
  totalValueChange: Money | null;
  items: Array<{
    product: ProductRef;
    batch: { id: string; batchNumber: string } | null;
    quantityBefore: Quantity;
    quantityChange: Quantity;
    quantityAfter: Quantity;
    unitCost: Money | null;
  }>;
}

export interface AdjustmentsQuery {
  page?: number;
  branchId?: string | null;
  reason?: string;
  from?: string;
  to?: string;
}

export interface StockInInput {
  branchId?: string;
  reason: StockInReason;
  note?: string | null;
  items: Array<{
    productId: string;
    quantity: Quantity;
    unitCost: Money;
    batchNumber?: string;
    expiryDate?: string;
  }>;
}

export interface StockOutInput {
  branchId?: string;
  reason: StockOutReason;
  note?: string | null;
  items: Array<{ productId: string; quantity: Quantity; batchId?: string }>;
}

export interface StockCountInput {
  branchId?: string;
  note?: string | null;
  items: Array<{ productId: string; countedQuantity: Quantity; batchId?: string }>;
}

// --- Movements ---------------------------------------------------------------

export const MOVEMENT_TYPES = [
  "OPENING_STOCK",
  "PURCHASE_RECEIPT",
  "PURCHASE_RETURN",
  "SALE",
  "SALE_RETURN",
  "SALE_CANCELLATION",
  "ADJUSTMENT_IN",
  "ADJUSTMENT_OUT",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "EXPIRED",
  "DAMAGED",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const REFERENCE_TYPES = [
  "OPENING",
  "GOODS_RECEIPT",
  "PURCHASE_RETURN",
  "SALE",
  "SALE_RETURN",
  "STOCK_ADJUSTMENT",
  "STOCK_TRANSFER",
] as const;
export type ReferenceType = (typeof REFERENCE_TYPES)[number];

export interface StockMovement {
  id: string;
  type: MovementType;
  quantityChange: Quantity;
  quantityBefore: Quantity;
  quantityAfter: Quantity;
  unitCost: Money | null;
  totalCost: Money | null;
  referenceType: ReferenceType;
  referenceId: string | null;
  referenceNo: string | null;
  note: string | null;
  createdAt: string;
  product: ProductRef;
  branch: { id: string; code: string };
  batch: { id: string; batchNumber: string } | null;
  performedBy: Ref;
}

export interface MovementsQuery {
  page?: number;
  branchId?: string | null;
  productId?: string;
  type?: MovementType;
  referenceType?: ReferenceType;
  referenceId?: string;
  from?: string;
  to?: string;
  sortOrder?: "asc" | "desc";
}

// --- Transfers ---------------------------------------------------------------

export const TRANSFER_STATUSES = ["DRAFT", "IN_TRANSIT", "RECEIVED", "CANCELLED"] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export interface StockTransfer {
  id: string;
  transferNumber: string;
  status: TransferStatus;
  fromBranch: BranchRef;
  toBranch: BranchRef;
  note: string | null;
  createdBy: Ref;
  receivedBy: Ref | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  items: Array<{
    id: string;
    product: ProductRef;
    batch: { id: string; batchNumber: string; expiryDate: string | null } | null;
    quantity: Quantity;
    quantityReceived: Quantity;
    shortage: Quantity;
    unitCost: Money | null;
  }>;
}

export interface TransfersQuery {
  page?: number;
  search?: string;
  branchId?: string | null;
  direction?: "incoming" | "outgoing";
  status?: TransferStatus;
}

export interface CreateTransferInput {
  fromBranchId: string;
  toBranchId: string;
  note?: string | null;
  items: Array<{ productId: string; quantity: Quantity }>;
  dispatch: boolean;
}

export interface ReceiveTransferInput {
  note?: string | null;
  /** Omit to receive every line in full. */
  items?: Array<{ itemId: string; quantityReceived: Quantity }>;
}

// -----------------------------------------------------------------------------

const scoped = <Q extends { branchId?: string | null }>(q: Q) => ({
  ...q,
  branchId: q.branchId ?? undefined,
});

export const inventoryApi = {
  list: (q: InventoryQuery) => api.list<InventoryItem>("/inventory", { limit: 20, ...scoped(q) }),
  alerts: (q: { branchId?: string | null; expiringWithinDays?: number; limit?: number }) =>
    api.get<InventoryAlerts>("/inventory/alerts", scoped(q)),
  valuation: (branchId?: string | null) =>
    api.get<InventoryValuation>("/inventory/valuation", { branchId: branchId ?? undefined }),
  batches: (q: BatchesQuery) =>
    api.list<StockBatch>("/inventory/batches", { limit: 20, ...scoped(q) }),
  productStock: (productId: string, branchId?: string | null) =>
    api.get<ProductStock>(`/inventory/products/${productId}`, { branchId: branchId ?? undefined }),
  updateSettings: (productId: string, body: StockSettingsInput) =>
    api.patch<unknown>(`/inventory/products/${productId}`, body),

  stockIn: (body: StockInInput) => api.post<StockAdjustment>("/inventory/stock-in", body),
  stockOut: (body: StockOutInput) => api.post<StockAdjustment>("/inventory/stock-out", body),
  stockCount: (body: StockCountInput) => api.post<StockAdjustment>("/inventory/stock-count", body),

  adjustments: (q: AdjustmentsQuery) =>
    api.list<StockAdjustment>("/inventory/adjustments", { limit: 20, ...scoped(q) }),
  adjustment: (id: string) => api.get<StockAdjustment>(`/inventory/adjustments/${id}`),
};

export const stockMovementsApi = {
  list: (q: MovementsQuery) =>
    api.list<StockMovement>("/stock-movements", { limit: 25, ...scoped(q) }),
};

export const transfersApi = {
  list: (q: TransfersQuery) =>
    api.list<StockTransfer>("/stock-transfers", { limit: 20, ...scoped(q) }),
  get: (id: string) => api.get<StockTransfer>(`/stock-transfers/${id}`),
  create: (body: CreateTransferInput) => api.post<StockTransfer>("/stock-transfers", body),
  dispatch: (id: string) => api.post<StockTransfer>(`/stock-transfers/${id}/dispatch`),
  receive: (id: string, body: ReceiveTransferInput) =>
    api.post<StockTransfer>(`/stock-transfers/${id}/receive`, body),
  cancel: (id: string, reason: string) =>
    api.post<StockTransfer>(`/stock-transfers/${id}/cancel`, { reason }),
};

/** "in_stock" → "IN_STOCK" for StatusBadge. */
export const stockStatusKey = (status: StockStatus) => status.toUpperCase();

/** Decimal-string quantity check ("12", "2.5"; up to 3 decimals). */
export const QUANTITY_PATTERN = /^\d{1,11}(\.\d{1,3})?$/;
/** Unit cost (up to 4 decimals). */
export const COST_PATTERN = /^\d{1,10}(\.\d{1,4})?$/;
