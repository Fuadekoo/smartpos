import { create } from "zustand";

/**
 * Whether the API server can be reached. `navigator.onLine` alone is not
 * enough: a till on Wi-Fi without internet, or with the server down, reports
 * "online". Any request that fails to reach the server marks us offline; the
 * OfflineProvider's health check (and any successful request) brings us back.
 */
interface ConnectivityState {
  online: boolean;
  /** When the server was last unreachable (ISO), for the status badge. */
  offlineSince: string | null;
  markOnline: () => void;
  markOffline: () => void;
}

export const useConnectivityStore = create<ConnectivityState>()((set, get) => ({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  offlineSince: null,
  markOnline: () => {
    if (!get().online) set({ online: true, offlineSince: null });
  },
  markOffline: () => {
    if (get().online) set({ online: false, offlineSince: new Date().toISOString() });
  },
}));

/** Hook: true while the server can't be reached. */
export function useIsOffline(): boolean {
  return useConnectivityStore((s) => !s.online);
}
