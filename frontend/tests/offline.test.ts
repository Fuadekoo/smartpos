import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api/client";
import type { SaleContext } from "@/lib/api/pos";
import { lookupProduct, searchCustomers, searchProducts } from "@/lib/offline/catalog";
import { ex, round, toFixed, toPlain } from "@/lib/offline/exact";
import { applyTenders, buildOfflineSale } from "@/lib/offline/offline-sale";
import { OfflinePricingError, offlineQuote } from "@/lib/offline/pricing";
import { addApprovalCode, retryOfflineSale, syncOfflineSales } from "@/lib/offline/sync";
import type { OfflinePack, OfflineProduct, OfflineSale } from "@/lib/offline/types";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { reservedStock, useOfflineStore } from "@/stores/offline-store";
import { signIn } from "./helpers/render";

const BRANCH = "branch-1";

function product(overrides: Partial<OfflineProduct> = {}): OfflineProduct {
  return {
    id: "p-cola",
    name: "Cola 500ml",
    sku: "BEV-COLA-500",
    barcode: "9999900001",
    sellingPrice: "1.99",
    wholesalePrice: null,
    wholesaleMinQty: null,
    imageUrl: null,
    isActive: true,
    unit: { id: "u1", name: "Piece", abbreviation: "pcs", allowDecimal: false },
    category: { id: "c1", name: "Drinks" },
    taxCategory: { id: "t1", name: "VAT", code: "VAT", rate: "15" },
    packagings: [],
    stock: "10",
    ...overrides,
  };
}

function pack(overrides: Partial<OfflinePack> = {}): OfflinePack {
  return {
    generatedAt: "2026-12-08T08:00:00.000Z",
    branch: { id: BRANCH, code: "MAIN", name: "Main Branch" },
    settings: {
      pricesIncludeTax: false,
      requireOpenShift: true,
      currency: { code: "USD", symbol: "$", decimals: 2 },
    },
    receipt: {
      business: {
        name: "Fresh Market",
        legalName: null,
        tinNumber: null,
        address: null,
        phone: null,
      },
      header: null,
      footer: "Thank you!",
    },
    products: [product()],
    priceRules: [],
    customers: [],
    ...overrides,
  };
}

const ctx = (items: SaleContext["items"], extra: Partial<SaleContext> = {}): SaleContext => ({
  branchId: BRANCH,
  customerId: null,
  orderDiscount: null,
  items,
  ...extra,
});

describe("exact money arithmetic", () => {
  it("rounds half away from zero like the server", () => {
    expect(toFixed(round(ex("0.125")))).toBe("0.13");
    expect(toFixed(round(ex("-0.125")))).toBe("-0.13");
    expect(toFixed(round(ex("0.124")))).toBe("0.12");
    expect(toPlain(ex("2.500"))).toBe("2.5");
    expect(toPlain(ex("10"))).toBe("10");
  });
});

describe("offline pricing (same rules as POST /pos/quote)", () => {
  it("prices lines and adds tax on top", () => {
    const q = offlineQuote(pack(), ctx([{ productId: "p-cola", quantity: "3" }]), {
      isMember: false,
    });
    // 3 × 1.99 = 5.97; VAT 15% = 0.8955 → 0.90
    expect(q.totals).toMatchObject({ subtotal: "5.97", taxTotal: "0.90", grandTotal: "6.87" });
    expect(q.items[0]).toMatchObject({ unitPrice: "1.99", priceType: "RETAIL", lineTotal: "6.87" });
  });

  it("takes tax out of prices that already include it", () => {
    const p = pack({
      settings: { ...pack().settings, pricesIncludeTax: true },
      products: [product({ sellingPrice: "10.00" })],
    });
    const q = offlineQuote(p, ctx([{ productId: "p-cola", quantity: "1" }]), { isMember: false });
    // 10.00 / 1.15 = 8.6956… → 8.70 taxable, 1.30 tax
    expect(q.totals).toMatchObject({
      taxableAmount: "8.70",
      taxTotal: "1.30",
      grandTotal: "10.00",
    });
  });

  it("applies wholesale, member and branch price rules, lowest price wins", () => {
    const p = pack({
      products: [product({ wholesalePrice: "1.75", wholesaleMinQty: "24", taxCategory: null })],
      priceRules: [
        {
          id: "r-member",
          productId: "p-cola",
          priceType: "MEMBER",
          price: "1.80",
          minQuantity: "1",
          branchId: null,
          startsAt: null,
          endsAt: null,
        },
        {
          id: "r-other",
          productId: "p-cola",
          priceType: "SPECIAL",
          price: "0.50",
          minQuantity: "1",
          branchId: "elsewhere",
          startsAt: null,
          endsAt: null,
        },
        {
          id: "r-old",
          productId: "p-cola",
          priceType: "SPECIAL",
          price: "0.40",
          minQuantity: "1",
          branchId: null,
          startsAt: null,
          endsAt: "2020-01-01T00:00:00.000Z",
        },
      ],
    });
    const price = (quantity: string, isMember: boolean) =>
      offlineQuote(p, ctx([{ productId: "p-cola", quantity }]), { isMember }).items[0];
    expect(price("1", false)).toMatchObject({ unitPrice: "1.99", priceType: "RETAIL" });
    expect(price("1", true)).toMatchObject({ unitPrice: "1.80", priceType: "MEMBER" });
    expect(price("24", false)).toMatchObject({ unitPrice: "1.75", priceType: "WHOLESALE" });
  });

  it("prices whole packages and checks stock in base units, counting unsynced sales", () => {
    const crate = {
      id: "pk-crate",
      name: "Crate",
      factor: "24",
      barcode: "CRATE-1",
      sellingPrice: "40.00",
      effectiveSellingPrice: "40.00",
      purchasePrice: null,
      canSell: true,
      canPurchase: true,
      isDefaultPurchase: false,
    };
    const p = pack({
      products: [product({ packagings: [crate], stock: "50", taxCategory: null })],
    });
    const q = offlineQuote(
      p,
      ctx([{ productId: "p-cola", packagingId: "pk-crate", quantity: "2" }]),
      {
        isMember: false,
        reserved: { "p-cola": "3" },
      },
    );
    expect(q.items[0]).toMatchObject({
      unitPrice: "40.00",
      baseQuantity: "48",
      lineTotal: "80.00",
    });
    // 50 on hand − 3 sold offline (not synced yet) = 47 < 48 needed.
    expect(q.items[0].stock).toEqual({ available: "47", sufficient: false });
    const fits = offlineQuote(
      p,
      ctx([{ productId: "p-cola", packagingId: "pk-crate", quantity: "1" }]),
      {
        isMember: false,
        reserved: { "p-cola": "3" },
      },
    );
    expect(fits.items[0].stock).toEqual({ available: "47", sufficient: true });
  });

  it("splits an order discount across lines to the exact cent", () => {
    const p = pack({
      products: [
        product({ taxCategory: null }),
        product({
          id: "p-water",
          name: "Water",
          sku: "W",
          barcode: null,
          sellingPrice: "1.29",
          taxCategory: null,
        }),
      ],
    });
    const q = offlineQuote(
      p,
      ctx(
        [
          { productId: "p-cola", quantity: "1" },
          { productId: "p-water", quantity: "1" },
        ],
        { orderDiscount: { type: "FIXED", value: "1.00" } },
      ),
      { isMember: false },
    );
    expect(q.totals).toMatchObject({ subtotal: "3.28", discountTotal: "1.00", grandTotal: "2.28" });
    const lineDiscounts = q.items.map((i) => Number(i.discountAmount));
    expect(lineDiscounts[0] + lineDiscounts[1]).toBeCloseTo(1, 10);
  });

  it("refuses what the server would refuse", () => {
    expect(() =>
      offlineQuote(pack(), ctx([{ productId: "p-cola", quantity: "1.5" }]), { isMember: false }),
    ).toThrow(OfflinePricingError);
    expect(() =>
      offlineQuote(pack(), ctx([{ productId: "unknown", quantity: "1" }]), { isMember: false }),
    ).toThrow(/offline catalog/);
    expect(() =>
      offlineQuote(
        pack(),
        ctx([
          { productId: "p-cola", quantity: "1", discount: { type: "PERCENTAGE", value: "150" } },
        ]),
        { isMember: false },
      ),
    ).toThrow(/100%/);
  });
});

describe("offline catalog search", () => {
  it("finds products by name, SKU prefix and exact barcode, and customers", () => {
    const p = pack({
      customers: [
        {
          id: "c1",
          code: "C-001",
          type: "INDIVIDUAL",
          name: "Hana Tesfaye",
          phone: "0911",
          tinNumber: null,
          creditLimit: "0",
          currentBalance: "0",
          availableCredit: "0",
          loyaltyPoints: "0",
          isActive: true,
          isMember: true,
        },
      ],
    });
    expect(searchProducts(p, "cola").map((x) => x.id)).toEqual(["p-cola"]);
    expect(searchProducts(p, "bev-co").map((x) => x.id)).toEqual(["p-cola"]);
    expect(lookupProduct(p, "9999900001")?.product.id).toBe("p-cola");
    expect(lookupProduct(p, "nope")).toBeNull();
    expect(searchCustomers(p, "hana").map((c) => c.code)).toEqual(["C-001"]);
  });
});

describe("building an offline sale", () => {
  it("records the request, change, stock used and a receipt with a temporary number", () => {
    const quote = offlineQuote(pack(), ctx([{ productId: "p-cola", quantity: "3" }]), {
      isMember: false,
    });
    const sale = buildOfflineSale({
      id: "key-1",
      number: "OFF-MAIN-1208-0001",
      at: new Date("2026-12-08T10:00:00.000Z"),
      user: { id: "user-1", fullName: "Abebe Kebede" },
      context: ctx([{ productId: "p-cola", quantity: "3" }]),
      note: null,
      tenders: [{ method: "CASH", amount: "10.00" }],
      quote,
      pack: pack(),
      customer: null,
    });
    expect(sale).toMatchObject({ id: "key-1", status: "pending", total: "6.87", change: "3.13" });
    expect(sale.request.note).toBe(
      "Offline sale OFF-MAIN-1208-0001, rung up 2026-12-08T10:00:00.000Z",
    );
    expect(sale.baseQuantities).toEqual({ "p-cola": "3" });
    expect(sale.receipt).toMatchObject({ receiptNumber: "OFF-MAIN-1208-0001", status: "OFFLINE" });
    expect(sale.receipt.payments).toEqual([
      { method: "CASH", amount: "6.87", tendered: "10.00", reference: null },
    ]);
  });

  it("a card taken on the terminal is held until it has its approval code", () => {
    const context = ctx([{ productId: "p-cola", quantity: "3" }]);
    const quote = offlineQuote(pack(), context, { isMember: false });
    const build = (reference?: string) =>
      buildOfflineSale({
        id: "key-card",
        number: "OFF-MAIN-1208-0002",
        at: new Date("2026-12-08T10:00:00.000Z"),
        user: { id: "user-1", fullName: "Abebe Kebede" },
        context,
        note: null,
        tenders: [{ method: "CARD", amount: "6.87", ...(reference ? { reference } : {}) }],
        quote,
        pack: pack(),
        customer: null,
      });
    const held = build();
    expect(held.status).toBe("held");
    expect(held.request.payments[0]).toMatchObject({ method: "CARD", provider: "card-terminal" });
    expect(build("APPR-123").status).toBe("pending");
  });

  it("applies non-cash tenders first and cash for the rest", () => {
    const r = applyTenders(1000, [
      { method: "CASH", amount: "5.00" },
      { method: "MOBILE_MONEY", amount: "7.00", reference: "TX1" },
    ]);
    expect(r.applied.map((a) => [a.tender.method, a.applied])).toEqual([
      ["MOBILE_MONEY", 700],
      ["CASH", 300],
    ]);
    expect(r.change).toBe(200);
  });

  it("counts unsynced sales against stock", () => {
    const base = {
      status: "pending",
      branchId: BRANCH,
      baseQuantities: { a: "2" },
    } as unknown as OfflineSale;
    expect(
      reservedStock(
        [base, { ...base, baseQuantities: { a: "1.5" } }, { ...base, status: "synced" }],
        BRANCH,
      ),
    ).toEqual({ a: "3.5" });
  });
});

describe("syncing offline sales", () => {
  function queued(id: string, overrides: Partial<OfflineSale> = {}): OfflineSale {
    return {
      id,
      number: `OFF-${id}`,
      userId: "user-1",
      branchId: BRANCH,
      createdAt: `2026-12-08T10:00:0${id.slice(-1)}.000Z`,
      request: {
        ...ctx([{ productId: "p-cola", quantity: "1" }]),
        payments: [{ method: "CASH", amount: "5.00" }],
        note: null,
      },
      baseQuantities: { "p-cola": "1" },
      total: "2.29",
      change: "2.71",
      receipt: {} as OfflineSale["receipt"],
      status: "pending",
      attempts: 0,
      error: null,
      errorCode: null,
      lastAttemptAt: null,
      ...overrides,
    };
  }

  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  beforeEach(() => signIn(["pos:sell"]));

  it("sends each sale with its own idempotency key, oldest first, and records the result", async () => {
    useOfflineStore.setState({
      sales: [queued("s2"), queued("s1"), queued("s3", { userId: "someone-else" })],
    });
    const keys: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const key = (init.headers as Record<string, string>)["Idempotency-Key"];
        keys.push(key);
        return json(
          { success: true, data: { id: `sale-${key}`, receiptNumber: `RCP-${key}` } },
          201,
        );
      }),
    );
    const result = await syncOfflineSales();
    expect(result).toMatchObject({ synced: 2, failed: 0, waiting: 0 });
    expect(keys).toEqual(["s1", "s2"]); // never another cashier's sales
    const byId = Object.fromEntries(useOfflineStore.getState().sales.map((s) => [s.id, s]));
    expect(byId.s1).toMatchObject({ status: "synced", saleId: "sale-s1", receiptNumber: "RCP-s1" });
    expect(byId.s3.status).toBe("pending");
  });

  it("keeps sales waiting while the server is unreachable and stops trying", async () => {
    useOfflineStore.setState({ sales: [queued("s1"), queued("s2")] });
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await syncOfflineSales();
    expect(result).toMatchObject({ synced: 0, waiting: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useConnectivityStore.getState().online).toBe(false);
    expect(useOfflineStore.getState().sales.every((s) => s.status === "pending")).toBe(true);
  });

  it("flags a sale the server refuses, carries on with the rest, and can retry it", async () => {
    useOfflineStore.setState({ sales: [queued("s1"), queued("s2")] });
    let refuse = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const key = (init.headers as Record<string, string>)["Idempotency-Key"];
        if (key === "s1" && refuse) {
          return json(
            {
              success: false,
              error: { code: "INSUFFICIENT_STOCK", message: "Insufficient stock for Cola 500ml" },
            },
            422,
          );
        }
        return json({ success: true, data: { id: `sale-${key}`, receiptNumber: null } }, 201);
      }),
    );
    const result = await syncOfflineSales();
    expect(result).toMatchObject({ synced: 1, failed: 1 });
    const s1 = useOfflineStore.getState().sales.find((s) => s.id === "s1")!;
    expect(s1).toMatchObject({ status: "failed", errorCode: "INSUFFICIENT_STOCK" });

    refuse = false;
    await retryOfflineSale("s1");
    expect(useOfflineStore.getState().sales.find((s) => s.id === "s1")!.status).toBe("synced");
  });
});

describe("manual card fallback (offline, card terminal)", () => {
  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  beforeEach(() => signIn(["pos:sell"]));

  it("never sends a held sale; sends it with the code once entered", async () => {
    const held: OfflineSale = {
      id: "h1",
      number: "OFF-h1",
      userId: "user-1",
      branchId: BRANCH,
      createdAt: "2026-12-08T10:00:00.000Z",
      request: {
        ...ctx([{ productId: "p-cola", quantity: "1" }]),
        payments: [{ method: "CARD", amount: "2.29", provider: "card-terminal" }],
        note: null,
      },
      baseQuantities: { "p-cola": "1" },
      total: "2.29",
      change: "0.00",
      receipt: {
        payments: [{ method: "CARD", amount: "2.29", tendered: null, reference: null }],
      } as never,
      status: "held",
      attempts: 0,
      error: null,
      errorCode: null,
      lastAttemptAt: null,
    };
    useOfflineStore.setState({ sales: [held] });
    useConnectivityStore.setState({ online: true });
    const bodies: Array<{ payments: Array<{ reference?: string }> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return json({ success: true, data: { id: "sale-h1", receiptNumber: "RCP-1" } }, 201);
      }),
    );
    expect(await syncOfflineSales()).toMatchObject({ synced: 0 });
    expect(bodies).toHaveLength(0);
    // An empty code changes nothing.
    await addApprovalCode("h1", "  ");
    expect(useOfflineStore.getState().sales[0]!.status).toBe("held");

    await addApprovalCode("h1", " APPR-77 ");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.payments[0]).toMatchObject({ method: "CARD", reference: "APPR-77" });
    const sale = useOfflineStore.getState().sales[0]!;
    expect(sale).toMatchObject({ status: "synced", saleId: "sale-h1" });
    expect(sale.receipt.payments[0]!.reference).toBe("APPR-77");
  });
});

describe("connectivity", () => {
  it("goes offline when the server can't be reached and back online when it answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(api.get("/anything")).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(useConnectivityStore.getState().online).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Bad gateway", { status: 502 })),
    );
    await expect(api.get("/anything")).rejects.toBeTruthy();
    expect(useConnectivityStore.getState().online).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ success: true, data: {} }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    await api.get("/anything");
    expect(useConnectivityStore.getState().online).toBe(true);
  });
});
