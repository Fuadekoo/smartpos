import type { Profile } from "@/lib/api/types";

/**
 * The last signed-in user's profile (name, branches, permissions), so a till
 * reloaded while the server is unreachable can keep selling. It is not a
 * credential: no token is stored, and every API call still needs a real
 * session, restored from the refresh cookie when the connection returns.
 * Forgotten on sign-out and when a session expires.
 */
const KEY = "supermarket.offline.profile";

export function rememberProfile(user: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(user));
  } catch {
    /* storage unavailable */
  }
}

export function cachedProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

export function forgetCachedProfile() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
