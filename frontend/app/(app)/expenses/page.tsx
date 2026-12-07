import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ExpensesView } from "./expenses-view";

export const metadata: Metadata = { title: "Expenses" };

export default function ExpensesPage() {
  return (
    <RequirePermission anyOf={["expenses:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <ExpensesView />
      </Suspense>
    </RequirePermission>
  );
}
