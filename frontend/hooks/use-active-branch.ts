"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { api } from "@/lib/api/client";
import type { BranchRef } from "@/lib/api/types";
import { useAuthStore } from "@/stores/auth-store";
import { resolveActiveBranch, useBranchStore } from "@/stores/branch-store";

/**
 * Branches the user can work in and the one currently selected.
 * Users with access to every branch see all active branches and can choose
 * "All branches" (reporting views). Everyone else sees their assigned branches.
 */
export function useActiveBranch() {
  const user = useAuthStore((s) => s.user);
  const canListBranches = useAuthStore((s) => s.permissions.has("branches:view"));
  const allAccess = Boolean(user?.hasAllBranchAccess);

  const { data: allBranches } = useQuery({
    queryKey: ["branches", "options"],
    queryFn: async () =>
      (await api.list<BranchRef>("/branches", { isActive: true, limit: 100, sortBy: "name" }))
        .items,
    enabled: allAccess && canListBranches,
    staleTime: 5 * 60_000,
  });

  const branches = useMemo<BranchRef[]>(
    () => (allAccess && allBranches ? allBranches : (user?.branches ?? [])),
    [allAccess, allBranches, user?.branches],
  );

  const stored = useBranchStore((s) => (user ? s.byUser[user.id] : undefined));
  const setStored = useBranchStore((s) => s.setBranch);

  const branchId = resolveActiveBranch(stored, branches, user?.defaultBranchId ?? null, allAccess);
  const branch = branches.find((b) => b.id === branchId) ?? null;

  const setBranch = useCallback(
    (id: string | null) => {
      if (user) setStored(user.id, id);
    },
    [setStored, user],
  );

  return { branchId, branch, branches, allowAll: allAccess, setBranch };
}
