"use client";

import { useQuery } from "@tanstack/react-query";
import { rolesApi, usersApi } from "@/lib/api/admin";
import { useAuthStore } from "@/stores/auth-store";

/** Roles for pickers and filters (needs roles:view). */
export function useRoleOptions() {
  const canView = useAuthStore((s) => s.permissions.has("roles:view"));
  const query = useQuery({
    queryKey: ["roles", "options"],
    queryFn: async () => (await rolesApi.list({ sortBy: "name", sortOrder: "asc" })).items,
    enabled: canView,
    staleTime: 60_000,
  });
  return { roles: query.data ?? [], loading: canView && query.isPending, canView };
}

/** Active users for pickers and filters (needs users:view). */
export function useUserOptions(enabled = true) {
  const canView = useAuthStore((s) => s.permissions.has("users:view"));
  const query = useQuery({
    queryKey: ["users", "options"],
    queryFn: async () =>
      (await usersApi.list({ limit: 100, sortBy: "firstName", sortOrder: "asc" })).items,
    enabled: canView && enabled,
    staleTime: 60_000,
  });
  return { users: query.data ?? [], loading: canView && query.isPending, canView };
}

/** Empty strings become null (cleared optional fields). */
export function blankToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Keeps only the fields react-hook-form marked dirty. */
export function pickDirty<T extends object>(
  values: T,
  dirty: Partial<Record<keyof T, unknown>>,
): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(values) as Array<keyof T>) {
    if (dirty[key]) out[key] = values[key];
  }
  return out;
}
