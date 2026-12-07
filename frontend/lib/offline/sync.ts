/**
 * Sends sales rung up offline to the server, oldest first, once it can be
 * reached again. Each sale carries its own Idempotency-Key (its id), so a sale
 * sent twice — the response was lost, two tabs synced at once — is recorded once.
 *
 * Outcomes per sale:
 *  - recorded (201, or the earlier result replayed)  → "synced", with the real receipt number;
 *  - server unreachable / 5xx                         → stays "pending", retried later;
 *  - session expired                                  → stays "pending" until the cashier signs in;
 *  - rejected (out of stock, shift closed, …)         → "failed": shown for a person to fix and retry.
 */
import { ApiError, buildUrl, errorMessage, refreshAccessToken } from "@/lib/api/client";
import { posApi } from "@/lib/api/pos";
import { queryClient } from "@/lib/query-client";
import { useAuthStore } from "@/stores/auth-store";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";

export interface SyncResult {
  synced: number;
  failed: number;
  /** Still waiting (offline, server error, or signed out). */
  waiting: number;
  needsSignIn: boolean;
}

let running: Promise<SyncResult> | null = null;

/** Syncs the signed-in cashier's offline sales. Concurrent calls share one run. */
export function syncOfflineSales(): Promise<SyncResult> {
  running ??= run().finally(() => {
    running = null;
  });
  return running;
}

async function run(): Promise<SyncResult> {
  const result: SyncResult = { synced: 0, failed: 0, waiting: 0, needsSignIn: false };
  const userId = useAuthStore.getState().user?.id;
  const store = useOfflineStore.getState;
  if (!userId) return result;

  const queue = () =>
    store()
      .sales.filter((s) => s.userId === userId && s.status === "pending")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (queue().length === 0) return result;

  // Offline session (page reloaded offline): get a real token first.
  if (!useAuthStore.getState().accessToken && !(await refreshAccessToken())) {
    result.waiting = queue().length;
    result.needsSignIn = useConnectivityStore.getState().online;
    return result;
  }

  for (const sale of queue()) {
    store().updateSale(sale.id, {
      status: "syncing",
      attempts: sale.attempts + 1,
      lastAttemptAt: new Date().toISOString(),
    });
    try {
      const recorded = await posApi.checkout(sale.request, sale.id);
      store().updateSale(sale.id, {
        status: "synced",
        saleId: recorded.id,
        receiptNumber: recorded.receiptNumber,
        syncedAt: new Date().toISOString(),
        error: null,
        errorCode: null,
      });
      result.synced += 1;
    } catch (error) {
      const transient =
        !(error instanceof ApiError) ||
        error.status === 0 ||
        error.status >= 500 ||
        error.status === 401;
      store().updateSale(sale.id, {
        status: transient ? "pending" : "failed",
        error: errorMessage(error),
        errorCode: error instanceof ApiError ? error.code : null,
      });
      if (transient) {
        // Stop here: the rest would fail the same way, and order is kept.
        result.needsSignIn = error instanceof ApiError && error.status === 401;
        break;
      }
      result.failed += 1;
    }
  }
  result.waiting = queue().length;

  if (result.synced > 0) {
    for (const key of [["dashboard"], ["cash-shifts"], ["sales"], ["pos", "quote"]]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  }
  return result;
}

/** Puts a sale the server rejected back in the queue (after the problem was fixed). */
export function retryOfflineSale(id: string) {
  useOfflineStore.getState().updateSale(id, { status: "pending", error: null, errorCode: null });
  return syncOfflineSales();
}

/** A sale left "syncing" by a closed tab: safe to send again (idempotent). */
export function recoverInterruptedSyncs() {
  const { sales, updateSale } = useOfflineStore.getState();
  for (const s of sales) if (s.status === "syncing") updateSale(s.id, { status: "pending" });
}

/** True when the API (and its database) answers. Never throws. */
export async function serverReachable(timeoutMs = 5000): Promise<boolean> {
  try {
    const res = await fetch(buildUrl("/health/ready"), {
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Downloads the latest catalog, prices and customers for selling offline. */
export async function refreshOfflinePack(branchId: string): Promise<boolean> {
  try {
    const pack = await posApi.offlinePack(branchId);
    return useOfflineStore.getState().savePack(pack);
  } catch {
    return false;
  }
}

/**
 * Manual card fallback: adds the card terminal's approval code to a sale that
 * was held without it, then sends it (if the server can be reached).
 */
export function addApprovalCode(id: string, code: string) {
  const { sales, updateSale } = useOfflineStore.getState();
  const sale = sales.find((s) => s.id === id);
  const approval = code.trim();
  if (!sale || sale.status !== "held" || !approval) return Promise.resolve(null);
  const withCode = <T extends { method: string; reference?: string | null }>(t: T): T =>
    t.method === "CARD" && !t.reference?.trim() ? { ...t, reference: approval } : t;
  updateSale(id, {
    status: "pending",
    request: { ...sale.request, payments: sale.request.payments.map(withCode) },
    receipt: { ...sale.receipt, payments: sale.receipt.payments.map(withCode) },
    error: null,
    errorCode: null,
  });
  return useConnectivityStore.getState().online ? syncOfflineSales() : Promise.resolve(null);
}
