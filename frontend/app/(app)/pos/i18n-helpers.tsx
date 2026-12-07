import { Fragment, type ReactNode } from "react";
import { type MessageKey, type MessageVars, translate } from "@/lib/i18n";

export type Translate = (key: MessageKey, vars?: MessageVars) => string;

/** English translator, for code that runs without the hook (and in tests). */
export const translateEn: Translate = (key, vars) => translate("en", key, vars);

/**
 * Renders a translated template whose {placeholders} are React nodes, e.g.
 * `<Rich text={t("pos.cart.emptyHint")} parts={{ key: <Kbd>3*</Kbd> }} />`.
 */
export function Rich({ text, parts }: { text: string; parts: Record<string, ReactNode> }) {
  const chunks = text.split(/\{(\w+)\}/g);
  return (
    <>
      {chunks.map((chunk, i) =>
        i % 2 === 1 ? <Fragment key={i}>{parts[chunk] ?? `{${chunk}}`}</Fragment> : chunk,
      )}
    </>
  );
}

/** Short relative time ("5 min ago") in the interface language. */
export function timeAgo(t: Translate, date: string | Date): string {
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return t("pos.time.justNow");
  if (minutes < 60) return t("pos.time.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("pos.time.hoursAgo", { count: hours });
  return t("pos.time.daysAgo", { count: Math.floor(hours / 24) });
}
