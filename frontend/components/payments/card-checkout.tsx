"use client";

/**
 * "Pay by card" step of the POS payment dialog.
 *
 *   1. Saves the cart as a server-side order (once; reused for retries).
 *   2. Shows the gateway's hosted card fields → one-time token.
 *   3. POST /card-payments with a fresh Idempotency-Key per attempt (kept on
 *      network errors, so pressing "Charge" again can never charge twice).
 *   4. Polls until the outcome is final: paid → receipt; declined → try again.
 */
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Loader2, RotateCcw, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type CardPayment, cardPaymentsApi, FINAL_OUTCOMES } from "@/lib/api/card-payments";
import { ApiError, errorMessage, newIdempotencyKey } from "@/lib/api/client";
import { posApi, type SaleContext, type Tender } from "@/lib/api/pos";
import { formatMoney } from "@/lib/format";
import { CardEntry, type CardToken } from "./card-entry";

const POLL_MS = 1500;
/** After this, stop polling and tell the cashier the result is still pending. */
const POLL_GIVE_UP_MS = 90_000;

type Phase =
  | { kind: "entry"; message?: string }
  | { kind: "charging" }
  | { kind: "polling"; payment: CardPayment; since: number }
  | { kind: "unknown"; payment: CardPayment }
  | { kind: "attention"; payment: CardPayment };

export interface CardCheckoutProps {
  amount: string;
  otherTenders: Tender[];
  /** The order being paid (current POS cart). */
  saleContext: () => SaleContext & { note?: string | null };
  onPaid: (saleId: string) => void;
  onBack: () => void;
  onBusyChange: (busy: boolean) => void;
}

const DECLINE_TEXT: Record<string, string> = {
  INSUFFICIENT_FUND: "Insufficient funds.",
  EXPIRED_CARD: "The card has expired.",
  INVALID_CARD: "The card number is not valid.",
  PROCESSOR_DECLINED: "Declined by the card issuer.",
  GENERAL_DECLINE: "Declined by the card issuer.",
};

function failureText(p: CardPayment): string {
  if (p.outcome === "declined") {
    return `Card declined. ${DECLINE_TEXT[p.errorCode ?? ""] ?? p.errorMessage ?? ""} Try another card or another payment method.`;
  }
  if (p.outcome === "voided") {
    return `The sale could not be completed (${p.errorMessage ?? p.errorCode ?? "error"}), so the card charge was cancelled. Nothing was taken from the card.`;
  }
  return `The payment did not go through: ${p.errorMessage ?? p.errorCode ?? "gateway error"}. Nothing was taken from the card.`;
}

export function CardCheckout({
  amount,
  otherTenders,
  saleContext,
  onPaid,
  onBack,
  onBusyChange,
}: CardCheckoutProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "entry" });
  const [attempt, setAttempt] = useState(0);
  const orderId = useRef<string | null>(null);
  const pendingKey = useRef<string | null>(null);
  const paid = useRef(false);

  const busy = phase.kind === "charging" || phase.kind === "polling";
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

  // A fresh, single-use card session per attempt.
  const context = useQuery({
    queryKey: ["card-payments", "capture-context", attempt],
    queryFn: cardPaymentsApi.captureContext,
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
    enabled: phase.kind === "entry",
  });

  // Leaving without paying: drop the server-side order (kept if a card attempt
  // exists — the API then cancels it instead, preserving the audit trail).
  useEffect(
    () => () => {
      if (orderId.current && !paid.current)
        void posApi.discardCart(orderId.current).catch(() => undefined);
    },
    [],
  );

  const finish = useCallback(
    (payment: CardPayment) => {
      if (payment.outcome === "paid") {
        paid.current = true;
        onPaid(payment.saleId);
      } else if (payment.outcome === "attention") {
        setPhase({ kind: "attention", payment });
      } else {
        setPhase({ kind: "entry", message: failureText(payment) });
        setAttempt((a) => a + 1);
      }
    },
    [onPaid],
  );

  // Poll until final.
  useEffect(() => {
    if (phase.kind !== "polling") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const payment = await cardPaymentsApi.get(phase.payment.id, controller.signal);
        if (FINAL_OUTCOMES.has(payment.outcome)) finish(payment);
        else if (Date.now() - phase.since > POLL_GIVE_UP_MS) setPhase({ kind: "unknown", payment });
        else setPhase({ ...phase, payment });
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        setPhase({ ...phase }); // network hiccup: poll again
      }
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [phase, finish]);

  async function charge(card: CardToken) {
    setPhase({ kind: "charging" });
    try {
      if (!orderId.current) orderId.current = (await posApi.createCart(saleContext())).id;
      const key = pendingKey.current ?? newIdempotencyKey();
      pendingKey.current = key;
      const ctx = saleContext();
      const payment = await cardPaymentsApi.create(
        {
          saleId: orderId.current,
          amount,
          token: card.token,
          ...(card.cardholder ? { cardholder: card.cardholder } : {}),
          otherTenders,
          note: ctx.note ?? null,
        },
        key,
      );
      pendingKey.current = null; // the next attempt is a new payment
      if (FINAL_OUTCOMES.has(payment.outcome)) finish(payment);
      else setPhase({ kind: "polling", payment, since: Date.now() });
    } catch (error) {
      // A rejected request charged nothing: a new key next time. A network
      // error keeps the key, so a retry returns the same payment.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        pendingKey.current = null;
      }
      setPhase({ kind: "entry", message: errorMessage(error) });
      setAttempt((a) => a + 1);
    }
  }

  const amountLabel = formatMoney(amount);

  if (phase.kind === "charging" || phase.kind === "polling") {
    return (
      <div
        className="flex flex-col items-center gap-3 py-8 text-center"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="size-10 animate-spin text-primary" aria-hidden="true" />
        <p className="text-lg font-semibold">Processing {amountLabel}…</p>
        <p className="text-sm text-muted-foreground">
          Waiting for the card network. Do not close this window or charge the card again.
        </p>
      </div>
    );
  }

  if (phase.kind === "unknown" || phase.kind === "attention") {
    const attention = phase.kind === "attention";
    return (
      <div className="space-y-4 py-4" role="alert">
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" aria-hidden="true" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold">
              {attention ? "Supervisor needed" : "The card result is not known yet"}
            </p>
            <p>
              {attention
                ? `The card was approved but the sale could not be completed, and the automatic cancellation failed (${phase.payment.errorMessage ?? phase.payment.errorCode}). Open Card payments to void it.`
                : "Do NOT charge the card again. The system keeps checking with the card network; if the money was taken without a sale, it is given back automatically."}
            </p>
            <p className="font-mono text-xs text-muted-foreground">Ref {phase.payment.id}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          {!attention && (
            <Button
              variant="outline"
              onClick={() =>
                setPhase({ kind: "polling", payment: phase.payment, since: Date.now() })
              }
            >
              <RotateCcw /> Check again
            </Button>
          )}
          <Button variant="ghost" onClick={onBack}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft /> Other methods
        </Button>
        <span className="text-sm text-muted-foreground">
          Card: <strong className="text-foreground tabular-nums">{amountLabel}</strong>
          {otherTenders.length > 0 && " (rest paid with other methods)"}
        </span>
      </div>
      {phase.message && (
        <div
          className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
          role="alert"
        >
          <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <p>{phase.message}</p>
        </div>
      )}
      {context.isPending ? (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Connecting to the card
          gateway…
        </div>
      ) : context.isError ? (
        <div className="space-y-3 py-4 text-center text-sm">
          <p className="text-destructive">{errorMessage(context.error)}</p>
          <Button variant="outline" onClick={() => void context.refetch()}>
            <RotateCcw /> Retry
          </Button>
        </div>
      ) : (
        <CardEntry
          key={attempt}
          context={context.data}
          amountLabel={amountLabel}
          busy={false}
          onToken={(card) => void charge(card)}
        />
      )}
    </div>
  );
}
