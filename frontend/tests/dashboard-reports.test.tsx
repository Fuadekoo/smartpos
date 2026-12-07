import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { DashboardView } from "@/app/(app)/dashboard/dashboard-view";
import { ReportsView } from "@/app/(app)/reports/reports-view";
import { SidebarProvider } from "@/components/ui/sidebar";
import * as data from "./fixtures/reports";
import { mockApi, renderWithProviders, signIn } from "./helpers/render";
import { navigation } from "./setup";

const dashboardRoutes = {
  "/dashboard/summary": data.dashboardSummary,
  "/dashboard/sales-chart": data.salesSeries,
  "/dashboard/payment-methods": data.paymentMethods,
  "/dashboard/best-sellers": data.bestSellers,
  "/dashboard/recent-transactions": data.recentSales,
};

describe("Dashboard", () => {
  it("shows today's figures, stock alerts, best sellers and recent sales", async () => {
    signIn([
      "dashboard:view",
      "reports:view",
      "reports:financial",
      "pos:sell",
      "sales:view_all",
      "inventory:view",
    ]);
    const { calls } = mockApi(dashboardRoutes);
    renderWithProviders(<DashboardView />);

    expect(await screen.findByText("Br 13,243.91")).toBeInTheDocument(); // net revenue today
    expect(screen.getByText("Gross profit today")).toBeInTheDocument();
    expect(screen.getByText("1 out of stock · 3 low")).toBeInTheDocument();
    expect(await screen.findByText("Teff Flour 1kg")).toBeInTheDocument();
    expect(screen.getByText("Mobile money")).toBeInTheDocument();
    expect(screen.getByText("INV-MAIN-2026-000042")).toBeInTheDocument();
    expect(screen.getByText("Walk-in")).toBeInTheDocument();
    expect(screen.getByText("Br 4,500.00")).toBeInTheDocument(); // receivables
    expect(screen.getByRole("link", { name: /open pos/i })).toHaveAttribute("href", "/pos");

    // Scoped to the user's branch.
    expect(calls.some((c) => c.startsWith("/dashboard/summary?branchId=branch-1"))).toBe(true);
  });

  it("hides profit figures from users without financial access", async () => {
    signIn(["dashboard:view"]);
    mockApi({
      ...dashboardRoutes,
      "/dashboard/summary": {
        ...data.dashboardSummary,
        today: { ...data.dashboardSummary.today, grossProfit: null, netProfit: null },
        monthToDate: { ...data.dashboardSummary.monthToDate, grossProfit: null, netProfit: null },
        inventory: { ...data.dashboardSummary.inventory, stockValue: null },
        balances: null,
      },
    });
    renderWithProviders(<DashboardView />);

    expect(await screen.findByText("Returns today")).toBeInTheDocument();
    expect(screen.queryByText("Gross profit today")).not.toBeInTheDocument();
    expect(screen.queryByText("Net profit")).not.toBeInTheDocument();
    expect(screen.queryByText("Customers owe you")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /open pos/i })).not.toBeInTheDocument();
  });

  it("changes the chart period", async () => {
    signIn(["dashboard:view"]);
    const { calls } = mockApi(dashboardRoutes);
    renderWithProviders(<DashboardView />);
    await screen.findByText("Br 13,243.91");

    await userEvent.click(screen.getByRole("radio", { name: "7 days" }));
    await screen.findByText("Net received, last 7 days");
    expect(calls.some((c) => c.includes("/dashboard/sales-chart") && c.includes("days=7"))).toBe(
      true,
    );
  });
});

describe("Reports", () => {
  beforeEach(() => {
    navigation.pathname = "/reports";
    navigation.search = new URLSearchParams("from=2026-11-01&to=2026-11-20");
  });

  const renderReports = () =>
    renderWithProviders(
      <SidebarProvider>
        <ReportsView />
      </SidebarProvider>,
    );

  it("shows the overview for the date range in the URL", async () => {
    signIn(["reports:view", "reports:financial"]);
    const { calls } = mockApi({
      "/reports/sales-summary": data.salesSummary,
      "/reports/sales-by-period": data.salesSeries,
    });
    renderReports();

    expect(await screen.findByText("Br 261,913.04")).toBeInTheDocument();
    expect(screen.getByText("Margin 23.3%")).toBeInTheDocument();
    expect(calls.some((c) => c.includes("from=2026-11-01") && c.includes("to=2026-11-20"))).toBe(
      true,
    );
    // Table view of the chart skips empty days.
    await screen.findByText("Nov 18, 2026");
    const table = screen.getByRole("table", { name: "Sales by period" });
    expect(within(table).getAllByRole("row")).toHaveLength(3); // header + 2 days with sales
  });

  it("shows the profit and loss statement to financial users only", async () => {
    signIn(["reports:view", "reports:financial"]);
    navigation.search = new URLSearchParams("tab=profit-loss&from=2026-11-01&to=2026-11-20");
    mockApi({ "/reports/profit-loss": data.profitLoss });
    renderReports();

    const statement = await screen.findByRole("table", { name: "Profit and loss statement" });
    expect(within(statement).getByText("Rent")).toBeInTheDocument();
    expect(within(statement).getByText("(Br 200,913.04)")).toBeInTheDocument(); // COGS as a deduction
    expect(within(statement).getByText("Br 42,600.00")).toBeInTheDocument();
  });

  it("falls back to the overview when a non-financial user opens the P&L link", async () => {
    signIn(["reports:view"]);
    navigation.search = new URLSearchParams("tab=profit-loss&from=2026-11-01&to=2026-11-20");
    mockApi({
      "/reports/sales-summary": {
        ...data.salesSummary,
        profit: { costOfGoodsSold: null, grossProfit: null, grossMarginPercent: null },
      },
      "/reports/sales-by-period": data.salesSeries,
    });
    renderReports();

    expect(await screen.findByText("Items sold")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Profit & loss" })).not.toBeInTheDocument();
  });

  it("lists products with profit columns", async () => {
    signIn(["reports:view", "reports:financial"]);
    navigation.search = new URLSearchParams("tab=products&from=2026-11-01&to=2026-11-20");
    mockApi({ "/reports/sales-by-product": data.productReport });
    renderReports();

    expect(await screen.findByText("Teff Flour 1kg")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Sales by product" });
    expect(within(table).getByText("Br 2,921.74")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export csv/i })).toBeInTheDocument();
  });
});
