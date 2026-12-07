"use client";

import { useEffect, useLayoutEffect } from "react";
import { useLocaleStore } from "@/stores/locale-store";

/**
 * Restores the saved language right after hydration (before paint, so no
 * flash) and keeps <html lang> in sync for screen readers and fonts.
 */
export function LocaleSync() {
  const locale = useLocaleStore((s) => s.locale);

  useLayoutEffect(() => {
    void useLocaleStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return null;
}
