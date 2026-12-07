"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { NewPasswordFields } from "@/components/forms/new-password-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { type AdminUser, adminErrorMessage, usersApi } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { resetPasswordSchema, type ResetPasswordValues } from "@/lib/validation/auth";

const EMPTY: ResetPasswordValues = { newPassword: "", confirmPassword: "" };

/** Sets a temporary password for another user; they must change it at next sign-in. */
export function ResetPasswordDialog({
  user,
  onOpenChange,
}: {
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: EMPTY,
  });

  const reset = useMutation({
    mutationFn: (values: ResetPasswordValues) =>
      usersApi.resetPassword(user!.id, values.newPassword),
    meta: { silent: true },
    onSuccess: () => {
      toast.success(`Temporary password set for ${user?.fullName}`, {
        description: "Share it securely. They'll choose a new one at next sign-in.",
      });
      close();
    },
    onError: (e) => {
      const message = e instanceof ApiError ? e.fieldErrors.newPassword : undefined;
      if (message) form.setError("newPassword", { type: "server", message });
      else setFormError(adminErrorMessage(e));
    },
  });

  function close() {
    setFormError(null);
    form.reset(EMPTY);
    onOpenChange(false);
  }

  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && !reset.isPending && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset password</DialogTitle>
          <DialogDescription>
            Set a temporary password for {user?.fullName}. They&apos;re signed out everywhere and
            must choose a new password when they next sign in.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            reset.mutate(v);
          })}
        >
          <FormAlert message={formError} />
          <FieldGroup>
            <NewPasswordFields control={form.control} />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={reset.isPending}>
              {reset.isPending && <Spinner aria-hidden="true" />}
              Set password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
