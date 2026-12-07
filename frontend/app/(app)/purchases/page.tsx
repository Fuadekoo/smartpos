import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { PurchasesView } from "./purchases-view";

export const metadata: Metadata = { title: "Purchases" };

export default function PurchasesPage() {
  return (
    <RequirePermission anyOf={["purchases:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <PurchasesView />
      </Suspense>
    </RequirePermission>
  );
}
