/**
 * Settings → Payments: keys are typed in by an administrator, saved secrets
 * are never shown, only changed fields are sent, and production needs a
 * confirmation.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentSettingsPanel } from "@/components/payments/payment-settings";
import type { CredentialView, PaymentSettings } from "@/lib/api/payment-settings";
import { renderWithProviders, signIn } from "./helpers/render";

function creds(patch: Partial<CredentialView> = {}): CredentialView {
  return {
    merchantId: null,
    keyId: null,
    secretKeySet: false,
    webhookSecretSet: false,
    tapMerchantId: null,
    tapSecretKeySet: false,
    host: "apitest.cybersource.com",
    lastTestAt: null,
    lastTestOk: null,
    lastTestMessage: null,
    updatedAt: null,
    ...patch,
  };
}

function settings(patch: Partial<PaymentSettings> = {}): PaymentSettings {
  return {
    source: "database",
    provider: "visa-acceptance",
    environment: "sandbox",
    currency: "USD",
    tapMode: "disabled",
    problem: null,
    canStoreSecrets: true,
    envHasKeys: false,
    paymentsInProgress: 0,
    credentials: {
      sandbox: creds({ merchantId: "test_merchant", keyId: "key-1234-abcd", secretKeySet: true }),
      production: creds({ host: "api.cybersource.com" }),
    },
    ...patch,
  };
}

const ok = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ success: true, message: "OK", data }), {
    status,
    headers: { "content-type": "application/json" },
  });

function mockApi(initial: PaymentSettings, onPut?: (body: unknown) => Response) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const path = new URL(input, "http://localhost").pathname.replace(/^\/api\/v1/, "");
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === "/payment-settings" && method === "GET") return ok(initial);
      if (path === "/payment-settings" && method === "PUT")
        return onPut ? onPut(body) : ok({ ...initial, ...(body as object) });
      if (path === "/payment-settings/test")
        return ok({
          ok: true,
          message: "Connected: the keys work.",
          testedAt: "2026-12-08T10:00:00Z",
        });
      throw new Error(`Unmocked ${method} ${path}`);
    }),
  );
  return calls;
}

describe("Settings → Payments", () => {
  beforeEach(() => {
    signIn(["settings:view", "settings:manage"]);
  });

  it("shows test mode and never fills in saved secrets", async () => {
    mockApi(settings());
    renderWithProviders(<PaymentSettingsPanel />);
    expect(await screen.findByTestId("mode-badge")).toHaveTextContent("TEST MODE");
    expect(screen.getByLabelText("Merchant ID")).toHaveValue("test_merchant");
    const secret = screen.getByLabelText(/^Secret key/);
    expect(secret).toHaveValue("");
    expect(secret).toHaveAttribute("type", "password");
    expect(secret).toHaveAttribute("placeholder", expect.stringMatching(/saved/));
  });

  it("sends only what changed: a new secret, not the untouched ones", async () => {
    const calls = mockApi(settings());
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsPanel />);
    await user.type(
      await screen.findByLabelText(/^Webhook secret/),
      "  V0VCSE9PS1NFQ1JFVDEyMzQ1Njc4OTA=  ",
    );
    await user.click(screen.getByRole("button", { name: /save payment settings/i }));

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT")!.body as {
      credentials: Record<string, unknown>;
      confirmProduction?: boolean;
    };
    expect(put).toMatchObject({
      provider: "visa-acceptance",
      environment: "sandbox",
      currency: "USD",
    });
    expect(put.credentials.sandbox).toEqual({ webhookSecret: "V0VCSE9PS1NFQ1JFVDEyMzQ1Njc4OTA=" });
    expect(put.credentials.production).toBeUndefined();
    expect(put.confirmProduction).toBeUndefined();
  });

  it("asks before switching to production and then confirms it", async () => {
    const calls = mockApi(settings());
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsPanel />);
    await user.click(await screen.findByRole("radio", { name: /production/i }));
    await user.click(screen.getByRole("button", { name: /save payment settings/i }));

    expect(await screen.findByText("Switch to production?")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
    await user.click(screen.getByRole("button", { name: /yes, take real payments/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({
        environment: "production",
        confirmProduction: true,
      }),
    );
  });

  it("shows the server's reasons when the settings are refused", async () => {
    mockApi(
      settings(),
      () =>
        new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "PAYMENT_SETTINGS_INVALID",
              message: "Enter the production secret key.",
              details: {
                issues: [{ field: "secretKey", message: "Enter the production secret key." }],
              },
            },
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
    );
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsPanel />);
    await user.click(await screen.findByRole("radio", { name: /production/i }));
    await user.click(screen.getByRole("button", { name: /save payment settings/i }));
    await user.click(await screen.findByRole("button", { name: /yes, take real payments/i }));
    expect(await screen.findByText("Not saved")).toBeInTheDocument();
    expect(screen.getAllByText("Enter the production secret key.").length).toBeGreaterThan(0);
  });

  it("tests the connection with the keys", async () => {
    const calls = mockApi(settings());
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsPanel />);
    await user.click(await screen.findByRole("button", { name: /test connection/i }));
    expect(await screen.findByText(/the keys work/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/payment-settings/test")?.body).toEqual({
      environment: "sandbox",
    });
  });

  it("warns when the server has no encryption key", async () => {
    mockApi(settings({ canStoreSecrets: false }));
    renderWithProviders(<PaymentSettingsPanel />);
    expect(await screen.findByText(/cannot store secret keys yet/)).toBeInTheDocument();
  });
});
