"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CircleCheck, LinkIcon } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { FormAlert } from "@/components/forms/form-alert";
import { NewPasswordFields } from "@/components/forms/new-password-fields";
import { StatusNotice } from "@/components/forms/status-notice";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { api } from "@/lib/api/client";
import { applyApiError } from "@/lib/forms";
import { type ResetPasswordValues, resetPasswordSchema } from "@/lib/validation/auth";

export function ResetPasswordForm() {
  const t = useT();
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: "", confirmPassword: "" },
    mode: "onTouched",
  });

  if (token.length < 20) {
    return (
      <StatusNotice
        icon={LinkIcon}
        title={t("auth.invalidLinkTitle")}
        action={
          <Button asChild className="w-full">
            <Link href="/forgot-password">{t("auth.requestNewLink")}</Link>
          </Button>
        }
      >
        {t("auth.invalidLinkBody")}
      </StatusNotice>
    );
  }

  if (done) {
    return (
      <StatusNotice
        icon={CircleCheck}
        title={t("auth.passwordUpdated")}
        action={
          <Button asChild className="w-full">
            <Link href="/login">{t("auth.signIn")}</Link>
          </Button>
        }
      >
        {t("auth.passwordUpdatedBody")}
      </StatusNotice>
    );
  }

  async function onSubmit(values: ResetPasswordValues) {
    setFormError(null);
    try {
      await api.post(
        "/auth/reset-password",
        { token, newPassword: values.newPassword },
        { skipAuthRetry: true },
      );
      setDone(true);
    } catch (error) {
      setFormError(applyApiError(error, form.setError, ["newPassword"]));
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {t("auth.chooseNewPassword")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("auth.chooseNewPasswordSubtitle")}</p>
      </div>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
        <FormAlert message={formError} />
        {formError && (
          <p className="text-sm">
            <Link
              href="/forgot-password"
              className="text-primary underline-offset-4 hover:underline"
            >
              {t("auth.requestNewLink")}
            </Link>
          </p>
        )}
        <FieldGroup>
          <NewPasswordFields control={form.control} />
        </FieldGroup>
        <Button type="submit" size="lg" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner aria-hidden="true" />}
          {t("auth.updatePassword")}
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
