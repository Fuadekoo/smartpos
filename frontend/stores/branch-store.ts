import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { BranchRef } from "@/lib/api/types";

/**
 * The branch the user is working in. `null` means "all branches I can access"
 * (only offered to users with access to every branch, for reporting).
 * Remembered per user, so a shared till keeps each cashier's choice.
 */
interface BranchState {
  byUser: Record<string, string | null>;
  setBranch: (userId: string, branchId: string | null) => void;
}

export const useBranchStore = create<BranchState>()(
  persist(
    (set) => ({
      byUser: {},
      setBranch: (userId, branchId) =>
        set((s) => ({ byUser: { ...s.byUser, [userId]: branchId } })),
    }),
    {
      name: "supermarket.branch",
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

/**
 * Resolves the active branch: the stored choice if the user still has access
 * to it, otherwise their default branch, otherwise their first branch.
 */
export function resolveActiveBranch(
  stored: string | null | undefined,
  branches: BranchRef[],
  defaultBranchId: string | null,
  allowAll: boolean,
): string | null {
  const ids = new Set(branches.map((b) => b.id));
  if (stored === null && allowAll) return null;
  if (stored && ids.has(stored)) return stored;
  if (defaultBranchId && ids.has(defaultBranchId)) return defaultBranchId;
  return branches[0]?.id ?? null;
}
