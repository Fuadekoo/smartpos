import { api } from "./client";

/**
 * Settings → Payments: card gateway keys typed in by an administrator, one set
 * for test mode (sandbox) and one for production. Secret values are
 * write-only: the API only says whether one is saved.
 */

export type GatewayProvider = "disabled" | "mock" | "visa-acceptance";
export type GatewayEnvironment = "sandbox" | "production";
export type TapMode = "disabled" | "mock" | "sdk";

export interface CredentialView {
  merchantId: string | null;
  keyId: string | null;
  secretKeySet: boolean;
  webhookSecretSet: boolean;
  tapMerchantId: string | null;
  tapSecretKeySet: boolean;
  host: string;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
}

export interface PaymentSettings {
  source: "env" | "database";
  provider: GatewayProvider;
  environment: GatewayEnvironment;
  currency: string | null;
  tapMode: TapMode;
  problem: string | null;
  canStoreSecrets: boolean;
  envHasKeys: boolean;
  paymentsInProgress: number;
  credentials: Record<GatewayEnvironment, CredentialView>;
}

/** Leave a field out to keep the saved value; "" removes it. */
export interface CredentialInput {
  merchantId?: string;
  keyId?: string;
  secretKey?: string;
  webhookSecret?: string;
  tapMerchantId?: string;
  tapSecretKey?: string;
}

export interface PaymentSettingsUpdate {
  provider: GatewayProvider;
  environment: GatewayEnvironment;
  currency: string | null;
  tapMode: TapMode;
  credentials: Partial<Record<GatewayEnvironment, CredentialInput>>;
  confirmProduction?: boolean;
}

export interface ConnectionTest {
  ok: boolean;
  message: string;
  testedAt: string;
}

/** One problem with the settings, from a 422 PAYMENT_SETTINGS_INVALID. */
export interface SettingsIssue {
  field: string;
  message: string;
}

export const paymentSettingsApi = {
  get: () => api.get<PaymentSettings>("/payment-settings"),
  update: (body: PaymentSettingsUpdate) => api.put<PaymentSettings>("/payment-settings", body),
  test: (environment: GatewayEnvironment, credentials?: CredentialInput) =>
    api.post<ConnectionTest>("/payment-settings/test", { environment, credentials }),
};
