"use client";

import { ErrorState } from "@/components/layout/error-state";

export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <ErrorState error={error} retry={retry} className="min-h-[60vh]" />;
}
