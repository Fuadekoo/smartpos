"use client";

import { ErrorState } from "@/components/layout/error-state";
import { LocaleSync } from "@/components/providers/locale-sync";
import "./globals.css";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-svh items-center justify-center bg-background p-6 font-sans text-foreground antialiased">
        {/* Replaces the root layout, so restore the saved language here too. */}
        <LocaleSync />
        <ErrorState error={error} retry={retry} />
      </body>
    </html>
  );
}
