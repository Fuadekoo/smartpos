import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ProductStockDetail } from "./product-stock-detail";

export const metadata: Metadata = { title: "Product stock" };

/** /inventory/view/?id=<productId> (a query string, because the site is a static export). */
export default function ProductStockPage() {
  return (
    <RequirePermission anyOf={["inventory:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <ProductStockDetail />
      </Suspense>
    </RequirePermission>
  );
}
