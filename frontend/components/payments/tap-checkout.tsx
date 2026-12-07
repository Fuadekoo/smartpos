"use client";

/**
 * "Pay by card (phone tap)" step of the POS payment dialog.
 *
 *   1. Saves the cart as a server-side order (once; reused for retries).
 *   2. POST /orders/:id/pay-card with an Idempotency-Key. The key is kept if
 *      the request may have reached the server (network error), so asking
 *      again returns the same payment and never makes a second one.
 *   3. A phone with the companion app picks the payment up, the customer taps
 *      their card on it, and the phone reports the result.
 *   4. This screen polls GET /payments/:id until the outcome is final:
 *      paid → receipt; declined / cancelled / failed → try again.
 *
 * The amount comes from the server (the order total minus the other tenders).
 */
import { AlertTriangle, ArrowLeft, Loader2, RotateCcw, Smartphone, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type CardPayment, FINAL_OUTCOMES, tapToPhoneApi } from "@/lib/api/card-payments";
import { ApiError, errorMessage, newIdempotencyKey } from "@/lib/api/client";
import { posApi, type SaleContext, type Tender } from "@/lib/api/pos";
import { formatMoney } from "@/lib/format";

const POLL_MS = 1500;
/**
 * The server ends a payment no phone reported on (claim window + result
 * window); this is only a safety net if the server cannot be reached.
 */
const POLL_GIVE_UP_MS = 15 * 60_000;

type Phase =
  | { kind: "start"; message?: string }
  | { kind: "requesting" }
  | { kind: "waiting"; payment: CardPayment; since: number }
  | { kind: "unknown"; payment: CardPayment }
  | { kind: "attention"; payment: CardPayment };

export interface TapCheckoutProps {
  amount: string;
  otherTenders: Tender[];
  saleContext: () => SaleContext & { note?: string | null };
  onPaid: (saleId: string) => void;
  onBack: () => void;
  onBusyChange: (busy: boolean) => void;
}

function failureText(p: CardPayment): string {
  switch (p.outcome) {
    case "declined":
      return `Card declined on the phone${p.errorMessage ? ` (${p.errorMessage})` : ""}. Try another card or another payment method.`;
    case "cancelled":
      return "The payment was cancelled. Nothing was taken from the card.";
    case "voided":
      return `The sale could not be completed (${p.errorMessage ?? p.errorCode ?? "error"}). Nothing was kept from the card.`;
    default:
      if (p.errorCode === "EXPIRED") {
        return "No phone picked up the payment in time. Nothing was charged. Check that the phone app is open and signed in, then try again.";
      }
      if (p.errorCode === "CHECK_GATEWAY") {
        return "The phone stopped answering. Do NOT charge the card again until a supervisor has checked the Business Center.";
      }
      return `The payment did not go through: ${p.errorMessage ?? p.errorCode ?? "error"}.`;
  }
}

export function TapCheckout({
  amount,
  otherTenders,
  saleContext,
  onPaid,
  onBack,
  onBusyChange,
}: TapCheckoutProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "start" });
  const [cancelling, setCancelling] = useState(false);
  const orderId = useRef<string | null>(null);
  const pendingKey = useRef<string | null>(null);
  const paid = useRef(false);

  const busy = phase.kind === "requesting" || phase.kind === "waiting";
  useEffect(() => onBusyChange(busy), [busy, onBusyChange]);

  // Leaving without paying: drop the server-side order (the API cancels it
  // instead when a card attempt exists, keeping the audit trail).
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
        setPhase({ kind: "start", message: failureText(payment) });
      }
    },
    [onPaid],
  );

  useEffect(() => {
    if (phase.kind !== "waiting") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const payment = await tapToPhoneApi.get(phase.payment.id, controller.signal);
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

  async function request() {
    setPhase({ kind: "requesting" });
    try {
      if (!orderId.current) orderId.current = (await posApi.createCart(saleContext())).id;
      const key = pendingKey.current ?? newIdempotencyKey();
      pendingKey.current = key;
      const payment = await tapToPhoneApi.payCard(
        orderId.current,
        { amount, otherTenders, note: saleContext().note ?? null },
        key,
      );
      pendingKey.current = null; // the next attempt is a new payment
      if (FINAL_OUTCOMES.has(payment.outcome)) finish(payment);
      else setPhase({ kind: "waiting", payment, since: Date.now() });
    } catch (error) {
      // Refused by the server: nothing was created, use a new key next time.
      // Network error: keep the key, so asking again returns the same payment.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        pendingKey.current = null;
      }
      setPhase({ kind: "start", message: errorMessage(error) });
    }
  }

  async function cancel(payment: CardPayment) {
    setCancelling(true);
    try {
      finish(await tapToPhoneApi.cancel(payment.id));
    } catch {
      // A phone already took it (or no connection): keep waiting for the
      // phone's answer, which is the only one that counts now.
      setPhase({ kind: "waiting", payment, since: Date.now() });
    } finally {
      setCancelling(false);
    }
  }

  const amountLabel = formatMoney(amount);

  if (phase.kind === "requesting" || phase.kind === "waiting") {
    const payment = phase.kind === "waiting" ? phase.payment : null;
    const onPhone = Boolean(payment?.claimedBy);
    return (
      <div
        className="flex flex-col items-center gap-3 py-8 text-center"
        role="status"
        aria-live="polite"
      >
        {onPhone ? (
          <Smartphone className="size-10 animate-pulse text-primary" aria-hidden="true" />
        ) : (
          <Loader2 className="size-10 animate-spin text-primary" aria-hidden="true" />
        )}
        <p className="text-lg font-semibold">
          {onPhone
            ? `Ask the customer to tap their card on the phone: ${amountLabel}`
            : `Sending ${amountLabel} to the phone…`}
        </p>
        <p className="max-w-sm text-sm text-muted-foreground">
          {onPhone
            ? `${payment!.claimedBy!.name}'s phone is taking the payment. Do not close this window or charge the card another way.`
            : "Open the SmartPOS tap app on the phone and choose this payment."}
        </p>
        {payment && !onPhone && (
          <Button
            variant="ghost"
            size="sm"
            disabled={cancelling}
            onClick={() => void cancel(payment)}
          >
            <XCircle /> Cancel request
          </Button>
        )}
        {payment && (
          <p className="font-mono text-xs text-muted-foreground">Ref {payment.id.slice(0, 8)}</p>
        )}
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
                ? `The phone reported a charge that could not complete this sale (${phase.payment.errorMessage ?? phase.payment.errorCode}). A supervisor must refund it in the Business Center and mark it as checked in Card payments.`
                : "Do NOT charge the card again. Check the phone, or ask a supervisor to look in the Business Center."}
            </p>
            <p className="font-mono text-xs text-muted-foreground">Ref {phase.payment.id}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          {!attention && (
            <Button
              variant="outline"
              onClick={() =>
                setPhase({ kind: "waiting", payment: phase.payment, since: Date.now() })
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
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 text-center">
        <Smartphone className="size-10 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">
          The card is charged on the phone with the SmartPOS tap app. The customer taps their card
          (or phone) on it.
        </p>
        <Button size="lg" onClick={() => void request()}>
          {phase.message ? <RotateCcw /> : <Smartphone />}
          {phase.message ? "Try again" : `Send ${amountLabel} to the phone`}
        </Button>
      </div>
    </div>
  );
}
