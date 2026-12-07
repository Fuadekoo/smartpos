import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { TransfersView } from "./transfers-view";

export const metadata: Metadata = { title: "Transfers" };

export default function TransfersPage() {
  return (
    <RequirePermission anyOf={["inventory:transfer"]}>
      <Suspense fallback={<FullPageLoader />}>
        <TransfersView />
      </Suspense>
    </RequirePermission>
  );
}
