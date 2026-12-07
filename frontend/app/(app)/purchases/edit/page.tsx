import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { PurchaseEditor } from "./purchase-editor";

export const metadata: Metadata = { title: "Purchase order" };

/** /purchases/edit/ (new draft) and /purchases/edit/?id=… (edit a draft). */
export default function PurchaseEditPage() {
  return (
    <RequirePermission anyOf={["purchases:create"]}>
      <Suspense fallback={<FullPageLoader />}>
        <PurchaseEditor />
      </Suspense>
    </RequirePermission>
  );
}
