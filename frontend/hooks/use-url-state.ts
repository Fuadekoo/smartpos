"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

/**
 * List filters and pagination kept in the URL, so a filtered list can be
 * bookmarked, shared and restored with the back button.
 * Pages using this must render inside <Suspense> (static export).
 */
export function useUrlState() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  const get = useCallback((key: string) => search.get(key) ?? undefined, [search]);

  const set = useCallback(
    (changes: Record<string, string | number | null | undefined>, { resetPage = true } = {}) => {
      const next = new URLSearchParams(search.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === undefined || value === "") next.delete(key);
        else next.set(key, String(value));
      }
      if (resetPage && !("page" in changes)) next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, search],
  );

  const page = Math.max(1, Number(search.get("page")) || 1);

  return {
    get,
    set,
    page,
    setPage: (p: number) => set({ page: p > 1 ? p : null }, { resetPage: false }),
  };
}
