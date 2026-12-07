import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { CustomersView } from "./customers-view";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersPage() {
  return (
    <RequirePermission anyOf={["customers:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <CustomersView />
      </Suspense>
    </RequirePermission>
  );
}
