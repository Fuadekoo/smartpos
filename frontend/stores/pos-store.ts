import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Discount } from "@/lib/api/pos";

/** A sellable package of the product (Crate = 24 base units). */
export interface CartPackaging {
  id: string;
  name: string;
  /** Base units in one package, as a decimal string. */
  factor: string;
}

/**
 * The cart being rung up, kept on this device so a refresh or a crash never
 * loses a sale in progress. Only product ids, quantities and discounts are
 * stored; prices and totals always come from the server's quote.
 */
export interface CartLine {
  productId: string;
  name: string;
  sku: string;
  /** Packages when `packaging` is set, base units otherwise. */
  quantity: string;
  /** Weighed goods (kg, litre) accept decimal quantities (packages are always whole). */
  allowDecimal: boolean;
  unit: string;
  discount: Discount | null;
  /** Sold as whole packages (absent in carts saved before packaging existed). */
  packaging?: CartPackaging | null;
  /** Packages the cashier can switch this line to. */
  packagingOptions?: CartPackaging[];
}

/** Same product and same packaging (loose bottles and a crate are different lines). */
export function sameItem(
  a: Pick<CartLine, "productId" | "packaging">,
  b: Pick<CartLine, "productId" | "packaging">,
) {
  return a.productId === b.productId && (a.packaging?.id ?? null) === (b.packaging?.id ?? null);
}

/** Whole numbers only for package lines and for goods not sold by weight. */
export function wholeOnly(line: CartLine) {
  return Boolean(line.packaging) || !line.allowDecimal;
}

export interface CartCustomer {
  id: string;
  name: string;
  code: string;
  availableCredit: string;
}

export interface Cart {
  lines: CartLine[];
  customer: CartCustomer | null;
  orderDiscount: Discount | null;
  note: string;
  /**
   * Idempotency key of the checkout in progress. Kept until the sale succeeds,
   * so a retry after a network failure can never charge twice.
   */
  checkoutKey: string | null;
}

export const EMPTY_CART: Cart = {
  lines: [],
  customer: null,
  orderDiscount: null,
  note: "",
  checkoutKey: null,
};

/** Adds quantities as decimal strings without float drift (3 decimal places). */
export function addQuantity(a: string, b: string): string {
  const scaled = Math.round(Number(a) * 1000) + Math.round(Number(b) * 1000);
  return (scaled / 1000).toString();
}

/** Pure cart operations (unit-tested). Any change invalidates a pending checkout key. */
export const cartOps = {
  add(cart: Cart, line: Omit<CartLine, "discount">): Cart {
    const existing = cart.lines.findIndex((l) => sameItem(l, line) && !l.discount);
    if (existing >= 0) {
      const lines = [...cart.lines];
      const current = lines[existing];
      lines.splice(existing, 1);
      // Move the line to the top so the cashier sees what was just scanned.
      return {
        ...cart,
        checkoutKey: null,
        lines: [{ ...current, quantity: addQuantity(current.quantity, line.quantity) }, ...lines],
      };
    }
    return { ...cart, checkoutKey: null, lines: [{ ...line, discount: null }, ...cart.lines] };
  },
  setQuantity(cart: Cart, index: number, quantity: string): Cart {
    if (!(Number(quantity) > 0)) return cartOps.remove(cart, index);
    return {
      ...cart,
      checkoutKey: null,
      lines: cart.lines.map((l, i) => (i === index ? { ...l, quantity } : l)),
    };
  },
  /**
   * Switches a line between the base unit and a package, keeping the amount of
   * goods where it divides evenly (24 loose → 1 crate, 2 crates → 48 loose).
   */
  setPackaging(cart: Cart, index: number, packaging: CartPackaging | null): Cart {
    return {
      ...cart,
      checkoutKey: null,
      lines: cart.lines.map((l, i) => {
        if (i !== index) return l;
        const base = Number(l.quantity) * Number(l.packaging?.factor ?? 1);
        let quantity: string;
        if (packaging) {
          const packages = base / Number(packaging.factor);
          quantity = Number.isInteger(packages) && packages > 0 ? String(packages) : "1";
        } else {
          quantity = String(Number(base.toFixed(3)));
        }
        return { ...l, packaging, quantity };
      }),
    };
  },
  remove(cart: Cart, index: number): Cart {
    return { ...cart, checkoutKey: null, lines: cart.lines.filter((_, i) => i !== index) };
  },
  setLineDiscount(cart: Cart, index: number, discount: Discount | null): Cart {
    return {
      ...cart,
      checkoutKey: null,
      lines: cart.lines.map((l, i) => (i === index ? { ...l, discount } : l)),
    };
  },
};

interface PosState {
  carts: Record<string, Cart>;
  update: (key: string, fn: (cart: Cart) => Cart) => void;
  clear: (key: string) => void;
}

export const usePosStore = create<PosState>()(
  persist(
    (set) => ({
      carts: {},
      update: (key, fn) =>
        set((s) => ({ carts: { ...s.carts, [key]: fn(s.carts[key] ?? EMPTY_CART) } })),
      clear: (key) =>
        set((s) => {
          const carts = { ...s.carts };
          delete carts[key];
          return { carts };
        }),
    }),
    {
      name: "supermarket.pos-cart",
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

/** One cart per cashier and branch on this device. */
export function cartKey(userId: string, branchId: string) {
  return `${userId}:${branchId}`;
}
