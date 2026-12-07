"use client";

import { Badge } from "@/components/ui/badge";
import { useTDynamic } from "@/hooks/use-t";
import { humanize } from "@/lib/format";
import { cn } from "@/lib/utils";

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/15 text-amber-800 dark:text-amber-400",
  danger: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  info: "bg-sky-500/12 text-sky-700 dark:text-sky-400",
  neutral: "bg-muted text-muted-foreground",
};

/**
 * Known statuses across the app → tone and English label. Labels are translated
 * via "common.status.<STATUS>"; unknown values fall back to neutral and humanize().
 */
const STATUS: Record<string, { tone: Tone; label?: string }> = {
  // Sales
  COMPLETED: { tone: "success" },
  HELD: { tone: "info", label: "On hold" },
  PARTIALLY_RETURNED: { tone: "warning" },
  RETURNED: { tone: "neutral" },
  CANCELLED: { tone: "danger" },
  // Payment status
  PAID: { tone: "success" },
  PARTIALLY_PAID: { tone: "warning" },
  PENDING: { tone: "warning", label: "Unpaid" },
  REFUNDED: { tone: "neutral" },
  PARTIALLY_REFUNDED: { tone: "neutral" },
  // Purchases and transfers
  DRAFT: { tone: "neutral" },
  APPROVED: { tone: "info" },
  ORDERED: { tone: "info" },
  PARTIALLY_RECEIVED: { tone: "warning" },
  RECEIVED: { tone: "success" },
  IN_TRANSIT: { tone: "info" },
  // Shifts and generic
  OPEN: { tone: "success" },
  CLOSED: { tone: "neutral" },
  ACTIVE: { tone: "success" },
  INACTIVE: { tone: "neutral" },
  VOIDED: { tone: "danger" },
  // Stock
  IN_STOCK: { tone: "success", label: "In stock" },
  LOW_STOCK: { tone: "warning", label: "Low stock" },
  OUT_OF_STOCK: { tone: "danger", label: "Out of stock" },
};

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  /** Override the label (for example a translated or contextual one). */
  label?: string;
  className?: string;
}) {
  const tDynamic = useTDynamic();
  const entry = STATUS[status] ?? { tone: "neutral" as const };
  return (
    <Badge variant="secondary" className={cn("font-medium", TONE_CLASSES[entry.tone], className)}>
      {label ?? tDynamic(`common.status.${status}`, entry.label ?? humanize(status))}
    </Badge>
  );
}
