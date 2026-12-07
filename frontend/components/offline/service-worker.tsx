"use client";

import { useEffect } from "react";

/**
 * Registers public/sw.js in production builds so the app can be opened and
 * reloaded offline. Not used by `next dev` (it would cache dev bundles).
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    void (async () => {
      try {
        await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        const ready = await navigator.serviceWorker.ready;
        if (cancelled) return;
        // Cache what this page already loaded (scripts, styles, fonts) right away.
        const urls = [
          window.location.href,
          ...performance.getEntriesByType("resource").map((e) => e.name),
        ];
        ready.active?.postMessage({ type: "CACHE_URLS", urls });
      } catch {
        // Offline reloads just won't be available; everything else still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
