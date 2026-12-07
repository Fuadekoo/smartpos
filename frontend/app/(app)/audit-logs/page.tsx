import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { AuditLogsView } from "./audit-logs-view";

export const metadata: Metadata = { title: "Audit log" };

export default function AuditLogsPage() {
  return (
    <RequirePermission anyOf={["audit_logs:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <AuditLogsView />
      </Suspense>
    </RequirePermission>
  );
}
