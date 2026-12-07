import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { InventoryView } from "./inventory-view";

export const metadata: Metadata = { title: "Inventory" };

export default function InventoryPage() {
  return (
    <RequirePermission anyOf={["inventory:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <InventoryView />
      </Suspense>
    </RequirePermission>
  );
}
