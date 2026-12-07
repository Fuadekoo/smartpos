import { formatMoney } from "@/lib/format";
import { toCents } from "@/lib/money";
import { cn } from "@/lib/utils";

/** What a customer owes (red), or their store credit (green) when the balance is negative. */
export function Balance({ value, className }: { value: string; className?: string }) {
  const cents = toCents(value);
  if (cents === 0) return <span className={cn("text-muted-foreground", className)}>—</span>;
  if (cents < 0)
    return (
      <span className={cn("text-emerald-700 dark:text-emerald-400", className)}>
        {formatMoney(-cents / 100)} credit
      </span>
    );
  return (
    <span className={cn("font-medium text-destructive", className)}>{formatMoney(value)}</span>
  );
}
