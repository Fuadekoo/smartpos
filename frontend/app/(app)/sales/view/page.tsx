import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { SaleDetail } from "./sale-detail";

export const metadata: Metadata = { title: "Sale" };

/** /sales/view/?id=… (a query string, because the site is a static export). */
export default function SalePage() {
  return (
    <RequirePermission anyOf={["sales:view", "sales:view_all"]}>
      <Suspense fallback={<FullPageLoader />}>
        <SaleDetail />
      </Suspense>
    </RequirePermission>
  );
}
