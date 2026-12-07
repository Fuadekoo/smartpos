import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { BranchesView } from "./branches-view";

export const metadata: Metadata = { title: "Branches" };

export default function BranchesPage() {
  return (
    <RequirePermission anyOf={["branches:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <BranchesView />
      </Suspense>
    </RequirePermission>
  );
}
