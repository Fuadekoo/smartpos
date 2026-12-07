"use client";

import { useT } from "@/hooks/use-t";

export function LoginHeading() {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">
        {t("auth.welcomeBack")}
      </h1>
      <p className="text-sm text-muted-foreground">{t("auth.signInSubtitle")}</p>
    </div>
  );
}
