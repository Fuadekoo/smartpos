/**
 * Payment terminals (phones running the tap-to-phone app).
 *
 * Pairing: Settings → Terminals makes a one-time code (10 minutes, single
 * use; only its SHA-256 is stored). The app, signed in as a seller, sends it
 * with its install id (POST /devices/pair) and becomes a paired terminal.
 * Only paired, active terminals can fetch the payment key, list or claim
 * payments. A result for a payment already claimed is always accepted: money
 * may have moved, even if the phone was disabled meanwhile.
 *
 * Status: the app sends a heartbeat every 20 seconds and on every change
 * (state, reader readiness, problems, battery). A terminal heard from in the
 * last minute is online.
 */
import { createHash, randomInt } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import {
  paymentDeviceRepository,
  type PaymentDeviceRecord,
} from '../repositories/paymentDevice.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, canAccessBranch } from '../utils/branchAccess.js';
import { formatMoney } from '../utils/decimal.js';
import {
  DEVICE_STATES,
  type CreatePairingCodeInput,
  type HeartbeatInput,
  type PairDeviceInput,
  type UpdateDeviceInput,
} from '../validators/device.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

export const HEARTBEAT_SECONDS = 20;
/** Three missed heartbeats: offline. */
export const ONLINE_SECONDS = 60;
export const PAIRING_CODE_MINUTES = 10;
/** Requests from the phone also count as "seen"; write at most this often. */
const TOUCH_EVERY_MS = 10_000;

/** No 0/O, 1/I/L: easy to read aloud and type on a phone. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

type DeviceState = (typeof DEVICE_STATES)[number];

interface ReportedStatus {
  state?: DeviceState;
  paymentId?: string | null;
  readerReady?: boolean;
  readerName?: string | null;
  problems?: string[];
  batteryPercent?: number | null;
  charging?: boolean | null;
}

const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) =>
  createHash('sha256').update(normalizeCode(code), 'utf8').digest('hex');

function newCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

const fullName = (u: { id: string; firstName: string; lastName: string }) => ({
  id: u.id,
  name: `${u.firstName} ${u.lastName}`.trim(),
});

function asStatus(value: Prisma.JsonValue | null): ReportedStatus {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as ReportedStatus)
    : {};
}

export function toDeviceDto(
  d: PaymentDeviceRecord,
  currentPayment: { id: string; amount: string; currency: string } | null = null,
  now = Date.now(),
) {
  const status = asStatus(d.status);
  const online = !!d.lastSeenAt && now - d.lastSeenAt.getTime() <= ONLINE_SECONDS * 1000;
  return {
    id: d.id,
    deviceId: d.deviceId,
    name: d.name,
    branch: d.branch,
    isActive: d.isActive,
    connection: d.lastSeenAt
      ? online
        ? ('online' as const)
        : ('offline' as const)
      : ('never' as const),
    /** The last state the phone reported; only meaningful while online. */
    state: online && status.state && DEVICE_STATES.includes(status.state) ? status.state : null,
    readerReady: online && status.readerReady === true,
    readerName: status.readerName ?? null,
    problems: Array.isArray(status.problems) ? status.problems : [],
    batteryPercent: typeof status.batteryPercent === 'number' ? status.batteryPercent : null,
    charging: typeof status.charging === 'boolean' ? status.charging : null,
    currentPayment,
    lastSeenAt: d.lastSeenAt,
    lastUser: d.lastUser ? fullName(d.lastUser) : null,
    lastIp: d.lastIp,
    model: d.model,
    osVersion: d.osVersion,
    appVersion: d.appVersion,
    pairedAt: d.pairedAt,
    pairedBy: fullName(d.pairedBy),
  };
}

async function withPayments(devices: PaymentDeviceRecord[]) {
  const active = await paymentDeviceRepository.activePayments(devices.map((d) => d.deviceId));
  const byDevice = new Map(
    active.map((p) => [
      p.claimedDeviceId,
      { id: p.id, amount: formatMoney(p.amount), currency: p.currency },
    ]),
  );
  const now = Date.now();
  return devices.map((d) => toDeviceDto(d, byDevice.get(d.deviceId) ?? null, now));
}

/** A terminal the user may manage: its branch, or unassigned. */
function assertCanManage(actor: AuthUser, device: PaymentDeviceRecord) {
  if (device.branchId && !canAccessBranch(actor, device.branchId)) {
    throw AppError.notFound('Terminal');
  }
}

async function loadDevice(id: string, actor: AuthUser) {
  const device = await paymentDeviceRepository.findById(id);
  if (!device) throw AppError.notFound('Terminal');
  assertCanManage(actor, device);
  return device;
}

export const deviceService = {
  async list(actor: AuthUser) {
    const where: Prisma.PaymentDeviceWhereInput = actor.hasAllBranchAccess
      ? {}
      : { OR: [{ branchId: null }, { branchId: { in: [...actor.branchIds] } }] };
    return withPayments(await paymentDeviceRepository.list(where));
  },

  async get(id: string, actor: AuthUser) {
    const [dto] = await withPayments([await loadDevice(id, actor)]);
    return dto!;
  },

  /** Settings → Terminals → Connect: the code is shown once, only its hash is kept. */
  async createPairingCode(input: CreatePairingCodeInput, actor: AuthUser, ctx: RequestContext) {
    const branchId = input.branchId ?? null;
    if (branchId) assertBranchAccess(actor, branchId);
    await paymentDeviceRepository.deleteExpiredCodes(new Date(Date.now() - 24 * 3600_000));

    const expiresAt = new Date(Date.now() + PAIRING_CODE_MINUTES * 60_000);
    // A clash between two live codes is near impossible; retry once anyway.
    for (let attempt = 0; ; attempt++) {
      const code = newCode();
      try {
        const row = await paymentDeviceRepository.createCode({
          codeHash: hashCode(code),
          name: input.name ?? null,
          branchId,
          createdById: actor.id,
          expiresAt,
        });
        await auditService.recordSafely(ctx, {
          action: AUDIT_ACTIONS.DEVICE_PAIRING_CODE_CREATED,
          entityType: 'PaymentDevice',
          entityId: null,
          branchId,
          metadata: { pairingId: row.id, name: input.name ?? null },
        });
        return { id: row.id, code, name: row.name, branchId, expiresAt };
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2002' || attempt > 2) throw error;
      }
    }
  },

  /** The connect dialog polls this until the phone has used the code. */
  async pairingStatus(id: string, actor: AuthUser) {
    const row = await paymentDeviceRepository.findCodeById(id);
    if (!row || (row.createdById !== actor.id && !actor.isAdmin)) {
      throw AppError.notFound('Pairing code');
    }
    if (row.usedAt && row.usedByDeviceId) {
      const device = await paymentDeviceRepository.findByDeviceId(row.usedByDeviceId);
      const [dto] = device ? await withPayments([device]) : [null];
      return { status: 'paired' as const, expiresAt: row.expiresAt, device: dto ?? null };
    }
    return {
      status: row.expiresAt.getTime() <= Date.now() ? ('expired' as const) : ('waiting' as const),
      expiresAt: row.expiresAt,
      device: null,
    };
  },

  /** Phone: turns this install into a paired terminal. */
  async pair(input: PairDeviceInput, actor: AuthUser, ctx: RequestContext) {
    const invalid = () =>
      AppError.unprocessable(
        'INVALID_PAIRING_CODE',
        'This code is wrong, used or expired. Make a new one in Settings → Terminals.',
      );
    const row = await paymentDeviceRepository.findCodeByHash(hashCode(input.code));
    if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) throw invalid();
    // The phone's user must work in the terminal's branch.
    if (row.branchId) assertBranchAccess(actor, row.branchId);
    if (!(await paymentDeviceRepository.useCode(row.id, input.deviceId))) throw invalid();

    const device = await paymentDeviceRepository.upsertPaired({
      deviceId: input.deviceId,
      name: row.name ?? input.name ?? input.model ?? 'Payment terminal',
      branchId: row.branchId,
      pairedById: actor.id,
      model: input.model ?? null,
      osVersion: input.osVersion ?? null,
      appVersion: input.appVersion ?? null,
      lastIp: ctx.ipAddress,
    });
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.DEVICE_PAIRED,
      entityType: 'PaymentDevice',
      entityId: device.id,
      branchId: device.branchId,
      metadata: { deviceId: device.deviceId, name: device.name, model: device.model },
    });
    return toDeviceDto(device);
  },

  /** Phone: "I am alive", with what it is doing and what is wrong. */
  async heartbeat(input: HeartbeatInput, actor: AuthUser, ctx: RequestContext) {
    const device = await deviceService.requirePaired(input.deviceId, actor, ctx, {
      touch: false,
      allowDisabled: true,
    });
    const status: ReportedStatus = {
      state: input.state,
      paymentId: input.paymentId ?? null,
      readerReady: input.readerReady,
      readerName: input.readerName ?? null,
      problems: input.problems,
      batteryPercent: input.batteryPercent ?? null,
      charging: input.charging ?? null,
    };
    await paymentDeviceRepository.touch(input.deviceId, {
      lastUserId: actor.id,
      lastIp: ctx.ipAddress,
      status: status as Prisma.InputJsonValue,
      ...(input.appVersion ? { appVersion: input.appVersion } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.osVersion ? { osVersion: input.osVersion } : {}),
    });
    if (!device.isActive) throw disabledError();
    return {
      id: device.id,
      name: device.name,
      branch: device.branch,
      serverTime: new Date(),
      nextHeartbeatSeconds: HEARTBEAT_SECONDS,
    };
  },

  async update(id: string, input: UpdateDeviceInput, actor: AuthUser, ctx: RequestContext) {
    const device = await loadDevice(id, actor);
    if (input.branchId) assertBranchAccess(actor, input.branchId);
    const updated = await paymentDeviceRepository.update(id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    });
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.DEVICE_UPDATED,
      entityType: 'PaymentDevice',
      entityId: id,
      branchId: updated.branchId,
      metadata: {
        deviceId: device.deviceId,
        before: { name: device.name, branchId: device.branchId, isActive: device.isActive },
        after: { name: updated.name, branchId: updated.branchId, isActive: updated.isActive },
      },
    });
    const [dto] = await withPayments([updated]);
    return dto!;
  },

  /** Forget the phone: it must be paired again with a new code. */
  async remove(id: string, actor: AuthUser, ctx: RequestContext) {
    const device = await loadDevice(id, actor);
    await paymentDeviceRepository.delete(id);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.DEVICE_UNPAIRED,
      entityType: 'PaymentDevice',
      entityId: id,
      branchId: device.branchId,
      metadata: { deviceId: device.deviceId, name: device.name },
    });
  },

  /**
   * Used by the tap-to-phone endpoints: the phone must be a paired, active
   * terminal, and its user must work in its branch. Also marks it as seen.
   */
  async requirePaired(
    deviceId: string,
    actor: AuthUser,
    ctx: RequestContext,
    options: { touch?: boolean; allowDisabled?: boolean } = {},
  ): Promise<PaymentDeviceRecord> {
    const device = await paymentDeviceRepository.findByDeviceId(deviceId);
    if (!device) {
      throw new AppError(
        403,
        'DEVICE_NOT_PAIRED',
        'This phone is not connected to the POS. Connect it with a code from Settings → Terminals.',
      );
    }
    if (!device.isActive && !options.allowDisabled) throw disabledError();
    if (device.branchId && !canAccessBranch(actor, device.branchId)) {
      throw new AppError(
        403,
        'BRANCH_ACCESS_DENIED',
        `This terminal belongs to ${device.branch?.name ?? 'another branch'}; you do not work there`,
      );
    }
    const stale = !device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > TOUCH_EVERY_MS;
    if (options.touch !== false && (stale || device.lastUser?.id !== actor.id)) {
      await paymentDeviceRepository.touch(deviceId, {
        lastUserId: actor.id,
        lastIp: ctx.ipAddress,
      });
    }
    return device;
  },
};

function disabledError() {
  return new AppError(
    403,
    'DEVICE_DISABLED',
    'This terminal has been turned off in Settings → Terminals. Ask a manager to turn it back on.',
  );
}
