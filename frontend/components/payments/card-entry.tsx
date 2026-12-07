"use client";

/**
 * Card entry without touching card data.
 *
 * Visa Acceptance: Microform v2 hosted fields. The card number and CVV are
 * typed into iframes served by the gateway; `createToken` returns a one-time
 * transient token, which is all our servers ever see.
 * Docs: developer.cybersource.com → Microform Integration v2 → Getting started
 * (client-side setup, createToken).
 *
 * Mock: no card fields at all, the cashier picks the outcome to simulate.
 */
import { CreditCard } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { FormAlert } from "@/components/forms/form-alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { CaptureContext } from "@/lib/api/card-payments";
import { cn } from "@/lib/utils";

export interface CardToken {
  token: string;
  cardholder?: { firstName?: string; lastName?: string };
}

// --- Microform typings (the library has none) ----------------------------------
interface MicroformField {
  load(selector: string | HTMLElement): void;
  on(event: string, handler: (data: Record<string, unknown>) => void): void;
}
interface Microform {
  createField(type: "number" | "securityCode", options?: Record<string, unknown>): MicroformField;
  createToken(
    options: { expirationMonth: string; expirationYear: string },
    callback: (error: { message?: string; reason?: string } | null, token: string) => void,
  ): void;
}
declare global {
  interface Window {
    Flex?: new (captureContext: string) => {
      microform(options?: Record<string, unknown>): Microform;
    };
  }
}

const loadedScripts = new Map<string, Promise<void>>();

function loadScript(src: string, integrity: string | null): Promise<void> {
  const cached = loadedScripts.get(src);
  if (cached) return cached;
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
    }
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(src);
      reject(new Error("Could not load the secure card form"));
    };
    document.head.appendChild(script);
  });
  loadedScripts.set(src, promise);
  return promise;
}

const fieldClass =
  "h-10 w-full rounded-md border border-input bg-transparent px-3 py-2 shadow-xs dark:bg-input/30";

function splitName(name: string): CardToken["cardholder"] {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts.at(-1) };
}

// --- Visa Acceptance (Microform) -----------------------------------------------

function MicroformEntry({
  context,
  amountLabel,
  busy,
  onToken,
}: {
  context: Extract<CaptureContext, { provider: "visa-acceptance" }>;
  amountLabel: string;
  busy: boolean;
  onToken: (token: CardToken) => void;
}) {
  const id = useId().replace(/:/g, "");
  const numberRef = useRef<HTMLDivElement>(null);
  const cvvRef = useRef<HTMLDivElement>(null);
  const microform = useRef<Microform | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("");
  const [tokenizing, setTokenizing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadScript(context.clientLibrary, context.clientLibraryIntegrity)
      .then(() => {
        if (cancelled || !window.Flex || !numberRef.current || !cvvRef.current) return;
        const form = new window.Flex(context.captureContext).microform({
          styles: {
            input: { "font-size": "16px", color: "#111827" },
            ":disabled": { cursor: "not-allowed" },
            valid: { color: "#047857" },
            invalid: { color: "#b91c1c" },
          },
        });
        const number = form.createField("number", { placeholder: "Card number" });
        const cvv = form.createField("securityCode", { placeholder: "CVV" });
        number.on("change", (data) => {
          const cards = data.card as Array<{ brandedName?: string }> | undefined;
          setBrand(cards?.[0]?.brandedName ?? null);
        });
        number.load(numberRef.current);
        cvv.load(cvvRef.current);
        microform.current = form;
        setReady(true);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [context]);

  function submit() {
    setError(null);
    const match = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(expiry.trim());
    const month = match ? Number(match[1]) : 0;
    if (!match || month < 1 || month > 12) {
      setError("Enter the expiry date as MM/YY");
      return;
    }
    const year = match[2]!.length === 2 ? `20${match[2]}` : match[2]!;
    if (!microform.current) return;
    setTokenizing(true);
    microform.current.createToken(
      { expirationMonth: String(month).padStart(2, "0"), expirationYear: year },
      (err, token) => {
        setTokenizing(false);
        if (err) {
          setError(err.message ?? "Check the card number, expiry date and CVV");
          return;
        }
        onToken({ token, cardholder: splitName(name) });
      },
    );
  }

  const disabled = !ready || busy || tokenizing;
  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field>
        <FieldLabel htmlFor={`${id}-name`}>Name on card</FieldLabel>
        <Input
          id={`${id}-name`}
          value={name}
          autoComplete="off"
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel>
          Card number {brand && <span className="text-muted-foreground">· {brand}</span>}
        </FieldLabel>
        <div ref={numberRef} className={fieldClass} aria-label="Card number (secure field)" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor={`${id}-exp`}>Expiry (MM/YY)</FieldLabel>
          <Input
            id={`${id}-exp`}
            value={expiry}
            inputMode="numeric"
            placeholder="MM/YY"
            maxLength={7}
            autoComplete="off"
            onChange={(e) => setExpiry(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>CVV</FieldLabel>
          <div ref={cvvRef} className={fieldClass} aria-label="Security code (secure field)" />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">
        Card details go straight to Visa Acceptance in secure fields; this system never sees them.
      </p>
      <FormAlert message={error} />
      <Button type="submit" size="lg" className="w-full" disabled={disabled}>
        {disabled && !ready ? <Spinner aria-hidden="true" /> : <CreditCard />}
        {ready ? `Charge ${amountLabel}` : "Loading secure card form…"}
      </Button>
    </form>
  );
}

// --- Mock gateway -----------------------------------------------------------------

const MOCK_CARDS = [
  { scenario: "approved", label: "Approved", last4: "4242", brand: "VISA" },
  { scenario: "declined", label: "Declined", last4: "0002", brand: "VISA" },
  {
    scenario: "insufficient_funds",
    label: "Insufficient funds",
    last4: "9995",
    brand: "MASTERCARD",
  },
  { scenario: "timeout", label: "Gateway timeout", last4: "0119", brand: "VISA" },
] as const;

function MockEntry({
  amountLabel,
  busy,
  onToken,
}: {
  amountLabel: string;
  busy: boolean;
  onToken: (token: CardToken) => void;
}) {
  const [choice, setChoice] = useState<(typeof MOCK_CARDS)[number]>(MOCK_CARDS[0]);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Offline simulator: choose the outcome the “card” should produce.
      </p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Simulated outcome">
        {MOCK_CARDS.map((card) => (
          <button
            key={card.scenario}
            type="button"
            role="radio"
            aria-checked={choice.scenario === card.scenario}
            onClick={() => setChoice(card)}
            className={cn(
              "rounded-lg border p-2.5 text-left text-sm transition-colors",
              choice.scenario === card.scenario
                ? "border-primary bg-primary/5 ring-1 ring-primary"
                : "hover:bg-muted",
            )}
          >
            <span className="block font-medium">{card.label}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {card.brand} •••• {card.last4}
            </span>
          </button>
        ))}
      </div>
      <Button
        type="button"
        size="lg"
        className="w-full"
        disabled={busy}
        onClick={() =>
          onToken({ token: `mock:${choice.scenario}:${choice.last4}:${choice.brand}` })
        }
      >
        <CreditCard /> Charge {amountLabel}
      </Button>
    </div>
  );
}

export function CardEntry({
  context,
  amountLabel,
  busy,
  onToken,
}: {
  context: CaptureContext;
  amountLabel: string;
  busy: boolean;
  onToken: (token: CardToken) => void;
}) {
  return context.provider === "mock" ? (
    <MockEntry amountLabel={amountLabel} busy={busy} onToken={onToken} />
  ) : (
    <MicroformEntry context={context} amountLabel={amountLabel} busy={busy} onToken={onToken} />
  );
}
