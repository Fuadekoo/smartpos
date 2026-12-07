import { env, isProduction } from '../config/env.js';
import { logger } from '../config/logger.js';

export interface PasswordResetMessage {
  to: string;
  firstName: string;
  resetUrl: string;
  expiresInMinutes: number;
}

/**
 * Outbound notifications (email / SMS). No provider is configured yet, so in
 * development the reset link is written to the server log for testing. In
 * production the token is never logged; plug a real provider in here (SMTP,
 * an email API or an SMS gateway) before enabling self-service password reset.
 */
export const notificationService = {
  async sendPasswordReset(message: PasswordResetMessage): Promise<void> {
    if (isProduction) {
      logger.warn('Password reset requested but no notification provider is configured', {
        to: message.to,
      });
      return;
    }
    logger.info('[DEV] Password reset link', {
      to: message.to,
      resetUrl: message.resetUrl,
      expiresInMinutes: message.expiresInMinutes,
    });
  },

  buildResetUrl(token: string): string {
    const url = new URL(env.PASSWORD_RESET_URL);
    url.searchParams.set('token', token);
    return url.toString();
  },
};
