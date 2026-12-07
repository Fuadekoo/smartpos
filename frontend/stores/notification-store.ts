import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type NotificationKind = "stock-in" | "stock-out" | "transfer" | "sale" | "sign-in" | "info";

export type NotificationData =
  | {
      type: "stock";
      /** Stock movement type (ADJUSTMENT_IN, PURCHASE_RECEIPT…). */
      movement: string;
      /** Number of products moved. */
      count: number;
      /** Set when a single product moved. */
      productName?: string;
      direction?: "IN" | "OUT";
      quantity?: string;
      quantityAfter?: string;
      reference?: string | null;
      by?: string | null;
    }
  | { type: "sign-in"; name: string };

/** Stored as data, not text, so it shows in the language chosen when it is read. */
export interface AppNotification {
  id: string;
  kind: NotificationKind;
  data: NotificationData;
  /** In-app link opened when the notification is clicked. */
  href?: string;
  at: string;
  read: boolean;
}

const MAX = 50;

interface NotificationState {
  /** Notifications per signed-in user, newest first. */
  byUser: Record<string, AppNotification[]>;
  add: (userId: string, n: Omit<AppNotification, "id" | "read">) => void;
  markRead: (userId: string, id: string) => void;
  markAllRead: (userId: string) => void;
  clear: (userId: string) => void;
}

/** Live notifications from real-time events, kept in this browser (last 50 per user). */
export const useNotificationStore = create<NotificationState>()(
  persist(
    (set) => ({
      byUser: {},
      add: (userId, n) =>
        set((s) => {
          const item: AppNotification = {
            ...n,
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            read: false,
          };
          return {
            byUser: { ...s.byUser, [userId]: [item, ...(s.byUser[userId] ?? [])].slice(0, MAX) },
          };
        }),
      markRead: (userId, id) =>
        set((s) => ({
          byUser: {
            ...s.byUser,
            [userId]: (s.byUser[userId] ?? []).map((n) => (n.id === id ? { ...n, read: true } : n)),
          },
        })),
      markAllRead: (userId) =>
        set((s) => ({
          byUser: {
            ...s.byUser,
            [userId]: (s.byUser[userId] ?? []).map((n) => ({ ...n, read: true })),
          },
        })),
      clear: (userId) => set((s) => ({ byUser: { ...s.byUser, [userId]: [] } })),
    }),
    {
      name: "pos-notifications",
      storage: createJSONStorage(() => localStorage),
      version: 2,
      // Older entries stored finished English text; start fresh.
      migrate: () => ({ byUser: {} }),
    },
  ),
);
