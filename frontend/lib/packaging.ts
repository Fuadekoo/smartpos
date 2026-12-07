/**
 * Product packaging helpers (Crate = 24 bottles). Stock and document
 * quantities are kept in the product's base unit; these split a base quantity
 * into whole packages plus loose units for display and data entry.
 */

export interface PackagingRef {
  name: string;
  /** Base units in one package, as a decimal string ("24"). */
  factor: string;
}

const trim = (n: number) => String(Number(n.toFixed(3)));

/** 250 base units, factor 24 → { packages: 10, rest: 10 }. Negative quantities keep their sign. */
export function splitPackaged(baseQty: string | number, factor: string | number) {
  const qty = Number(baseQty);
  const f = Number(factor);
  if (!Number.isFinite(qty) || !Number.isFinite(f) || f <= 1) return { packages: 0, rest: qty };
  const sign = qty < 0 ? -1 : 1;
  const abs = Math.abs(qty);
  const packages = Math.floor(abs / f + 1e-9);
  const rest = Number((abs - packages * f).toFixed(3));
  return { packages: sign * packages, rest: sign * rest };
}

/**
 * "10 × Crate + 10 btl", "3 × Crate", or just "10 btl" when less than one
 * package (or no packaging). Uses "×" so user-defined packaging names never
 * need pluralising (they may be in any language).
 */
export function formatPackagedQuantity(
  baseQty: string | number,
  packaging: PackagingRef | null | undefined,
  unitAbbrev: string,
): string {
  const qty = Number(baseQty);
  if (!packaging || !Number.isFinite(qty)) return `${trim(qty)} ${unitAbbrev}`.trim();
  const { packages, rest } = splitPackaged(qty, packaging.factor);
  if (packages === 0) return `${trim(rest)} ${unitAbbrev}`.trim();
  const sign = qty < 0 ? "−" : "";
  const pack = `${sign}${Math.abs(packages)} × ${packaging.name}`;
  return rest === 0 ? pack : `${pack} + ${trim(Math.abs(rest))} ${unitAbbrev}`.trim();
}

/** Packages + loose units → base quantity (for receive / count forms). */
export function toBaseQuantity(
  packages: string | number,
  loose: string | number,
  factor: string | number,
) {
  const total = Number(packages || 0) * Number(factor || 1) + Number(loose || 0);
  return trim(total);
}
