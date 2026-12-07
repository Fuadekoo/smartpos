"use client";

import { useQuery } from "@tanstack/react-query";
import { cardPaymentsApi } from "@/lib/api/card-payments";

/** Card gateway settings (enabled, sandbox/production). Changes only on redeploy. */
export function useCardConfig() {
  return useQuery({
    queryKey: ["card-payments", "config"],
    queryFn: cardPaymentsApi.config,
    staleTime: Infinity,
    retry: 1,
  });
}
