"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/use-t";

/**
 * Placeholder in the shape of the app (sidebar, header, cards) shown while the
 * session is restored on a page load, so the screen doesn't flash blank.
 */
export function AppShellSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className="flex min-h-svh bg-sidebar">
      <span className="sr-only">{t("common.loading")}</span>
      <aside aria-hidden="true" className="hidden w-64 shrink-0 flex-col gap-6 p-4 md:flex">
        <div className="flex items-center gap-2">
          <Skeleton className="size-8 rounded-lg bg-sidebar-accent" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-28 bg-sidebar-accent" />
            <Skeleton className="h-3 w-16 bg-sidebar-accent" />
          </div>
        </div>
        {[4, 4, 5].map((rows, group) => (
          <div key={group} className="space-y-2.5">
            <Skeleton className="h-3 w-20 bg-sidebar-accent" />
            {Array.from({ length: rows }, (_, i) => (
              <Skeleton key={i} className="h-7 w-full bg-sidebar-accent" />
            ))}
          </div>
        ))}
      </aside>
      <div
        aria-hidden="true"
        className="flex flex-1 flex-col bg-background md:m-2 md:ml-0 md:rounded-xl md:shadow-sm"
      >
        <div className="flex h-16 items-center gap-3 border-b px-4">
          <Skeleton className="size-7" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="space-y-6 p-4 md:p-6">
          <div className="space-y-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </div>
    </div>
  );
}
