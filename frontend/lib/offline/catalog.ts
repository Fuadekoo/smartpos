/** Product and customer search over the offline pack (mirrors the server's search rules). */
import type { OfflineCustomer, OfflinePack, OfflineProduct } from "./types";

/** Name contains the term; SKU and barcode start with it (like GET /products?search=). */
export function searchProducts(pack: OfflinePack, term: string, limit = 8): OfflineProduct[] {
  const q = term.trim().toLowerCase();
  if (!q) return [];
  return pack.products
    .filter(
      (p) =>
        p.isActive &&
        (p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().startsWith(q) ||
          (p.barcode ?? "").toLowerCase().startsWith(q)),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}

/**
 * Scanner lookup: exact barcode or SKU, else a sellable package barcode
 * (like GET /products/lookup). Null when nothing matches.
 */
export function lookupProduct(
  pack: OfflinePack,
  code: string,
): {
  product: OfflineProduct;
  packaging: { id: string; name: string; factor: string; price: string } | null;
} | null {
  const exact = code.trim();
  const upper = exact.toUpperCase();
  const product = pack.products.find((p) => p.barcode === exact || p.sku.toUpperCase() === upper);
  if (product) return product.isActive ? { product, packaging: null } : null;
  for (const p of pack.products) {
    const pk = p.packagings.find((x) => x.barcode === exact && x.canSell);
    if (pk && p.isActive) {
      return {
        product: p,
        packaging: { id: pk.id, name: pk.name, factor: pk.factor, price: pk.effectiveSellingPrice },
      };
    }
  }
  return null;
}

/** Name, code, phone or TIN contains the term. */
export function searchCustomers(pack: OfflinePack, term: string, limit = 8): OfflineCustomer[] {
  const q = term.trim().toLowerCase();
  if (!q) return [];
  return pack.customers
    .filter((c) =>
      [c.name, c.code, c.phone ?? "", c.tinNumber ?? ""].some((v) => v.toLowerCase().includes(q)),
    )
    .slice(0, limit);
}
