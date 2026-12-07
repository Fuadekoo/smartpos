import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { PurchaseDetail } from "./purchase-detail";

export const metadata: Metadata = { title: "Purchase order" };

/** /purchases/view/?id=… (a query string, because the site is a static export). */
export default function PurchasePage() {
  return (
    <RequirePermission anyOf={["purchases:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <PurchaseDetail />
      </Suspense>
    </RequirePermission>
  );
}
