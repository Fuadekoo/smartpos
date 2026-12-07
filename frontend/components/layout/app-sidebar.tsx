"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { BranchSwitcher } from "@/components/layout/branch-switcher";
import { UserMenu } from "@/components/layout/user-menu";
import { Spinner } from "@/components/ui/spinner";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { useTDynamic } from "@/hooks/use-t";
import { findNavItem, navTitleKey, visibleNavGroups } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/stores/appearance-store";
import { useAuthStore } from "@/stores/auth-store";

export function AppSidebar() {
  const pathname = usePathname();
  const permissions = useAuthStore((s) => s.permissions);
  const groups = useMemo(() => visibleNavGroups(permissions), [permissions]);
  const active = findNavItem(pathname)?.href;
  const { isMobile, setOpenMobile } = useSidebar();
  const { layout, groupIcons } = useAppearance();
  const tDynamic = useTDynamic();

  return (
    <Sidebar collapsible="icon" variant={layout}>
      <SidebarHeader>
        <BranchSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className={cn(groupIcons && "gap-2 font-semibold")}>
              {groupIcons && (
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full text-white",
                    group.color,
                  )}
                  aria-hidden="true"
                >
                  <group.icon className="size-3" />
                </span>
              )}
              {tDynamic(`navGroup.${group.id}`, group.label)}
            </SidebarGroupLabel>
            <SidebarMenu>
              {group.items.map((item) => {
                const title = tDynamic(navTitleKey(item.href), item.title);
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={item.href === active} tooltip={title}>
                      <Link
                        href={item.href}
                        onClick={() => isMobile && setOpenMobile(false)}
                        aria-current={item.href === active ? "page" : undefined}
                      >
                        <item.icon />
                        <span>{title}</span>
                        <LinkPending />
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** Instant feedback on the clicked menu item while its page loads. */
function LinkPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <Spinner aria-hidden="true" className="ml-auto size-3.5 opacity-70" />;
}
