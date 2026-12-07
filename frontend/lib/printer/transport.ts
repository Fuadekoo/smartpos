/**
 * Byte transports to a receipt printer:
 * - Bluetooth LE via Web Bluetooth (most portable "mini" printers),
 * - Serial via Web Serial (classic Bluetooth printers paired in the OS, which
 *   show up as a COM port, and USB printers with a serial interface).
 *
 * Both are Chromium-only (Chrome / Edge on Windows, Android, macOS, Linux).
 */

export interface PrinterTransport {
  readonly kind: "bluetooth" | "serial";
  readonly name: string;
  readonly id: string;
  isConnected(): boolean;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  onDisconnect(callback: () => void): void;
}

/** GATT services used by common BLE thermal printer chips. */
export const PRINTER_SERVICES: Array<string | number> = [
  0x18f0, // generic "printer" service (char 0x2af1)
  0xff00,
  0xffe0, // HM-10 style UART (char 0xffe1)
  0xfee7,
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // ISSC / Microchip transparent UART
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // many Chinese ESC/POS printers
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "000018f0-0000-1000-8000-00805f9b34fb",
];

export const bluetoothSupported = () =>
  typeof navigator !== "undefined" && Boolean(navigator.bluetooth);
export const serialSupported = () => typeof navigator !== "undefined" && Boolean(navigator.serial);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class PrinterError extends Error {
  constructor(
    readonly code: "NOT_SUPPORTED" | "CANCELLED" | "NO_WRITABLE" | "DISCONNECTED" | "FAILED",
    message: string,
  ) {
    super(message);
  }
}

// --- Bluetooth LE -------------------------------------------------------------------------

class BluetoothTransport implements PrinterTransport {
  readonly kind = "bluetooth" as const;
  private listeners: Array<() => void> = [];

  constructor(
    private device: PrinterBluetoothDevice,
    private characteristic: PrinterBluetoothCharacteristic,
  ) {
    device.addEventListener("gattserverdisconnected", () => this.listeners.forEach((l) => l()));
  }

  get name() {
    return this.device.name || "Bluetooth printer";
  }
  get id() {
    return this.device.id;
  }
  isConnected() {
    return Boolean(this.device.gatt?.connected);
  }
  onDisconnect(callback: () => void) {
    this.listeners.push(callback);
  }

  async write(data: Uint8Array) {
    if (!this.isConnected()) {
      // Reconnect silently if the printer dropped (sleep mode, out of range).
      const server = await this.device.gatt?.connect();
      if (!server?.connected) throw new PrinterError("DISCONNECTED", "Printer disconnected");
    }
    // Small chunks with a short pause: cheap printers have tiny buffers and
    // silently drop data that arrives too fast.
    const chunk = 180;
    const withoutResponse = this.characteristic.properties.writeWithoutResponse;
    for (let i = 0; i < data.length; i += chunk) {
      const part = data.slice(i, i + chunk);
      if (withoutResponse) {
        await this.characteristic.writeValueWithoutResponse(part);
        await sleep(12);
      } else {
        await this.characteristic.writeValueWithResponse(part);
      }
    }
  }

  async close() {
    this.device.gatt?.disconnect();
  }
}

async function findWritable(
  server: PrinterBluetoothServer,
): Promise<PrinterBluetoothCharacteristic> {
  const services = await server.getPrimaryServices();
  for (const service of services) {
    const chars = await service.getCharacteristics().catch(() => []);
    const writable = chars.find((c) => c.properties.writeWithoutResponse || c.properties.write);
    if (writable) return writable;
  }
  throw new PrinterError("NO_WRITABLE", "This Bluetooth device doesn't accept print data");
}

async function openBluetooth(device: PrinterBluetoothDevice): Promise<PrinterTransport> {
  const server = await device.gatt?.connect();
  if (!server) throw new PrinterError("FAILED", "Couldn't connect to the printer");
  return new BluetoothTransport(device, await findWritable(server));
}

/** Shows the browser's device chooser (needs a click). */
export async function chooseBluetoothPrinter(): Promise<PrinterTransport> {
  if (!navigator.bluetooth)
    throw new PrinterError("NOT_SUPPORTED", "Web Bluetooth is not available");
  let device: PrinterBluetoothDevice;
  try {
    device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICES,
    });
  } catch (error) {
    if ((error as Error).name === "NotFoundError")
      throw new PrinterError("CANCELLED", "No printer chosen");
    throw error;
  }
  return openBluetooth(device);
}

/** Reconnects to a printer chosen earlier, without a prompt, where the browser allows it. */
export async function reconnectBluetooth(id: string): Promise<PrinterTransport | null> {
  const devices = await navigator.bluetooth?.getDevices?.().catch(() => []);
  const device = devices?.find((d) => d.id === id);
  if (!device) return null;
  try {
    return await openBluetooth(device);
  } catch {
    return null;
  }
}

// --- Serial (COM port / USB) --------------------------------------------------------------

class SerialTransport implements PrinterTransport {
  readonly kind = "serial" as const;
  private listeners: Array<() => void> = [];
  private open = true;

  constructor(
    private port: PrinterSerialPort,
    readonly id: string,
  ) {
    port.addEventListener("disconnect", () => {
      this.open = false;
      this.listeners.forEach((l) => l());
    });
  }

  get name() {
    const info = this.port.getInfo();
    return info.bluetoothServiceClassId ? "Bluetooth printer (COM)" : "Serial / USB printer";
  }
  isConnected() {
    return this.open && Boolean(this.port.writable);
  }
  onDisconnect(callback: () => void) {
    this.listeners.push(callback);
  }

  async write(data: Uint8Array) {
    const writable = this.port.writable;
    if (!writable) throw new PrinterError("DISCONNECTED", "Printer disconnected");
    const writer = writable.getWriter();
    try {
      for (let i = 0; i < data.length; i += 512) {
        await writer.write(data.slice(i, i + 512));
      }
    } finally {
      writer.releaseLock();
    }
  }

  async close() {
    this.open = false;
    await this.port.close().catch(() => undefined);
  }
}

const serialId = (port: PrinterSerialPort) => {
  const info = port.getInfo();
  return `serial:${info.usbVendorId ?? ""}:${info.usbProductId ?? ""}:${info.bluetoothServiceClassId ?? ""}`;
};

async function openSerial(port: PrinterSerialPort, baudRate: number): Promise<PrinterTransport> {
  if (!port.writable) await port.open({ baudRate });
  return new SerialTransport(port, serialId(port));
}

export async function chooseSerialPrinter(baudRate: number): Promise<PrinterTransport> {
  if (!navigator.serial) throw new PrinterError("NOT_SUPPORTED", "Web Serial is not available");
  let port: PrinterSerialPort;
  try {
    port = await navigator.serial.requestPort({
      // Classic Bluetooth Serial Port Profile, so paired printers are listed.
      allowedBluetoothServiceClassIds: ["00001101-0000-1000-8000-00805f9b34fb"],
    });
  } catch (error) {
    if ((error as Error).name === "NotFoundError")
      throw new PrinterError("CANCELLED", "No printer chosen");
    throw error;
  }
  return openSerial(port, baudRate);
}

export async function reconnectSerial(
  id: string,
  baudRate: number,
): Promise<PrinterTransport | null> {
  const ports = await navigator.serial?.getPorts().catch(() => []);
  const port = ports?.find((p) => serialId(p) === id);
  if (!port) return null;
  try {
    return await openSerial(port, baudRate);
  } catch {
    return null;
  }
}
