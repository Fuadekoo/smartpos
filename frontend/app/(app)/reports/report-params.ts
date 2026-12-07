"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { useActiveBranch } from "@/hooks/use-active-branch";
import type { RangeParams } from "@/lib/api/reports";
import { businessToday, type DateRange, presetRange } from "@/lib/dates";

export const REPORT_TABS = [
  { value: "overview", label: "Overview" },
  { value: "products", label: "Products" },
  { value: "categories", label: "Categories" },
  { value: "cashiers", label: "Cashiers" },
  { value: "branches", label: "Branches" },
  { value: "payments", label: "Payments" },
  { value: "expenses", label: "Expenses" },
  { value: "purchases", label: "Purchases" },
  { value: "profit-loss", label: "Profit & loss", financial: true },
] as const;

export type ReportTab = (typeof REPORT_TABS)[number]["value"];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Report filters live in the URL (?tab=&from=&to=) so a report can be
 * bookmarked, shared or refreshed. The branch comes from the sidebar switcher.
 */
export function useReportParams() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { branchId } = useActiveBranch();

  const tab = (REPORT_TABS.find((t) => t.value === search.get("tab"))?.value ??
    "overview") as ReportTab;

  const range = useMemo<DateRange>(() => {
    const from = search.get("from");
    const to = search.get("to");
    if (from && to && DATE.test(from) && DATE.test(to) && from <= to) return { from, to };
    return presetRange("thisMonth", businessToday());
  }, [search]);

  const params: RangeParams = { ...range, branchId };

  const update = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(search.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [pathname, router, search],
  );

  return {
    tab,
    range,
    params,
    setTab: (value: ReportTab) => update({ tab: value === "overview" ? null : value }),
    setRange: (r: DateRange) => update({ from: r.from, to: r.to }),
  };
}
