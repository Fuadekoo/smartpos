"use client";

import { useQuery } from "@tanstack/react-query";
import { Bluetooth, CircleCheck, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QueryError } from "@/components/data/query-state";
import { useReceiptPrinter } from "@/components/printer/use-receipt-printer";
import { Spinner } from "@/components/ui/spinner";
import { usePrinterStore } from "@/stores/printer-store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/use-t";
import { posApi, type Receipt } from "@/lib/api/pos";
import { formatMoney } from "@/lib/format";
import { ReceiptView } from "./receipt-view";

/**
 * Shown after a sale (and for reprints). The receipt preview is also the
 * print area, so "Print" prints exactly what is on screen.
 */
export function ReceiptDialog({
  saleId,
  change,
  onClose,
  title,
  autoPrint = false,
  receipt: localReceipt,
}: {
  saleId: string | null;
  /** Change to hand back, shown prominently right after a cash sale. */
  change?: string | null;
  onClose: () => void;
  title?: string;
  /** Right after a sale: print on the thermal printer if "print automatically" is on. */
  autoPrint?: boolean;
  /** A receipt built on this device (offline sale): shown as-is, nothing is fetched. */
  receipt?: Receipt;
}) {
  const t = useT();
  const fetched = useQuery({
    queryKey: ["receipt", saleId],
    queryFn: () => posApi.receipt(saleId!),
    enabled: Boolean(saleId) && !localReceipt,
  });
  const receipt = localReceipt
    ? { data: localReceipt, isError: false as const, error: null, refetch: fetched.refetch }
    : fetched;
  const showChange = change && Number(change) > 0;
  const printer = useReceiptPrinter();
  const autoPrintEnabled = usePrinterStore((s) => s.autoPrint);
  const [printing, setPrinting] = useState(false);
  const autoPrinted = useRef<string | null>(null);

  const printNow = async (automatic = false) => {
    if (!receipt.data) return;
    setPrinting(true);
    await printer.print(receipt.data, { automatic });
    setPrinting(false);
  };

  // Print once per sale, as soon as the receipt has loaded.
  useEffect(() => {
    if (!autoPrint || !autoPrintEnabled || !printer.supported || !printer.saved) return;
    if (!receipt.data || !saleId || autoPrinted.current === saleId) return;
    autoPrinted.current = saleId;
    void printNow(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrint, autoPrintEnabled, receipt.data, saleId]);

  return (
    <Dialog open={Boolean(saleId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleCheck className="size-5 text-primary" aria-hidden="true" />
            {title ?? t("pos.receipt.saleComplete")}
          </DialogTitle>
          <DialogDescription>{t("pos.receipt.hint")}</DialogDescription>
        </DialogHeader>

        {showChange && (
          <div className="rounded-xl bg-primary/10 p-4 text-center" role="status">
            <p className="text-sm text-muted-foreground">{t("pos.receipt.changeDue")}</p>
            <p className="text-4xl font-bold tracking-tight text-primary tabular-nums">
              {formatMoney(change)}
            </p>
          </div>
        )}

        <div className="rounded-lg border bg-white">
          {receipt.isError ? (
            <QueryError error={receipt.error} onRetry={() => void receipt.refetch()} />
          ) : receipt.data ? (
            <div className="print-area">
              <ReceiptView receipt={receipt.data} />
            </div>
          ) : (
            <div className="space-y-2 p-4">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} className="h-3 w-full" />
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row">
            {printer.supported && (
              <Button
                variant="outline"
                onClick={() => void printNow()}
                disabled={!receipt.data || printing}
                title={
                  printer.saved
                    ? t("printer.status.connected", { name: printer.saved.name })
                    : t("printer.connectBluetooth")
                }
              >
                {printing ? <Spinner aria-hidden="true" /> : <Bluetooth />}
                {t("printer.print")}
              </Button>
            )}
            <Button
              variant={printer.supported ? "ghost" : "outline"}
              onClick={() => window.print()}
              disabled={!receipt.data}
            >
              <Printer /> {printer.supported ? t("printer.printBrowser") : t("pos.receipt.print")}
            </Button>
          </div>
          <Button onClick={onClose} autoFocus>
            {t("pos.receipt.newSale")}{" "}
            <Kbd className="ml-1 bg-primary-foreground/20 text-primary-foreground">Enter</Kbd>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
