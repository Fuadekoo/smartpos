"use client";

import { ShieldX } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useT } from "@/hooks/use-t";
import { hasAnyPermission, useAuthStore } from "@/stores/auth-store";

/** Renders children only if the user has at least one of `anyOf`; otherwise a clear notice. */
export function RequirePermission({ anyOf, children }: { anyOf: string[]; children: ReactNode }) {
  const t = useT();
  const allowed = useAuthStore((s) => hasAnyPermission(s.permissions, anyOf));
  if (allowed) return <>{children}</>;
  return (
    <Empty className="min-h-[60vh]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldX />
        </EmptyMedia>
        <EmptyTitle>{t("common.noAccess")}</EmptyTitle>
        <EmptyDescription>{t("common.noAccessHint")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild variant="outline">
          <Link href="/">{t("common.goHome")}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
