"use client";

import { useCallback } from "react";
import { type MessageKey, type MessageVars, translate, translateDynamic } from "@/lib/i18n";
import { useLocaleStore } from "@/stores/locale-store";

/** Translation function for the current interface language. */
export function useT() {
  const locale = useLocaleStore((s) => s.locale);
  return useCallback(
    (key: MessageKey, vars?: MessageVars) => translate(locale, key, vars),
    [locale],
  );
}

/** Translates a key built at runtime (API enums), falling back to the given text. */
export function useTDynamic() {
  const locale = useLocaleStore((s) => s.locale);
  return useCallback(
    (key: string, fallback: string, vars?: MessageVars) =>
      translateDynamic(locale, key, fallback, vars),
    [locale],
  );
}

export function useLocale() {
  return useLocaleStore((s) => s.locale);
}
