import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { CashShiftsView } from "./cash-shifts-view";

export const metadata: Metadata = { title: "Cash shifts" };

export default function CashShiftsPage() {
  return (
    <RequirePermission anyOf={["cash_shifts:operate", "cash_shifts:manage"]}>
      <Suspense fallback={<FullPageLoader />}>
        <CashShiftsView />
      </Suspense>
    </RequirePermission>
  );
}
