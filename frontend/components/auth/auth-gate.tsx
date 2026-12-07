"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { useT } from "@/hooks/use-t";
import { bootstrapSession } from "@/lib/auth/session";
import { useAuthStore } from "@/stores/auth-store";

/**
 * Client-side guard for signed-in areas. Restores the session from the refresh
 * cookie, sends signed-out visitors to /login (remembering where they were) and
 * users with a temporary password to /change-password.
 *
 * This is a UX guard only: the API enforces authentication and permissions.
 */
export function AuthGate({
  children,
  allowPasswordChange = false,
  fallback,
}: {
  children: ReactNode;
  /** Shown while the session is being restored (defaults to a centred spinner). */
  fallback?: ReactNode;
  /** Render even when the user must change their password (the change page itself). */
  allowPasswordChange?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const status = useAuthStore((s) => s.status);
  const mustChange = useAuthStore((s) => s.user?.mustChangePassword ?? false);

  useEffect(() => {
    if (status === "unknown") void bootstrapSession();
  }, [status]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    } else if (status === "authenticated" && mustChange && !allowPasswordChange) {
      router.replace("/change-password");
    }
  }, [status, mustChange, allowPasswordChange, pathname, router]);

  if (status === "unknown" && fallback) return <>{fallback}</>;
  if (status !== "authenticated" || (mustChange && !allowPasswordChange)) {
    return (
      <FullPageLoader
        label={status === "unauthenticated" ? t("common.redirecting") : t("common.loading")}
      />
    );
  }
  return <>{children}</>;
}
