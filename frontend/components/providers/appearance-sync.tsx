"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "@/lib/api/client";
import {
  applyAppearance,
  cacheAppearance,
  normalizeAppearance,
  readCachedAppearance,
} from "@/lib/appearance";
import { useAppearance, useAppearanceStore } from "@/stores/appearance-store";

export const APPEARANCE_QUERY_KEY = ["appearance"] as const;

export function fetchAppearance() {
  return api
    .get<unknown>("/settings/appearance", undefined, { skipAuthRetry: true })
    .then(normalizeAppearance);
}

/** Loads the store's appearance (public endpoint) and keeps the document styled to match. */
export function AppearanceSync() {
  const setSaved = useAppearanceStore((s) => s.setSaved);
  const current = useAppearance();

  // Cached copy first, so the sidebar layout matches before the API answers.
  useEffect(() => {
    const cached = readCachedAppearance();
    if (cached && !useAppearanceStore.getState().saved) setSaved(cached);
  }, [setSaved]);

  const { data } = useQuery({
    queryKey: APPEARANCE_QUERY_KEY,
    queryFn: fetchAppearance,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  useEffect(() => {
    if (!data) return;
    setSaved(data);
    cacheAppearance(data);
  }, [data, setSaved]);

  useEffect(() => {
    applyAppearance(current);
  }, [current]);

  return null;
}
