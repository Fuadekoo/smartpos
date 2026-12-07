"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { groupPermissionKeys, PermissionMatrix } from "@/components/admin/permission-matrix";
import { QueryError } from "@/components/data/query-state";
import { TextField } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  ADMIN_ROLE,
  adminErrorMessage,
  type Role,
  type RoleInput,
  rolesApi,
} from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { reloadProfile } from "@/lib/auth/session";
import { applyApiError } from "@/lib/forms";
import { useAuthStore } from "@/stores/auth-store";

const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "At least 2 characters")
    .max(50)
    .regex(
      /^[A-Za-z][A-Za-z0-9_ -]*$/,
      "Start with a letter; use letters, numbers and underscores",
    ),
  displayName: z.string().trim().min(1, "Enter a display name").max(100),
  description: z.string().trim().max(255, "At most 255 characters"),
});
type RoleValues = z.infer<typeof roleSchema>;
const FIELDS = Object.keys(roleSchema.shape) as Array<keyof RoleValues>;

/** "Shift supervisor" → "SHIFT_SUPERVISOR" (the API's role-name format). */
const toRoleName = (text: string) =>
  text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((k) => b.has(k));

/** Role details plus its permission matrix. Without `role` it creates a new one. */
export function RoleForm({ role }: { role?: Role }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const myPermissions = useAuthStore((s) => s.permissions);
  const canManage = myPermissions.has("roles:manage");
  const canListPermissions = myPermissions.has("permissions:view");
  const isAdmin = me?.role.name === ADMIN_ROLE;
  const [formError, setFormError] = useState<string | null>(null);

  const isAdminRole = role?.name === ADMIN_ROLE;
  const isOwnRole = Boolean(role && me && role.id === me.role.id);
  const permissionsReadOnly = !canManage || isAdminRole || (isOwnRole && !isAdmin);

  const catalog = useQuery({
    queryKey: ["permissions", "grouped"],
    queryFn: rolesApi.permissions,
    enabled: canListPermissions,
    staleTime: 10 * 60_000,
  });
  const groups = useMemo(
    () =>
      catalog.data ??
      groupPermissionKeys([...(role?.permissions ?? []), ...(isAdmin ? [] : myPermissions)]),
    [catalog.data, isAdmin, myPermissions, role?.permissions],
  );

  const initialPermissions = useMemo(() => new Set(role?.permissions ?? []), [role?.permissions]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialPermissions));
  // Non-admins can only grant or remove permissions they hold themselves.
  const locked = useMemo(() => {
    if (isAdmin) return new Set<string>();
    const all = groups.flatMap((g) => g.permissions.map((p) => p.key));
    return new Set(all.filter((k) => !myPermissions.has(k)));
  }, [groups, isAdmin, myPermissions]);

  const initial: RoleValues = {
    name: role?.name ?? "",
    displayName: role?.displayName ?? "",
    description: role?.description ?? "",
  };
  const form = useForm<RoleValues>({ resolver: zodResolver(roleSchema), defaultValues: initial });
  const displayName = useWatch({ control: form.control, name: "displayName" });

  // New roles: derive the code name from the display name until it's edited by hand.
  useEffect(() => {
    if (!role && !form.getFieldState("name").isDirty) {
      form.setValue("name", toRoleName(displayName ?? ""));
    }
  }, [displayName, form, role]);

  const permissionsChanged = !permissionsReadOnly && !sameSet(selected, initialPermissions);

  const save = useMutation({
    mutationFn: async (values: RoleValues) => {
      const details: RoleInput = {};
      if (!role || values.name !== initial.name) details.name = toRoleName(values.name);
      if (!role || values.displayName.trim() !== initial.displayName)
        details.displayName = values.displayName.trim();
      if (!role || values.description.trim() !== initial.description)
        details.description = values.description.trim() || (role ? null : undefined);
      if (!role) {
        return rolesApi.create({ ...details, permissions: [...selected] });
      }
      let saved = role;
      if (Object.keys(details).length) saved = await rolesApi.update(role.id, details);
      if (permissionsChanged) saved = await rolesApi.setPermissions(role.id, [...selected]);
      return saved;
    },
    meta: { silent: true },
    onSuccess: (saved) => {
      queryClient.setQueryData(["role", saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ["roles"] });
      void queryClient.invalidateQueries({ queryKey: ["users"] });
      if (me && saved.id === me.role.id) void reloadProfile().catch(() => undefined);
      toast.success(role ? `${saved.displayName} saved` : `${saved.displayName} created`);
      if (role) {
        form.reset({
          name: saved.name,
          displayName: saved.displayName,
          description: saved.description ?? "",
        });
        setSelected(new Set(saved.permissions));
      } else {
        router.replace(`/roles/edit/?id=${saved.id}`);
      }
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        form.setError("name", { type: "server", message: e.message });
        return;
      }
      const message = applyApiError(e, form.setError, FIELDS);
      setFormError(message === null ? null : adminErrorMessage(e));
      // Details may have saved before the permission update failed.
      if (role) void queryClient.invalidateQueries({ queryKey: ["role", role.id] });
    },
  });

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    if (role && !form.formState.isDirty && !permissionsChanged) {
      toast.info("No changes to save");
      return;
    }
    save.mutate(values);
  });

  const readOnlyNote = isAdminRole
    ? "Administrators always have every permission, including ones added in future updates. This can't be changed."
    : isOwnRole && !isAdmin && canManage
      ? "You can't change the permissions of your own role. Ask an administrator."
      : null;

  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <FormAlert message={formError} />
      <fieldset disabled={!canManage || save.isPending} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
            <CardDescription>
              {role?.isSystem
                ? "A built-in role. Its code name is fixed, but you can change how it's shown."
                : "How the role appears when assigning it to users."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="displayName"
                label="Display name"
                maxLength={100}
                autoFocus={!role}
              />
              <TextField
                control={form.control}
                name="name"
                label="Code name"
                className="font-mono uppercase"
                maxLength={50}
                disabled={role?.isSystem}
                description="Letters, numbers and underscores, e.g. SHIFT_SUPERVISOR."
              />
              <TextField
                control={form.control}
                name="description"
                label="Description"
                className="sm:col-span-2"
                multiline
                maxLength={255}
                placeholder="Optional: who this role is for"
              />
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <Card>
        <CardHeader>
          <CardTitle>Permissions</CardTitle>
          <CardDescription>
            Tick what people with this role may do. Changes apply at their next request.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {readOnlyNote && (
            <Alert>
              <Info />
              <AlertDescription>{readOnlyNote}</AlertDescription>
            </Alert>
          )}
          {!canListPermissions && canManage && (
            <Alert>
              <Info />
              <AlertDescription>
                You can&apos;t view the full permission list, so only permissions you hold or this
                role already has are shown.
              </AlertDescription>
            </Alert>
          )}
          {catalog.isError ? (
            <QueryError error={catalog.error} onRetry={() => void catalog.refetch()} />
          ) : canListPermissions && catalog.isPending ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-48" />
              ))}
            </div>
          ) : (
            <PermissionMatrix
              groups={groups}
              value={
                isAdminRole
                  ? new Set(groups.flatMap((g) => g.permissions.map((p) => p.key)))
                  : selected
              }
              onChange={setSelected}
              readOnly={permissionsReadOnly || save.isPending}
              locked={locked}
              lockedHint="Greyed-out permissions are ones you don't hold, so you can't grant or remove them."
            />
          )}
        </CardContent>
      </Card>

      {canManage && (
        <div className="sticky bottom-0 z-10 -mx-1 flex justify-end gap-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
          {role && (form.formState.isDirty || permissionsChanged) && (
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                form.reset(initial);
                setSelected(new Set(initialPermissions));
                setFormError(null);
              }}
            >
              Discard changes
            </Button>
          )}
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? <Spinner aria-hidden="true" /> : <Save />}
            {role ? "Save role" : "Create role"}
          </Button>
        </div>
      )}
    </form>
  );
}
