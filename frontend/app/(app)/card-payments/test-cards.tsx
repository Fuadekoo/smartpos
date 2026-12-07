"use client";

/**
 * Sandbox test cards, only shown while PAYMENT_ENV=sandbox.
 *
 * Every card number and trigger below comes from the official Cybersource
 * testing guide; nothing is invented. Outcomes the guide does not define for
 * every processor (insufficient funds, …) are marked as such and can be shown
 * with the offline simulator (PAYMENT_PROVIDER=mock) instead.
 */
import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CardPaymentConfig } from "@/lib/api/card-payments";

const TESTING_GUIDE = "https://developer.cybersource.com/hello-world/testing-guide.md";
const PROCESSOR_GUIDE =
  "https://developer.cybersource.com/hello-world/testing-guide/processor-testing-guide.html";

const CARDS = [
  { brand: "Visa", number: "4111 1111 1111 1111", cvv: "Any 3 digits" },
  { brand: "Visa", number: "4622 9431 2701 3705", cvv: "838" },
  { brand: "Mastercard", number: "5555 5555 5555 4444", cvv: "Any 3 digits" },
  { brand: "Mastercard", number: "2222 4200 0000 1113", cvv: "Any 3 digits" },
  { brand: "American Express", number: "3782 822463 10005", cvv: "Any 4 digits" },
  { brand: "Discover", number: "6011 1111 1111 1117", cvv: "Any 3 digits" },
];

const SANDBOX_OUTCOMES = [
  {
    outcome: "Approved",
    tone: "bg-emerald-500/12 text-emerald-700",
    how: "Any card above with a future expiry date.",
  },
  {
    outcome: "Declined",
    tone: "bg-destructive/10 text-destructive",
    how: "Any card above with expiry year 1998 (if the card form accepts a past date).",
  },
  {
    outcome: "Insufficient funds",
    tone: "bg-amber-500/15 text-amber-800",
    how: "Not defined by the general guide: it depends on the processor on your sandbox account (see the processor testing guide), or use the simulator below.",
  },
];

const MOCK_OUTCOMES = [
  ["Approved", "VISA •••• 4242"],
  ["Declined", "VISA •••• 0002"],
  ["Insufficient funds", "MASTERCARD •••• 9995"],
  ["Gateway timeout (status unknown, reconciled later)", "VISA •••• 0119"],
] as const;

export function TestCards({ config }: { config: CardPaymentConfig }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Visa Acceptance sandbox test cards</CardTitle>
          <CardDescription>
            Type these into the secure card form while PAYMENT_PROVIDER=visa-acceptance and
            PAYMENT_ENV=sandbox. Source:{" "}
            <a href={TESTING_GUIDE} target="_blank" rel="noreferrer" className="underline">
              Cybersource testing guide <ExternalLink className="inline size-3" />
            </a>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">Card</th>
                <th className="pb-2 font-medium">Number</th>
                <th className="pb-2 font-medium">CVV</th>
              </tr>
            </thead>
            <tbody>
              {CARDS.map((c) => (
                <tr key={c.number} className="border-t">
                  <td className="py-2">{c.brand}</td>
                  <td className="py-2 font-mono">{c.number}</td>
                  <td className="py-2 text-muted-foreground">{c.cvv}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="space-y-2">
            <p className="text-sm font-medium">Expected outcomes</p>
            {SANDBOX_OUTCOMES.map((o) => (
              <div key={o.outcome} className="flex items-start gap-3 text-sm">
                <Badge variant="secondary" className={`${o.tone} w-36 shrink-0 justify-center`}>
                  {o.outcome}
                </Badge>
                <span className="text-muted-foreground">{o.how}</span>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              Processor-specific triggers:{" "}
              <a href={PROCESSOR_GUIDE} target="_blank" rel="noreferrer" className="underline">
                processor testing guide <ExternalLink className="inline size-3" />
              </a>
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Offline simulator</CardTitle>
          <CardDescription>
            With PAYMENT_PROVIDER=mock (no internet or gateway account needed) the card step shows
            these outcomes to pick from — handy to demo every case reliably.
            {config.provider === "mock" && " The simulator is active now."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            {MOCK_OUTCOMES.map(([label, card]) => (
              <li
                key={label}
                className="flex justify-between gap-3 border-t pt-2 first:border-0 first:pt-0"
              >
                <span>{label}</span>
                <span className="font-mono text-xs text-muted-foreground">{card}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
