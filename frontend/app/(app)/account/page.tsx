import type { Metadata } from "next";
import { Suspense } from "react";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { AccountView } from "./account-view";

export const metadata: Metadata = { title: "My account" };

export default function AccountPage() {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <AccountView />
    </Suspense>
  );
}
