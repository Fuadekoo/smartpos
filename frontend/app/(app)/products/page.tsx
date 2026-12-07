import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ProductsView } from "./products-view";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage() {
  return (
    <RequirePermission anyOf={["products:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <ProductsView />
      </Suspense>
    </RequirePermission>
  );
}
