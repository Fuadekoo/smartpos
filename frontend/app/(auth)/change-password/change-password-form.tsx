"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormFieldError } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { NewPasswordFields } from "@/components/forms/new-password-fields";
import { PasswordInput } from "@/components/forms/password-input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { ApiError } from "@/lib/api/client";
import { changePassword, logout } from "@/lib/auth/session";
import { applyApiError } from "@/lib/forms";
import { homePathFor } from "@/lib/navigation";
import { type ChangePasswordValues, changePasswordSchema } from "@/lib/validation/auth";
import { useAuthStore } from "@/stores/auth-store";

export function ChangePasswordForm() {
  const t = useT();
  const router = useRouter();
  const mustChange = useAuthStore((s) => s.user?.mustChangePassword ?? false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
    mode: "onTouched",
  });

  async function onSubmit(values: ChangePasswordValues) {
    setFormError(null);
    try {
      await changePassword(values.currentPassword, values.newPassword);
      toast.success(t("auth.passwordChanged"));
      router.replace(homePathFor(useAuthStore.getState().permissions));
    } catch (error) {
      if (error instanceof ApiError && error.code === "INVALID_CURRENT_PASSWORD") {
        form.setError("currentPassword", { type: "server", message: error.message });
        form.setFocus("currentPassword");
        return;
      }
      setFormError(applyApiError(error, form.setError, ["currentPassword", "newPassword"]));
    }
  }

  async function signOut() {
    await logout();
    router.replace("/login");
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">
          {t("auth.changePassword")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("auth.changePasswordSubtitle")}</p>
      </div>
      {mustChange && (
        <Alert>
          <ShieldAlert />
          <AlertTitle>{t("auth.setOwnPassword")}</AlertTitle>
          <AlertDescription>{t("auth.temporaryPasswordNotice")}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-5">
        <FormAlert message={formError} />
        <FieldGroup>
          <Controller
            control={form.control}
            name="currentPassword"
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="currentPassword">
                  {mustChange ? t("auth.temporaryPassword") : t("auth.currentPassword")}
                </FieldLabel>
                <PasswordInput
                  {...field}
                  id="currentPassword"
                  autoComplete="current-password"
                  autoFocus
                  aria-invalid={fieldState.invalid}
                />
                <FormFieldError error={fieldState.error} />
              </Field>
            )}
          />
          <NewPasswordFields control={form.control} />
        </FieldGroup>
        <Button type="submit" size="lg" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner aria-hidden="true" />}
          {t("auth.changePassword")}
        </Button>
        {mustChange ? (
          <Button type="button" variant="ghost" className="w-full" onClick={() => void signOut()}>
            {t("auth.signOutInstead")}
          </Button>
        ) : (
          <Button type="button" variant="ghost" className="w-full" onClick={() => router.back()}>
            <ArrowLeft /> {t("common.back")}
          </Button>
        )}
      </form>
    </div>
  );
}
