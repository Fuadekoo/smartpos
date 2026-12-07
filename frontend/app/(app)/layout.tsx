import { AuthGate } from "@/components/auth/auth-gate";
import { AppShellSkeleton } from "@/components/layout/app-shell-skeleton";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { OfflineProvider } from "@/components/offline/offline-provider";
import { SiteHeader } from "@/components/layout/site-header";
import { TestModeBanner } from "@/components/payments/test-mode-banner";
import { RealtimeProvider } from "@/components/realtime/realtime-provider";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthGate fallback={<AppShellSkeleton />}>
      <RealtimeProvider />
      <OfflineProvider />
      <SidebarProvider>
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <AppSidebar />
        <SidebarInset className="min-w-0">
          <TestModeBanner />
          <SiteHeader />
          <main id="main" className="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </AuthGate>
  );
}
