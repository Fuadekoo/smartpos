import type { PurchaseLine } from "@/lib/api/purchasing";
import { formatQuantity } from "@/lib/format";
import { formatPackagedQuantity, splitPackaged } from "@/lib/packaging";

/**
 * A purchase line quantity (base units) for display: "5 × Crate (120 pcs)",
 * "4 × Crate + 6 pcs (102 pcs)", or "120 pcs" for lines bought in base units.
 */
export function formatLineQuantity(baseQty: string | number, line: PurchaseLine): string {
  const unit = line.product.unit.abbreviation;
  const base = `${formatQuantity(baseQty)} ${unit}`.trim();
  if (!line.packaging || splitPackaged(baseQty, line.packaging.factor).packages === 0) return base;
  return `${formatPackagedQuantity(baseQty, line.packaging, unit)} (${base})`;
}
