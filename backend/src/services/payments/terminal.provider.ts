/**
 * Placeholder for in-person card terminals (tap / insert / swipe), e.g. a
 * PAX device over an ECR protocol.
 *
 * The POS and card payment service only use the PaymentProvider interface, so
 * a terminal integration can be added here later without touching POS logic.
 *
 * TODO(terminal): implement once the terminal vendor's ECR / semi-integrated
 * protocol specification and certification requirements are available:
 *   - createCaptureContext: return a terminal session (device id, pairing info)
 *     instead of hosted-field data; the frontend then shows "Present card on
 *     terminal" instead of the card form.
 *   - createPayment: push the amount to the device, wait for the cardholder,
 *     map the terminal's response codes to ProviderOutcome.
 *   - getStatus / void / refund: per the vendor's spec (often routed through
 *     the same gateway, e.g. Cybersource card-present).
 * Do not guess protocol details: they differ per vendor and require certification.
 */
import type {
  CaptureContext,
  CreatePaymentRequest,
  PaymentProvider,
  ProviderResult,
  StatusRequest,
  StatusResult,
  TransactionRequest,
} from './types.js';

export class TerminalNotImplementedError extends Error {
  constructor() {
    super('Card terminal payments are not implemented yet');
    this.name = 'TerminalNotImplementedError';
  }
}

export class TerminalProvider implements PaymentProvider {
  // A real implementation would add 'terminal' to ProviderName.
  readonly name = 'mock' as const;

  createCaptureContext(): Promise<CaptureContext> {
    return Promise.reject(new TerminalNotImplementedError());
  }
  createPayment(_request: CreatePaymentRequest): Promise<ProviderResult> {
    return Promise.reject(new TerminalNotImplementedError());
  }
  capture(_request: TransactionRequest): Promise<ProviderResult> {
    return Promise.reject(new TerminalNotImplementedError());
  }
  getStatus(_request: StatusRequest): Promise<StatusResult> {
    return Promise.reject(new TerminalNotImplementedError());
  }
  refund(_request: TransactionRequest): Promise<ProviderResult> {
    return Promise.reject(new TerminalNotImplementedError());
  }
  void(_request: TransactionRequest): Promise<ProviderResult> {
    return Promise.reject(new TerminalNotImplementedError());
  }
}
