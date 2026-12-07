"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { NotificationBell } from "@/components/layout/notification-bell";
import { SyncStatus } from "@/components/offline/sync-status";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useTDynamic } from "@/hooks/use-t";
import { findNavItem, navTitleKey, normalizePath } from "@/lib/navigation";

const EXTRA_TITLES: Record<string, string> = {
  "/account": "My account",
};

export function SiteHeader() {
  const pathname = normalizePath(usePathname());
  const tDynamic = useTDynamic();
  const found = findNavItem(pathname);
  const item = found && {
    ...found,
    title: tDynamic(navTitleKey(found.href), found.title),
    group: tDynamic(`navGroup.${found.groupId}`, found.group),
  };
  const extra = EXTRA_TITLES[pathname];
  const title = item?.title ?? (extra && tDynamic(navTitleKey(pathname), extra));
  const isSubPage = item && pathname !== item.href;

  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur supports-backdrop-filter:bg-background/60">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList>
          {item && (
            <BreadcrumbItem className="hidden md:block">
              <span className="text-muted-foreground">{item.group}</span>
            </BreadcrumbItem>
          )}
          {item && <BreadcrumbSeparator className="hidden md:block" />}
          <BreadcrumbItem>
            {isSubPage ? (
              <BreadcrumbLink asChild>
                <Link href={item.href}>{item.title}</Link>
              </BreadcrumbLink>
            ) : (
              <BreadcrumbPage className="truncate">{title}</BreadcrumbPage>
            )}
          </BreadcrumbItem>
          {isSubPage && (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{tDynamic("header.details", "Details")}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="flex items-center gap-1">
        <SyncStatus />
        <NotificationBell />
        <LanguageSwitcher />
        <ThemeToggle />
      </div>
    </header>
  );
}
