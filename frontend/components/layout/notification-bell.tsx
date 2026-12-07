"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Bell,
  BellOff,
  CalendarClock,
  Info,
  LogIn,
  type LucideIcon,
  PackageX,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { type RealtimeStatus, useRealtimeStatus } from "@/components/realtime/realtime-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT, useTDynamic } from "@/hooks/use-t";
import { inventoryApi } from "@/lib/api/inventory";
import { formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore, usePermission } from "@/stores/auth-store";
import {
  type AppNotification,
  type NotificationKind,
  useNotificationStore,
} from "@/stores/notification-store";

const EMPTY: AppNotification[] = [];

const KIND_STYLE: Record<NotificationKind, { icon: LucideIcon; className: string }> = {
  "stock-in": {
    icon: ArrowDownToLine,
    className: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  },
  "stock-out": {
    icon: ArrowUpFromLine,
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  },
  transfer: { icon: ArrowLeftRight, className: "bg-sky-500/12 text-sky-700 dark:text-sky-400" },
  sale: { icon: ArrowUpFromLine, className: "bg-primary/10 text-primary" },
  "sign-in": { icon: LogIn, className: "bg-violet-500/12 text-violet-700 dark:text-violet-400" },
  info: { icon: Info, className: "bg-muted text-muted-foreground" },
};

/**
 * Header bell: live notifications from real-time events (stock in/out,
 * transfers, receipts, sign-ins), a stock alert summary and the live status.
 */
export function NotificationBell() {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const userId = useAuthStore((s) => s.user?.id ?? "");
  const items = useNotificationStore((s) => s.byUser[userId] ?? EMPTY);
  const markRead = useNotificationStore((s) => s.markRead);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const clear = useNotificationStore((s) => s.clear);
  const unread = items.filter((n) => !n.read).length;

  const canSeeStock = usePermission("inventory:view");
  const { branchId } = useActiveBranch();
  const alerts = useQuery({
    queryKey: ["inventory", "alerts", branchId, 30, "bell"],
    queryFn: () => inventoryApi.alerts({ branchId, expiringWithinDays: 30, limit: 1 }),
    enabled: canSeeStock && Boolean(branchId),
    staleTime: 60_000,
  });
  const summary = alerts.data?.summary;
  const alertRows = summary
    ? [
        {
          count: summary.outOfStock,
          icon: PackageX,
          text: t("notifications.outOfStock", { count: summary.outOfStock }),
          tone: "text-destructive",
        },
        {
          count: summary.lowStock,
          icon: TriangleAlert,
          text: t("notifications.lowStock", { count: summary.lowStock }),
          tone: "text-amber-600 dark:text-amber-400",
        },
        {
          count: summary.expiringSoon,
          icon: CalendarClock,
          text: t("notifications.expiring", { count: summary.expiringSoon }),
          tone: "text-sky-600 dark:text-sky-400",
        },
      ].filter((r) => r.count > 0)
    : [];
  const badge = unread;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unread > 0
              ? `${t("notifications.open")} (${t("notifications.unread", { count: unread })})`
              : t("notifications.open")
          }
        >
          <Bell />
          {badge > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-white tabular-nums">
              {badge > 9 ? "9+" : badge}
            </span>
          ) : alertRows.length > 0 ? (
            <span
              className="absolute top-1 right-1 size-2 rounded-full bg-amber-500"
              aria-hidden="true"
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <p className="font-medium">{t("notifications.title")}</p>
            {unread > 0 && (
              <Badge variant="secondary">{t("notifications.unread", { count: unread })}</Badge>
            )}
          </div>
          <LiveStatus />
        </div>
        <Separator />

        {alertRows.length > 0 && (
          <>
            <div className="space-y-1 px-2 py-2">
              {alertRows.map((row) => (
                <Link
                  key={row.text}
                  href="/inventory/?tab=alerts"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <row.icon className={cn("size-4 shrink-0", row.tone)} aria-hidden="true" />
                  <span className="flex-1">{row.text}</span>
                </Link>
              ))}
            </div>
            <Separator />
          </>
        )}

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <BellOff className="size-6 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">{t("notifications.empty")}</p>
            <p className="text-xs text-muted-foreground">{t("notifications.emptyHint")}</p>
          </div>
        ) : (
          <ScrollArea className="max-h-96">
            <ul className="divide-y">
              {items.map((n) => (
                <li key={n.id}>
                  <NotificationRow
                    notification={n}
                    onOpen={() => {
                      markRead(userId, n.id);
                      setOpen(false);
                      if (n.href) router.push(n.href);
                    }}
                  />
                </li>
              ))}
            </ul>
          </ScrollArea>
        )}

        {items.length > 0 && (
          <>
            <Separator />
            <div className="flex items-center justify-between gap-2 px-2 py-2">
              <Button variant="ghost" size="sm" onClick={() => clear(userId)}>
                {t("notifications.clear")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => markAllRead(userId)}
                disabled={unread === 0}
              >
                {t("notifications.markAllRead")}
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function NotificationRow({
  notification: n,
  onOpen,
}: {
  notification: AppNotification;
  onOpen: () => void;
}) {
  const t = useT();
  const tDynamic = useTDynamic();
  const style = KIND_STYLE[n.kind] ?? KIND_STYLE.info;

  let title: string;
  let body: string | null = null;
  if (n.data.type === "sign-in") {
    title = t("notifications.signedIn", { name: n.data.name });
  } else {
    const d = n.data;
    title = tDynamic(`movement.${d.movement}`, t("movement.OTHER"));
    const what =
      d.count === 1 && d.productName
        ? `${d.productName}: ${d.direction === "IN" ? "+" : "−"}${formatQuantity(d.quantity ?? "0")} (${t("notifications.now", { qty: formatQuantity(d.quantityAfter ?? "0") })})`
        : t("notifications.products", { count: d.count });
    body = [what, d.reference, d.by ? t("notifications.by", { name: d.by }) : null]
      .filter(Boolean)
      .join(" · ");
  }

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onOpen}
      className={cn(
        "h-auto w-full items-start justify-start gap-3 rounded-none px-4 py-3 text-left font-normal whitespace-normal",
        !n.read && "bg-primary/5",
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
          style.className,
        )}
        aria-hidden="true"
      >
        <style.icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex items-start justify-between gap-2">
          <span className={cn("text-sm", !n.read && "font-medium")}>{title}</span>
          <RelativeTime at={n.at} />
        </span>
        {body && <span className="block text-xs text-muted-foreground">{body}</span>}
      </span>
      {!n.read && (
        <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
      )}
    </Button>
  );
}

/** "just now", "5 min ago", "2 h ago", else a short date; refreshes every minute. */
function RelativeTime({ at }: { at: string }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const minutes = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
  const label =
    minutes < 1
      ? t("notifications.justNow")
      : minutes < 60
        ? t("notifications.minutesAgo", { count: minutes })
        : minutes < 24 * 60
          ? t("notifications.hoursAgo", { count: Math.round(minutes / 60) })
          : new Date(at).toLocaleDateString();
  return (
    <time dateTime={at} className="shrink-0 text-xs text-muted-foreground">
      {label}
    </time>
  );
}

const STATUS_STYLE: Record<RealtimeStatus, string> = {
  connected: "bg-emerald-500",
  connecting: "bg-amber-500",
  offline: "bg-muted-foreground",
};

function LiveStatus() {
  const t = useT();
  const status = useRealtimeStatus((s) => s.status);
  const label =
    status === "connected"
      ? t("realtime.live")
      : status === "connecting"
        ? t("realtime.connecting")
        : t("realtime.offline");
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
      title={status === "connected" ? t("realtime.liveHint") : label}
    >
      <span className={cn("size-2 rounded-full", STATUS_STYLE[status])} aria-hidden="true" />
      {label}
    </span>
  );
}
