"use client";

import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  BriefcaseBusiness,
  Calculator,
  type LucideIcon,
  ShieldCheck,
  ShoppingCart,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldSeparator } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { RichText } from "@/components/i18n/rich-text";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { type DemoAccount, fetchDemoAccounts } from "@/lib/auth/session";

const ROLE_ICONS: Record<string, LucideIcon> = {
  ADMIN: ShieldCheck,
  MANAGER: BriefcaseBusiness,
  CASHIER: ShoppingCart,
  INVENTORY_MANAGER: Boxes,
  ACCOUNTANT: Calculator,
};

interface DemoAccountsProps {
  onSelect: (account: DemoAccount) => void;
  /** Username currently signing in, if any. */
  pending: string | null;
  disabled: boolean;
}

/**
 * One-click sign-in as a seeded demo user. Renders nothing unless the API
 * lists demo accounts (backend SEED_SAMPLE_DATA on).
 */
export function DemoAccounts({ onSelect, pending, disabled }: DemoAccountsProps) {
  const t = useT();
  const { data: accounts } = useQuery({
    queryKey: ["auth", "demo-accounts"],
    queryFn: fetchDemoAccounts,
    staleTime: Infinity,
    retry: false,
  });
  if (!accounts?.length) return null;

  const passwords = [...new Set(accounts.map((a) => a.password))];

  return (
    <section aria-label={t("auth.demoAccounts")} className="space-y-4">
      <FieldSeparator className="my-0 pt-1">{t("auth.demoAccounts")}</FieldSeparator>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {accounts.map((account) => {
          const Icon = ROLE_ICONS[account.role] ?? UserRound;
          return (
            <Button
              key={account.username}
              type="button"
              variant="outline"
              className="h-auto justify-start gap-3 py-2 text-left"
              onClick={() => onSelect(account)}
              disabled={disabled}
              aria-label={t("auth.signInAs", {
                role: account.roleName,
                username: account.username,
              })}
            >
              {pending === account.username ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <Icon data-icon="inline-start" className="text-primary" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block truncate font-medium">{account.roleName}</span>
                <span className="block truncate text-xs font-normal text-muted-foreground">
                  {account.username}
                </span>
              </span>
            </Button>
          );
        })}
      </div>
      {passwords.length === 1 && (
        <FieldDescription className="text-center">
          <RichText
            template={t("auth.demoHint")}
            values={{ password: <Kbd>{passwords[0]}</Kbd> }}
          />
        </FieldDescription>
      )}
    </section>
  );
}
