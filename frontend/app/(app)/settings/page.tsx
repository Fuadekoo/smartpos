import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { SettingsView } from "./settings-view";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <RequirePermission anyOf={["settings:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <SettingsView />
      </Suspense>
    </RequirePermission>
  );
}
