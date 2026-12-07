"use client";

import { ShoppingBasket } from "lucide-react";
import { useBranding } from "@/hooks/use-branding";
import { cn } from "@/lib/utils";

/** The company logo set in Settings, or the default cart logo. */
export function BrandMark({ className }: { className?: string }) {
  const { logo, name } = useBranding();
  if (logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- data URL, nothing to optimise
      <img
        src={logo}
        alt={name}
        className={cn(
          "aspect-square size-8 shrink-0 rounded-lg bg-white object-contain p-0.5 ring-1 ring-black/5",
          className,
        )}
      />
    );
  }
  return (
    <div
      className={cn(
        "flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground",
        className,
      )}
    >
      <ShoppingBasket className="size-4" aria-hidden="true" />
    </div>
  );
}
