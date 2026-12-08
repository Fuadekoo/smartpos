import { z } from 'zod';
import { uuidSchema } from './common.validator.js';
import { deviceIdSchema } from './tapToPhone.validator.js';

/** States the phone reports in its heartbeat. */
export const DEVICE_STATES = ['idle', 'busy', 'setup', 'attention', 'error'] as const;

const deviceName = z.string().trim().min(1).max(80);

export const createPairingCodeSchema = z
  .object({
    name: deviceName
      .optional()
      .openapi({ description: 'Name to give the terminal, e.g. "Till 2"' }),
    branchId: uuidSchema.nullable().optional().openapi({
      description: 'Branch whose payments it takes; empty = any branch its user can use',
    }),
  })
  .openapi('CreatePairingCodeRequest');

export const pairDeviceSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(8)
      .max(12)
      .openapi({ description: 'The code shown in Settings → Terminals (dashes optional)' }),
    deviceId: deviceIdSchema,
    name: deviceName.optional(),
    model: z.string().trim().max(100).optional(),
    osVersion: z.string().trim().max(40).optional(),
    appVersion: z.string().trim().max(40).optional(),
  })
  .openapi('PairDeviceRequest');

export const heartbeatSchema = z
  .object({
    deviceId: deviceIdSchema,
    state: z.enum(DEVICE_STATES),
    paymentId: uuidSchema.nullable().optional().openapi({
      description: 'The payment the phone is working on, if any',
    }),
    readerReady: z.boolean().openapi({ description: 'The card reader can take a tap now' }),
    readerName: z.string().trim().max(60).optional(),
    problems: z
      .array(z.string().trim().min(1).max(160))
      .max(10)
      .default([])
      .openapi({ description: 'What stops the phone taking cards (NFC off, not enrolled…)' }),
    batteryPercent: z.number().int().min(0).max(100).nullable().optional(),
    charging: z.boolean().nullable().optional(),
    appVersion: z.string().trim().max(40).optional(),
    model: z.string().trim().max(100).optional(),
    osVersion: z.string().trim().max(40).optional(),
  })
  .openapi('DeviceHeartbeatRequest');

export const updateDeviceSchema = z
  .object({
    name: deviceName.optional(),
    branchId: uuidSchema.nullable().optional(),
    isActive: z.boolean().optional().openapi({
      description: 'false = the phone can no longer take payments (e.g. lost)',
    }),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' })
  .openapi('UpdateDeviceRequest');

const person = z.object({ id: z.uuid(), name: z.string() });

export const deviceResponseSchema = z
  .object({
    id: z.uuid(),
    deviceId: z.string(),
    name: z.string(),
    branch: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    isActive: z.boolean(),
    connection: z.enum(['online', 'offline', 'never']).openapi({
      description: 'online = heard from in the last minute',
    }),
    state: z.enum(DEVICE_STATES).nullable(),
    readerReady: z.boolean(),
    readerName: z.string().nullable(),
    problems: z.array(z.string()),
    batteryPercent: z.number().nullable(),
    charging: z.boolean().nullable(),
    currentPayment: z.object({ id: z.uuid(), amount: z.string(), currency: z.string() }).nullable(),
    lastSeenAt: z.string().nullable(),
    lastUser: person.nullable(),
    lastIp: z.string().nullable(),
    model: z.string().nullable(),
    osVersion: z.string().nullable(),
    appVersion: z.string().nullable(),
    pairedAt: z.string(),
    pairedBy: person,
  })
  .openapi('PaymentDevice');

export const pairingCodeResponseSchema = z
  .object({
    id: z.uuid(),
    code: z.string().openapi({ description: 'Shown once: type it into the phone app' }),
    name: z.string().nullable(),
    branchId: z.uuid().nullable(),
    expiresAt: z.string(),
  })
  .openapi('PairingCode');

export const pairingStatusResponseSchema = z
  .object({
    status: z.enum(['waiting', 'paired', 'expired']),
    expiresAt: z.string(),
    device: deviceResponseSchema.nullable(),
  })
  .openapi('PairingCodeStatus');

export const heartbeatResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    branch: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    serverTime: z.string(),
    nextHeartbeatSeconds: z.number(),
  })
  .openapi('DeviceHeartbeatResponse');

export type CreatePairingCodeInput = z.infer<typeof createPairingCodeSchema>;
export type PairDeviceInput = z.infer<typeof pairDeviceSchema>;
export type HeartbeatInput = z.infer<typeof heartbeatSchema>;
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;
