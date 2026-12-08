"use client";

import { useQuery } from "@tanstack/react-query";
import { cardPaymentsApi } from "@/lib/api/card-payments";

/** Card gateway settings (enabled, test mode/production). Changed in Settings → Payments. */
export function useCardConfig() {
  return useQuery({
    queryKey: ["card-payments", "config"],
    queryFn: cardPaymentsApi.config,
    staleTime: 60_000,
    retry: 1,
  });
}
