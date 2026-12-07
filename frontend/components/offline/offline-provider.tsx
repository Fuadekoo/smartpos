"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { refreshAccessToken } from "@/lib/api/client";
import { reloadProfile } from "@/lib/auth/session";
import { forgetCachedProfile } from "@/lib/offline/profile-cache";
import {
  recoverInterruptedSyncs,
  refreshOfflinePack,
  serverReachable,
  syncOfflineSales,
} from "@/lib/offline/sync";
import { useAuthStore } from "@/stores/auth-store";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";

/** How often to check whether the server is back while offline, and still there while online. */
const CHECK_OFFLINE_MS = 10_000;
const CHECK_ONLINE_MS = 60_000;
/** How often to refresh the offline catalog while online. */
const PACK_REFRESH_MS = 5 * 60_000;

/**
 * Keeps the till ready to work offline and catches up when the connection
 * returns: watches connectivity, keeps the offline catalog fresh, and syncs
 * sales rung up offline as soon as the server can be reached.
 */
export function OfflineProvider() {
  const online = useConnectivityStore((s) => s.online);
  const status = useAuthStore((s) => s.status);
  const canSell = useAuthStore((s) => s.permissions.has("pos:sell"));
  const { branchId } = useActiveBranch();

  // Sales a closed tab left half-sent go back in the queue.
  useEffect(() => recoverInterruptedSyncs(), []);

  // Browser network events, plus a health check so "Wi-Fi without internet"
  // and "server down" count as offline too.
  useEffect(() => {
    const { markOnline, markOffline } = useConnectivityStore.getState();
    const check = async () => ((await serverReachable()) ? markOnline() : markOffline());
    const onOffline = () => markOffline();
    const onOnline = () => void check();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    void check();
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(
      () => {
        const { markOnline, markOffline } = useConnectivityStore.getState();
        void serverReachable().then((ok) => (ok ? markOnline() : markOffline()));
      },
      online ? CHECK_ONLINE_MS : CHECK_OFFLINE_MS,
    );
    return () => clearInterval(timer);
  }, [online]);

  // Back online: restore a real session (if the page was reloaded offline),
  // send the waiting sales, then refresh the catalog.
  useEffect(() => {
    if (!online || status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      if (!useAuthStore.getState().accessToken) {
        if (await refreshAccessToken()) {
          await reloadProfile().catch(() => undefined);
        } else if (useConnectivityStore.getState().online) {
          useAuthStore.getState().clearSession("expired");
          return;
        }
      }
      if (cancelled) return;
      const result = await syncOfflineSales();
      if (result.synced > 0) {
        toast.success(
          result.synced === 1
            ? "1 offline sale synced to the server"
            : `${result.synced} offline sales synced to the server`,
        );
      }
      if (result.failed > 0) {
        toast.error(
          `${result.failed} offline ${result.failed === 1 ? "sale needs" : "sales need"} attention`,
          { description: "Open the sync status in the header to see why." },
        );
      }
      if (!cancelled && canSell && branchId) await refreshOfflinePack(branchId);
    })();
    return () => {
      cancelled = true;
    };
  }, [online, status, canSell, branchId]);

  // Keep the catalog fresh while online.
  useEffect(() => {
    if (!online || status !== "authenticated" || !canSell || !branchId) return;
    const timer = setInterval(() => void refreshOfflinePack(branchId), PACK_REFRESH_MS);
    return () => clearInterval(timer);
  }, [online, status, canSell, branchId]);

  // Load the stored catalog right away so the till works offline after a reload.
  useEffect(() => {
    if (branchId) useOfflineStore.getState().loadPack(branchId);
  }, [branchId]);

  // A session that ended (expired, revoked) must not come back offline.
  useEffect(() => {
    return useAuthStore.subscribe((s, prev) => {
      if (prev.status === "authenticated" && s.status === "unauthenticated") forgetCachedProfile();
    });
  }, []);

  return null;
}
