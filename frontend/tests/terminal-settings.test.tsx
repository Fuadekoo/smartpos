/**
 * Settings → Terminals: the live status list and connecting a phone with a
 * one-time code (the dialog waits until the phone has used it).
 */
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TerminalSettings, timeAgo } from "@/components/devices/terminal-settings";
import { displayStatus, type PaymentDevice, serverAddressForPhones } from "@/lib/api/devices";
import { renderWithProviders, signIn } from "./helpers/render";

const recent = () => new Date(Date.now() - 5_000).toISOString();

function device(patch: Partial<PaymentDevice>): PaymentDevice {
  return {
    id: "dev-1",
    deviceId: "android-1",
    name: "Till 1 phone",
    branch: { id: "branch-1", name: "Main Branch" },
    isActive: true,
    connection: "online",
    state: "idle",
    readerReady: true,
    readerName: "Simulated reader",
    problems: [],
    batteryPercent: 76,
    charging: false,
    currentPayment: null,
    lastSeenAt: recent(),
    lastUser: { id: "u1", name: "Sara Cashier" },
    lastIp: "10.0.0.5",
    model: "Pixel 9",
    osVersion: "16",
    appVersion: "1.0.0",
    pairedAt: "2026-12-08T08:00:00.000Z",
    pairedBy: { id: "admin", name: "Admin" },
    ...patch,
  };
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ success: true, message: "OK", data }), {
    status,
    headers: { "content-type": "application/json" },
  });

function mockApi(devices: PaymentDevice[], pairing: Array<Record<string, unknown>> = []) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  let pairingIndex = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const path = new URL(input, "http://localhost").pathname.replace(/^\/api\/v1/, "");
      const method = init.method ?? "GET";
      calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (path === "/devices" && method === "GET") return json(devices);
      if (path === "/card-payments/config")
        return json({
          enabled: false,
          provider: null,
          environment: "sandbox",
          testMode: true,
          currency: "USD",
          tapToPhone: { enabled: true, mode: "mock" },
        });
      if (path === "/devices/pairing-codes" && method === "POST")
        return json(
          {
            id: "code-1",
            code: "ABCD-2345",
            name: "Till 2",
            branchId: "branch-1",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
          201,
        );
      if (path === "/devices/pairing-codes/code-1") {
        const answer = pairing[Math.min(pairingIndex, pairing.length - 1)]!;
        pairingIndex += 1;
        return json(answer);
      }
      if (path.startsWith("/devices/") && method === "PATCH")
        return json(device({ ...(JSON.parse(String(init.body)) as object) }));
      throw new Error(`Unmocked ${method} ${path}`);
    }),
  );
  return calls;
}

describe("terminal status", () => {
  it("orders what matters: off, offline, busy, problems, ready", () => {
    expect(displayStatus(device({ isActive: false }))).toBe("off");
    expect(displayStatus(device({ connection: "offline" }))).toBe("offline");
    expect(displayStatus(device({ connection: "never", lastSeenAt: null }))).toBe("never");
    expect(
      displayStatus(device({ currentPayment: { id: "p", amount: "9.00", currency: "USD" } })),
    ).toBe("busy");
    expect(displayStatus(device({ problems: ["NFC is off"] }))).toBe("problem");
    expect(displayStatus(device({ readerReady: false }))).toBe("problem");
    expect(displayStatus(device({}))).toBe("ready");
  });

  it("gives phones a full server address and warns about localhost", () => {
    expect(serverAddressForPhones("/api/v1", "https://pos.shop.com")).toEqual({
      url: "https://pos.shop.com/api/v1",
      isLocalhost: false,
    });
    expect(serverAddressForPhones("/api/v1", "http://localhost:3000").isLocalhost).toBe(true);
  });

  it("formats how long ago a phone reported", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    expect(timeAgo("2026-12-08T09:59:55Z", now)).toBe("just now");
    expect(timeAgo("2026-12-08T09:57:00Z", now)).toBe("3 min ago");
    expect(timeAgo(null, now)).toBe("never");
  });
});

describe("Settings → Terminals", () => {
  beforeEach(() => {
    signIn(["settings:view", "settings:manage"]);
  });

  it("lists terminals with their live status", async () => {
    mockApi([
      device({}),
      device({
        id: "dev-2",
        name: "Back office phone",
        connection: "offline",
        lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
      }),
      device({
        id: "dev-3",
        name: "Till 3 phone",
        state: "attention",
        readerReady: false,
        problems: ["NFC is turned off"],
      }),
    ]);
    renderWithProviders(<TerminalSettings canManage />);

    const list = await screen.findByRole("list", { name: "Payment terminals" });
    const rows = within(list).getAllByRole("listitem");
    expect(within(rows[0]!).getByTestId("terminal-status")).toHaveTextContent("Online · ready");
    expect(within(rows[0]!).getByText("Sara Cashier")).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/76%/)).toBeInTheDocument();
    expect(within(rows[1]!).getByTestId("terminal-status")).toHaveTextContent(
      /Offline.*last seen 10 min ago/,
    );
    expect(within(rows[2]!).getByTestId("terminal-status")).toHaveTextContent("needs attention");
    expect(within(rows[2]!).getByText("NFC is turned off")).toBeInTheDocument();
    expect(screen.getByText(/2 of 3 online/)).toBeInTheDocument();
  });

  it("connects a phone with a one-time code and shows when it is connected", async () => {
    const calls = mockApi(
      [],
      [
        {
          status: "waiting",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          device: null,
        },
        {
          status: "paired",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          device: device({ name: "Till 2" }),
        },
      ],
    );
    const user = userEvent.setup();
    renderWithProviders(<TerminalSettings canManage />);

    await user.click((await screen.findAllByRole("button", { name: /connect a terminal/i }))[0]!);
    await user.type(screen.getByLabelText("Name"), "Till 2");
    await user.click(screen.getByRole("button", { name: /get a code/i }));

    expect(await screen.findByTestId("pairing-code")).toHaveTextContent("ABCD-2345");
    expect(screen.getByRole("textbox", { name: "Server address (for the app)" })).toHaveValue(
      `${window.location.origin}/api/v1`,
    );
    expect(screen.getByText(/cannot reach/i)).toBeInTheDocument();

    expect(await screen.findByText("Till 2 is connected", {}, { timeout: 5000 })).toBeVisible();
    const create = calls.find((c) => c.path === "/devices/pairing-codes")!;
    expect(create.body).toEqual({ name: "Till 2", branchId: "branch-1" });
  }, 10_000);

  it("can turn a terminal off", async () => {
    const calls = mockApi([device({})]);
    const user = userEvent.setup();
    renderWithProviders(<TerminalSettings canManage />);
    await user.click(await screen.findByRole("button", { name: /actions for till 1 phone/i }));
    await user.click(await screen.findByRole("menuitem", { name: /turn off/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PATCH")).toMatchObject({
        path: "/devices/dev-1",
        body: { isActive: false },
      }),
    );
  });

  it("viewers see the status but cannot connect or change terminals", async () => {
    signIn(["settings:view"]);
    mockApi([device({})]);
    renderWithProviders(<TerminalSettings canManage={false} />);
    await screen.findByText("Till 1 phone");
    expect(screen.queryByRole("button", { name: /connect a terminal/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /actions for/i })).not.toBeInTheDocument();
  });
});
