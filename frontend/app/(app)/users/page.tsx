import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { UsersView } from "./users-view";

export const metadata: Metadata = { title: "Users" };

export default function UsersPage() {
  return (
    <RequirePermission anyOf={["users:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <UsersView />
      </Suspense>
    </RequirePermission>
  );
}
