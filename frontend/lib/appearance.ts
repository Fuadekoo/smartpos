/**
 * Store-wide look (backend setting "appearance"): brand, sidebar and background
 * colours, the active menu style, coloured group icons and the page layout.
 *
 * Colours become CSS variables layered over app/globals.css, so every shadcn
 * component follows them. Text colours are picked automatically for contrast.
 * A copy is cached in localStorage and applied by a tiny script in the root
 * layout before the first paint, so reloads don't flash the default theme.
 */

export type ActiveItemStyle = "subtle" | "solid";
export type LayoutStyle = "inset" | "sidebar" | "floating";

export interface Appearance {
  brandColor: string;
  /** null = the built-in neutral sidebar. */
  sidebarColor: string | null;
  /** null = the built-in white page background. Light mode only. */
  backgroundColor: string | null;
  activeItem: ActiveItemStyle;
  groupIcons: boolean;
  layout: LayoutStyle;
}

export const DEFAULT_APPEARANCE: Appearance = {
  brandColor: "#16a34a",
  sidebarColor: null,
  backgroundColor: null,
  activeItem: "subtle",
  groupIcons: false,
  layout: "inset",
};

export interface AppearancePreset {
  id: string;
  name: string;
  description: string;
  value: Appearance;
}

export const APPEARANCE_PRESETS: AppearancePreset[] = [
  {
    id: "classic",
    name: "Classic green",
    description: "Light sidebar, green accents",
    value: DEFAULT_APPEARANCE,
  },
  {
    id: "midnight-violet",
    name: "Midnight violet",
    description: "Dark navy sidebar, violet highlights",
    value: {
      brandColor: "#7c3aed",
      sidebarColor: "#1e1b3a",
      backgroundColor: null,
      activeItem: "solid",
      groupIcons: true,
      layout: "inset",
    },
  },
  {
    id: "ocean",
    name: "Ocean blue",
    description: "Deep blue sidebar, bright blue accents",
    value: {
      brandColor: "#2563eb",
      sidebarColor: "#0f1e3d",
      backgroundColor: null,
      activeItem: "solid",
      groupIcons: true,
      layout: "inset",
    },
  },
  {
    id: "forest",
    name: "Forest",
    description: "Dark green sidebar, emerald accents",
    value: {
      brandColor: "#10b981",
      sidebarColor: "#0f2a22",
      backgroundColor: "#f6faf8",
      activeItem: "solid",
      groupIcons: true,
      layout: "inset",
    },
  },
  {
    id: "graphite",
    name: "Graphite",
    description: "Charcoal sidebar, indigo accents",
    value: {
      brandColor: "#4f46e5",
      sidebarColor: "#18181b",
      backgroundColor: null,
      activeItem: "solid",
      groupIcons: false,
      layout: "inset",
    },
  },
  {
    id: "sunset",
    name: "Sunset",
    description: "Warm sidebar, orange accents",
    value: {
      brandColor: "#ea580c",
      sidebarColor: "#2b1a14",
      backgroundColor: "#fffaf5",
      activeItem: "solid",
      groupIcons: true,
      layout: "inset",
    },
  },
  {
    id: "rose",
    name: "Rose",
    description: "Soft pink sidebar, rose accents",
    value: {
      brandColor: "#e11d48",
      sidebarColor: "#fff1f3",
      backgroundColor: null,
      activeItem: "solid",
      groupIcons: false,
      layout: "floating",
    },
  },
  {
    id: "teal-light",
    name: "Teal",
    description: "Light teal sidebar, flat layout",
    value: {
      brandColor: "#0d9488",
      sidebarColor: "#effaf8",
      backgroundColor: null,
      activeItem: "subtle",
      groupIcons: true,
      layout: "sidebar",
    },
  },
];

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: string): boolean {
  return HEX.test(value);
}

/** Fills gaps and drops invalid values, so a bad cache or API value can't break the UI. */
export function normalizeAppearance(raw: unknown): Appearance {
  const v = (raw && typeof raw === "object" ? raw : {}) as Partial<
    Record<keyof Appearance, unknown>
  >;
  const hex = (x: unknown) => (typeof x === "string" && HEX.test(x) ? x.toLowerCase() : null);
  return {
    brandColor: hex(v.brandColor) ?? DEFAULT_APPEARANCE.brandColor,
    sidebarColor: hex(v.sidebarColor),
    backgroundColor: hex(v.backgroundColor),
    activeItem: v.activeItem === "solid" ? "solid" : "subtle",
    groupIcons: v.groupIcons === true,
    layout: v.layout === "sidebar" || v.layout === "floating" ? v.layout : "inset",
  };
}

export function sameAppearance(a: Appearance, b: Appearance): boolean {
  return (Object.keys(DEFAULT_APPEARANCE) as Array<keyof Appearance>).every((k) => a[k] === b[k]);
}

// --- Colour maths (WCAG relative luminance) --------------------------------------------

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const LIGHT_TEXT = "#ffffff";
const DARK_TEXT = "#0a0a0a";

/** White or near-black, whichever reads better on `hex`. */
export function readableTextOn(hex: string): string {
  const l = luminance(hex);
  return contrast(l, 1) >= contrast(l, luminance(DARK_TEXT)) ? LIGHT_TEXT : DARK_TEXT;
}

export function isDarkColor(hex: string): boolean {
  return readableTextOn(hex) === LIGHT_TEXT;
}

/** Contrast ratio of body text on a background colour (for a warning in Settings). */
export function textContrastOn(hex: string): number {
  const l = luminance(hex);
  return contrast(l, luminance(readableTextOn(hex)));
}

// --- CSS ---------------------------------------------------------------------------------

function sidebarVars(color: string): string[] {
  const text = readableTextOn(color);
  return [
    `--sidebar: ${color};`,
    `--sidebar-foreground: ${text};`,
    `--sidebar-accent: color-mix(in oklch, ${color}, ${text} 12%);`,
    `--sidebar-accent-foreground: ${text};`,
    `--sidebar-border: color-mix(in oklch, ${color}, ${text} 14%);`,
  ];
}

/**
 * CSS overriding the theme tokens. `html:root` / `html.dark` outrank the
 * `:root` / `.dark` rules in globals.css regardless of stylesheet order.
 */
export function buildAppearanceCss(a: Appearance): string {
  const brandText = readableTextOn(a.brandColor);
  const brand = [
    `--primary: ${a.brandColor};`,
    `--primary-foreground: ${brandText};`,
    `--ring: ${a.brandColor};`,
    `--chart-1: ${a.brandColor};`,
    `--sidebar-primary: ${a.brandColor};`,
    `--sidebar-primary-foreground: ${brandText};`,
    `--sidebar-ring: ${a.brandColor};`,
  ];

  const light = [...brand];
  const dark = [...brand];
  if (a.sidebarColor) {
    light.push(...sidebarVars(a.sidebarColor));
    // A light sidebar would glare in dark mode; dark ones are kept in both modes.
    if (isDarkColor(a.sidebarColor)) dark.push(...sidebarVars(a.sidebarColor));
  }
  if (a.backgroundColor) {
    light.push(
      `--background: ${a.backgroundColor};`,
      `--foreground: ${readableTextOn(a.backgroundColor)};`,
    );
  }
  return `html:root{${light.join("")}}html.dark{${dark.join("")}}`;
}

export const APPEARANCE_STORAGE_KEY = "pos-appearance";
const STYLE_ID = "app-appearance";

/** Applies an appearance to the document (style tag + data attributes). */
export function applyAppearance(a: Appearance): void {
  if (typeof document === "undefined") return;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = buildAppearanceCss(a);
  const root = document.documentElement;
  root.dataset.activeItem = a.activeItem;
  root.dataset.groupIcons = String(a.groupIcons);
}

/** Remembers the saved appearance so the boot script can apply it before first paint. */
export function cacheAppearance(a: Appearance): void {
  try {
    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({ css: buildAppearanceCss(a), activeItem: a.activeItem, value: a }),
    );
  } catch {
    // Storage blocked (private mode): the theme still applies once loaded.
  }
}

export function readCachedAppearance(): Appearance | null {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return raw ? normalizeAppearance((JSON.parse(raw) as { value?: unknown }).value) : null;
  } catch {
    return null;
  }
}

/**
 * Inline script for <head>: applies the cached CSS before React loads.
 * Kept tiny and defensive; any failure just leaves the default theme.
 */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var d=JSON.parse(localStorage.getItem(${JSON.stringify(
  APPEARANCE_STORAGE_KEY,
)})||"null");if(!d||typeof d.css!=="string")return;var s=document.createElement("style");s.id=${JSON.stringify(
  STYLE_ID,
)};s.textContent=d.css;document.head.appendChild(s);if(d.activeItem)document.documentElement.dataset.activeItem=d.activeItem;if(d.value&&d.value.groupIcons)document.documentElement.dataset.groupIcons="true";}catch(e){}})();`;
