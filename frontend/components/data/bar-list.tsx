import { cn } from "@/lib/utils";

export interface BarListItem {
  key: string;
  label: string;
  /** Raw magnitude that sizes the bar. */
  value: number;
  /** Formatted value shown at the end of the row. */
  display: string;
  /** Optional secondary text under the label (SKU, count…). */
  detail?: string;
}

/**
 * Ranked horizontal bars: a one-hue magnitude chart with direct labels, for
 * "top N" lists (best sellers, payment methods, categories). Every value is
 * printed, so the chart reads without colour or hover.
 */
export function BarList({ items, className }: { items: BarListItem[]; className?: string }) {
  const max = Math.max(...items.map((i) => i.value), 0);
  return (
    <ul className={cn("space-y-3", className)}>
      {items.map((item) => {
        const width = max > 0 ? Math.max((item.value / max) * 100, item.value > 0 ? 2 : 0) : 0;
        return (
          <li key={item.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium" title={item.label}>
                {item.label}
                {item.detail && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {item.detail}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{item.display}</span>
            </div>
            <div className="h-2 rounded-full bg-muted" aria-hidden="true">
              <div className="h-2 rounded-full bg-primary" style={{ width: `${width}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
