import type { Metadata } from "next";
import { RequirePermission } from "@/components/auth/require-permission";
import { DashboardView } from "./dashboard-view";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <RequirePermission anyOf={["dashboard:view"]}>
      <DashboardView />
    </RequirePermission>
  );
}
