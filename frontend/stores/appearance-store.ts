import { create } from "zustand";
import { type Appearance, DEFAULT_APPEARANCE } from "@/lib/appearance";

interface AppearanceState {
  /** The store's saved appearance (from the API, or the local cache until it loads). */
  saved: Appearance | null;
  /** Unsaved changes being previewed on the Settings page. */
  preview: Appearance | null;
  setSaved: (value: Appearance) => void;
  setPreview: (value: Appearance | null) => void;
}

export const useAppearanceStore = create<AppearanceState>()((set) => ({
  saved: null,
  preview: null,
  setSaved: (saved) => set({ saved }),
  setPreview: (preview) => set({ preview }),
}));

/** The appearance currently on screen: the preview if any, else the saved one. */
export function useAppearance(): Appearance {
  return useAppearanceStore((s) => s.preview ?? s.saved ?? DEFAULT_APPEARANCE);
}
