"use client";

import { type Control, Controller, type FieldValues, type Path, useWatch } from "react-hook-form";
import { PasswordInput } from "@/components/forms/password-input";
import { PasswordStrength } from "@/components/forms/password-strength";
import { FormFieldError } from "@/components/forms/fields";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useT } from "@/hooks/use-t";

type Values = FieldValues & { newPassword: string; confirmPassword: string };

/** "New password" + "Confirm" pair with a strength meter. */
export function NewPasswordFields<T extends Values>({ control }: { control: Control<T> }) {
  const t = useT();
  const value = useWatch({ control, name: "newPassword" as Path<T> }) as string;
  return (
    <>
      <Controller
        control={control}
        name={"newPassword" as Path<T>}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="newPassword">{t("common.newPassword")}</FieldLabel>
            <PasswordInput
              {...field}
              id="newPassword"
              autoComplete="new-password"
              aria-invalid={fieldState.invalid}
              aria-describedby="newPassword-hint"
            />
            <PasswordStrength value={value ?? ""} />
            <FieldDescription id="newPassword-hint">{t("common.passwordHint")}</FieldDescription>
            <FormFieldError error={fieldState.error} />
          </Field>
        )}
      />
      <Controller
        control={control}
        name={"confirmPassword" as Path<T>}
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor="confirmPassword">{t("common.confirmNewPassword")}</FieldLabel>
            <PasswordInput
              {...field}
              id="confirmPassword"
              autoComplete="new-password"
              aria-invalid={fieldState.invalid}
            />
            <FormFieldError error={fieldState.error} />
          </Field>
        )}
      />
    </>
  );
}
