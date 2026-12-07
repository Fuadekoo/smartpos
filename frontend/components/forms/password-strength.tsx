"use client";

import { useT } from "@/hooks/use-t";
import { cn } from "@/lib/utils";
import { passwordStrength } from "@/lib/validation/auth";

const COLORS = ["bg-destructive", "bg-destructive", "bg-amber-500", "bg-primary/70", "bg-primary"];

export function PasswordStrength({ value }: { value: string }) {
  const t = useT();
  const score = passwordStrength(value) as 0 | 1 | 2 | 3 | 4;
  if (!value) return null;
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={cn(
              "h-1 flex-1 rounded-full bg-muted transition-colors",
              i < score && COLORS[score],
            )}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("common.strength", { level: t(`common.strength.${score}`) })}
      </p>
    </div>
  );
}
