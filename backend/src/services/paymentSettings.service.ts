/**
 * Settings → Payments: the card gateway keys are typed in by an administrator
 * and kept in the database (secrets encrypted, see utils/secretBox.ts), one
 * set for test mode (sandbox) and one for production. A switch chooses which
 * set is used. Secret values are write-only: the API only says whether one is
 * saved, never what it is, and they are never logged or put in the audit log.
 */
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { secretBox } from '../utils/secretBox.js';
import type {
  CredentialInput,
  TestPaymentSettingsInput,
  UpdatePaymentSettingsInput,
} from '../validators/paymentSettings.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { CybersourceHttpError, CybersourceNetworkError } from './payments/cybersourceClient.js';
import {
  configIssues,
  GATEWAY_HOSTS,
  type GatewayEnvironment,
  paymentConfig,
  type PaymentRuntimeConfig,
  reloadPaymentConfig,
} from './payments/paymentConfig.js';
import { buildVisaAcceptanceProvider } from './payments/providerFactory.js';

type CredentialRow = Awaited<ReturnType<typeof prisma.paymentGatewayCredential.findUnique>>;

const ENVIRONMENTS: GatewayEnvironment[] = ['sandbox', 'production'];
const SECRET_FIELDS = ['secretKey', 'webhookSecret', 'tapSecretKey'] as const;
const PLAIN_FIELDS = ['merchantId', 'keyId', 'tapMerchantId'] as const;
const SEALED: Record<
  (typeof SECRET_FIELDS)[number],
  'secretKeyEnc' | 'webhookSecretEnc' | 'tapSecretKeyEnc'
> = {
  secretKey: 'secretKeyEnc',
  webhookSecret: 'webhookSecretEnc',
  tapSecretKey: 'tapSecretKeyEnc',
};

interface PlainCredentials {
  merchantId: string | null;
  keyId: string | null;
  secretKey: string | null;
  webhookSecret: string | null;
  tapMerchantId: string | null;
  tapSecretKey: string | null;
}

function openOrNull(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    return secretBox.open(sealed);
  } catch {
    return null;
  }
}

/** The saved keys for one environment, decrypted (server side only). */
function decrypt(row: CredentialRow): PlainCredentials {
  return {
    merchantId: row?.merchantId ?? null,
    keyId: row?.keyId ?? null,
    secretKey: openOrNull(row?.secretKeyEnc),
    webhookSecret: openOrNull(row?.webhookSecretEnc),
    tapMerchantId: row?.tapMerchantId ?? null,
    tapSecretKey: openOrNull(row?.tapSecretKeyEnc),
  };
}

/** Saved values with the typed changes applied (undefined keeps a value). */
function merge(saved: PlainCredentials, input: CredentialInput | undefined): PlainCredentials {
  if (!input) return saved;
  const out = { ...saved };
  for (const field of [...PLAIN_FIELDS, ...SECRET_FIELDS]) {
    const value = input[field];
    if (value !== undefined) out[field] = value;
  }
  return out;
}

function changedFields(saved: PlainCredentials, next: PlainCredentials): string[] {
  return [...PLAIN_FIELDS, ...SECRET_FIELDS].filter((f) => saved[f] !== next[f]);
}

function view(row: CredentialRow, environment: GatewayEnvironment) {
  return {
    merchantId: row?.merchantId ?? null,
    keyId: row?.keyId ?? null,
    secretKeySet: !!row?.secretKeyEnc,
    webhookSecretSet: !!row?.webhookSecretEnc,
    tapMerchantId: row?.tapMerchantId ?? null,
    tapSecretKeySet: !!row?.tapSecretKeyEnc,
    host: GATEWAY_HOSTS[environment],
    lastTestAt: row?.lastTestAt ?? null,
    lastTestOk: row?.lastTestOk ?? null,
    lastTestMessage: row?.lastTestMessage ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

async function loadRows() {
  const rows = await prisma.paymentGatewayCredential.findMany({
    where: { environment: { in: ENVIRONMENTS } },
  });
  const byEnv = new Map(rows.map((r) => [r.environment, r]));
  return { sandbox: byEnv.get('sandbox') ?? null, production: byEnv.get('production') ?? null };
}

/** Card payments that are not finished yet (switching mid-payment would strand them). */
function paymentsInProgress() {
  return prisma.cardPayment.count({ where: { status: 'PENDING' } });
}

function describeTestFailure(error: unknown): string {
  if (error instanceof CybersourceHttpError) {
    if (error.status === 401) {
      return 'The gateway refused these keys (401). Check the merchant ID, key ID and secret key, and that they are for this environment.';
    }
    if (error.status === 403) {
      return 'The keys work but this merchant account is not allowed to use the card form (403). Ask Visa Acceptance to enable Microform.';
    }
    const reason = typeof error.body?.message === 'string' ? `: ${error.body.message}` : '';
    return `The gateway answered with an error (${error.status})${reason}`.slice(0, 255);
  }
  if (error instanceof CybersourceNetworkError) {
    return 'The gateway could not be reached. Check the server’s internet connection.';
  }
  return 'The gateway gave an unexpected answer.';
}

const MODE_LABEL: Record<GatewayEnvironment, string> = {
  sandbox: 'test',
  production: 'production',
};

/** The boot checks speak in .env names; the settings screen speaks in fields. */
function friendlyIssue(
  issue: { path: string; message: string },
  environment: GatewayEnvironment,
): { field: string; message: string } {
  const mode = MODE_LABEL[environment];
  const messages: Record<string, [string, string]> = {
    VA_MERCHANT_ID: ['merchantId', `Enter the ${mode} merchant ID.`],
    VA_KEY_ID: ['keyId', `Enter the ${mode} key ID.`],
    VA_SECRET_KEY: ['secretKey', `Enter the ${mode} secret key.`],
    VA_WEBHOOK_SECRET: [
      'webhookSecret',
      'Production needs the webhook secret, so payment notifications from Visa can be verified.',
    ],
    PAYMENT_PROVIDER: [
      'provider',
      'The card simulator is for test mode only. Choose Visa Acceptance for production.',
    ],
    TAP_TO_PHONE_MODE: [
      'tapMode',
      'Simulated phone taps are for test mode only. Choose Visa Tap to Pay for production.',
    ],
    VA_TAP_MERCHANT_ID: ['tapMerchantId', `Tap to phone needs a merchant ID (${mode}).`],
    VA_TAP_SECRET_KEY: [
      'tapSecretKey',
      `Tap to phone needs the ${mode} Acceptance Devices secret key.`,
    ],
  };
  const known = messages[issue.path];
  if (known) return { field: known[0], message: known[1] };
  // Server settings (e.g. https origins for production) stay as they are.
  return { field: issue.path, message: `${issue.message} (server setting in .env)` };
}

export const paymentSettingsService = {
  async get() {
    const [rows, inProgress] = await Promise.all([loadRows(), paymentsInProgress()]);
    const c = paymentConfig();
    const settings = await prisma.paymentGatewaySettings.findUnique({ where: { id: 1 } });
    return {
      source: c.source,
      // What is saved (even if it cannot run: then `problem` says why).
      provider: (settings?.provider as PaymentRuntimeConfig['provider']) ?? c.provider,
      environment: (settings?.environment as GatewayEnvironment) ?? c.environment,
      currency: settings ? settings.currency : c.currency,
      tapMode: (settings?.tapMode as PaymentRuntimeConfig['tapMode']) ?? c.tapMode,
      problem: c.problem,
      canStoreSecrets: secretBox.canEncrypt(),
      envHasKeys: !!(env.VA_SECRET_KEY || env.VA_TAP_SECRET_KEY || env.VA_WEBHOOK_SECRET),
      paymentsInProgress: inProgress,
      credentials: {
        sandbox: view(rows.sandbox, 'sandbox'),
        production: view(rows.production, 'production'),
      },
    };
  },

  async update(input: UpdatePaymentSettingsInput, actor: AuthUser, ctx: RequestContext) {
    const rows = await loadRows();
    const before = await prisma.paymentGatewaySettings.findUnique({ where: { id: 1 } });
    const current = paymentConfig();
    const saved = { sandbox: decrypt(rows.sandbox), production: decrypt(rows.production) };
    const next = {
      sandbox: merge(saved.sandbox, input.credentials.sandbox),
      production: merge(saved.production, input.credentials.production),
    };

    const switchingToProduction =
      input.environment === 'production' &&
      (before?.environment ?? current.environment) !== 'production';
    if (switchingToProduction && !input.confirmProduction) {
      throw AppError.unprocessable(
        'CONFIRM_PRODUCTION',
        'Switching to production takes real money: confirm it first',
      );
    }

    // The settings that would run: checked exactly like the .env file at boot.
    const keys = next[input.environment];
    const candidate: PaymentRuntimeConfig = {
      source: 'database',
      provider: input.provider,
      environment: input.environment,
      currency: input.currency ?? null,
      host: GATEWAY_HOSTS[input.environment],
      ...keys,
      tapMode: input.tapMode,
      problem: null,
      version: null,
    };
    const issues = configIssues(candidate)
      // The hosts are chosen by the environment here, never typed.
      .filter((i) => i.path !== 'VA_HOST')
      .map((i) => friendlyIssue(i, input.environment));
    if (issues.length > 0) {
      throw AppError.unprocessable(
        'PAYMENT_SETTINGS_INVALID',
        issues.map((i) => i.message).join(' '),
        { issues },
      );
    }

    // Never switch gateway or environment while a card payment is under way.
    const gatewayChanges =
      input.provider !== (before?.provider ?? current.provider) ||
      input.environment !== (before?.environment ?? current.environment) ||
      input.tapMode !== (before?.tapMode ?? current.tapMode) ||
      changedFields(saved[input.environment], next[input.environment]).length > 0;
    if (gatewayChanges && (await paymentsInProgress()) > 0) {
      throw new AppError(
        409,
        'PAYMENTS_IN_PROGRESS',
        'A card payment is still in progress. Wait until it finishes (Card payments), then save again.',
      );
    }

    const changes: Record<string, string[]> = {};
    for (const environment of ENVIRONMENTS) {
      const fields = changedFields(saved[environment], next[environment]);
      if (fields.length > 0) changes[environment] = fields;
    }
    const needsSealing = ENVIRONMENTS.some((e) =>
      SECRET_FIELDS.some((f) => next[e][f] && next[e][f] !== saved[e][f]),
    );
    if (needsSealing) secretBox.assertReady();

    await prisma.$transaction(async (tx) => {
      for (const environment of ENVIRONMENTS) {
        const fields = changes[environment];
        if (!fields) continue;
        const data: Record<string, string | null | Date | boolean> = { updatedById: actor.id };
        for (const f of fields) {
          if ((PLAIN_FIELDS as readonly string[]).includes(f)) {
            data[f] = next[environment][f as (typeof PLAIN_FIELDS)[number]];
          } else {
            const value = next[environment][f as (typeof SECRET_FIELDS)[number]];
            data[SEALED[f as (typeof SECRET_FIELDS)[number]]] = value
              ? secretBox.seal(value)
              : null;
          }
        }
        // New keys: the last connection test no longer applies.
        Object.assign(data, { lastTestAt: null, lastTestOk: null, lastTestMessage: null });
        await tx.paymentGatewayCredential.upsert({
          where: { environment },
          create: { environment, ...data },
          update: data,
        });
      }
      await tx.paymentGatewaySettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          provider: input.provider,
          environment: input.environment,
          currency: input.currency ?? null,
          tapMode: input.tapMode,
          updatedById: actor.id,
        },
        update: {
          provider: input.provider,
          environment: input.environment,
          currency: input.currency ?? null,
          tapMode: input.tapMode,
          updatedById: actor.id,
        },
      });
    });

    const applied = await reloadPaymentConfig();
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.PAYMENT_SETTINGS_UPDATED,
      entityType: 'PaymentSettings',
      entityId: null,
      branchId: null,
      // Names of the changed keys only, never their values.
      metadata: {
        before: {
          provider: before?.provider ?? current.provider,
          environment: before?.environment ?? current.environment,
          tapMode: before?.tapMode ?? current.tapMode,
          currency: before ? before.currency : current.currency,
          source: current.source,
        },
        after: {
          provider: input.provider,
          environment: input.environment,
          tapMode: input.tapMode,
          currency: input.currency ?? null,
        },
        changedKeys: changes,
      },
    });
    logger.info('Card payment settings changed', {
      provider: applied.provider,
      environment: applied.environment,
      tapMode: applied.tapMode,
      userId: actor.id,
    });
    return this.get();
  },

  /**
   * Asks the gateway for a card form session with these keys: proves the
   * merchant ID, key ID and secret key work for this environment. Moves no money.
   */
  async test(input: TestPaymentSettingsInput) {
    const row = await prisma.paymentGatewayCredential.findUnique({
      where: { environment: input.environment },
    });
    const keys = merge(decrypt(row), input.credentials);
    const testedAt = new Date();
    if (!keys.merchantId || !keys.keyId || !keys.secretKey) {
      return {
        ok: false,
        message: 'Enter the merchant ID, key ID and secret key first.',
        testedAt,
      };
    }
    let ok = false;
    let message: string;
    try {
      await buildVisaAcceptanceProvider({
        host: GATEWAY_HOSTS[input.environment],
        merchantId: keys.merchantId,
        keyId: keys.keyId,
        secretKey: keys.secretKey,
      }).createCaptureContext();
      ok = true;
      message = `Connected to ${GATEWAY_HOSTS[input.environment]}: the keys work.`;
    } catch (error) {
      message = describeTestFailure(error);
    }
    // Only remember results for the saved keys.
    const testedSaved =
      !!row && (!input.credentials || changedFields(decrypt(row), keys).length === 0);
    if (testedSaved) {
      await prisma.paymentGatewayCredential.update({
        where: { environment: input.environment },
        data: { lastTestAt: testedAt, lastTestOk: ok, lastTestMessage: message.slice(0, 255) },
      });
    }
    return { ok, message, testedAt };
  },
};
