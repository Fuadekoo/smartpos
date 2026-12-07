import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@/lib/i18n/locales";

interface LocaleState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}

/** The interface language, remembered in this browser. */
export const useLocaleStore = create<LocaleState>()(
  persist(
    (set) => ({
      locale: DEFAULT_LOCALE,
      setLocale: (locale) => set({ locale: isLocale(locale) ? locale : DEFAULT_LOCALE }),
    }),
    {
      name: "pos-locale",
      storage: createJSONStorage(() => localStorage),
      version: 1,
      // Restored by LocaleSync after hydration, so pre-rendered English HTML never mismatches.
      skipHydration: true,
      merge: (persisted, current) => {
        const locale = (persisted as Partial<LocaleState> | undefined)?.locale;
        return { ...current, locale: isLocale(locale) ? locale : DEFAULT_LOCALE };
      },
    },
  ),
);
