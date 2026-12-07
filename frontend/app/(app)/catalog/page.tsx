import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { CatalogView } from "./catalog-view";

export const metadata: Metadata = { title: "Catalog setup" };

export default function CatalogPage() {
  return (
    <RequirePermission anyOf={["catalog:manage", "products:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <CatalogView />
      </Suspense>
    </RequirePermission>
  );
}
