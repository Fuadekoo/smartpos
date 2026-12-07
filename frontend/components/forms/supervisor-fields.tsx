"use client";

import { ShieldCheck } from "lucide-react";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/forms/password-input";
import { useT } from "@/hooks/use-t";

export interface SupervisorValue {
  identifier: string;
  password: string;
}

/**
 * Supervisor sign-off for actions the user's own role doesn't allow
 * (cancelling sales, returns, cash withdrawals). Credentials are checked by
 * the API for that one action only; failed attempts count towards lockout.
 */
export function SupervisorFields({
  value,
  onChange,
  action,
}: {
  value: SupervisorValue;
  onChange: (value: SupervisorValue) => void;
  /** What needs approval, phrased for "Your role can't {action} on its own". */
  action: string;
}) {
  const t = useT();
  return (
    <FieldSet className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
      <FieldLegend variant="label" className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
        {t("common.supervisorApproval")}
      </FieldLegend>
      <FieldDescription>{t("common.supervisorHint", { action })}</FieldDescription>
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel htmlFor="supervisor-id">{t("common.supervisorId")}</FieldLabel>
          <Input
            id="supervisor-id"
            autoComplete="off"
            value={value.identifier}
            onChange={(e) => onChange({ ...value, identifier: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="supervisor-password">{t("common.supervisorPassword")}</FieldLabel>
          <PasswordInput
            id="supervisor-password"
            autoComplete="off"
            value={value.password}
            onChange={(e) => onChange({ ...value, password: e.target.value })}
          />
        </Field>
      </FieldGroup>
    </FieldSet>
  );
}

/** The authorization payload, or undefined when the user may act on their own. */
export function supervisorPayload(needed: boolean, value: SupervisorValue) {
  return needed && value.identifier.trim()
    ? { identifier: value.identifier.trim(), password: value.password }
    : undefined;
}
