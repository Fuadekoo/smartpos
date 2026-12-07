"use client";

import {
  CircleAlert,
  CircleCheck,
  Cloud,
  CloudOff,
  LogIn,
  Printer,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { ReceiptDialog } from "@/components/pos/receipt-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { formatDateTime, formatMoney } from "@/lib/format";
import { addApprovalCode, retryOfflineSale, syncOfflineSales } from "@/lib/offline/sync";
import type { OfflineSale } from "@/lib/offline/types";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";

/**
 * Header badge: Online / Offline, with the number of sales waiting to sync.
 * Opens the list of this device's offline sales (waiting, failed, synced).
 */
export function SyncStatus() {
  const online = useConnectivityStore((s) => s.online);
  const userId = useAuthStore((s) => s.user?.id);
  const noToken = useAuthStore((s) => !s.accessToken);
  const sales = useOfflineStore((s) => s.sales);
  const [open, setOpen] = useState(false);

  const mine = useMemo(() => sales.filter((s) => s.userId === userId), [sales, userId]);
  const waiting = mine.filter((s) => s.status === "pending" || s.status === "syncing").length;
  // A held sale (card approval code missing) needs the cashier, like a failed one.
  const failed = mine.filter((s) => s.status === "failed" || s.status === "held").length;
  const syncing = mine.some((s) => s.status === "syncing");

  const label = !online
    ? waiting > 0
      ? `Offline · ${waiting} to sync`
      : "Offline"
    : failed > 0
      ? `${failed} need${failed === 1 ? "s" : ""} attention`
      : waiting > 0
        ? `Syncing ${waiting}…`
        : "Online";

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`Connection: ${label}. Show offline sales`}
        className={cn(
          "gap-1.5 rounded-full px-2.5 text-xs font-medium",
          !online && "bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-300",
          online && failed > 0 && "bg-destructive/10 text-destructive hover:bg-destructive/20",
          online && failed === 0 && waiting === 0 && "text-emerald-700 dark:text-emerald-400",
        )}
      >
        {!online ? (
          <CloudOff className="size-4" aria-hidden="true" />
        ) : failed > 0 ? (
          <CircleAlert className="size-4" aria-hidden="true" />
        ) : syncing || waiting > 0 ? (
          <RefreshCw className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Cloud className="size-4" aria-hidden="true" />
        )}
        <span className={cn(online && failed === 0 && waiting === 0 && "hidden sm:inline")}>
          {label}
        </span>
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              {online ? (
                <Cloud className="size-5 text-emerald-600" aria-hidden="true" />
              ) : (
                <CloudOff className="size-5 text-amber-600" aria-hidden="true" />
              )}
              {online ? "Online" : "Offline"}
            </SheetTitle>
            <SheetDescription>
              {online
                ? "Connected to the server. Sales made offline are sent automatically."
                : "The server can't be reached. You can keep selling: cards are taken on the card terminal (enter its approval code). Sales are saved on this device and sent when the connection returns."}
            </SheetDescription>
          </SheetHeader>
          <SyncPanel sales={mine} online={online} needsSignIn={online && noToken && waiting > 0} />
        </SheetContent>
      </Sheet>
    </>
  );
}

function SyncPanel({
  sales,
  online,
  needsSignIn,
}: {
  sales: OfflineSale[];
  online: boolean;
  needsSignIn: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<OfflineSale | null>(null);
  const [removing, setRemoving] = useState<OfflineSale | null>(null);
  const removeSale = useOfflineStore((s) => s.removeSale);
  const pending = sales.filter((s) => s.status !== "synced");
  const synced = sales.filter((s) => s.status === "synced").reverse();

  async function syncNow() {
    setBusy(true);
    const result = await syncOfflineSales();
    setBusy(false);
    if (result.synced > 0) toast.success(`${result.synced} sale(s) synced`);
    else if (result.needsSignIn) toast.error("Sign in again to send the waiting sales.");
    else if (result.waiting > 0)
      toast.error("Still can't reach the server. Will retry automatically.");
  }

  async function retry(sale: OfflineSale) {
    setBusy(true);
    await retryOfflineSale(sale.id);
    setBusy(false);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
      {needsSignIn && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span>Your session ended. Sign in again to send the waiting sales.</span>
          <Button asChild size="sm">
            <Link href="/login">
              <LogIn /> Sign in
            </Link>
          </Button>
        </div>
      )}
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">
          {pending.length === 0
            ? "Nothing waiting to sync"
            : `${pending.length} waiting or needing attention`}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={!online || busy || pending.length === 0}
          onClick={() => void syncNow()}
        >
          {busy ? <Spinner aria-hidden="true" /> : <RefreshCw />} Sync now
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <ul className="space-y-2 pr-3">
          {pending.map((sale) => (
            <SaleRow
              key={sale.id}
              sale={sale}
              onReceipt={() => setReceipt(sale)}
              actions={
                sale.status === "held" ? (
                  <ApprovalCodeForm sale={sale} />
                ) : sale.status === "failed" ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!online || busy}
                      onClick={() => void retry(sale)}
                    >
                      <RefreshCw /> Retry
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(sale)}>
                      <Trash2 /> Remove
                    </Button>
                  </>
                ) : null
              }
            />
          ))}
          {synced.length > 0 && (
            <li className="pt-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Recently synced
            </li>
          )}
          {synced.map((sale) => (
            <SaleRow key={sale.id} sale={sale} onReceipt={() => setReceipt(sale)} />
          ))}
        </ul>
      </ScrollArea>

      <ReceiptDialog
        saleId={receipt ? (receipt.saleId ?? receipt.id) : null}
        receipt={receipt && !receipt.saleId ? receipt.receipt : undefined}
        title={receipt?.saleId ? "Receipt" : "Offline receipt"}
        onClose={() => setReceipt(null)}
      />

      <AlertDialog open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove offline sale {removing?.number}?</AlertDialogTitle>
            <AlertDialogDescription>
              The server refused this sale ({removing?.error}). Removing it means it will never be
              recorded: only do this if the sale really didn&apos;t happen, or after recording it
              another way. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                if (removing) removeSale(removing.id);
                setRemoving(null);
              }}
            >
              Remove sale
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SaleRow({
  sale,
  onReceipt,
  actions,
}: {
  sale: OfflineSale;
  onReceipt: () => void;
  actions?: ReactNode;
}) {
  return (
    <li className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-xs font-medium">{sale.number}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(sale.createdAt)}</p>
        </div>
        <div className="text-right">
          <p className="font-semibold tabular-nums">{formatMoney(sale.total)}</p>
          <StatusBadge sale={sale} />
        </div>
      </div>
      {sale.status === "synced" && sale.receiptNumber && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleCheck className="size-3.5 text-emerald-600" aria-hidden="true" />
          Recorded as {sale.receiptNumber}
        </p>
      )}
      {sale.error && sale.status !== "synced" && (
        <p
          className={cn(
            "text-xs",
            sale.status === "failed" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {sale.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={onReceipt}>
          <Printer /> Receipt
        </Button>
        {actions}
      </div>
    </li>
  );
}

/** Manual card fallback: the terminal's approval code for a held sale. */
function ApprovalCodeForm({ sale }: { sale: OfflineSale }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const card = sale.request.payments.find((p) => p.method === "CARD");
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!code.trim()) return;
        setBusy(true);
        await addApprovalCode(sale.id, code);
        setBusy(false);
        toast.success(`Approval code saved for ${sale.number}`);
      }}
    >
      <p className="w-full text-xs text-muted-foreground">
        Card {card ? formatMoney(card.amount) : ""} paid on the card terminal: enter its approval
        code (on the terminal slip) to send this sale.
      </p>
      <Input
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="Approval code"
        aria-label={`Approval code for ${sale.number}`}
        maxLength={100}
        className="h-8 max-w-44"
      />
      <Button size="sm" type="submit" disabled={busy || !code.trim()}>
        Save code
      </Button>
    </form>
  );
}

function StatusBadge({ sale }: { sale: OfflineSale }) {
  switch (sale.status) {
    case "held":
      return <Badge variant="destructive">Needs card code</Badge>;
    case "synced":
      return <Badge variant="secondary">Synced</Badge>;
    case "failed":
      return <Badge variant="destructive">Needs attention</Badge>;
    case "syncing":
      return <Badge variant="outline">Sending…</Badge>;
    default:
      return <Badge variant="outline">Waiting</Badge>;
  }
}
