import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ReportsView } from "./reports-view";

export const metadata: Metadata = { title: "Reports" };

export default function ReportsPage() {
  return (
    <RequirePermission anyOf={["reports:view"]}>
      {/* Filters are read from the URL (?tab=&from=&to=), known only in the browser. */}
      <Suspense fallback={<FullPageLoader />}>
        <ReportsView />
      </Suspense>
    </RequirePermission>
  );
}
