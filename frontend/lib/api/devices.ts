import { api } from "./client";

/**
 * Payment terminals: phones running the SmartPOS Tap app, connected in
 * Settings → Terminals with a one-time code. Their status comes from a
 * heartbeat the app sends every 20 seconds.
 */

export type DeviceState = "idle" | "busy" | "setup" | "attention" | "error";
export type DeviceConnection = "online" | "offline" | "never";

interface Person {
  id: string;
  name: string;
}

export interface PaymentDevice {
  id: string;
  deviceId: string;
  name: string;
  branch: { id: string; name: string } | null;
  isActive: boolean;
  connection: DeviceConnection;
  state: DeviceState | null;
  readerReady: boolean;
  readerName: string | null;
  problems: string[];
  batteryPercent: number | null;
  charging: boolean | null;
  currentPayment: { id: string; amount: string; currency: string } | null;
  lastSeenAt: string | null;
  lastUser: Person | null;
  lastIp: string | null;
  model: string | null;
  osVersion: string | null;
  appVersion: string | null;
  pairedAt: string;
  pairedBy: Person;
}

export interface PairingCode {
  id: string;
  code: string;
  name: string | null;
  branchId: string | null;
  expiresAt: string;
}

export interface PairingStatus {
  status: "waiting" | "paired" | "expired";
  expiresAt: string;
  device: PaymentDevice | null;
}

export interface DeviceUpdate {
  name?: string;
  branchId?: string | null;
  isActive?: boolean;
}

export const devicesApi = {
  list: () => api.get<PaymentDevice[]>("/devices"),
  createPairingCode: (body: { name?: string; branchId?: string | null }) =>
    api.post<PairingCode>("/devices/pairing-codes", body),
  pairingStatus: (id: string) => api.get<PairingStatus>(`/devices/pairing-codes/${id}`),
  update: (id: string, body: DeviceUpdate) => api.patch<PaymentDevice>(`/devices/${id}`, body),
  remove: (id: string) => api.delete<null>(`/devices/${id}`),
};

/** What the status column shows, most important first. */
export type DisplayStatus = "off" | "never" | "offline" | "busy" | "problem" | "setup" | "ready";

export function displayStatus(d: PaymentDevice): DisplayStatus {
  if (!d.isActive) return "off";
  if (d.connection === "never") return "never";
  if (d.connection === "offline") return "offline";
  if (d.state === "busy" || d.currentPayment) return "busy";
  if (d.state === "error" || d.state === "attention" || d.problems.length > 0 || !d.readerReady)
    return "problem";
  if (d.state === "setup") return "setup";
  return "ready";
}

/**
 * The address to type into the phone app. In production the web app and the
 * API share one origin; on localhost the phone needs this computer's address
 * on the Wi-Fi instead.
 */
export function serverAddressForPhones(
  apiBase: string,
  origin: string,
): {
  url: string;
  isLocalhost: boolean;
} {
  const url = new URL(apiBase, origin);
  const host = url.hostname;
  return {
    url: url.href.replace(/\/$/, ""),
    isLocalhost: host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]",
  };
}
