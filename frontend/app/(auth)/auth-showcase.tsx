"use client";

import { BarChart3, Boxes, ShieldCheck, ShoppingCart } from "lucide-react";
import { useT } from "@/hooks/use-t";

const HIGHLIGHTS = [
  { icon: ShoppingCart, key: "auth.highlight.checkout" },
  { icon: Boxes, key: "auth.highlight.stock" },
  { icon: BarChart3, key: "auth.highlight.reports" },
  { icon: ShieldCheck, key: "auth.highlight.security" },
] as const;

/** Tagline, headline and feature list on the coloured side of the sign-in pages. */
export function AuthShowcase() {
  const t = useT();
  return (
    <>
      <p className="relative text-sm font-medium tracking-wide uppercase opacity-80">
        {t("auth.tagline")}
      </p>
      <div className="relative space-y-8">
        <h2 className="max-w-md text-4xl leading-tight font-semibold tracking-tight">
          {t("auth.headline")}
        </h2>
        <ul className="space-y-4">
          {HIGHLIGHTS.map(({ icon: Icon, key }) => (
            <li key={key} className="flex items-center gap-3">
              <span className="flex size-9 items-center justify-center rounded-lg bg-primary-foreground/15">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <span className="opacity-90">{t(key)}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
