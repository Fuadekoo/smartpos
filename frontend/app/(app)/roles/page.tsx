import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { RolesView } from "./roles-view";

export const metadata: Metadata = { title: "Roles" };

export default function RolesPage() {
  return (
    <RequirePermission anyOf={["roles:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <RolesView />
      </Suspense>
    </RequirePermission>
  );
}
