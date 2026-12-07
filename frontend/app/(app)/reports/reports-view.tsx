"use client";

import { Building2 } from "lucide-react";
import { DateRangePicker } from "@/components/data/date-range-picker";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { BUSINESS_TIMEZONE } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import { OverviewTab } from "./overview-tab";
import { ProfitLossTab } from "./profit-loss-tab";
import { REPORT_TABS, type ReportTab, useReportParams } from "./report-params";
import {
  BranchesTab,
  CashiersTab,
  CategoriesTab,
  ExpensesTab,
  PaymentsTab,
  ProductsTab,
  PurchasesTab,
} from "./table-tabs";

export function ReportsView() {
  const { tab, range, params, setTab, setRange } = useReportParams();
  const financial = useAuthStore((s) => s.permissions.has("reports:financial"));
  const { branch, branchId, allowAll } = useActiveBranch();
  const tabs = REPORT_TABS.filter((t) => !("financial" in t) || financial);
  const active = tabs.some((t) => t.value === tab) ? tab : "overview";
  const scope = branch?.name ?? (branchId === null && allowAll ? "All branches" : "Your branch");

  return (
    <>
      <PageHeader
        title="Reports"
        description={`Sales, payments, expenses and profit. Dates follow business time (${BUSINESS_TIMEZONE}).`}
        actions={
          <>
            <Badge variant="outline" className="h-8 gap-1.5 px-3 font-normal">
              <Building2 className="size-3.5" aria-hidden="true" />
              {scope}
            </Badge>
            <DateRangePicker value={range} onChange={setRange} className="w-full sm:w-64" />
          </>
        }
      />

      <Tabs value={active} onValueChange={(v) => setTab(v as ReportTab)} className="gap-4">
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList className="w-max">
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="overview">
          <OverviewTab params={params} />
        </TabsContent>
        <TabsContent value="products">
          <ProductsTab params={params} />
        </TabsContent>
        <TabsContent value="categories">
          <CategoriesTab params={params} />
        </TabsContent>
        <TabsContent value="cashiers">
          <CashiersTab params={params} />
        </TabsContent>
        <TabsContent value="branches">
          <BranchesTab params={params} />
        </TabsContent>
        <TabsContent value="payments">
          <PaymentsTab params={params} />
        </TabsContent>
        <TabsContent value="expenses">
          <ExpensesTab params={params} />
        </TabsContent>
        <TabsContent value="purchases">
          <PurchasesTab params={params} />
        </TabsContent>
        {financial && (
          <TabsContent value="profit-loss">
            <ProfitLossTab params={params} />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
