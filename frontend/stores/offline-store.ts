import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ShiftReport } from "@/lib/api/pos";
import type { OfflinePack, OfflineSale } from "@/lib/offline/types";

/**
 * Offline selling state, kept in this browser's localStorage:
 *  - `sales`: sales rung up while offline, waiting to sync (plus recently synced ones);
 *  - `shifts`: each cashier's last known open shift (offline sales need one);
 *  - offline packs (catalog, prices, customers) per branch, in their own keys
 *    because they are large and change rarely.
 */
const PACK_KEY = (branchId: string) => `supermarket.offline.pack.v1.${branchId}`;
/** Synced sales stay listed this long so the cashier can see where they went. */
const KEEP_SYNCED_MS = 3 * 24 * 60 * 60 * 1000;
const KEEP_SYNCED_MAX = 100;

interface OfflineState {
  sales: OfflineSale[];
  shifts: Record<string, ShiftReport | null>;
  /** Per-branch, per-day counters for temporary receipt numbers. */
  counters: Record<string, number>;
  /** Packs loaded into memory (persisted separately). */
  packs: Record<string, OfflinePack>;

  addSale: (sale: OfflineSale) => void;
  updateSale: (id: string, patch: Partial<OfflineSale>) => void;
  removeSale: (id: string) => void;
  setShift: (userId: string, shift: ShiftReport | null) => void;
  nextNumber: (branchCode: string, at: Date) => string;
  savePack: (pack: OfflinePack) => boolean;
  loadPack: (branchId: string) => OfflinePack | null;
}

function prune(sales: OfflineSale[]): OfflineSale[] {
  const now = Date.now();
  const unsynced = sales.filter((s) => s.status !== "synced");
  const synced = sales
    .filter(
      (s) => s.status === "synced" && now - Date.parse(s.syncedAt ?? s.createdAt) < KEEP_SYNCED_MS,
    )
    .slice(-KEEP_SYNCED_MAX);
  return [...unsynced, ...synced].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export const useOfflineStore = create<OfflineState>()(
  persist(
    (set, get) => ({
      sales: [],
      shifts: {},
      counters: {},
      packs: {},

      addSale: (sale) => set((s) => ({ sales: prune([...s.sales, sale]) })),
      updateSale: (id, patch) =>
        set((s) => ({ sales: prune(s.sales.map((x) => (x.id === id ? { ...x, ...patch } : x))) })),
      removeSale: (id) => set((s) => ({ sales: s.sales.filter((x) => x.id !== id) })),
      setShift: (userId, shift) => set((s) => ({ shifts: { ...s.shifts, [userId]: shift } })),

      nextNumber: (branchCode, at) => {
        const day = `${String(at.getMonth() + 1).padStart(2, "0")}${String(at.getDate()).padStart(2, "0")}`;
        const key = `${branchCode}-${at.getFullYear()}${day}`;
        const next = (get().counters[key] ?? 0) + 1;
        // Only today's counter is worth keeping.
        set({ counters: { [key]: next } });
        return `OFF-${branchCode}-${day}-${String(next).padStart(4, "0")}`;
      },

      savePack: (pack) => {
        set((s) => ({ packs: { ...s.packs, [pack.branch.id]: pack } }));
        try {
          localStorage.setItem(PACK_KEY(pack.branch.id), JSON.stringify(pack));
          return true;
        } catch {
          // Storage full: the pack still works until the page is reloaded.
          return false;
        }
      },

      loadPack: (branchId) => {
        const inMemory = get().packs[branchId];
        if (inMemory) return inMemory;
        try {
          const raw = localStorage.getItem(PACK_KEY(branchId));
          if (!raw) return null;
          const pack = JSON.parse(raw) as OfflinePack;
          set((s) => ({ packs: { ...s.packs, [branchId]: pack } }));
          return pack;
        } catch {
          return null;
        }
      },
    }),
    {
      name: "supermarket.offline",
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ sales: s.sales, shifts: s.shifts, counters: s.counters }),
    },
  ),
);

/** Base units sold offline and not yet on the server, per product, for a branch. */
export function reservedStock(sales: OfflineSale[], branchId: string): Record<string, string> {
  const out: Record<string, number> = {};
  for (const sale of sales) {
    if (sale.status === "synced" || sale.branchId !== branchId) continue;
    for (const [productId, qty] of Object.entries(sale.baseQuantities)) {
      out[productId] = Math.round(((out[productId] ?? 0) + Number(qty)) * 1000) / 1000;
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, String(v)]));
}

/** Removes everything offline for a sign-out (unsynced sales are kept: they are real sales). */
export function clearOfflineCaches() {
  try {
    const prefix = PACK_KEY("");
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(prefix)) localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
  useOfflineStore.setState({ packs: {}, shifts: {} });
}
