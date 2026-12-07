/**
 * Minimal typings for the Web Bluetooth and Web Serial APIs (Chromium only),
 * covering just what the receipt printer uses.
 */
interface PrinterBluetoothCharacteristic {
  uuid: string;
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValueWithResponse(value: BufferSource): Promise<void>;
  writeValueWithoutResponse(value: BufferSource): Promise<void>;
}
interface PrinterBluetoothService {
  uuid: string;
  getCharacteristics(): Promise<PrinterBluetoothCharacteristic[]>;
}
interface PrinterBluetoothServer {
  connected: boolean;
  connect(): Promise<PrinterBluetoothServer>;
  disconnect(): void;
  getPrimaryServices(): Promise<PrinterBluetoothService[]>;
}
interface PrinterBluetoothDevice extends EventTarget {
  id: string;
  name?: string;
  gatt?: PrinterBluetoothServer;
}
interface PrinterBluetooth {
  getAvailability?(): Promise<boolean>;
  requestDevice(options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ services?: Array<string | number>; namePrefix?: string }>;
    optionalServices?: Array<string | number>;
  }): Promise<PrinterBluetoothDevice>;
  getDevices?(): Promise<PrinterBluetoothDevice[]>;
}

interface PrinterSerialPort extends EventTarget {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  getInfo(): {
    usbVendorId?: number;
    usbProductId?: number;
    bluetoothServiceClassId?: number | string;
  };
}
interface PrinterSerial {
  requestPort(options?: {
    filters?: unknown[];
    allowedBluetoothServiceClassIds?: Array<string | number>;
  }): Promise<PrinterSerialPort>;
  getPorts(): Promise<PrinterSerialPort[]>;
}

interface Navigator {
  readonly bluetooth?: PrinterBluetooth;
  readonly serial?: PrinterSerial;
}
