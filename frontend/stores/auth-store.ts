import { create } from "zustand";
import type { Profile } from "@/lib/api/types";

export type AuthStatus = "unknown" | "authenticated" | "unauthenticated";
export type SignOutReason = "logout" | "expired" | null;

interface AuthState {
  /** Short-lived access token. Kept in memory only, never in storage. */
  accessToken: string | null;
  user: Profile | null;
  permissions: ReadonlySet<string>;
  status: AuthStatus;
  /** Why the last session ended, so the login page can explain it. */
  signOutReason: SignOutReason;

  setSession: (accessToken: string, user: Profile) => void;
  /** Signed in from this device's last profile while the server is unreachable (no token yet). */
  setOfflineSession: (user: Profile) => void;
  setAccessToken: (accessToken: string) => void;
  setUser: (user: Profile) => void;
  clearSession: (reason?: SignOutReason) => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  accessToken: null,
  user: null,
  permissions: new Set(),
  status: "unknown",
  signOutReason: null,

  setSession: (accessToken, user) =>
    set({
      accessToken,
      user,
      permissions: new Set(user.permissions),
      status: "authenticated",
      signOutReason: null,
    }),
  setOfflineSession: (user) =>
    set({
      accessToken: null,
      user,
      permissions: new Set(user.permissions),
      status: "authenticated",
      signOutReason: null,
    }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setUser: (user) => set({ user, permissions: new Set(user.permissions) }),
  clearSession: (reason = null) =>
    set({
      accessToken: null,
      user: null,
      permissions: new Set(),
      status: "unauthenticated",
      signOutReason: reason,
    }),
}));

/** True when the user has every listed permission. */
export function hasPermissions(permissions: ReadonlySet<string>, required?: string | string[]) {
  if (!required) return true;
  const list = Array.isArray(required) ? required : [required];
  return list.every((p) => permissions.has(p));
}

/** True when the user has at least one of the listed permissions. */
export function hasAnyPermission(permissions: ReadonlySet<string>, anyOf: string[]) {
  return anyOf.length === 0 || anyOf.some((p) => permissions.has(p));
}

/** Hook: does the signed-in user have the given permission(s)? */
export function usePermission(required?: string | string[]): boolean {
  return useAuthStore((s) => hasPermissions(s.permissions, required));
}
