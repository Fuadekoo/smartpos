import type { ProductPackaging } from "@/lib/api/catalog";
import type { CustomerSummary, ProductSummary, Receipt, SaleContext, Tender } from "@/lib/api/pos";

/** What GET /pos/offline-pack returns: enough to keep selling without the server. */
export interface OfflinePack {
  generatedAt: string;
  branch: { id: string; code: string; name: string };
  settings: {
    pricesIncludeTax: boolean;
    requireOpenShift: boolean;
    currency: { code: string; symbol: string; decimals: number };
  };
  receipt: {
    business: Receipt["business"];
    header: string | null;
    footer: string | null;
  };
  products: OfflineProduct[];
  priceRules: OfflinePriceRule[];
  customers: OfflineCustomer[];
}

export interface OfflineProduct extends ProductSummary {
  wholesalePrice: string | null;
  wholesaleMinQty: string | null;
  packagings: ProductPackaging[];
  /** Branch stock (base units) when the pack was downloaded. */
  stock: string;
}

export type PriceType = "RETAIL" | "WHOLESALE" | "SPECIAL" | "MEMBER";

export interface OfflinePriceRule {
  id: string;
  productId: string;
  priceType: PriceType | string;
  price: string;
  minQuantity: string;
  branchId: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

export interface OfflineCustomer extends CustomerSummary {
  isMember: boolean;
}

/**
 * held: a card paid on the stand-alone terminal while offline, still without
 * its approval code. It is not sent until the cashier enters the code.
 */
export type OfflineSaleStatus = "held" | "pending" | "syncing" | "failed" | "synced";

/** A sale rung up while offline, waiting to be sent to POST /pos/checkout. */
export interface OfflineSale {
  /** Also the Idempotency-Key: re-sending it can never record the sale twice. */
  id: string;
  /** Temporary number printed on the offline receipt, e.g. OFF-MAIN-1207-0003. */
  number: string;
  userId: string;
  branchId: string;
  createdAt: string;
  request: SaleContext & { payments: Tender[]; note: string | null };
  /** Base units per product, so offline stock checks count unsynced sales. */
  baseQuantities: Record<string, string>;
  total: string;
  change: string;
  receipt: Receipt;
  status: OfflineSaleStatus;
  attempts: number;
  error: string | null;
  errorCode: string | null;
  lastAttemptAt: string | null;
  /** Set once the server recorded it. */
  saleId?: string;
  receiptNumber?: string | null;
  syncedAt?: string;
}
