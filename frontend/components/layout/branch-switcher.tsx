"use client";

import { Check, ChevronsUpDown, Globe2, Store } from "lucide-react";
import { BrandMark } from "@/components/layout/brand-mark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useBranding } from "@/hooks/use-branding";
import { useT } from "@/hooks/use-t";

export function BranchSwitcher() {
  const { isMobile } = useSidebar();
  const { branch, branches, branchId, allowAll, setBranch } = useActiveBranch();
  const t = useT();
  const brandName = useBranding().name;
  const label = branch
    ? branch.name
    : branchId === null && allowAll
      ? t("branch.all")
      : t("branch.none");
  const canSwitch = branches.length > 1 || allowAll;

  const trigger = (
    <SidebarMenuButton
      size="lg"
      className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
      aria-label={t("branch.current", { name: label })}
    >
      <BrandMark />
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-semibold">{brandName}</span>
        <span className="truncate text-xs text-muted-foreground">{label}</span>
      </div>
      {canSwitch && <ChevronsUpDown className="ml-auto" />}
    </SidebarMenuButton>
  );

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {canSwitch ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
            <DropdownMenuContent
              className="w-(--radix-dropdown-menu-trigger-width) min-w-60 rounded-lg"
              align="start"
              side={isMobile ? "bottom" : "right"}
              sideOffset={4}
            >
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t("branch.working")}
              </DropdownMenuLabel>
              {allowAll && (
                <DropdownMenuItem onClick={() => setBranch(null)} className="gap-2 p-2">
                  <Globe2 className="size-4" />
                  {t("branch.all")}
                  {branchId === null && <Check className="ml-auto size-4" />}
                </DropdownMenuItem>
              )}
              {allowAll && branches.length > 0 && <DropdownMenuSeparator />}
              {branches.map((b) => (
                <DropdownMenuItem key={b.id} onClick={() => setBranch(b.id)} className="gap-2 p-2">
                  <Store className="size-4" />
                  <span className="truncate">{b.name}</span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">{b.code}</span>
                  {b.id === branchId && <Check className="size-4" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          trigger
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
