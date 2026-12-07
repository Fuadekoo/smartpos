export const LOCALES = [
  { code: "en", name: "English", native: "English" },
  { code: "am", name: "Amharic", native: "አማርኛ" },
  { code: "om", name: "Afaan Oromo", native: "Afaan Oromoo" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];
export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((l) => l.code === value);
}
