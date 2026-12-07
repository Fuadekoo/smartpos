import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { RoleEditor } from "./role-editor";

export const metadata: Metadata = { title: "Role" };

export default function RoleEditPage() {
  return (
    <RequirePermission anyOf={["roles:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <RoleEditor />
      </Suspense>
    </RequirePermission>
  );
}
