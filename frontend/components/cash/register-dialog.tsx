"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormAlert } from "@/components/forms/form-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cashApi } from "@/lib/api/cash";
import type { CashRegister } from "@/lib/api/pos";
import { applyApiError } from "@/lib/forms";

const schema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "Enter a short code")
    .max(20)
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, dashes or underscores only"),
  name: z.string().trim().min(1, "Enter a name").max(100),
  description: z.string().trim().max(255).optional(),
});
type Values = z.infer<typeof schema>;

/** Create a register (till) for a branch, or rename an existing one. */
export function RegisterDialog({
  open,
  onOpenChange,
  branchId,
  register,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
  register?: CashRegister | null;
}) {
  const queryClient = useQueryClient();
  const editing = Boolean(register);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: { code: register?.code ?? "", name: register?.name ?? "", description: "" },
  });

  const save = useMutation({
    mutationFn: (v: Values) =>
      register
        ? cashApi.updateRegister(register.id, { name: v.name, description: v.description || null })
        : cashApi.createRegister({
            branchId,
            code: v.code.toUpperCase(),
            name: v.name,
            description: v.description || null,
          }),
    meta: { silent: true },
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      toast.success(editing ? `Register ${r.name} updated` : `Register ${r.name} added`);
      onOpenChange(false);
      form.reset();
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, ["code", "name", "description"])),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit register" : "Add register"}</DialogTitle>
          <DialogDescription>A register is a till with its own cash drawer.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            save.mutate(v);
          })}
        >
          <FormAlert message={formError} />
          <FieldGroup>
            <Controller
              control={form.control}
              name="code"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="register-code">Code</FieldLabel>
                  <Input
                    {...field}
                    id="register-code"
                    disabled={editing}
                    placeholder="TILL-1"
                    className="uppercase"
                    aria-invalid={fieldState.invalid}
                  />
                  {editing && <FieldDescription>Codes can&apos;t be changed.</FieldDescription>}
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="name"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="register-name">Name</FieldLabel>
                  <Input
                    {...field}
                    id="register-name"
                    placeholder="Front till"
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="description"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="register-description">Description (optional)</FieldLabel>
                  <Input {...field} id="register-description" placeholder="Near the entrance" />
                </Field>
              )}
            />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {editing ? "Save" : "Add register"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
