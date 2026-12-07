"use client";

import { FlaskConical } from "lucide-react";
import Link from "next/link";
import { useCardConfig } from "./use-card-config";

/** Always-visible strip while card payments run against the gateway sandbox. */
export function TestModeBanner() {
  const config = useCardConfig();
  if (!config.data?.testMode) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 bg-amber-400 px-4 py-1.5 text-center text-xs font-semibold text-amber-950"
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      <span>
        TEST MODE: card payments use the{" "}
        {config.data.provider === "mock" ? "offline simulator" : "Visa Acceptance sandbox"}. No real
        money moves.
      </span>
      <Link href="/card-payments?tab=test-cards" className="underline underline-offset-2">
        Test cards
      </Link>
    </div>
  );
}
