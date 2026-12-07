import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PosView } from "@/app/(app)/pos/pos-view";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { ProductSummary, Quote, Receipt, Sale } from "@/lib/api/pos";
import { usePosStore } from "@/stores/pos-store";
import { renderWithProviders, signIn } from "./helpers/render";

const milk: ProductSummary = {
  id: "p-milk",
  name: "Fresh Milk 1L",
  sku: "MILK-1L",
  barcode: "6291041500213",
  sellingPrice: "65.00",
  imageUrl: null,
  isActive: true,
  unit: { id: "u1", name: "Piece", abbreviation: "pcs", allowDecimal: false },
  category: { id: "c1", name: "Dairy" },
  taxCategory: null,
  packagings: [],
};

function quoteFor(quantity: string): Quote {
  const total = (65 * Number(quantity)).toFixed(2);
  return {
    branchId: "branch-1",
    items: [
      {
        productId: milk.id,
        productName: milk.name,
        sku: milk.sku,
        packaging: null,
        quantity,
        baseQuantity: quantity,
        unitPrice: "65.00",
        priceType: "RETAIL",
        discountAmount: "0.00",
        taxRate: "0",
        taxAmount: "0.00",
        lineSubtotal: total,
        lineTotal: total,
        stock: { available: "40", sufficient: true },
      },
    ],
    totals: {
      subtotal: total,
      itemDiscountTotal: "0.00",
      orderDiscountAmount: "0.00",
      discountTotal: "0.00",
      taxableAmount: total,
      taxTotal: "0.00",
      grandTotal: total,
    },
    taxBreakdown: [],
    pricesIncludeTax: false,
  };
}

const receipt: Receipt = {
  business: {
    name: "Fresh Market",
    legalName: null,
    tinNumber: "0012345678",
    address: "Bole, Addis Ababa",
    phone: null,
  },
  branch: { code: "MAIN", name: "Main Branch" },
  header: null,
  footer: "Thank you!",
  currency: "USD",
  receiptNumber: "RCP-MAIN-2026-000101",
  invoiceNumber: null,
  status: "COMPLETED",
  date: "2026-11-21T08:00:00.000Z",
  cashier: "Abebe Kebede",
  customer: null,
  lines: [
    {
      name: milk.name,
      productName: milk.name,
      sku: milk.sku,
      packaging: null,
      quantity: "2",
      baseQuantity: "2",
      unitPrice: "65.00",
      discount: null,
      total: "130.00",
    },
  ],
  totals: {
    subtotal: "130.00",
    discount: "0.00",
    tax: "0.00",
    total: "130.00",
    paid: "130.00",
    change: "70.00",
    balanceDue: "0.00",
  },
  taxBreakdown: [],
  payments: [{ method: "CASH", amount: "130.00", tendered: "200.00", reference: null }],
};

interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

function mockPosApi() {
  const calls: Call[] = [];
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify({ success: true, message: "OK", data }), {
      status,
      headers: { "content-type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://localhost");
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({
        method: init.method ?? "GET",
        path,
        body,
        headers: (init.headers ?? {}) as Record<string, string>,
      });

      if (path === "/cash-shifts/current") return reply(null);
      if (path === "/card-payments/config") {
        return reply({
          enabled: false,
          provider: null,
          environment: "sandbox",
          testMode: true,
          currency: null,
        });
      }
      if (path === "/products/lookup") {
        return url.searchParams.get("code") === milk.barcode
          ? reply({
              product: milk,
              price: { quantity: "1", unitPrice: "65.00", priceType: "RETAIL", source: "BASE" },
              stock: null,
            })
          : new Response(
              JSON.stringify({
                success: false,
                error: { code: "NOT_FOUND", message: "Product not found" },
              }),
              {
                status: 404,
                headers: { "content-type": "application/json" },
              },
            );
      }
      if (path === "/products") return reply([]);
      if (path === "/pos/quote") return reply(quoteFor(body.items[0].quantity));
      if (path === "/pos/checkout")
        return reply(
          { id: "sale-1", totals: { changeDue: "70.00", grandTotal: "130.00" } } as Partial<Sale>,
          201,
        );
      if (path === "/sales/sale-1/receipt") return reply(receipt);
      throw new Error(`Unmocked ${init.method ?? "GET"} ${path}`);
    }),
  );
  return calls;
}

const renderPos = () =>
  renderWithProviders(
    <SidebarProvider>
      <PosView />
    </SidebarProvider>,
  );

describe("Point of sale", () => {
  beforeEach(() => {
    usePosStore.setState({ carts: {} });
    localStorage.clear();
  });

  it("scans, prices on the server, takes cash with change and shows the receipt", async () => {
    signIn(["pos:sell", "cash_shifts:operate"]);
    const calls = mockPosApi();
    const user = userEvent.setup();
    renderPos();

    // Shift warning is shown when no shift is open.
    expect(await screen.findByText(/no open cash shift/i)).toBeInTheDocument();

    // Scan the same barcode twice: one line, quantity 2.
    const search = screen.getByRole("combobox", { name: /scan barcode/i });
    await user.type(search, "6291041500213{Enter}");
    await screen.findByText("Fresh Milk 1L");
    await user.type(search, "6291041500213{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity of Fresh Milk 1L")).toHaveValue("2"),
    );

    // Total comes from the server quote.
    const pay = await screen.findByRole("button", { name: /pay \$ 130\.00/i });
    await waitFor(() => expect(pay).toBeEnabled());
    const quote = calls.filter((c) => c.path === "/pos/quote").at(-1)!;
    expect(quote.body).toMatchObject({
      branchId: "branch-1",
      items: [{ productId: "p-milk", quantity: "2" }],
    });
    // The client never sends prices.
    expect(JSON.stringify(quote.body)).not.toContain("65");

    // Pay 200 cash with a quick-amount button.
    await user.click(pay);
    const dialog = await screen.findByRole("dialog", { name: /take payment/i });
    await user.click(within(dialog).getByRole("button", { name: "$ 200.00" }));
    expect(within(dialog).getByText("$ 70.00")).toBeInTheDocument(); // change
    await user.click(within(dialog).getByRole("button", { name: /complete sale/i }));

    // Receipt with change due; checkout was sent with an idempotency key.
    const receiptDialog = await screen.findByRole("dialog", { name: /sale complete/i });
    expect(within(receiptDialog).getByText("RCP-MAIN-2026-000101")).toBeInTheDocument();
    expect(within(receiptDialog).getAllByText("$ 70.00").length).toBeGreaterThan(0);
    const checkout = calls.find((c) => c.path === "/pos/checkout")!;
    expect(checkout.headers["Idempotency-Key"]).toMatch(/[0-9a-f-]{36}/);
    expect(checkout.body).toMatchObject({ payments: [{ method: "CASH", amount: "200.00" }] });

    // The cart is empty for the next customer.
    await user.click(within(receiptDialog).getByRole("button", { name: /new sale/i }));
    expect(await screen.findByText(/ready for the next customer/i)).toBeInTheDocument();
  });

  it("explains an unknown barcode", async () => {
    signIn(["pos:sell"]);
    mockPosApi();
    const user = userEvent.setup();
    renderPos();
    const search = await screen.findByRole("combobox", { name: /scan barcode/i });
    await user.type(search, "000{Enter}");
    // Nothing is added to the cart.
    await waitFor(() =>
      expect(screen.getByText(/ready for the next customer/i)).toBeInTheDocument(),
    );
    expect(screen.queryByRole("list", { name: "Cart" })).not.toBeInTheDocument();
  });

  it("asks users without a branch to pick one", async () => {
    signIn(["pos:sell"], { branches: [], defaultBranchId: null });
    mockPosApi();
    renderPos();
    expect(await screen.findByText(/choose a branch to sell from/i)).toBeInTheDocument();
  });
});
