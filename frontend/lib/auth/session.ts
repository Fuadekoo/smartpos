import {
  api,
  lastRefreshFailedOffline,
  refreshAccessToken,
  takeRefreshedProfile,
} from "@/lib/api/client";
import { cachedProfile, forgetCachedProfile, rememberProfile } from "@/lib/offline/profile-cache";
import { clearOfflineCaches } from "@/stores/offline-store";
import type { LoginResponse, Profile } from "@/lib/api/types";
import { queryClient } from "@/lib/query-client";
import { useAuthStore } from "@/stores/auth-store";

export async function login(identifier: string, password: string): Promise<Profile> {
  const res = await api.post<LoginResponse>(
    "/auth/login",
    { identifier, password },
    { skipAuthRetry: true },
  );
  queryClient.clear();
  useAuthStore.getState().setSession(res.accessToken, res.user);
  rememberProfile(res.user);
  return res.user;
}

let bootstrapPromise: Promise<void> | null = null;

/**
 * Restores the session on page load: the access token lives in memory only,
 * so exchange the httpOnly refresh cookie for a new one and load the profile.
 */
export function bootstrapSession(): Promise<void> {
  bootstrapPromise ??= (async () => {
    const store = useAuthStore.getState();
    if (store.status === "authenticated") return;
    const token = await refreshAccessToken();
    if (!token) {
      // Server unreachable (not a rejected session): keep selling offline as the
      // last user signed in on this device. The API still requires a real token,
      // which is fetched as soon as the connection returns.
      const offlineUser = lastRefreshFailedOffline() ? cachedProfile() : null;
      if (offlineUser) useAuthStore.getState().setOfflineSession(offlineUser);
      else useAuthStore.getState().clearSession();
      return;
    }
    try {
      const user = takeRefreshedProfile() ?? (await api.get<Profile>("/auth/me"));
      useAuthStore.getState().setSession(token, user);
      rememberProfile(user);
    } catch {
      useAuthStore.getState().clearSession();
    }
  })().finally(() => {
    bootstrapPromise = null;
  });
  return bootstrapPromise;
}

/** Reloads the profile (after role, branch or password changes). */
export async function reloadProfile(): Promise<Profile> {
  const user = await api.get<Profile>("/auth/me");
  useAuthStore.getState().setUser(user);
  rememberProfile(user);
  return user;
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const res = await api.post<LoginResponse>("/auth/change-password", {
    currentPassword,
    newPassword,
  });
  useAuthStore.getState().setSession(res.accessToken, res.user);
  rememberProfile(res.user);
  return res.user;
}

export async function logout(everywhere = false): Promise<void> {
  try {
    await api.post(everywhere ? "/auth/logout-all" : "/auth/logout", {}, { skipAuthRetry: true });
  } catch {
    // Signing out locally still matters if the server call fails.
  } finally {
    queryClient.clear();
    forgetCachedProfile();
    clearOfflineCaches();
    useAuthStore.getState().clearSession("logout");
  }
}

/** A seeded demo user offered for one-click sign-in (empty list unless the API enables it). */
export interface DemoAccount {
  username: string;
  email: string;
  name: string;
  role: string;
  roleName: string;
  password: string;
}

export function fetchDemoAccounts(): Promise<DemoAccount[]> {
  return api.get<DemoAccount[]>("/auth/demo-accounts", undefined, { skipAuthRetry: true });
}
