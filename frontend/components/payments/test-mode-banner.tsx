"use client";

import { FlaskConical } from "lucide-react";
import Link from "next/link";
import type { CardPaymentConfig } from "@/lib/api/card-payments";
import { useCardConfig } from "./use-card-config";

function testModeText(config: CardPaymentConfig): string {
  const parts: string[] = [];
  if (config.provider) {
    parts.push(
      `card payments use the ${config.provider === "mock" ? "offline simulator" : "Visa Acceptance sandbox"}`,
    );
  }
  if (config.tapToPhone?.enabled) {
    parts.push(
      `phone taps are ${config.tapToPhone.mode === "mock" ? "simulated" : "in the Visa test environment"}`,
    );
  }
  const text = parts.join("; ");
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "";
}

/** Always-visible strip while card payments run against a test environment. */
export function TestModeBanner() {
  const config = useCardConfig();
  if (!config.data?.testMode) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 bg-amber-400 px-4 py-1.5 text-center text-xs font-semibold text-amber-950"
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      <span>TEST MODE: {testModeText(config.data)} No real money moves.</span>
      <Link href="/card-payments?tab=test-cards" className="underline underline-offset-2">
        Test cards
      </Link>
    </div>
  );
}
