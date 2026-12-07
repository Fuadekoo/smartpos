import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { MovementsView } from "./movements-view";

export const metadata: Metadata = { title: "Stock movements" };

export default function StockMovementsPage() {
  return (
    <RequirePermission anyOf={["stock_movements:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <MovementsView />
      </Suspense>
    </RequirePermission>
  );
}
