import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SaleDetail } from "@/app/(app)/sales/view/sale-detail";
import { SalesView } from "@/app/(app)/sales/sales-view";
import { CloseShiftDialog } from "@/components/cash/shift-dialogs";
import { estimateRefund, returnable } from "@/components/sales/return-dialog";
import type { Sale, SaleSummary, ShiftReport } from "@/lib/api/pos";
import { renderWithProviders, signIn } from "./helpers/render";
import { navigation } from "./setup";

const line: Sale["items"][number] = {
  id: "line-1",
  productId: "p1",
  productName: "Teff Flour 1kg",
  sku: "TEFF-1KG",
  barcode: null,
  packaging: null,
  packageQuantity: null,
  packagePrice: null,
  quantity: "3",
  unitPrice: "120.00",
  priceType: "RETAIL",
  discount: null,
  discountAmount: "0.00",
  taxRate: "15",
  taxAmount: "46.96",
  lineSubtotal: "360.00",
  lineTotal: "360.00",
  returnedQuantity: "1",
};

const sale: Sale = {
  id: "sale-1",
  invoiceNumber: null,
  receiptNumber: "RCP-MAIN-2026-000101",
  status: "PARTIALLY_RETURNED",
  paymentStatus: "PARTIALLY_REFUNDED",
  branch: { id: "branch-1", code: "MAIN", name: "Main Branch" },
  cashier: { id: "user-2", name: "Sara Tesfaye" },
  customer: null,
  items: [line],
  orderDiscount: null,
  totals: {
    subtotal: "360.00",
    itemDiscountTotal: "0.00",
    orderDiscountAmount: "0.00",
    discountTotal: "0.00",
    taxableAmount: "313.04",
    taxTotal: "46.96",
    grandTotal: "360.00",
    amountPaid: "360.00",
    changeDue: "40.00",
    amountDue: "0.00",
    refundedAmount: "120.00",
    costTotal: null,
  },
  payments: [
    {
      id: "pay-1",
      direction: "PAYMENT",
      method: "CASH",
      amount: "360.00",
      tenderedAmount: "400.00",
      changeAmount: "40.00",
      reference: null,
      provider: null,
      status: "COMPLETED",
      paidAt: "2026-11-21T08:00:00.000Z",
    },
  ],
  isCreditSale: false,
  holdLabel: null,
  note: null,
  heldAt: null,
  completedAt: "2026-11-21T08:00:00.000Z",
  cancelledAt: null,
  cancelReason: null,
  createdAt: "2026-11-21T07:58:00.000Z",
};

function stubFetch(handler: (method: string, path: string, body: unknown, url: URL) => unknown) {
  const calls: Array<{ method: string; path: string; body: unknown; url: URL }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://localhost");
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body, url });
      const result = handler(method, path, body, url);
      const {
        status = 200,
        data = result,
        meta,
      } = (result as { __status?: number })?.__status
        ? {
            status: (result as { __status: number }).__status,
            data: (result as { data: unknown }).data,
            meta: undefined,
          }
        : { data: result, meta: (result as { __meta?: unknown })?.__meta };
      return new Response(
        JSON.stringify({ success: true, message: "OK", data, ...(meta ? { meta } : {}) }),
        {
          status,
          headers: { "content-type": "application/json" },
        },
      );
    }),
  );
  return calls;
}

describe("refund estimates", () => {
  it("pro-rates what was paid for the line", () => {
    expect(returnable(line)).toBe(2);
    expect(estimateRefund(line, "1")).toBe(12000); // cents
    expect(estimateRefund({ ...line, lineTotal: "100.00", quantity: "3" }, "1")).toBe(3333);
    expect(estimateRefund(line, "0")).toBe(0);
  });
});

describe("Sales history", () => {
  beforeEach(() => {
    navigation.pathname = "/sales";
    navigation.search = new URLSearchParams("from=2026-11-01&to=2026-11-21");
  });

  it("filters by business days and opens a sale", async () => {
    signIn(["sales:view"]);
    const summary: SaleSummary = {
      id: "sale-1",
      invoiceNumber: null,
      receiptNumber: "RCP-MAIN-2026-000101",
      status: "COMPLETED",
      paymentStatus: "PAID",
      grandTotal: "360.00",
      amountPaid: "360.00",
      amountDue: "0.00",
      refundedAmount: "0.00",
      isCreditSale: false,
      itemCount: 3,
      holdLabel: null,
      heldAt: null,
      completedAt: "2026-11-21T08:00:00.000Z",
      createdAt: "2026-11-21T08:00:00.000Z",
      branch: { id: "branch-1", code: "MAIN", name: "Main Branch" },
      cashier: { id: "user-1", name: "Abebe Kebede" },
      customer: null,
    };
    // Lists come back as an array with pagination metadata.
    const urls: URL[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        urls.push(new URL(input, "http://localhost"));
        return new Response(
          JSON.stringify({
            success: true,
            message: "OK",
            data: [summary],
            meta: {
              pagination: {
                page: 1,
                limit: 20,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPrevPage: false,
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    renderWithProviders(<SalesView />);

    expect(await screen.findByText("RCP-MAIN-2026-000101")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Pagination" })).toHaveTextContent(
      "Showing 1–1 of 1",
    );
    const url = urls.at(-1)!;
    expect(url.searchParams.get("from")).toBe("2026-11-01T00:00:00.000+03:00");
    expect(url.searchParams.get("to")).toBe("2026-11-21T23:59:59.999+03:00");
    expect(url.searchParams.get("branchId")).toBe("branch-1");
  });
});

describe("Sale detail", () => {
  beforeEach(() => {
    navigation.pathname = "/sales/view/";
    navigation.search = new URLSearchParams("id=sale-1");
  });

  it("returns an item with supervisor approval when the cashier can't return alone", async () => {
    signIn(["sales:view", "pos:sell"]);
    const calls = stubFetch((method, path) => {
      if (path === "/sales/sale-1") return sale;
      if (path === "/sale-returns" && method === "GET") return [];
      if (path === "/sale-returns" && method === "POST")
        return {
          __status: 201,
          data: { returnNumber: "RET-1", refundMethod: "CASH", totals: { totalRefund: "120.00" } },
        };
      throw new Error(`Unmocked ${method} ${path}`);
    });
    const user = userEvent.setup();
    renderWithProviders(<SaleDetail />);

    await screen.findByText("Sale RCP-MAIN-2026-000101");
    // Already partially returned: no cancel, but returns are still possible.
    expect(screen.queryByRole("button", { name: /cancel sale/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /return items/i }));

    const dialog = await screen.findByRole("dialog", { name: /return items/i });
    expect(within(dialog).getByText("Supervisor approval")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/quantity of teff flour/i), "1");
    expect(within(dialog).getByText("Br 120.00")).toBeInTheDocument(); // estimate
    await user.type(within(dialog).getByLabelText("Reason"), "Bag was torn");
    await user.click(within(dialog).getByRole("button", { name: /record return/i }));
    expect(await within(dialog).findByText(/supervisor's sign-in details/i)).toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText(/supervisor email or username/i),
      "manager@shop.et",
    );
    await user.type(within(dialog).getByLabelText(/supervisor password/i), "secret-pass");
    await user.click(within(dialog).getByRole("button", { name: /record return/i }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/sale-returns")).toBe(true),
    );
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({
      saleId: "sale-1",
      reason: "Bag was torn",
      refundMethod: "CASH",
      items: [{ saleItemId: "line-1", quantity: "1", condition: "RESELLABLE" }],
      authorization: { identifier: "manager@shop.et", password: "secret-pass" },
      overrideReturnWindow: false,
    });
  });
});

describe("Closing a shift", () => {
  const shift = {
    id: "shift-1",
    shiftNumber: "SHF-MAIN-2026-000007",
    status: "OPEN",
    cash: { expectedCash: "1250.00" },
  } as ShiftReport;

  it("shows the difference and requires a note when the drawer doesn't balance", async () => {
    signIn(["cash_shifts:operate"]);
    const calls = stubFetch(() => ({ __status: 200, data: { ...shift, status: "CLOSED" } }));
    const user = userEvent.setup();
    renderWithProviders(
      <CloseShiftDialog shift={shift} open onOpenChange={() => {}} onClosed={() => {}} />,
    );

    await user.type(screen.getByLabelText(/cash counted/i), "1200");
    expect(screen.getByText("Short")).toBeInTheDocument();
    expect(screen.getByText("Br -50.00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /close shift/i }));
    expect(await screen.findByText(/explain why the drawer/i)).toBeInTheDocument();
    expect(calls).toHaveLength(0);

    await user.type(screen.getByLabelText(/note/i), "Gave wrong change once");
    await user.click(screen.getByRole("button", { name: /close shift/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ actualCash: "1200.00", note: "Gave wrong change once" });
  });
});
