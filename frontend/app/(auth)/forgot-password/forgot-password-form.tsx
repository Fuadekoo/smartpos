"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { FormFieldError } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { RichText } from "@/components/i18n/rich-text";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { api } from "@/lib/api/client";
import { applyApiError } from "@/lib/forms";
import { type ForgotPasswordValues, forgotPasswordSchema } from "@/lib/validation/auth";

export function ForgotPasswordForm() {
  const t = useT();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
    mode: "onTouched",
  });

  async function onSubmit(values: ForgotPasswordValues) {
    setFormError(null);
    try {
      await api.post("/auth/forgot-password", values, { skipAuthRetry: true });
      setSentTo(values.email);
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ["email"]));
    }
  }

  if (sentTo) {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MailCheck className="size-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-heading text-2xl font-semibold tracking-tight">
            {t("auth.checkEmail")}
          </h1>
          <p className="text-sm text-muted-foreground">
            <RichText
              template={t("auth.checkEmailBody")}
              values={{ email: <span className="font-medium text-foreground">{sentTo}</span> }}
            />
          </p>
        </div>
        <Button asChild variant="outline" className="w-full">
          <Link href="/login">
            <ArrowLeft /> {t("auth.backToSignIn")}
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {t("auth.resetTitle")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("auth.resetSubtitle")}</p>
      </div>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
        <FormAlert message={formError} />
        <Controller
          control={form.control}
          name="email"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="email">{t("auth.email")}</FieldLabel>
              <Input
                {...field}
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                aria-invalid={fieldState.invalid}
              />
              <FieldDescription>{t("auth.noEmailHint")}</FieldDescription>
              <FormFieldError error={fieldState.error} />
            </Field>
          )}
        />
        <Button type="submit" size="lg" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner aria-hidden="true" />}
          {t("auth.sendResetLink")}
        </Button>
        <Button asChild variant="ghost" className="w-full">
          <Link href="/login">
            <ArrowLeft /> {t("auth.backToSignIn")}
          </Link>
        </Button>
      </form>
    </div>
  );
}
