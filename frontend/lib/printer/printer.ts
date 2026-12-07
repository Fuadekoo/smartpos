/**
 * Receipt printer manager: one connection per browser tab, kept across page
 * changes, reconnected silently where the browser allows it.
 */
import type { Branding } from "@/hooks/use-branding";
import type { Receipt } from "@/lib/api/pos";
import { queryClient } from "@/lib/query-client";
import { usePrinterStore } from "@/stores/printer-store";
import { useLocaleStore } from "@/stores/locale-store";
import {
  type Block,
  blocksNeedImage,
  blocksToEscPos,
  blocksToImageEscPos,
  receiptBlocks,
  testBlocks,
} from "./render";
import {
  bluetoothSupported,
  chooseBluetoothPrinter,
  chooseSerialPrinter,
  PrinterError,
  type PrinterTransport,
  reconnectBluetooth,
  reconnectSerial,
  serialSupported,
} from "./transport";

export { PrinterError } from "./transport";

let transport: PrinterTransport | null = null;
let queue: Promise<unknown> = Promise.resolve();

const store = () => usePrinterStore.getState();

export const printerSupported = () => bluetoothSupported() || serialSupported();

function attach(t: PrinterTransport) {
  transport = t;
  store().set({ status: "connected", printer: { kind: t.kind, id: t.id, name: t.name } });
  t.onDisconnect(() => {
    if (transport === t) store().set({ status: "disconnected" });
  });
}

/** Opens the browser's printer chooser. Must run from a click. */
export async function connectPrinter(kind: "bluetooth" | "serial"): Promise<string> {
  store().set({ status: "connecting" });
  try {
    await transport?.close().catch(() => undefined);
    const t =
      kind === "bluetooth"
        ? await chooseBluetoothPrinter()
        : await chooseSerialPrinter(store().baudRate);
    attach(t);
    return t.name;
  } catch (error) {
    store().set({ status: transport?.isConnected() ? "connected" : "disconnected" });
    throw error;
  }
}

/** Reconnects to the saved printer without a prompt; false if the browser needs a click first. */
export async function reconnectPrinter(): Promise<boolean> {
  if (transport?.isConnected()) return true;
  const saved = store().printer;
  if (!saved || !printerSupported()) return false;
  store().set({ status: "connecting" });
  const t =
    saved.kind === "bluetooth"
      ? await reconnectBluetooth(saved.id)
      : await reconnectSerial(saved.id, store().baudRate);
  if (t) attach(t);
  else store().set({ status: "disconnected" });
  return Boolean(t);
}

export async function disconnectPrinter(forget = false) {
  await transport?.close().catch(() => undefined);
  transport = null;
  store().set({ status: "disconnected", ...(forget ? { printer: null } : {}) });
}

export function connectedPrinterName(): string | null {
  return transport?.isConnected() ? transport.name : null;
}

/**
 * Makes sure a printer is connected: silently if possible, otherwise by
 * opening the chooser for the saved kind (only works from a click).
 */
async function ensureConnected(allowPrompt: boolean): Promise<PrinterTransport> {
  if (transport?.isConnected()) return transport;
  if (transport && store().printer) {
    // Same device, dropped connection (printer slept): Bluetooth reconnects on write.
    return transport;
  }
  if (await reconnectPrinter()) return transport!;
  if (!allowPrompt) throw new PrinterError("DISCONNECTED", "No printer connected");
  await connectPrinter(store().printer?.kind ?? (bluetoothSupported() ? "bluetooth" : "serial"));
  return transport!;
}

async function encode(blocks: Block[]): Promise<Uint8Array> {
  const { mode, paper } = store();
  const image = mode === "image" || (mode === "auto" && blocksNeedImage(blocks));
  return image ? blocksToImageEscPos(blocks, paper) : blocksToEscPos(blocks, paper);
}

function run<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

/** Prints a receipt (all configured copies). Returns the printer's name. */
export function printReceipt(receipt: Receipt, { allowPrompt = true } = {}): Promise<string> {
  return run(async () => {
    const t = await ensureConnected(allowPrompt);
    const { copies, qr } = store();
    const logo = currentLogo();
    const locale = useLocaleStore.getState().locale;
    store().set({ status: "printing" });
    try {
      for (let i = 0; i < Math.max(1, copies); i += 1) {
        await t.write(await encode(receiptBlocks(receipt, { locale, qr, logo, copy: i > 0 })));
      }
      return t.name;
    } finally {
      store().set({ status: t.isConnected() ? "connected" : "disconnected" });
    }
  });
}

export function printTest(): Promise<string> {
  return run(async () => {
    const t = await ensureConnected(true);
    store().set({ status: "printing" });
    try {
      const logo = currentLogo();
      const blocks = testBlocks(useLocaleStore.getState().locale, t.name);
      await t.write(await encode(logo ? [{ kind: "image", src: logo }, ...blocks] : blocks));
      return t.name;
    } finally {
      store().set({ status: t.isConnected() ? "connected" : "disconnected" });
    }
  });
}

/** The company logo to print, if one is set and "Print logo" is on. */
function currentLogo(): string | null {
  if (!store().logo) return null;
  const cached = queryClient.getQueryData<Branding>(["branding"]);
  if (cached?.logo) return cached.logo;
  try {
    return (
      (JSON.parse(localStorage.getItem("pos-branding") ?? "null") as Branding | null)?.logo ?? null
    );
  } catch {
    return null;
  }
}
