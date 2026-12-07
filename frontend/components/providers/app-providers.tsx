"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { ServiceWorkerRegistration } from "@/components/offline/service-worker";
import { AppearanceSync } from "@/components/providers/appearance-sync";
import { BrandingFavicon } from "@/components/providers/branding-favicon";
import { LocaleSync } from "@/components/providers/locale-sync";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryClient } from "@/lib/query-client";

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <AppearanceSync />
          <LocaleSync />
          <BrandingFavicon />
          <ServiceWorkerRegistration />
          {children}
          <Toaster position="top-right" richColors closeButton />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
