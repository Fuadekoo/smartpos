import { describe, expect, it } from "vitest";
import { validateTenders } from "@/app/(app)/pos/payment-dialog";
import { parseEntry } from "@/app/(app)/pos/product-search";
import { fromCents, quickCashAmounts, sumCents, toCents } from "@/lib/money";
import { addQuantity, type Cart, cartOps, EMPTY_CART } from "@/stores/pos-store";

const line = (productId: string, quantity = "1", allowDecimal = false) => ({
  productId,
  name: productId,
  sku: productId.toUpperCase(),
  quantity,
  allowDecimal,
  unit: allowDecimal ? "kg" : "pcs",
});

describe("money in cents", () => {
  it("parses decimal strings exactly", () => {
    expect(toCents("0.1")).toBe(10);
    expect(toCents("19.99")).toBe(1999);
    expect(toCents("1250")).toBe(125000);
    expect(toCents("-5.50")).toBe(-550);
    expect(toCents("2.345")).toBe(235); // rounds half up on the third digit
    expect(toCents("")).toBe(0);
    expect(toCents("abc")).toBe(0);
  });

  it("avoids float drift when summing", () => {
    expect(sumCents(["0.1", "0.2"])).toBe(30); // 0.1 + 0.2 !== 0.3 in floats
    expect(fromCents(30)).toBe("0.30");
    expect(fromCents(-1205)).toBe("-12.05");
  });

  it("suggests banknote amounts above the total", () => {
    expect(quickCashAmounts(toCents("137.50"))).toEqual([13750, 14000, 15000, 20000]);
    expect(quickCashAmounts(toCents("200"))).toEqual([20000]);
    expect(quickCashAmounts(0)).toEqual([]);
  });
});

describe("cart operations", () => {
  it("merges a repeated scan into one line and moves it to the top", () => {
    let cart: Cart = EMPTY_CART;
    cart = cartOps.add(cart, line("milk"));
    cart = cartOps.add(cart, line("bread"));
    cart = cartOps.add(cart, line("milk", "2"));
    expect(cart.lines.map((l) => [l.productId, l.quantity])).toEqual([
      ["milk", "3"],
      ["bread", "1"],
    ]);
  });

  it("keeps a discounted line separate from a new scan of the same product", () => {
    let cart = cartOps.add(EMPTY_CART, line("milk"));
    cart = cartOps.setLineDiscount(cart, 0, { type: "PERCENTAGE", value: "10.00" });
    cart = cartOps.add(cart, line("milk"));
    expect(cart.lines).toHaveLength(2);
  });

  it("removes a line when its quantity drops to zero", () => {
    let cart = cartOps.add(EMPTY_CART, line("milk"));
    cart = cartOps.setQuantity(cart, 0, addQuantity("1", "-1"));
    expect(cart.lines).toHaveLength(0);
  });

  it("adds weighed quantities without float drift", () => {
    expect(addQuantity("0.1", "0.2")).toBe("0.3");
    expect(addQuantity("1.250", "0.5")).toBe("1.75");
  });

  it("invalidates a pending checkout key whenever the cart changes", () => {
    const cart = { ...cartOps.add(EMPTY_CART, line("milk")), checkoutKey: "key-1" };
    expect(cartOps.add(cart, line("bread")).checkoutKey).toBeNull();
    expect(cartOps.setQuantity(cart, 0, "2").checkoutKey).toBeNull();
    expect(cartOps.remove(cart, 0).checkoutKey).toBeNull();
  });
});

describe("scanner entry", () => {
  it("reads a quantity prefix", () => {
    expect(parseEntry("3*6291041500213")).toEqual({ quantity: "3", term: "6291041500213" });
    expect(parseEntry("1.25 x TOMATO")).toEqual({ quantity: "1.25", term: "TOMATO" });
    expect(parseEntry("  milk ")).toEqual({ quantity: "1", term: "milk" });
    expect(parseEntry("0*abc")).toEqual({ quantity: "1", term: "0*abc" });
  });
});

describe("payment validation", () => {
  const total = toCents("137.50");
  const cash = (amount: string) => ({ method: "CASH" as const, amount, reference: "" });

  it("gives change only from cash", () => {
    const ok = validateTenders([cash("200")], total, null);
    expect(ok).toMatchObject({ valid: true, change: 6250, remaining: 0 });

    const card = validateTenders([{ method: "CARD", amount: "200", reference: "" }], total, null);
    expect(card.valid).toBe(false);
    expect(card.formError).toMatch(/only cash/i);
  });

  it("shows what is still owed on a split payment", () => {
    const split = validateTenders(
      [cash("100"), { method: "MOBILE_MONEY", amount: "20", reference: "TX1" }],
      total,
      null,
    );
    expect(split).toMatchObject({ valid: false, remaining: 1750 });
  });

  it("requires a reference for mobile money and bank transfers", () => {
    const r = validateTenders(
      [{ method: "MOBILE_MONEY", amount: "137.50", reference: " " }],
      total,
      null,
    );
    expect(r.rowErrors[0]).toMatch(/reference/i);
  });

  it("requires a customer with enough credit for credit sales", () => {
    const tender = [{ method: "CUSTOMER_CREDIT" as const, amount: "137.50", reference: "" }];
    expect(validateTenders(tender, total, null).rowErrors[0]).toMatch(/customer/i);
    const poor = { id: "c1", name: "Abebe", code: "C-1", availableCredit: "50.00" };
    expect(validateTenders(tender, total, poor).formError).toMatch(/credit available/);
    const rich = { ...poor, availableCredit: "500.00" };
    expect(validateTenders(tender, total, rich).valid).toBe(true);
  });
});
