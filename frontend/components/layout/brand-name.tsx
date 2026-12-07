"use client";

import { useBranding } from "@/hooks/use-branding";

/** The store's trading name (Settings → Company info), or the app name by default. */
export function BrandName() {
  return <>{useBranding().name}</>;
}
