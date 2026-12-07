"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/use-t";
import type { Receipt } from "@/lib/api/pos";
import { PrinterError, printerSupported, printReceipt } from "@/lib/printer/printer";
import { usePrinterStore } from "@/stores/printer-store";

/** Prints receipts on the connected thermal printer, with friendly toasts. */
export function useReceiptPrinter() {
  const t = useT();
  const status = usePrinterStore((s) => s.status);
  const saved = usePrinterStore((s) => s.printer);

  const print = useCallback(
    async (receipt: Receipt, { automatic = false } = {}) => {
      try {
        const name = await printReceipt(receipt, { allowPrompt: !automatic });
        toast.success(t("printer.printed"), { description: t("printer.printedOn", { name }) });
        return true;
      } catch (error) {
        if (error instanceof PrinterError && error.code === "CANCELLED") {
          toast.info(t("printer.chooseCancelled"));
        } else if (error instanceof PrinterError && error.code === "NO_WRITABLE") {
          toast.error(t("printer.noWritable"));
        } else if (automatic && error instanceof PrinterError && error.code === "DISCONNECTED") {
          toast.warning(t("printer.notConnected"));
        } else {
          toast.error(
            t("printer.failed", { reason: error instanceof Error ? error.message : String(error) }),
          );
        }
        return false;
      }
    },
    [t],
  );

  return { print, status, saved, supported: printerSupported() };
}
