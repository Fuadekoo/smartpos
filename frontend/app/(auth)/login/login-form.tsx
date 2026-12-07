"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { FormFieldError } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { PasswordInput } from "@/components/forms/password-input";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { ApiError } from "@/lib/api/client";
import { bootstrapSession, type DemoAccount, login } from "@/lib/auth/session";
import { applyApiError } from "@/lib/forms";
import { homePathFor, safeNextPath } from "@/lib/navigation";
import { type LoginValues, loginSchema } from "@/lib/validation/auth";
import { useAuthStore } from "@/stores/auth-store";
import { DemoAccounts } from "./demo-accounts";

export function LoginForm() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const status = useAuthStore((s) => s.status);
  const signOutReason = useAuthStore((s) => s.signOutReason);
  const [formError, setFormError] = useState<string | null>(null);
  const [demoPending, setDemoPending] = useState<string | null>(null);

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: "", password: "" },
    mode: "onTouched",
  });

  // Already signed in (valid refresh cookie)? Skip the form.
  useEffect(() => {
    if (status === "unknown") void bootstrapSession();
  }, [status]);

  useEffect(() => {
    if (status !== "authenticated") return;
    const { user, permissions } = useAuthStore.getState();
    if (user?.mustChangePassword) router.replace("/change-password");
    else router.replace(next ?? homePathFor(permissions));
  }, [status, next, router]);

  async function onSubmit(values: LoginValues) {
    setFormError(null);
    try {
      await login(values.identifier, values.password);
      // Redirect happens in the effect above once the session is stored.
    } catch (error) {
      if (error instanceof ApiError && error.code === "ACCOUNT_LOCKED") {
        setFormError(error.message);
      } else {
        setFormError(applyApiError(error, form.setError, ["identifier", "password"]));
      }
      form.resetField("password", { keepError: true });
      form.setFocus("password");
    }
  }

  async function signInAsDemo(account: DemoAccount) {
    const values = { identifier: account.username, password: account.password };
    form.clearErrors();
    form.setValue("identifier", values.identifier);
    form.setValue("password", values.password);
    setDemoPending(account.username);
    try {
      await onSubmit(values);
    } finally {
      setDemoPending(null);
    }
  }

  const submitting =
    form.formState.isSubmitting || demoPending !== null || status === "authenticated";

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
      {signOutReason === "expired" && !formError && (
        <FormAlert variant="error" message={t("auth.sessionEnded")} />
      )}
      <FormAlert message={formError} />
      <FieldGroup>
        <Controller
          control={form.control}
          name="identifier"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="identifier">{t("auth.identifier")}</FieldLabel>
              <Input
                {...field}
                id="identifier"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                aria-invalid={fieldState.invalid}
              />
              <FormFieldError error={fieldState.error} />
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name="password"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="password">{t("auth.password")}</FieldLabel>
                <Link
                  href="/forgot-password"
                  className="text-sm text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                >
                  {t("auth.forgotPassword")}
                </Link>
              </div>
              <PasswordInput
                {...field}
                id="password"
                autoComplete="current-password"
                aria-invalid={fieldState.invalid}
              />
              <FormFieldError error={fieldState.error} />
            </Field>
          )}
        />
      </FieldGroup>
      <Button type="submit" size="lg" className="w-full" disabled={submitting}>
        {submitting && <Spinner aria-hidden="true" />}
        {submitting ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      <DemoAccounts onSelect={signInAsDemo} pending={demoPending} disabled={submitting} />
    </form>
  );
}
