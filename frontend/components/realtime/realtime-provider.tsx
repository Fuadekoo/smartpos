"use client";

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { io, type Socket } from "socket.io-client";
import { create } from "zustand";
import type { AdminUser } from "@/lib/api/admin";
import { API_BASE, refreshAccessToken } from "@/lib/api/client";
import type { Paginated } from "@/lib/api/types";
import { useAuthStore } from "@/stores/auth-store";
import { type NotificationKind, useNotificationStore } from "@/stores/notification-store";

// --- Event payloads (backend realtime.service.ts) -------------------------------------------

interface StockChangeLine {
  productId: string;
  productName: string;
  sku: string;
  type: string;
  direction: "IN" | "OUT";
  quantity: string;
  quantityAfter: string;
}

export interface StockChangedEvent {
  branchId: string;
  referenceType: string;
  referenceNo: string | null;
  performedById: string;
  performedByName: string | null;
  lines: StockChangeLine[];
  at: string;
}

interface PresenceEvent {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
}

interface SignedInEvent {
  userId: string;
  name: string;
  lastLoginAt: string;
}

// --- Connection status (shown in the header) ------------------------------------------------

export type RealtimeStatus = "connecting" | "connected" | "offline";

export const useRealtimeStatus = create<{ status: RealtimeStatus }>()(() => ({
  status: "connecting",
}));

// --- Cache updates ------------------------------------------------------------------------------

/** Query roots whose data depends on stock levels, by the kind of document that moved stock. */
const ALWAYS = [
  "inventory",
  "stock",
  "stock-movements",
  "products",
  "product",
  "dashboard",
  "reports",
];
const BY_REFERENCE: Record<string, string[]> = {
  SALE: ["sales", "sale", "cash-shifts", "customer", "customers"],
  SALE_RETURN: ["sales", "sale", "returns", "cash-shifts"],
  GOODS_RECEIPT: ["purchases", "purchase", "supplier", "suppliers"],
  PURCHASE_RETURN: ["purchases", "purchase", "supplier", "suppliers"],
  STOCK_TRANSFER: ["stock-transfers", "stock-transfer"],
};

function invalidateForStock(queryClient: QueryClient, event: StockChangedEvent) {
  const roots = new Set([...ALWAYS, ...(BY_REFERENCE[event.referenceType] ?? [])]);
  // Only queries on screen refetch now; the rest are marked stale for next time.
  void queryClient.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === "string" && roots.has(q.queryKey[0]),
  });
}

/** Updates user lists in place, so presence changes don't refetch. */
function patchUsers(queryClient: QueryClient, userId: string, patch: Partial<AdminUser>) {
  queryClient.setQueriesData<Paginated<AdminUser>>({ queryKey: ["users"] }, (data) =>
    data && Array.isArray(data.items)
      ? { ...data, items: data.items.map((u) => (u.id === userId ? { ...u, ...patch } : u)) }
      : data,
  );
}

// --- Notification text --------------------------------------------------------------------------

const MOVEMENT_KIND: Record<string, NotificationKind> = {
  OPENING_STOCK: "stock-in",
  ADJUSTMENT_IN: "stock-in",
  ADJUSTMENT_OUT: "stock-out",
  DAMAGED: "stock-out",
  EXPIRED: "stock-out",
  PURCHASE_RECEIPT: "stock-in",
  PURCHASE_RETURN: "stock-out",
  TRANSFER_IN: "transfer",
  TRANSFER_OUT: "transfer",
  SALE_RETURN: "stock-in",
  SALE_CANCELLATION: "stock-in",
};

/** A notification for a stock event, or null for routine till sales. */
function describeStock(event: StockChangedEvent) {
  const first = event.lines[0];
  if (!first || first.type === "SALE") return null; // every till sale would be noise
  const single = event.lines.length === 1;
  return {
    kind: MOVEMENT_KIND[first.type] ?? ("info" as const),
    href: single ? `/inventory/view/?id=${first.productId}` : "/stock-movements/",
    data: {
      type: "stock" as const,
      movement: first.type,
      count: event.lines.length,
      ...(single
        ? {
            productName: first.productName,
            direction: first.direction,
            quantity: first.quantity,
            quantityAfter: first.quantityAfter,
          }
        : {}),
      reference: event.referenceNo,
      by: event.performedByName,
    },
  };
}

// --- Provider -----------------------------------------------------------------------------------

function socketTarget(): { url: string; path: string } {
  const base = new URL(API_BASE, window.location.origin);
  return { url: base.origin, path: `${base.pathname.replace(/\/$/, "")}/realtime` };
}

/**
 * Keeps a Socket.IO connection open while signed in. Stock movements refresh
 * the affected screens live and add notifications; presence and sign-in events
 * update user lists without reloading.
 */
export function RealtimeProvider() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);

  useEffect(() => {
    if (!userId) return;
    const { url, path } = socketTarget();
    const socket: Socket = io(url, {
      path,
      withCredentials: true,
      transports: ["websocket", "polling"],
      auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
    });
    const setStatus = (status: RealtimeStatus) => useRealtimeStatus.setState({ status });
    const notify = useNotificationStore.getState().add;

    socket.on("connect", () => setStatus("connected"));
    socket.on("disconnect", () => setStatus(socket.active ? "connecting" : "offline"));
    socket.on("connect_error", async () => {
      // The server rejected the token (expired): refresh it and try again.
      if (socket.active) return setStatus("connecting");
      setStatus("offline");
      if (await refreshAccessToken()) socket.connect();
    });

    socket.on("stock:changed", (event: StockChangedEvent) => {
      invalidateForStock(queryClient, event);
      if (event.performedById === userId) return; // you already know what you just did
      const n = describeStock(event);
      if (n) notify(userId, { ...n, at: event.at });
    });

    socket.on("presence:update", (event: PresenceEvent) => {
      patchUsers(queryClient, event.userId, {
        isOnline: event.online,
        lastSeenAt: event.lastSeenAt,
      });
    });

    socket.on("user:signed-in", (event: SignedInEvent) => {
      patchUsers(queryClient, event.userId, { lastLoginAt: event.lastLoginAt, isOnline: true });
      if (event.userId !== userId) {
        notify(userId, {
          kind: "sign-in",
          data: { type: "sign-in", name: event.name },
          href: "/users/",
          at: event.lastLoginAt,
        });
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      setStatus("connecting");
    };
  }, [queryClient, userId]);

  return null;
}
