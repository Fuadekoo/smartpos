import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { SupplierDetail } from "./supplier-detail";

export const metadata: Metadata = { title: "Supplier" };

/** /suppliers/view/?id=… (a query string, because the site is a static export). */
export default function SupplierPage() {
  return (
    <RequirePermission anyOf={["suppliers:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <SupplierDetail />
      </Suspense>
    </RequirePermission>
  );
}
