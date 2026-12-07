"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { blankToNull, useRoleOptions } from "@/components/admin/admin-options";
import { SelectField, SwitchField, TextField } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { NewPasswordFields } from "@/components/forms/new-password-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { useActiveBranch } from "@/hooks/use-active-branch";
import {
  ADMIN_ROLE,
  type AdminUser,
  adminErrorMessage,
  type Role,
  type UpdateUserInput,
  usersApi,
} from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import type { BranchRef } from "@/lib/api/types";
import { reloadProfile } from "@/lib/auth/session";
import { applyApiError } from "@/lib/forms";
import { passwordSchema } from "@/lib/validation/auth";
import { useAuthStore } from "@/stores/auth-store";

const baseSchema = z.object({
  firstName: z.string().trim().min(1, "Enter the first name").max(100),
  lastName: z.string().trim().min(1, "Enter the last name").max(100),
  email: z.email("Enter a valid email address").max(255),
  username: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .min(3, "At least 3 characters")
      .max(50)
      .regex(/^[a-zA-Z0-9._-]+$/, "Letters, numbers, dots, dashes and underscores only"),
  ]),
  phone: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number"),
  ]),
  roleId: z.string().min(1, "Choose a role"),
  hasAllBranchAccess: z.boolean(),
  branchIds: z.array(z.string()),
  defaultBranchId: z.string(),
  newPassword: z.string(),
  confirmPassword: z.string(),
  mustChangePassword: z.boolean(),
});
type UserValues = z.infer<typeof baseSchema>;

const branchRules = (v: UserValues) => v.hasAllBranchAccess || v.branchIds.length > 0;
const editSchema = baseSchema.refine(branchRules, {
  path: ["branchIds"],
  message: "Choose at least one branch, or give access to all branches",
});
const createSchema = baseSchema
  .extend({ newPassword: passwordSchema })
  .refine(branchRules, {
    path: ["branchIds"],
    message: "Choose at least one branch, or give access to all branches",
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match",
  });

const FIELDS = Object.keys(baseSchema.shape) as Array<keyof UserValues>;
const NO_DEFAULT = "none";

const EMPTY: UserValues = {
  firstName: "",
  lastName: "",
  email: "",
  username: "",
  phone: "",
  roleId: "",
  hasAllBranchAccess: false,
  branchIds: [],
  defaultBranchId: NO_DEFAULT,
  newPassword: "",
  confirmPassword: "",
  mustChangePassword: true,
};

function toValues(u: AdminUser): UserValues {
  return {
    ...EMPTY,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email,
    username: u.username ?? "",
    phone: u.phone ?? "",
    roleId: u.role.id,
    hasAllBranchAccess: u.hasAllBranchAccess,
    branchIds: u.branches.map((b) => b.id),
    defaultBranchId: u.defaultBranchId ?? NO_DEFAULT,
  };
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(Array.isArray(a) ? [...a].sort() : a) ===
  JSON.stringify(Array.isArray(b) ? [...b].sort() : b);

/** Only the fields that differ from the user's current values. */
function changes(values: UserValues, initial: UserValues): UpdateUserInput {
  const out: UpdateUserInput = {};
  const changed = (k: keyof UserValues) => !same(values[k], initial[k]);
  if (changed("firstName")) out.firstName = values.firstName.trim();
  if (changed("lastName")) out.lastName = values.lastName.trim();
  if (changed("email")) out.email = values.email.trim();
  if (changed("username")) out.username = blankToNull(values.username);
  if (changed("phone")) out.phone = blankToNull(values.phone);
  if (changed("roleId")) out.roleId = values.roleId;
  if (changed("hasAllBranchAccess")) out.hasAllBranchAccess = values.hasAllBranchAccess;
  if (changed("branchIds")) out.branchIds = values.branchIds;
  if (changed("defaultBranchId"))
    out.defaultBranchId = values.defaultBranchId === NO_DEFAULT ? null : values.defaultBranchId;
  return out;
}

/** Why the signed-in user can't give this role, or null if they can. */
function roleBlocker(role: Role, isAdmin: boolean, permissions: ReadonlySet<string>) {
  if (isAdmin) return null;
  if (role.name === ADMIN_ROLE) return "only administrators";
  if (role.permissions.some((p) => !permissions.has(p))) return "beyond your permissions";
  return null;
}

/** Create a user (`user` null) or edit one, in a side sheet. */
export function UserFormSheet({
  open,
  user,
  onOpenChange,
}: {
  open: boolean;
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const isAdmin = me?.role.name === ADMIN_ROLE;
  const isSelf = Boolean(user && me && user.id === me.id);
  const { roles, loading: rolesLoading, canView: canViewRoles } = useRoleOptions();
  const { branches: myBranches } = useActiveBranch();
  const [formError, setFormError] = useState<string | null>(null);

  const initial = useMemo(() => (user ? toValues(user) : EMPTY), [user]);
  const form = useForm<UserValues>({
    resolver: zodResolver(user ? editSchema : createSchema),
    values: initial,
  });
  const [hasAll, branchIds] = useWatch({
    control: form.control,
    name: ["hasAllBranchAccess", "branchIds"],
  });

  const canGrantAll = Boolean(me?.hasAllBranchAccess);
  const lockRole = isSelf;
  const lockBranches = isSelf && !isAdmin;

  // Branches the signed-in user can hand out, plus any the edited user already has.
  const assignable = useMemo(() => new Set(myBranches.map((b) => b.id)), [myBranches]);
  const branchOptions = useMemo<BranchRef[]>(() => {
    const list = [...myBranches];
    for (const b of user?.branches ?? []) if (!assignable.has(b.id)) list.push(b);
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [assignable, myBranches, user?.branches]);

  const defaultOptions = [
    { value: NO_DEFAULT, label: "No default" },
    ...branchOptions
      .filter((b) => hasAll || branchIds.includes(b.id))
      .map((b) => ({ value: b.id, label: b.name })),
  ];

  const roleOptions = roles.map((r) => {
    const blocker = r.id === user?.role.id ? null : roleBlocker(r, isAdmin, permissions);
    return {
      value: r.id,
      disabled: Boolean(blocker),
      label: blocker ? `${r.displayName} (${blocker})` : r.displayName,
    };
  });
  if (user && !roles.some((r) => r.id === user.role.id)) {
    roleOptions.push({ value: user.role.id, disabled: false, label: user.role.displayName });
  }

  const save = useMutation({
    mutationFn: async (values: UserValues) => {
      if (user) return usersApi.update(user.id, changes(values, initial));
      return usersApi.create({
        firstName: values.firstName.trim(),
        lastName: values.lastName.trim(),
        email: values.email.trim(),
        username: values.username.trim() || undefined,
        phone: values.phone.trim() || undefined,
        password: values.newPassword,
        roleId: values.roleId,
        hasAllBranchAccess: values.hasAllBranchAccess,
        branchIds: values.hasAllBranchAccess ? [] : values.branchIds,
        defaultBranchId: values.defaultBranchId === NO_DEFAULT ? undefined : values.defaultBranchId,
        mustChangePassword: values.mustChangePassword,
      });
    },
    meta: { silent: true },
    onSuccess: (saved, submitted) => {
      void queryClient.invalidateQueries({ queryKey: ["users"] });
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
      void queryClient.invalidateQueries({ queryKey: ["branches"] });
      if (isSelf) void reloadProfile().catch(() => undefined);
      toast.success(user ? `${saved.fullName} saved` : `${saved.fullName} added`, {
        description:
          !user && submitted.mustChangePassword
            ? "They'll be asked to choose a new password at first sign-in."
            : undefined,
      });
      close();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        setFormError(e.message);
        return;
      }
      const passwordError = e instanceof ApiError ? e.fieldErrors.password : undefined;
      if (passwordError) form.setError("newPassword", { type: "server", message: passwordError });
      const message = applyApiError(e, form.setError, FIELDS);
      setFormError(message === null || passwordError ? null : adminErrorMessage(e));
    },
  });

  function close() {
    setFormError(null);
    form.reset(initial);
    onOpenChange(false);
  }

  function toggleBranch(id: string, checked: boolean) {
    const next = checked ? [...branchIds, id] : branchIds.filter((b) => b !== id);
    form.setValue("branchIds", next, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    const current = form.getValues("defaultBranchId");
    if (!checked && current === id)
      form.setValue("defaultBranchId", NO_DEFAULT, { shouldDirty: true });
    if (checked && next.length === 1 && current === NO_DEFAULT)
      form.setValue("defaultBranchId", id, { shouldDirty: true });
  }

  const submit = form.handleSubmit((v) => {
    setFormError(null);
    if (user && Object.keys(changes(v, initial)).length === 0) {
      toast.info("No changes to save");
      return;
    }
    save.mutate(v);
  });

  return (
    <Sheet open={open} onOpenChange={(o) => !o && !save.isPending && close()}>
      <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{user ? "Edit user" : "Add user"}</SheetTitle>
          <SheetDescription>
            {user
              ? `${user.fullName} · ${user.email}`
              : "Create a sign-in for a staff member and choose what they can do."}
          </SheetDescription>
        </SheetHeader>
        <form noValidate onSubmit={submit} className="flex flex-1 flex-col">
          <div className="space-y-6 px-4">
            <FormAlert message={formError} />
            {!user && !canViewRoles && (
              <FormAlert message="You need permission to view roles before you can add users." />
            )}
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="firstName"
                label="First name"
                autoComplete="off"
                maxLength={100}
              />
              <TextField
                control={form.control}
                name="lastName"
                label="Last name"
                autoComplete="off"
                maxLength={100}
              />
              <TextField
                control={form.control}
                name="email"
                label="Email"
                type="email"
                autoComplete="off"
                className="sm:col-span-2"
                maxLength={255}
              />
              <TextField
                control={form.control}
                name="username"
                label="Username"
                autoComplete="off"
                placeholder="Optional"
                maxLength={50}
                description="Can be used instead of the email to sign in."
              />
              <TextField
                control={form.control}
                name="phone"
                label="Phone"
                type="tel"
                inputMode="tel"
                placeholder="Optional"
                maxLength={20}
              />
            </FieldGroup>

            <FieldSeparator />

            <FieldGroup>
              <SelectField
                control={form.control}
                name="roleId"
                label="Role"
                options={roleOptions}
                disabled={lockRole || !canViewRoles}
                placeholder={rolesLoading ? "Loading…" : "Choose a role"}
                description={
                  lockRole
                    ? "You can't change your own role."
                    : "The role decides which screens and actions are available."
                }
              />

              {canGrantAll && (
                <SwitchField
                  control={form.control}
                  name="hasAllBranchAccess"
                  label="Access to all branches"
                  description="Can work in every branch, including ones added later."
                  disabled={lockBranches}
                />
              )}

              {!hasAll && (
                <Controller
                  control={form.control}
                  name="branchIds"
                  render={({ fieldState }) => (
                    <FieldSet data-invalid={fieldState.invalid}>
                      <FieldLegend variant="label">Branches</FieldLegend>
                      <FieldDescription>
                        {lockBranches
                          ? "You can't change your own branch access."
                          : "Where this user can sell, receive stock and see data."}
                      </FieldDescription>
                      {branchOptions.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No branches available.</p>
                      ) : (
                        <div
                          data-slot="checkbox-group"
                          className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
                        >
                          {branchOptions.map((b) => {
                            const id = `user-branch-${b.id}`;
                            const locked = lockBranches || !assignable.has(b.id);
                            return (
                              <Field key={b.id} orientation="horizontal">
                                <Checkbox
                                  id={id}
                                  checked={branchIds.includes(b.id)}
                                  disabled={locked}
                                  onCheckedChange={(c) => toggleBranch(b.id, c === true)}
                                />
                                <FieldLabel htmlFor={id} className="font-normal">
                                  {b.name}
                                  <span className="font-mono text-xs text-muted-foreground">
                                    {b.code}
                                  </span>
                                </FieldLabel>
                              </Field>
                            );
                          })}
                        </div>
                      )}
                      <FieldError errors={[fieldState.error]} />
                    </FieldSet>
                  )}
                />
              )}

              <SelectField
                control={form.control}
                name="defaultBranchId"
                label="Default branch"
                options={defaultOptions}
                disabled={lockBranches}
                description="Selected automatically when they sign in."
              />
            </FieldGroup>

            {!user && (
              <>
                <FieldSeparator />
                <FieldGroup>
                  <FieldSet>
                    <FieldLegend variant="label">Initial password</FieldLegend>
                    <NewPasswordFields control={form.control} />
                  </FieldSet>
                  <SwitchField
                    control={form.control}
                    name="mustChangePassword"
                    label="Require a new password at first sign-in"
                    description="Recommended: only the user will know their password."
                  />
                </FieldGroup>
              </>
            )}

            {user && (
              <div className="flex flex-wrap gap-1.5">
                {isSelf && <Badge variant="secondary">This is you</Badge>}
                {user.mustChangePassword && (
                  <Badge variant="outline">Must change password at next sign-in</Badge>
                )}
              </div>
            )}
          </div>
          <SheetFooter className="mt-auto flex-row justify-end">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || (!user && !canViewRoles)}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {user ? "Save changes" : "Add user"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
