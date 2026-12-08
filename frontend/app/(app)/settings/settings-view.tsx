"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  CreditCard,
  Gift,
  Info,
  type LucideIcon,
  Palette,
  Printer,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  UserRound,
} from "lucide-react";
import { useMemo } from "react";
import {
  PreferencesSection,
  ProfileSection,
  SecuritySection,
} from "@/components/account/account-sections";
import { AppearanceSettings } from "@/components/admin/appearance-settings";
import { LogoSettings } from "@/components/admin/logo-settings";
import { TerminalSettings } from "@/components/devices/terminal-settings";
import { PaymentSettingsPanel } from "@/components/payments/payment-settings";
import { PrinterSettings } from "@/components/printer/printer-settings";
import { SETTING_SECTIONS } from "@/components/admin/settings-config";
import { SettingsSectionCard } from "@/components/admin/settings-section";
import { QueryError } from "@/components/data/query-state";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useUrlState } from "@/hooks/use-url-state";
import { settingsApi } from "@/lib/api/admin";
import { usePermission } from "@/stores/auth-store";

const GLOBAL = "global";

interface Tab {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Business setting sections (settings-config ids) shown in this tab. */
  sections?: string[];
  /** Only for users who can change settings. */
  manageOnly?: boolean;
}

/** Personal tabs first (like an account page), then the store's business settings. */
const TABS: Tab[] = [
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "preferences", label: "Preferences", icon: SlidersHorizontal },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "printer", label: "Printer", icon: Printer },
  { id: "company", label: "Company info", icon: Building2, sections: ["business", "money"] },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "sales", label: "Sales & POS", icon: ShoppingCart, sections: ["pos", "sales"] },
  { id: "receipts", label: "Receipts", icon: Receipt, sections: ["receipts"] },
  { id: "loyalty", label: "Loyalty", icon: Gift, sections: ["loyalty"] },
  { id: "payments", label: "Payments", icon: CreditCard, manageOnly: true },
  { id: "terminals", label: "Terminals", icon: Smartphone },
];

export function SettingsView() {
  const url = useUrlState();
  const canManage = usePermission("settings:manage");
  const { branches } = useActiveBranch();

  const tabs = TABS.filter((t) => !t.manageOnly || canManage);
  const requestedTab = url.get("tab");
  const tab = tabs.find((t) => t.id === requestedTab) ?? tabs[0]!;

  const settings = useQuery({ queryKey: ["settings"], queryFn: settingsApi.list });
  const byKey = useMemo(
    () => new Map((settings.data ?? []).map((s) => [s.key, s])),
    [settings.data],
  );

  const sections = SETTING_SECTIONS.filter(
    (s) => tab.sections?.includes(s.id) && s.fields.some((f) => byKey.has(f.key)),
  );
  // Branch overrides only make sense on tabs whose settings can differ per branch.
  const overridable = sections.some((s) => s.fields.some((f) => byKey.get(f.key)?.branchOverride));
  const requested = url.get("branch");
  const branch = overridable ? (branches.find((b) => b.id === requested) ?? null) : null;
  const branchId = branch?.id ?? null;

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          canManage
            ? "Your account and the store's business-wide options."
            : "Your account, and the store's options (an administrator can change them)."
        }
        actions={
          overridable &&
          branches.length > 0 && (
            <Select
              value={branchId ?? GLOBAL}
              onValueChange={(v) =>
                url.set({ branch: v === GLOBAL ? null : v }, { resetPage: false })
              }
            >
              <SelectTrigger className="w-full sm:w-60" aria-label="Settings scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={GLOBAL}>All branches (global)</SelectItem>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} override
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />

      <Tabs
        value={tab.id}
        onValueChange={(id) => url.set({ tab: id === TABS[0]!.id ? null : id, branch: null })}
        className="gap-6"
      >
        <div className="-mx-4 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          <TabsList className="h-10 w-max p-1">
            {tabs.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="px-3">
                <t.icon aria-hidden="true" />
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <div className="max-w-4xl">
          <TabsContent value="profile">
            <ProfileSection />
          </TabsContent>
          <TabsContent value="preferences">
            <PreferencesSection />
          </TabsContent>
          <TabsContent value="security">
            <SecuritySection />
          </TabsContent>
          <TabsContent value="printer">
            <PrinterSettings />
          </TabsContent>
          {canManage && (
            <TabsContent value="payments">
              {tab.id === "payments" && <PaymentSettingsPanel />}
            </TabsContent>
          )}
          <TabsContent value="terminals">
            {tab.id === "terminals" && <TerminalSettings canManage={canManage} />}
          </TabsContent>

          {tab.id === "appearance" || tab.sections ? (
            <TabsContent value={tab.id} className="grid gap-4">
              {branch && (
                <Alert>
                  <Info />
                  <AlertDescription>
                    Editing overrides for {branch.name}. Settings without an override follow the
                    global value.
                  </AlertDescription>
                </Alert>
              )}
              {settings.isError ? (
                <QueryError error={settings.error} onRetry={() => void settings.refetch()} />
              ) : settings.isPending ? (
                Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-56" />)
              ) : tab.id === "appearance" ? (
                <AppearanceSettings setting={byKey.get("appearance")} canManage={canManage} />
              ) : (
                <>
                  {tab.id === "company" && !branch && <LogoSettings canManage={canManage} />}
                  {sections.map((section) => (
                    <SettingsSectionCard
                      key={`${section.id}-${branchId ?? GLOBAL}`}
                      section={section}
                      settings={byKey}
                      branchId={branchId}
                      branchName={branch?.name}
                      canManage={canManage}
                    />
                  ))}
                </>
              )}
            </TabsContent>
          ) : null}
        </div>
      </Tabs>
    </>
  );
}
