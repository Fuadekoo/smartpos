import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { SalesView } from "./sales-view";

export const metadata: Metadata = { title: "Sales" };

export default function SalesPage() {
  return (
    <RequirePermission anyOf={["sales:view", "sales:view_all"]}>
      <Suspense fallback={<FullPageLoader />}>
        <SalesView />
      </Suspense>
    </RequirePermission>
  );
}
