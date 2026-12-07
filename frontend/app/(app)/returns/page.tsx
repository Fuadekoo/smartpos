import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ReturnsView } from "./returns-view";

export const metadata: Metadata = { title: "Returns" };

export default function ReturnsPage() {
  return (
    <RequirePermission anyOf={["sales:return", "sales:view_all"]}>
      <Suspense fallback={<FullPageLoader />}>
        <ReturnsView />
      </Suspense>
    </RequirePermission>
  );
}
