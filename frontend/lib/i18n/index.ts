/**
 * Translations: English (source), Amharic and Afaan Oromo.
 *
 *   const t = useT();
 *   t("nav.dashboard")                 → "Dashboard" / "ዳሽቦርድ" / "Daashboordii"
 *   t("notifications.signedIn", { name })
 *
 * Unknown keys or missing translations fall back to English, then to the key.
 */
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { auth } from "./messages/auth";
import { common } from "./messages/common";
import { dashboard } from "./messages/dashboard";
import { inventory } from "./messages/inventory";
import { pos } from "./messages/pos";
import { printer } from "./messages/printer";
import { shell } from "./messages/shell";

const modules = [shell, common, auth, dashboard, pos, inventory, printer];

const en = Object.assign({}, ...modules.map((m) => m.en)) as typeof shell.en &
  typeof common.en &
  typeof auth.en &
  typeof dashboard.en &
  typeof pos.en &
  typeof inventory.en &
  typeof printer.en;

export type MessageKey = keyof typeof en;
export type MessageVars = Record<string, string | number>;

const dictionaries: Record<Locale, Record<string, string>> = {
  en,
  am: Object.assign({}, ...modules.map((m) => m.am)),
  om: Object.assign({}, ...modules.map((m) => m.om)),
};

export function translate(locale: Locale, key: MessageKey, vars?: MessageVars): string {
  const template = dictionaries[locale][key] ?? dictionaries[DEFAULT_LOCALE][key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** For keys built at runtime (e.g. from an API enum): translated if known, else `fallback`. */
export function translateDynamic(
  locale: Locale,
  key: string,
  fallback: string,
  vars?: MessageVars,
): string {
  return key in dictionaries[DEFAULT_LOCALE]
    ? translate(locale, key as MessageKey, vars)
    : fallback;
}

export { DEFAULT_LOCALE, LOCALES, type Locale } from "./locales";
