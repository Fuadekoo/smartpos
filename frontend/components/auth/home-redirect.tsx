"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { homePathFor } from "@/lib/navigation";
import { useAuthStore } from "@/stores/auth-store";

/** Sends the user to the first page their role can open. */
export function HomeRedirect() {
  const router = useRouter();
  const permissions = useAuthStore((s) => s.permissions);
  useEffect(() => {
    router.replace(homePathFor(permissions));
  }, [permissions, router]);
  return <FullPageLoader />;
}
