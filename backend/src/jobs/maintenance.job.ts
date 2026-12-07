/**
 * Periodic housekeeping: removes expired auth tokens and idempotency keys.
 * Runs inside the API process on an interval (set MAINTENANCE_INTERVAL_MINUTES=0
 * to disable, e.g. when an external scheduler calls runMaintenance instead).
 * Safe to run on several instances at once: every step is an idempotent delete.
 */
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { maintenanceRepository } from '../repositories/maintenance.repository.js';
import { uploadService } from '../services/upload.service.js';
import { onShutdown } from '../utils/lifecycle.js';

const REFRESH_TOKEN_RETENTION_DAYS = 30;

export async function runMaintenance(): Promise<{
  refreshTokens: number;
  resetTokens: number;
  idempotencyKeys: number;
  images: number;
}> {
  const [refreshTokens, resetTokens, idempotencyKeys] = await Promise.all([
    maintenanceRepository.deleteExpiredRefreshTokens(REFRESH_TOKEN_RETENTION_DAYS),
    maintenanceRepository.deleteStalePasswordResetTokens(),
    maintenanceRepository.deleteExpiredIdempotencyKeys(),
  ]);
  const images = await uploadService.sweepOrphanProductImages(
    await maintenanceRepository.referencedUploadImages(),
  );
  const result = { refreshTokens, resetTokens, idempotencyKeys, images };
  if (refreshTokens + resetTokens + idempotencyKeys + images > 0)
    logger.info('Maintenance completed', result);
  return result;
}

export function startMaintenanceJob(): void {
  const minutes = env.MAINTENANCE_INTERVAL_MINUTES;
  if (minutes <= 0) {
    logger.info('Maintenance job disabled');
    return;
  }
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap runs
    running = true;
    try {
      await runMaintenance();
    } catch (error) {
      logger.error('Maintenance job failed', { error });
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), 60_000);
  const timer = setInterval(() => void tick(), minutes * 60_000);
  first.unref();
  timer.unref();
  onShutdown(async () => {
    clearTimeout(first);
    clearInterval(timer);
  });
}
