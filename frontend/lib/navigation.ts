import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Building2,
  CreditCard,
  ClipboardList,
  FileClock,
  History,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Receipt,
  RotateCcw,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Tags,
  Truck,
  UserRound,
  Users,
  Wallet,
  WalletCards,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Shown when the user has at least one of these permissions. */
  anyOf: string[];
}

export interface NavGroup {
  /** Translation id: "navGroup.<id>". */
  id: "overview" | "selling" | "catalog" | "buying" | "money" | "admin";
  label: string;
  /** Shown in a coloured badge next to the label when "group icons" is on (Settings → Appearance). */
  icon: LucideIcon;
  /** Tailwind background class for that badge. */
  color: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutDashboard,
    color: "bg-violet-500",
    items: [
      { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard, anyOf: ["dashboard:view"] },
      { title: "Reports", href: "/reports", icon: BarChart3, anyOf: ["reports:view"] },
    ],
  },
  {
    id: "selling",
    label: "Selling",
    icon: ShoppingCart,
    color: "bg-sky-500",
    items: [
      { title: "Point of sale", href: "/pos", icon: ShoppingCart, anyOf: ["pos:sell"] },
      { title: "Sales", href: "/sales", icon: Receipt, anyOf: ["sales:view", "sales:view_all"] },
      { title: "Returns", href: "/returns", icon: RotateCcw, anyOf: ["sales:return"] },
      {
        title: "Card payments",
        href: "/card-payments",
        icon: CreditCard,
        anyOf: ["sales:view_all", "sales:cancel"],
      },
      {
        title: "Cash shifts",
        href: "/cash-shifts",
        icon: WalletCards,
        anyOf: ["cash_shifts:operate", "cash_shifts:manage"],
      },
    ],
  },
  {
    id: "catalog",
    label: "Catalog & stock",
    icon: Package,
    color: "bg-amber-500",
    items: [
      { title: "Products", href: "/products", icon: Package, anyOf: ["products:view"] },
      { title: "Catalog setup", href: "/catalog", icon: Tags, anyOf: ["catalog:manage"] },
      { title: "Inventory", href: "/inventory", icon: Boxes, anyOf: ["inventory:view"] },
      {
        title: "Transfers",
        href: "/transfers",
        icon: ArrowLeftRight,
        anyOf: ["inventory:transfer"],
      },
      {
        title: "Stock movements",
        href: "/stock-movements",
        icon: History,
        anyOf: ["stock_movements:view"],
      },
    ],
  },
  {
    id: "buying",
    label: "Buying",
    icon: Truck,
    color: "bg-orange-500",
    items: [
      { title: "Purchases", href: "/purchases", icon: ClipboardList, anyOf: ["purchases:view"] },
      { title: "Suppliers", href: "/suppliers", icon: Truck, anyOf: ["suppliers:view"] },
    ],
  },
  {
    id: "money",
    label: "Customers & money",
    icon: Wallet,
    color: "bg-emerald-500",
    items: [
      { title: "Customers", href: "/customers", icon: UserRound, anyOf: ["customers:view"] },
      { title: "Expenses", href: "/expenses", icon: Wallet, anyOf: ["expenses:view"] },
    ],
  },
  {
    id: "admin",
    label: "Administration",
    icon: ShieldCheck,
    color: "bg-rose-500",
    items: [
      { title: "Users", href: "/users", icon: Users, anyOf: ["users:view"] },
      { title: "Roles", href: "/roles", icon: ShieldCheck, anyOf: ["roles:view"] },
      { title: "Branches", href: "/branches", icon: Building2, anyOf: ["branches:view"] },
      { title: "Settings", href: "/settings", icon: Settings, anyOf: ["settings:view"] },
      { title: "Audit log", href: "/audit-logs", icon: FileClock, anyOf: ["audit_logs:view"] },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) =>
  g.items.map((item) => ({ ...item, group: g.label, groupId: g.id })),
);

/** The nav item that owns a pathname (longest matching prefix). */
export function findNavItem(rawPathname: string) {
  const pathname = normalizePath(rawPathname);
  return ALL_ITEMS.filter(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
  ).sort((a, b) => b.href.length - a.href.length)[0];
}

/** `/products/` → `/products` (the static export uses trailing slashes). */
export function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

/** Groups and items the user may see. Empty groups are dropped. */
export function visibleNavGroups(permissions: ReadonlySet<string>): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.anyOf.some((p) => permissions.has(p))),
  })).filter((group) => group.items.length > 0);
}

/** First page the user can open: where to land after login. */
export function homePathFor(permissions: ReadonlySet<string>): string {
  if (permissions.has("dashboard:view")) return "/dashboard";
  if (permissions.has("pos:sell")) return "/pos";
  return visibleNavGroups(permissions)[0]?.items[0]?.href ?? "/account";
}

/** Only allow same-site relative redirects (prevents open redirects via ?next=). */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return null;
  }
  if (next.startsWith("/login") || next.startsWith("/change-password")) return null;
  return next;
}

/** Translation key of a menu item: "/stock-movements" → "nav.stock-movements". */
export function navTitleKey(href: string): string {
  return `nav.${href.replace(/^\//, "")}`;
}
