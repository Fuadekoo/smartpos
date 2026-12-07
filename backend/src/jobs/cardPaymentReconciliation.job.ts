/**
 * Card payment reconciliation: every PAYMENT_RECONCILE_INTERVAL_MINUTES it
 *  - rechecks PENDING payments older than PAYMENT_PENDING_MINUTES with the
 *    gateway (timeouts / lost replies), and
 *  - gives back card money whose sale never completed, was cancelled, or whose
 *    earlier automatic void/refund failed.
 * Status checks are idempotent and every write is compare-and-set, so running
 * on several API instances at once is safe.
 */
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { cardPaymentService } from '../services/cardPayment.service.js';
import { paymentsEnabled, tapToPhoneEnabled } from '../services/payments/providerFactory.js';
import { onShutdown } from '../utils/lifecycle.js';

export function startCardPaymentReconciliationJob(): void {
  const minutes = env.PAYMENT_RECONCILE_INTERVAL_MINUTES;
  if ((!paymentsEnabled() && !tapToPhoneEnabled()) || minutes <= 0) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await cardPaymentService.reconcile();
    } catch (error) {
      logger.error('Card payment reconciliation failed', { error });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), minutes * 60_000);
  timer.unref();
  onShutdown(async () => clearInterval(timer));
}
