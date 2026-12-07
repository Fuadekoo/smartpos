"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { blankToNull, pickDirty, useUserOptions } from "@/components/admin/admin-options";
import { SelectField, TextField } from "@/components/forms/fields";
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
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { adminErrorMessage, type Branch, type BranchInput, branchesApi } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import { applyApiError } from "@/lib/forms";

const NO_MANAGER = "none";
const optionalText = (max: number) => z.string().trim().max(max, `At most ${max} characters`);

const branchSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "Enter a short code")
    .max(20, "At most 20 characters")
    .regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, dashes or underscores"),
  name: z.string().trim().min(1, "Enter the branch name").max(150),
  address: optionalText(255),
  city: optionalText(100),
  region: optionalText(100),
  phone: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number"),
  ]),
  email: z.union([z.literal(""), z.email("Enter a valid email address").max(255)]),
  tinNumber: optionalText(50),
  managerId: z.string(),
});
type BranchValues = z.infer<typeof branchSchema>;
const FIELDS = Object.keys(branchSchema.shape) as Array<keyof BranchValues>;

const EMPTY: BranchValues = {
  code: "",
  name: "",
  address: "",
  city: "",
  region: "",
  phone: "",
  email: "",
  tinNumber: "",
  managerId: NO_MANAGER,
};

function toValues(b: Branch): BranchValues {
  return {
    code: b.code,
    name: b.name,
    address: b.address ?? "",
    city: b.city ?? "",
    region: b.region ?? "",
    phone: b.phone ?? "",
    email: b.email ?? "",
    tinNumber: b.tinNumber ?? "",
    managerId: b.manager?.id ?? NO_MANAGER,
  };
}

function toInput(v: Partial<BranchValues>): BranchInput {
  const out: BranchInput = {};
  if (v.code !== undefined) out.code = v.code.trim().toUpperCase();
  if (v.name !== undefined) out.name = v.name.trim();
  if (v.address !== undefined) out.address = blankToNull(v.address);
  if (v.city !== undefined) out.city = blankToNull(v.city);
  if (v.region !== undefined) out.region = blankToNull(v.region);
  if (v.phone !== undefined) out.phone = blankToNull(v.phone);
  if (v.email !== undefined) out.email = blankToNull(v.email);
  if (v.tinNumber !== undefined) out.tinNumber = blankToNull(v.tinNumber);
  if (v.managerId !== undefined) out.managerId = v.managerId === NO_MANAGER ? null : v.managerId;
  return out;
}

/** Add or edit a branch. Pass `branch` to edit; `open` controls visibility. */
export function BranchDialog({
  open,
  branch,
  onOpenChange,
}: {
  open: boolean;
  branch: Branch | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { users, canView: canPickManager } = useUserOptions(open);

  const form = useForm<BranchValues>({
    resolver: zodResolver(branchSchema),
    values: branch ? toValues(branch) : EMPTY,
  });
  // formState is a lazy proxy: read during render so react-hook-form tracks these for the save handler.
  const { isDirty, dirtyFields } = form.formState;

  const save = useMutation({
    mutationFn: (values: BranchValues) =>
      branch
        ? branchesApi.update(branch.id, toInput(pickDirty(values, dirtyFields)))
        : branchesApi.create(toInput(values)),
    meta: { silent: true },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast.success(branch ? `${saved.name} saved` : `${saved.name} added`);
      close();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        form.setError("code", { type: "server", message: e.message });
        return;
      }
      const message = applyApiError(e, form.setError, FIELDS);
      setFormError(message === null ? null : adminErrorMessage(e));
    },
  });

  function close() {
    setFormError(null);
    form.reset(branch ? toValues(branch) : EMPTY);
    onOpenChange(false);
  }

  const managerOptions = [
    { value: NO_MANAGER, label: "No manager" },
    ...users.filter((u) => u.isActive).map((u) => ({ value: u.id, label: u.fullName })),
  ];
  if (branch?.manager && !managerOptions.some((o) => o.value === branch.manager?.id)) {
    managerOptions.push({ value: branch.manager.id, label: branch.manager.fullName });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && close()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{branch ? "Edit branch" : "Add branch"}</DialogTitle>
          <DialogDescription>
            {branch ? branch.name : "A new store location with its own stock and tills."}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            if (branch && !isDirty) {
              toast.info("No changes to save");
              return;
            }
            save.mutate(v);
          })}
        >
          <FormAlert message={formError} />
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="code"
              label="Code"
              placeholder="e.g. BOLE"
              className="[&_input]:uppercase"
              maxLength={20}
              description="Short and unique; used on documents."
            />
            <TextField control={form.control} name="name" label="Name" maxLength={150} />
            <TextField
              control={form.control}
              name="address"
              label="Address"
              className="sm:col-span-2"
              maxLength={255}
            />
            <TextField control={form.control} name="city" label="City" maxLength={100} />
            <TextField control={form.control} name="region" label="Region" maxLength={100} />
            <TextField
              control={form.control}
              name="phone"
              label="Phone"
              type="tel"
              inputMode="tel"
              maxLength={20}
            />
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              maxLength={255}
            />
            <TextField control={form.control} name="tinNumber" label="TIN number" maxLength={50} />
            {canPickManager && (
              <SelectField
                control={form.control}
                name="managerId"
                label="Manager"
                options={managerOptions}
                description="Gets access to this branch automatically."
              />
            )}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {branch ? "Save" : "Add branch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
