import {
  ArrowLeftRight,
  CirclePlus,
  KeyRound,
  LogIn,
  LogOut,
  type LucideIcon,
  PackageCheck,
  Pencil,
  Settings2,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Undo2,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { humanize } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Audit actions that record a failed or blocked attempt (hidden from the audit log page). */
export const isFailureAction = (action: string) =>
  action.endsWith("_FAILED") || action === "ACCOUNT_LOCKED" || action === "TOKEN_REUSE_DETECTED";

type Tone =
  "create" | "update" | "remove" | "sale" | "stock" | "money" | "auth" | "security" | "settings";

const TONES: Record<Tone, { className: string; dot: string }> = {
  create: {
    className: "bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:text-emerald-300",
    dot: "bg-emerald-500",
  },
  update: {
    className: "bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:text-sky-300",
    dot: "bg-sky-500",
  },
  remove: {
    className: "bg-rose-500/12 text-rose-700 ring-rose-500/20 dark:text-rose-300",
    dot: "bg-rose-500",
  },
  sale: {
    className: "bg-primary/12 text-primary ring-primary/20",
    dot: "bg-primary",
  },
  stock: {
    className: "bg-amber-500/15 text-amber-800 ring-amber-500/25 dark:text-amber-300",
    dot: "bg-amber-500",
  },
  money: {
    className: "bg-teal-500/12 text-teal-700 ring-teal-500/20 dark:text-teal-300",
    dot: "bg-teal-500",
  },
  auth: {
    className: "bg-violet-500/12 text-violet-700 ring-violet-500/20 dark:text-violet-300",
    dot: "bg-violet-500",
  },
  security: {
    className: "bg-fuchsia-500/12 text-fuchsia-700 ring-fuchsia-500/20 dark:text-fuchsia-300",
    dot: "bg-fuchsia-500",
  },
  settings: {
    className: "bg-slate-500/12 text-slate-700 ring-slate-500/20 dark:text-slate-300",
    dot: "bg-slate-500",
  },
};

/** Colour and icon for an audit action, from what kind of change it is. */
export function actionStyle(action: string): { tone: Tone; icon: LucideIcon } {
  const a = action.toUpperCase();
  if (a === "LOGIN_SUCCESS" || a === "SUPERVISOR_OVERRIDE") return { tone: "auth", icon: LogIn };
  if (a.startsWith("LOGOUT")) return { tone: "auth", icon: LogOut };
  if (a.includes("PASSWORD")) return { tone: "security", icon: KeyRound };
  if (a.startsWith("ROLE") || a.includes("PERMISSION"))
    return { tone: "security", icon: ShieldCheck };
  if (a.startsWith("SETTING")) return { tone: "settings", icon: Settings2 };
  if (/(DELETED|CANCELLED|DEACTIVATED|VOIDED|DISCARDED|CLOSED)$/.test(a)) {
    return { tone: "remove", icon: Trash2 };
  }
  if (/RETURN/.test(a)) return { tone: "stock", icon: Undo2 };
  if (a.startsWith("SALE")) return { tone: "sale", icon: ShoppingCart };
  if (a.startsWith("STOCK_TRANSFER")) return { tone: "stock", icon: ArrowLeftRight };
  if (a.startsWith("STOCK") || a.includes("RECEIVED")) return { tone: "stock", icon: PackageCheck };
  if (/PAYMENT|EXPENSE|CASH|SHIFT/.test(a)) return { tone: "money", icon: Wallet };
  if (/(CREATED|IMPORTED|ACTIVATED|RECORDED|COMPLETED|APPROVED|OPENED)$/.test(a)) {
    return { tone: "create", icon: CirclePlus };
  }
  return { tone: "update", icon: Pencil };
}

export function AuditActionBadge({ action, className }: { action: string; className?: string }) {
  const { tone, icon: Icon } = actionStyle(action);
  return (
    <Badge
      variant="secondary"
      className={cn("gap-1 font-medium ring-1 ring-inset", TONES[tone].className, className)}
    >
      <Icon aria-hidden="true" />
      {humanize(action)}
    </Badge>
  );
}

/** Small coloured dot for lists (action filter). */
export function AuditActionDot({ action }: { action: string }) {
  return (
    <span
      className={cn("size-2 shrink-0 rounded-full", TONES[actionStyle(action).tone].dot)}
      aria-hidden="true"
    />
  );
}
