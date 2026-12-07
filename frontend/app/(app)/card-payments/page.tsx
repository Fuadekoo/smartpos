import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { CardPaymentsView } from "./card-payments-view";

export const metadata: Metadata = { title: "Card payments" };

export default function CardPaymentsPage() {
  return (
    <RequirePermission anyOf={["sales:view", "sales:view_all"]}>
      <Suspense fallback={<FullPageLoader />}>
        <CardPaymentsView />
      </Suspense>
    </RequirePermission>
  );
}
