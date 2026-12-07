import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { PaperWidth } from "@/lib/printer/escpos";

export type PrintMode = "auto" | "text" | "image";
export type PrinterStatus = "disconnected" | "connecting" | "connected" | "printing";

export interface SavedPrinter {
  kind: "bluetooth" | "serial";
  id: string;
  name: string;
}

interface PrinterState {
  // Saved on this device.
  printer: SavedPrinter | null;
  paper: PaperWidth;
  mode: PrintMode;
  autoPrint: boolean;
  copies: number;
  qr: boolean;
  /** Print the company logo (Settings → Company info) at the top of receipts. */
  logo: boolean;
  baudRate: number;
  // Live connection state (not saved).
  status: PrinterStatus;
  set: (patch: Partial<Omit<PrinterState, "set">>) => void;
}

/** Receipt printer settings for this device (each till has its own printer). */
export const usePrinterStore = create<PrinterState>()(
  persist(
    (set) => ({
      printer: null,
      paper: 58,
      mode: "auto",
      autoPrint: false,
      copies: 1,
      qr: true,
      logo: true,
      baudRate: 9600,
      status: "disconnected",
      set: (patch) => set(patch),
    }),
    {
      name: "pos-printer",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      partialize: ({ printer, paper, mode, autoPrint, copies, qr, logo, baudRate }) => ({
        logo,
        printer,
        paper,
        mode,
        autoPrint,
        copies,
        qr,
        baudRate,
      }),
    },
  ),
);
