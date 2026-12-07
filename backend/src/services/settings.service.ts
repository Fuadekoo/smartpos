import { z } from 'zod';
import type { Db } from '../config/database.js';
import { logger } from '../config/logger.js';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { settingsRepository } from '../repositories/settings.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess } from '../utils/branchAccess.js';
import { withTransaction } from '../utils/transaction.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

/**
 * Business settings registry. Every setting has a schema, a safe default and
 * a description. Reads never fail (malformed stored values fall back to the
 * default); writes are validated strictly. Branch rows override the global
 * value for that branch.
 */
const decimalText = z
  .union([
    z.string().regex(/^\d+(\.\d{1,4})?$/, 'Use a non-negative decimal'),
    z.number().nonnegative(),
  ])
  .transform(String);
const nullableText = (max: number) => z.string().trim().max(max).nullable();
const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #4f46e5')
  .transform((v) => v.toLowerCase());

/** Default look: green brand on a neutral sidebar (matches the built-in stylesheet). */
const DEFAULT_APPEARANCE = {
  brandColor: '#16a34a',
  sidebarColor: null,
  backgroundColor: null,
  activeItem: 'subtle',
  groupIcons: false,
  layout: 'inset',
} as const;

const SETTINGS = {
  'business.profile': {
    description: 'Business details printed on receipts and invoices',
    branchOverride: false,
    schema: z
      .object({
        name: z.string().trim().min(1).max(200).default('My Supermarket'),
        legalName: nullableText(200).default(null),
        tinNumber: nullableText(50).default(null),
        address: nullableText(255).default(null),
        phone: nullableText(30).default(null),
        email: z.email().nullable().default(null),
      })
      .strict(),
    fallback: {
      name: 'My Supermarket',
      legalName: null,
      tinNumber: null,
      address: null,
      phone: null,
      email: null,
    },
  },
  currency: {
    description: 'Operating currency',
    branchOverride: false,
    schema: z
      .object({
        code: z.string().length(3).toUpperCase().default('ETB'),
        symbol: z.string().min(1).max(5).default('Br'),
        decimals: z.number().int().min(0).max(3).default(2),
      })
      .strict(),
    fallback: { code: 'ETB', symbol: 'Br', decimals: 2 },
  },
  'tax.pricesIncludeTax': {
    description: 'Whether product selling prices already include tax',
    branchOverride: false,
    schema: z.boolean(),
    fallback: false,
  },
  'sales.allowCreditSales': {
    description: 'Allow selling on customer credit',
    branchOverride: true,
    schema: z.boolean(),
    fallback: true,
  },
  'sales.cancellationRequiresAuthorization': {
    description: 'Completed sales can only be cancelled with supervisor authorization',
    branchOverride: true,
    schema: z.boolean(),
    fallback: true,
  },
  'sales.returnWindowDays': {
    description: 'Days after purchase that returns are accepted',
    branchOverride: true,
    schema: z.number().int().min(0).max(365),
    fallback: 7,
  },
  'pos.requireOpenShift': {
    description: 'Cashiers must open a cash shift before selling',
    branchOverride: true,
    schema: z.boolean(),
    fallback: true,
  },
  loyalty: {
    description: 'Customer loyalty programme',
    branchOverride: false,
    schema: z
      .object({
        enabled: z.boolean().default(false),
        pointsPerCurrencyUnit: decimalText.default('0'),
        redeemValuePerPoint: decimalText.default('1'),
      })
      .strict(),
    fallback: { enabled: false, pointsPerCurrencyUnit: '0', redeemValuePerPoint: '1' },
  },
  receipt: {
    description: 'Receipt layout options',
    branchOverride: true,
    schema: z
      .object({
        header: nullableText(200).default(null),
        footer: nullableText(200).default('Thank you for shopping with us!'),
        showTaxBreakdown: z.boolean().default(true),
      })
      .strict(),
    fallback: { header: null, footer: 'Thank you for shopping with us!', showTaxBreakdown: true },
  },
  branding: {
    description: 'Company logo shown in the app, on the sign-in page and on receipts (public)',
    branchOverride: false,
    schema: z
      .object({
        // A small image embedded as a data URL (the app resizes uploads to ≤ 512 px).
        logo: z
          .string()
          .regex(
            /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/,
            'Use a PNG, JPEG, WebP or SVG image',
          )
          .max(700_000, 'The logo must be smaller than 500 KB')
          .nullable()
          .default(null),
      })
      .strict(),
    fallback: { logo: null },
  },
  appearance: {
    description: 'Colours and layout of the app for every user (public, shown on the login page)',
    branchOverride: false,
    schema: z
      .object({
        brandColor: hexColor.default(DEFAULT_APPEARANCE.brandColor),
        // null = the built-in neutral sidebar / background.
        sidebarColor: hexColor.nullable().default(null),
        backgroundColor: hexColor.nullable().default(null),
        activeItem: z.enum(['subtle', 'solid']).default('subtle'),
        groupIcons: z.boolean().default(false),
        layout: z.enum(['inset', 'sidebar', 'floating']).default('inset'),
      })
      .strict(),
    fallback: DEFAULT_APPEARANCE,
  },
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]['schema']>;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

/** Audit copy of a value: embedded images are summarised, not stored again in the log. */
function auditValue(value: unknown): Prisma.InputJsonValue {
  const replace = (v: unknown): unknown => {
    if (typeof v === 'string' && v.startsWith('data:image/')) {
      return `[image, ${Math.round((v.length * 3) / 4 / 1024)} KB]`;
    }
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replace(x)]));
    }
    return v;
  };
  return replace(value) as Prisma.InputJsonValue;
}

function definition(key: string) {
  if (!(key in SETTINGS)) throw AppError.notFound(`Setting "${key}"`);
  return { key: key as SettingKey, ...SETTINGS[key as SettingKey] };
}

function readValue(key: SettingKey, raw: unknown): unknown {
  const def = SETTINGS[key];
  if (raw === undefined || raw === null) return def.fallback;
  const parsed = def.schema.safeParse(raw);
  if (!parsed.success) {
    logger.warn('Invalid business setting, using default', { key });
    return def.fallback;
  }
  return parsed.data;
}

export const settingsService = {
  async get<K extends SettingKey>(
    key: K,
    branchId?: string | null,
    db?: Db,
  ): Promise<SettingValue<K>> {
    return readValue(key, await settingsRepository.find(key, branchId, db)) as SettingValue<K>;
  },

  /** All settings with their global value, default and branch overrides (visible branches only). */
  async list(actor: AuthUser) {
    const rows = await settingsRepository.listAll();
    return SETTING_KEYS.map((key) => {
      const def = SETTINGS[key];
      const global = rows.find((r) => r.key === key && r.branchId === null);
      return {
        key,
        description: def.description,
        branchOverride: def.branchOverride,
        value: readValue(key, global?.value),
        default: def.fallback,
        isDefault: !global,
        updatedAt: global?.updatedAt ?? null,
        overrides: rows
          .filter((r) => r.key === key && r.branchId !== null)
          .filter((r) => actor.hasAllBranchAccess || actor.branchIds.includes(r.branchId!))
          .map((r) => ({
            branchId: r.branchId!,
            branch: r.branch,
            value: readValue(key, r.value),
            updatedAt: r.updatedAt,
          })),
      };
    });
  },

  async getOne(key: string, branchId: string | undefined, actor: AuthUser) {
    const def = definition(key);
    if (branchId) assertBranchAccess(actor, branchId);
    return {
      key: def.key,
      description: def.description,
      branchId: branchId ?? null,
      value: await settingsService.get(def.key, branchId ?? null),
      default: def.fallback,
    };
  },

  /** Validates and stores a setting (global, or a branch override when allowed). */
  async update(
    key: string,
    value: unknown,
    branchId: string | undefined,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const def = definition(key);
    if (branchId) {
      if (!def.branchOverride)
        throw AppError.unprocessable('NO_BRANCH_OVERRIDE', `"${key}" cannot be set per branch`);
      assertBranchAccess(actor, branchId);
      if (!(await branchRepository.findBasic(branchId))) throw AppError.notFound('Branch');
    }
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) {
      throw AppError.validation(
        'Invalid setting value',
        parsed.error.issues.map((i) => ({
          location: 'body',
          path: ['value', ...i.path].join('.'),
          message: i.message,
          code: i.code,
        })),
      );
    }
    await withTransaction(async (tx) => {
      const previous = await settingsRepository.findRow(def.key, branchId ?? null, tx);
      await settingsRepository.upsert(
        def.key,
        branchId ?? null,
        parsed.data as Prisma.InputJsonValue,
        def.description,
        actor.id,
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SETTING_UPDATED,
        entityType: 'BusinessSetting',
        entityId: def.key,
        branchId: branchId ?? null,
        oldValues: { value: auditValue(previous?.value ?? null) },
        newValues: { value: auditValue(parsed.data) },
      });
    });
    return settingsService.getOne(def.key, branchId, actor);
  },

  /** Removes a branch override, or resets the global value to its default. */
  async reset(key: string, branchId: string | undefined, actor: AuthUser, ctx: RequestContext) {
    const def = definition(key);
    if (branchId) assertBranchAccess(actor, branchId);
    await withTransaction(async (tx) => {
      const removed = await settingsRepository.remove(def.key, branchId ?? null, tx);
      if (removed) {
        await auditService.record(tx, ctx, {
          action: AUDIT_ACTIONS.SETTING_UPDATED,
          entityType: 'BusinessSetting',
          entityId: def.key,
          branchId: branchId ?? null,
          metadata: { reset: true },
        });
      }
    });
    return settingsService.getOne(def.key, branchId, actor);
  },
};
