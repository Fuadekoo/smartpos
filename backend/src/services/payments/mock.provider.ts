/**
 * Offline card gateway for development and demos without network access or
 * gateway credentials. Behaves like a real gateway, outcomes included:
 *
 *   token "mock:<scenario>:<last4>:<brand>"
 *     approved            → APPROVED
 *     declined            → DECLINED (generic decline)
 *     insufficient_funds  → DECLINED (insufficient funds)
 *     timeout             → the gateway approves it but the reply never
 *                           arrives (UNKNOWN); reconciliation later finds the
 *                           approval and voids the orphaned charge
 *     error               → ERROR (invalid request)
 *
 * State lives in memory, like a gateway that forgets everything on restart.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type {
  CaptureContext,
  CreatePaymentRequest,
  PaymentProvider,
  ProviderPaymentState,
  ProviderResult,
  StatusRequest,
  StatusResult,
  TransactionRequest,
} from './types.js';

export const MOCK_SCENARIOS = [
  'approved',
  'declined',
  'insufficient_funds',
  'timeout',
  'error',
] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

interface MockToken {
  scenario: MockScenario;
  last4: string;
  brand: string;
}

export function parseMockToken(token: string): MockToken | null {
  const match = /^mock:([a-z_]+):(\d{4}):([A-Z]{2,20})$/.exec(token);
  if (!match || !(MOCK_SCENARIOS as readonly string[]).includes(match[1]!)) return null;
  return { scenario: match[1] as MockScenario, last4: match[2]!, brand: match[3]! };
}

interface StoredPayment {
  reference: string;
  providerTxnId: string;
  state: ProviderPaymentState;
  authCode: string | null;
  last4: string;
  brand: string;
}

export interface MockProviderOptions {
  /** Simulated network latency (ms). */
  latencyMs?: number;
}

export class MockProvider implements PaymentProvider {
  readonly name = 'mock' as const;
  private readonly byReference = new Map<string, StoredPayment>();
  private readonly byTxnId = new Map<string, StoredPayment>();
  private readonly latencyMs: number;

  constructor(options: MockProviderOptions = {}) {
    this.latencyMs = options.latencyMs ?? 400;
  }

  async createCaptureContext(): Promise<CaptureContext> {
    return { provider: 'mock' };
  }

  async createPayment(request: CreatePaymentRequest): Promise<ProviderResult> {
    await this.delay();
    const token = parseMockToken(request.token);
    if (!token) {
      return {
        outcome: 'ERROR',
        providerStatus: 'INVALID_REQUEST',
        errorCode: 'INVALID_TOKEN',
        message: 'Unrecognised card token',
      };
    }
    const card = { last4: token.last4, cardBrand: token.brand };
    switch (token.scenario) {
      case 'approved': {
        const stored = this.store(request.reference, 'APPROVED', token);
        return {
          outcome: 'APPROVED',
          providerTxnId: stored.providerTxnId,
          authCode: stored.authCode,
          providerStatus: 'AUTHORIZED',
          ...card,
        };
      }
      case 'declined': {
        const stored = this.store(request.reference, 'DECLINED', token);
        return {
          outcome: 'DECLINED',
          providerTxnId: stored.providerTxnId,
          providerStatus: 'DECLINED',
          errorCode: 'PROCESSOR_DECLINED',
          message: 'The card was declined by the issuer',
          ...card,
        };
      }
      case 'insufficient_funds': {
        const stored = this.store(request.reference, 'DECLINED', token);
        return {
          outcome: 'DECLINED',
          providerTxnId: stored.providerTxnId,
          providerStatus: 'DECLINED',
          errorCode: 'INSUFFICIENT_FUND',
          message: 'Insufficient funds',
          ...card,
        };
      }
      case 'timeout':
        // Processed at the "gateway", but the answer is lost on the way back.
        this.store(request.reference, 'APPROVED', token);
        return {
          outcome: 'UNKNOWN',
          errorCode: 'GATEWAY_TIMEOUT',
          message: 'No response from the gateway',
          ...card,
        };
      case 'error':
        return {
          outcome: 'ERROR',
          providerStatus: 'INVALID_REQUEST',
          errorCode: 'INVALID_DATA',
          message: 'The gateway rejected the request',
          ...card,
        };
    }
  }

  async capture(request: TransactionRequest): Promise<ProviderResult> {
    await this.delay();
    const stored = this.byTxnId.get(request.providerTxnId);
    if (!stored || stored.state !== 'APPROVED') {
      return { outcome: 'ERROR', errorCode: 'NOT_CAPTURABLE', message: 'Nothing to capture' };
    }
    return { outcome: 'APPROVED', providerTxnId: newTxnId(), providerStatus: 'PENDING' };
  }

  async getStatus(request: StatusRequest): Promise<StatusResult> {
    await this.delay();
    const stored =
      (request.providerTxnId ? this.byTxnId.get(request.providerTxnId) : undefined) ??
      this.byReference.get(request.reference);
    if (!stored) return { state: 'NOT_FOUND' };
    return {
      state: stored.state,
      providerTxnId: stored.providerTxnId,
      authCode: stored.authCode,
      last4: stored.last4,
      cardBrand: stored.brand,
      providerStatus: stored.state,
    };
  }

  async void(request: TransactionRequest): Promise<ProviderResult> {
    return this.reverse(request, 'VOIDED');
  }

  async refund(request: TransactionRequest): Promise<ProviderResult> {
    return this.reverse(request, 'REFUNDED');
  }

  private async reverse(
    request: TransactionRequest,
    state: 'VOIDED' | 'REFUNDED',
  ): Promise<ProviderResult> {
    await this.delay();
    const stored = this.byTxnId.get(request.providerTxnId);
    if (!stored || (stored.state !== 'APPROVED' && stored.state !== 'REFUNDED')) {
      return {
        outcome: 'ERROR',
        errorCode: 'NOT_REVERSIBLE',
        message: `This transaction cannot be ${state === 'VOIDED' ? 'voided' : 'refunded'}`,
      };
    }
    if (state === 'VOIDED' && stored.state !== 'APPROVED') {
      return { outcome: 'ERROR', errorCode: 'NOT_VOIDABLE', message: 'Already refunded' };
    }
    stored.state = state;
    return { outcome: 'APPROVED', providerTxnId: newTxnId(), providerStatus: state };
  }

  private store(reference: string, state: ProviderPaymentState, token: MockToken) {
    const stored: StoredPayment = {
      reference,
      providerTxnId: newTxnId(),
      state,
      authCode: state === 'APPROVED' ? String(randomInt(100000, 999999)) : null,
      last4: token.last4,
      brand: token.brand,
    };
    this.byReference.set(reference, stored);
    this.byTxnId.set(stored.providerTxnId, stored);
    return stored;
  }

  private async delay() {
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
  }
}

function newTxnId(): string {
  return `mock_${randomBytes(10).toString('hex')}`;
}
