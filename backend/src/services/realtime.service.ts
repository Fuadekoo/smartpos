/**
 * Real-time updates over Socket.IO, served at `${API_PREFIX}/realtime` so the
 * same reverse proxy rules as the REST API apply.
 *
 * - Authentication: the client sends its access token in the handshake
 *   (`auth.token`); it is checked exactly like the REST `authenticate`
 *   middleware. Connected users are re-checked every minute, and sockets of
 *   deactivated or signed-out users (bumped tokenVersion) are disconnected.
 * - Rooms: `user:<id>`, `branch:<id>` for each accessible branch (or
 *   `branches:all` for all-branch users) and `presence` for users who may see
 *   other users (users:view).
 * - Events (server → client):
 *   - `stock:changed`   stock moved at a branch (sale, receipt, adjustment, transfer…)
 *   - `presence:update` a user came online / went offline
 *   - `user:signed-in`  a user signed in (lastLoginAt)
 *
 * Emitting is fire-and-forget: if Socket.IO isn't attached (tests, scripts)
 * every method is a no-op, and REST behaviour never depends on it.
 */
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { prisma } from '../config/database.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { userRepository } from '../repositories/user.repository.js';
import type { AuthUser } from '../types/auth.js';
import { buildAuthUser } from './auth.service.js';
import { tokenService } from './token.service.js';

export const REALTIME_PATH = `${env.API_PREFIX}/realtime`;

/** Grace period before announcing "offline", so a page reload doesn't flicker presence. */
const OFFLINE_GRACE_MS = 8_000;
const REVALIDATE_INTERVAL_MS = 60_000;

export interface StockChangeLine {
  productId: string;
  productName: string;
  sku: string;
  type: string;
  direction: 'IN' | 'OUT';
  quantity: string;
  quantityAfter: string;
}

export interface StockChangedEvent {
  branchId: string;
  referenceType: string;
  referenceNo: string | null;
  performedById: string;
  performedByName: string | null;
  lines: StockChangeLine[];
  at: string;
}

export interface PresenceEvent {
  userId: string;
  online: boolean;
  /** When the user was last connected (set when going offline). */
  lastSeenAt: string | null;
}

interface SocketData {
  user: AuthUser;
  tokenVersion: number;
}

type AppSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  SocketData
>;

let io: Server | null = null;
/** userId → number of open sockets. */
const connections = new Map<string, number>();
const offlineTimers = new Map<string, NodeJS.Timeout>();
const lastSeen = new Map<string, Date>();
let revalidateTimer: NodeJS.Timeout | null = null;

function allowedOrigin(origin: string | undefined): boolean {
  return !origin || env.CORS_ORIGINS.includes('*') || env.CORS_ORIGINS.includes(origin);
}

async function authenticateSocket(socket: AppSocket): Promise<void> {
  const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
  if (typeof token !== 'string' || !token) throw new Error('UNAUTHORIZED');
  const payload = tokenService.verifyAccessToken(token);
  const record = await userRepository.findAuthById(payload.sub);
  if (!record || !record.isActive || payload.ver !== record.tokenVersion) {
    throw new Error('UNAUTHORIZED');
  }
  socket.data.user = buildAuthUser(record);
  socket.data.tokenVersion = record.tokenVersion;
}

function roomsFor(user: AuthUser): string[] {
  const rooms = [`user:${user.id}`];
  if (user.hasAllBranchAccess) rooms.push('branches:all');
  else rooms.push(...user.branchIds.map((id) => `branch:${id}`));
  if (user.permissions.has(PERMISSIONS.USERS_VIEW)) rooms.push('presence');
  return rooms;
}

function emitPresence(event: PresenceEvent): void {
  io?.to('presence').emit('presence:update', event);
}

function onConnect(socket: AppSocket): void {
  const { user } = socket.data;
  void socket.join(roomsFor(user));

  const pending = offlineTimers.get(user.id);
  if (pending) {
    clearTimeout(pending);
    offlineTimers.delete(user.id);
  }
  const count = (connections.get(user.id) ?? 0) + 1;
  connections.set(user.id, count);
  if (count === 1 && !pending) emitPresence({ userId: user.id, online: true, lastSeenAt: null });

  socket.on('disconnect', () => {
    const left = (connections.get(user.id) ?? 1) - 1;
    if (left > 0) {
      connections.set(user.id, left);
      return;
    }
    connections.delete(user.id);
    const timer = setTimeout(() => {
      offlineTimers.delete(user.id);
      if (connections.has(user.id)) return;
      const at = new Date();
      lastSeen.set(user.id, at);
      emitPresence({ userId: user.id, online: false, lastSeenAt: at.toISOString() });
    }, OFFLINE_GRACE_MS);
    timer.unref();
    offlineTimers.set(user.id, timer);
  });
}

/** Disconnects sockets whose user was deactivated or whose sessions were revoked. */
async function revalidate(): Promise<void> {
  if (!io || connections.size === 0) return;
  const rows = await prisma.user.findMany({
    where: { id: { in: [...connections.keys()] } },
    select: { id: true, isActive: true, tokenVersion: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const socket of (await io.fetchSockets()) as unknown as AppSocket[]) {
    const row = byId.get(socket.data.user.id);
    if (!row || !row.isActive || row.tokenVersion !== socket.data.tokenVersion) {
      socket.disconnect(true);
    }
  }
}

export const realtime = {
  /** Attaches Socket.IO to the HTTP server (called once from server.ts). */
  attach(server: HttpServer): void {
    io = new Server(server, {
      path: REALTIME_PATH,
      serveClient: false,
      cors: {
        origin: (origin, callback) => callback(null, allowedOrigin(origin)),
        credentials: true,
      },
    });
    io.use((socket, next) => {
      authenticateSocket(socket as AppSocket)
        .then(() => next())
        .catch(() => next(new Error('UNAUTHORIZED')));
    });
    io.on('connection', (socket) => onConnect(socket as AppSocket));

    revalidateTimer = setInterval(() => {
      revalidate().catch((error: unknown) =>
        logger.warn('Realtime revalidation failed', { error }),
      );
    }, REVALIDATE_INTERVAL_MS);
    revalidateTimer.unref();
    logger.info('Realtime (Socket.IO) ready', { path: REALTIME_PATH });
  },

  async close(): Promise<void> {
    if (revalidateTimer) clearInterval(revalidateTimer);
    for (const timer of offlineTimers.values()) clearTimeout(timer);
    offlineTimers.clear();
    connections.clear();
    if (io) await io.close();
    io = null;
  },

  isOnline(userId: string): boolean {
    return connections.has(userId) || offlineTimers.has(userId);
  },

  /** Last time the user was connected, if they went offline since the server started. */
  lastSeenAt(userId: string): Date | null {
    return this.isOnline(userId) ? null : (lastSeen.get(userId) ?? null);
  },

  /** Stock moved at a branch. Called after the transaction commits. */
  stockChanged(event: StockChangedEvent): void {
    io?.to([`branch:${event.branchId}`, 'branches:all']).emit('stock:changed', event);
  },

  userSignedIn(user: { id: string; name: string; lastLoginAt: Date }): void {
    io?.to('presence').emit('user:signed-in', {
      userId: user.id,
      name: user.name,
      lastLoginAt: user.lastLoginAt.toISOString(),
    });
  },
};
