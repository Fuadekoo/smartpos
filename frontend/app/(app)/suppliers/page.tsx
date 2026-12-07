import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { SuppliersView } from "./suppliers-view";

export const metadata: Metadata = { title: "Suppliers" };

export default function SuppliersPage() {
  return (
    <RequirePermission anyOf={["suppliers:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <SuppliersView />
      </Suspense>
    </RequirePermission>
  );
}
