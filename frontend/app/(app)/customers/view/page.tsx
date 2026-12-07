import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { CustomerDetailView } from "./customer-detail";

export const metadata: Metadata = { title: "Customer" };

/** /customers/view/?id=… (a query string, because the site is a static export). */
export default function CustomerPage() {
  return (
    <RequirePermission anyOf={["customers:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <CustomerDetailView />
      </Suspense>
    </RequirePermission>
  );
}
