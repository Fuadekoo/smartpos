import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** One headline figure: label, value, and an optional supporting line. */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
  loading,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  /** "warning"/"critical" tint the icon for stock alerts and similar states. */
  tone?: "default" | "warning" | "critical";
  loading?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn("gap-3", className)}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardDescription className="text-sm font-medium">{label}</CardDescription>
        {Icon && (
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-lg",
              tone === "default" && "bg-primary/10 text-primary",
              tone === "warning" && "bg-amber-500/15 text-amber-700 dark:text-amber-400",
              tone === "critical" && "bg-destructive/10 text-destructive",
            )}
            aria-hidden="true"
          >
            <Icon className="size-4" />
          </span>
        )}
      </CardHeader>
      <CardContent className="space-y-1">
        {loading ? (
          <>
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-4 w-24" />
          </>
        ) : (
          <>
            <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
              {value}
            </CardTitle>
            {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
