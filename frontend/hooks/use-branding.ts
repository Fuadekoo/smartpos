"use client";

import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api } from "@/lib/api/client";
import { APP_NAME } from "@/lib/config";

export interface Branding {
  /** Trading name from Settings → Company info. */
  name: string;
  /** Company logo as a data URL; null means the default cart logo. */
  logo: string | null;
}

export const BRANDING_QUERY_KEY = ["branding"] as const;
const CACHE_KEY = "pos-branding";
const DEFAULT_NAME = "My Supermarket";

function readCache(): Branding | undefined {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as Branding) : undefined;
  } catch {
    return undefined;
  }
}

export function cacheBranding(branding: Branding): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(branding));
  } catch {
    // Storage full or blocked: the logo still loads from the API.
  }
}

export async function fetchBranding(): Promise<Branding> {
  const branding = await api.get<Branding>("/settings/branding", undefined, {
    skipAuthRetry: true,
  });
  cacheBranding(branding);
  return branding;
}

const noop = () => () => undefined;

/**
 * The store's name and logo for every screen (public, so it works on the
 * sign-in page). Uses a cached copy until the API answers, but only after
 * hydration so pre-rendered HTML (default logo) never mismatches.
 */
export function useBranding(): { name: string; logo: string | null; custom: boolean } {
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const { data } = useQuery({
    queryKey: BRANDING_QUERY_KEY,
    queryFn: fetchBranding,
    staleTime: 5 * 60_000,
    placeholderData: readCache,
    enabled: hydrated,
  });
  const branding = hydrated ? data : undefined;
  const name = branding?.name && branding.name !== DEFAULT_NAME ? branding.name : APP_NAME;
  return { name, logo: branding?.logo ?? null, custom: Boolean(branding?.logo) };
}
