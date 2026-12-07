import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { useConnectivityStore } from "@/stores/connectivity-store";
import { useOfflineStore } from "@/stores/offline-store";

// jsdom lacks these browser APIs used by Radix UI, Recharts and the sidebar.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// Next.js navigation hooks, with a mutable URL for report filters.
export const navigation = { search: new URLSearchParams(), pathname: "/" };
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: (href: string) => {
      const url = new URL(href, "http://localhost");
      navigation.pathname = url.pathname;
      navigation.search = url.searchParams;
    },
    push: () => {},
    back: () => {},
    prefetch: () => {},
  }),
  usePathname: () => navigation.pathname,
  useSearchParams: () => navigation.search,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Connectivity and the offline queue are app-wide: start every test online and empty.
  useConnectivityStore.setState({ online: true, offlineSince: null });
  useOfflineStore.setState({ sales: [], shifts: {}, counters: {}, packs: {} });
  localStorage.clear();
});
