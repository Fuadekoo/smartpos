import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { TransferDetail } from "./transfer-detail";

export const metadata: Metadata = { title: "Transfer" };

/** /transfers/view/?id=… (a query string, because the site is a static export). */
export default function TransferPage() {
  return (
    <RequirePermission anyOf={["inventory:transfer", "inventory:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <TransferDetail />
      </Suspense>
    </RequirePermission>
  );
}
