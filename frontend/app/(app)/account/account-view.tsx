"use client";

import { Printer, ShieldCheck, SlidersHorizontal, UserRound } from "lucide-react";
import {
  PreferencesSection,
  ProfileSection,
  SecuritySection,
} from "@/components/account/account-sections";
import { PageHeader } from "@/components/layout/page-header";
import { PrinterSettings } from "@/components/printer/printer-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUrlState } from "@/hooks/use-url-state";

const TABS = [
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "preferences", label: "Preferences", icon: SlidersHorizontal },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "printer", label: "Printer", icon: Printer },
] as const;

/** Your profile, personal preferences (language, theme) and sign-in security. */
export function AccountView() {
  const url = useUrlState();
  const tab = TABS.find((t) => t.id === url.get("tab"))?.id ?? "profile";

  return (
    <>
      <PageHeader
        title="My account"
        description="Your profile, preferences and sign-in security."
      />
      <Tabs
        value={tab}
        onValueChange={(id) => url.set({ tab: id === "profile" ? null : id })}
        className="gap-6"
      >
        <div className="-mx-4 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
          <TabsList className="h-10 w-max p-1">
            {TABS.map((t) => (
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
        </div>
      </Tabs>
    </>
  );
}
