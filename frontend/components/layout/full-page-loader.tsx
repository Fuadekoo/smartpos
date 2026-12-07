"use client";

import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";

export function FullPageLoader({ label }: { label?: string }) {
  const t = useT();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-svh flex-col items-center justify-center gap-3 text-muted-foreground"
    >
      <Spinner aria-hidden="true" className="size-6 text-primary" />
      <span className="text-sm">{label ?? t("common.loading")}</span>
    </div>
  );
}
