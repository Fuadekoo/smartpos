import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PosView } from "@/app/(app)/pos/pos-view";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { ShiftReport } from "@/lib/api/pos";
import { syncOfflineSales } from "@/lib/offline/sync";
import type { OfflinePack } from "@/lib/offline/types";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";
import { usePosStore } from "@/stores/pos-store";
import { renderWithProviders, signIn } from "./helpers/render";

const pack: OfflinePack = {
  generatedAt: new Date().toISOString(),
  branch: { id: "branch-1", code: "MAIN", name: "Main Branch" },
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
  products: [
    {
      id: "p-milk",
      name: "Fresh Milk 1L",
      sku: "MILK-1L",
      barcode: "6291041500213",
      sellingPrice: "1.59",
      wholesalePrice: null,
      wholesaleMinQty: null,
      imageUrl: null,
      isActive: true,
      unit: { id: "u1", name: "Piece", abbreviation: "pcs", allowDecimal: false },
      category: { id: "c1", name: "Dairy" },
      taxCategory: null,
      packagings: [],
      stock: "40",
    },
  ],
  priceRules: [],
  customers: [],
};

const shift = {
  id: "shift-1",
  shiftNumber: "SH-0001",
  status: "OPEN",
  register: { id: "r1", code: "T1", name: "Till 1" },
  branch: { id: "branch-1", code: "MAIN" },
  cashier: { id: "user-1", name: "Abebe Kebede" },
  openedAt: new Date().toISOString(),
} as unknown as ShiftReport;

const renderPos = () =>
  renderWithProviders(
    <SidebarProvider>
      <PosView />
    </SidebarProvider>,
  );

describe("Point of sale offline", () => {
  beforeEach(() => {
    usePosStore.setState({ carts: {} });
  });

  it("sells for cash with no server, keeps the sale on the device, then syncs it", async () => {
    signIn(["pos:sell"]);
    useOfflineStore.setState({ packs: { "branch-1": pack }, shifts: { "user-1": shift } });
    useConnectivityStore.setState({ online: false });
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit = {}) => {
        calls.push(`${init.method ?? "GET"} ${new URL(input, "http://localhost").pathname}`);
        throw new TypeError("Failed to fetch");
      }),
    );
    const user = userEvent.setup();
    renderPos();

    expect(screen.getByText(/offline mode/i)).toBeInTheDocument();

    // Scanning and pricing work from the saved catalog.
    const search = screen.getByRole("combobox", { name: /scan barcode/i });
    await user.type(search, "6291041500213{Enter}");
    await user.type(search, "6291041500213{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantity of Fresh Milk 1L")).toHaveValue("2"),
    );
    const pay = await screen.findByRole("button", { name: /pay \$ 3\.18/i });
    await waitFor(() => expect(pay).toBeEnabled());

    // Customer credit needs the server; a card is taken on the shop's terminal
    // (manual fallback, approval code entered now or later).
    await user.click(pay);
    const dialog = await screen.findByRole("dialog", { name: /take payment/i });
    expect(within(dialog).getByRole("button", { name: /^card$/i })).toBeInTheDocument();
    expect(within(dialog).getByText(/card terminal/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/saved on this device/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "$ 10.00" }));
    await user.click(within(dialog).getByRole("button", { name: /save offline sale/i }));

    // An offline receipt with a temporary number and the change to give back.
    const receipt = await screen.findByRole("dialog", { name: /sale saved offline/i });
    expect(within(receipt).getByText(/^OFF-MAIN-\d{4}-0001$/)).toBeInTheDocument();
    expect(within(receipt).getAllByText("$ 6.82").length).toBeGreaterThan(0);

    const [sale] = useOfflineStore.getState().sales;
    expect(sale).toMatchObject({
      status: "pending",
      total: "3.18",
      request: {
        branchId: "branch-1",
        items: [{ productId: "p-milk", quantity: "2" }],
        payments: [{ method: "CASH", amount: "10.00" }],
      },
    });
    expect(calls).not.toContain("POST /pos/checkout");

    // Connection back: the sale is sent once, with its idempotency key.
    const sent: Array<{ key: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit = {}) => {
        // The screen also refreshes its own data once online; only checkouts matter here.
        if (!new URL(input, "http://localhost").pathname.endsWith("/pos/checkout")) {
          return new Response(JSON.stringify({ success: true, data: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        sent.push({
          key: (init.headers as Record<string, string>)["Idempotency-Key"],
          body: JSON.parse(String(init.body)),
        });
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: "sale-9", receiptNumber: "RCP-MAIN-2026-000009" },
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }),
    );
    useConnectivityStore.setState({ online: true });
    await syncOfflineSales();
    expect(sent).toHaveLength(1);
    expect(sent[0].key).toBe(sale.id);
    expect(useOfflineStore.getState().sales[0]).toMatchObject({
      status: "synced",
      receiptNumber: "RCP-MAIN-2026-000009",
    });
  });

  it("won't sell offline without an open shift known on this device", async () => {
    signIn(["pos:sell"]);
    useOfflineStore.setState({ packs: { "branch-1": pack }, shifts: { "user-1": null } });
    useConnectivityStore.setState({ online: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const user = userEvent.setup();
    renderPos();

    await user.type(
      screen.getByRole("combobox", { name: /scan barcode/i }),
      "6291041500213{Enter}",
    );
    const pay = await screen.findByRole("button", { name: /pay \$ 1\.59/i });
    await waitFor(() => expect(pay).toBeEnabled());
    await user.click(pay);
    const dialog = await screen.findByRole("dialog", { name: /take payment/i });
    await user.click(within(dialog).getByRole("button", { name: /save offline sale/i }));
    expect(await within(dialog).findByText(/no open cash shift is known/i)).toBeInTheDocument();
    expect(useOfflineStore.getState().sales).toHaveLength(0);
  });
});
