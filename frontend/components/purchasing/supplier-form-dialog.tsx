"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { TextField } from "@/components/forms/fields";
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
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { type Supplier, type SupplierInput, suppliersApi } from "@/lib/api/purchasing";
import { CURRENCY } from "@/lib/format";
import { applyApiError } from "@/lib/forms";

const text = (max: number) => z.string().trim().max(max, `At most ${max} characters`);
const phone = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number (7–20 digits)"),
]);

const schema = z.object({
  code: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .max(30)
      .regex(/^[A-Za-z0-9._-]+$/, "Letters, digits, dots, dashes and underscores only"),
  ]),
  name: z.string().trim().min(1, "Enter the supplier name").max(200),
  contactPerson: text(150),
  phone,
  alternatePhone: phone,
  email: z.union([z.literal(""), z.email("Enter a valid email address").max(255)]),
  address: text(255),
  city: text(100),
  region: text(100),
  country: text(100),
  tinNumber: text(50),
  vatRegistrationNo: text(50),
  paymentTermsDays: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Enter a whole number of days")
    .refine((v) => Number(v) <= 365, "At most 365 days"),
  notes: text(2000),
  openingBalance: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 1500 or 1500.50"),
  ]),
});
type Values = z.infer<typeof schema>;
const FIELDS = Object.keys(schema.shape) as Array<keyof Values>;

function toValues(s?: Supplier | null): Values {
  return {
    code: s?.code ?? "",
    name: s?.name ?? "",
    contactPerson: s?.contactPerson ?? "",
    phone: s?.phone ?? "",
    alternatePhone: s?.alternatePhone ?? "",
    email: s?.email ?? "",
    address: s?.address ?? "",
    city: s?.city ?? "",
    region: s?.region ?? "",
    country: s?.country ?? "",
    tinNumber: s?.tinNumber ?? "",
    vatRegistrationNo: s?.vatRegistrationNo ?? "",
    paymentTermsDays: String(s?.paymentTermsDays ?? 0),
    notes: s?.notes ?? "",
    openingBalance: "",
  };
}

const orNull = (v: string) => (v.trim() ? v.trim() : null);

function toInput(v: Values): SupplierInput {
  return {
    name: v.name.trim(),
    contactPerson: orNull(v.contactPerson),
    phone: orNull(v.phone),
    alternatePhone: orNull(v.alternatePhone),
    email: orNull(v.email),
    address: orNull(v.address),
    city: orNull(v.city),
    region: orNull(v.region),
    country: orNull(v.country),
    tinNumber: orNull(v.tinNumber),
    vatRegistrationNo: orNull(v.vatRegistrationNo),
    paymentTermsDays: Number(v.paymentTermsDays),
    notes: orNull(v.notes),
  };
}

/** Register a supplier, or edit one's details. */
export function SupplierFormDialog({
  open,
  onOpenChange,
  supplier,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  supplier?: Supplier | null;
  onSaved?: (supplier: Supplier) => void;
}) {
  const queryClient = useQueryClient();
  const editing = Boolean(supplier);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), values: toValues(supplier) });

  const save = useMutation({
    mutationFn: (v: Values) =>
      supplier
        ? suppliersApi.update(supplier.id, toInput(v))
        : suppliersApi.create({
            ...toInput(v),
            ...(v.code.trim() ? { code: v.code.trim().toUpperCase() } : {}),
            ...(v.openingBalance ? { openingBalance: v.openingBalance } : {}),
          }),
    meta: { silent: true },
    onSuccess: (saved) => {
      queryClient.setQueryData(["supplier", saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      toast.success(editing ? `${saved.name} updated` : `${saved.name} added`, {
        description: editing ? undefined : `Supplier code ${saved.code}`,
      });
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, FIELDS)),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (save.isPending) return;
        if (!o) {
          setFormError(null);
          form.reset(toValues(supplier));
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${supplier?.name}` : "Add supplier"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Contact details, tax numbers and payment terms."
              : "Someone you buy stock from. Only the name is required."}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            save.mutate(v);
          })}
        >
          <fieldset disabled={save.isPending} className="space-y-5">
            <FormAlert message={formError} />
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="name"
                label="Name"
                maxLength={200}
                autoFocus={!editing}
                className={editing ? "sm:col-span-2" : undefined}
              />
              {!editing && (
                <TextField
                  control={form.control}
                  name="code"
                  label="Code"
                  placeholder="Generated if left empty"
                  className="[&_input]:uppercase"
                  maxLength={30}
                />
              )}
              <TextField
                control={form.control}
                name="contactPerson"
                label="Contact person"
                maxLength={150}
              />
              <TextField
                control={form.control}
                name="email"
                label="Email"
                type="email"
                autoComplete="off"
                maxLength={255}
              />
              <TextField
                control={form.control}
                name="phone"
                label="Phone"
                type="tel"
                placeholder="+251 911 000000"
                maxLength={20}
              />
              <TextField
                control={form.control}
                name="alternatePhone"
                label="Alternate phone"
                type="tel"
                maxLength={20}
              />
            </FieldGroup>
            <FieldSeparator />
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="address"
                label="Address"
                maxLength={255}
                className="sm:col-span-2"
              />
              <TextField control={form.control} name="city" label="City" maxLength={100} />
              <TextField control={form.control} name="region" label="Region" maxLength={100} />
              <TextField control={form.control} name="country" label="Country" maxLength={100} />
            </FieldGroup>
            <FieldSeparator />
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="tinNumber" label="TIN" maxLength={50} />
              <TextField
                control={form.control}
                name="vatRegistrationNo"
                label="VAT registration no."
                maxLength={50}
              />
              <TextField
                control={form.control}
                name="paymentTermsDays"
                label="Payment terms"
                inputMode="numeric"
                suffix="days"
                description="0 = pay on delivery."
              />
              {!editing && (
                <TextField
                  control={form.control}
                  name="openingBalance"
                  label="Opening balance (optional)"
                  inputMode="decimal"
                  prefix={CURRENCY.symbol}
                  placeholder="0.00"
                  description="What you already owe this supplier."
                />
              )}
              <TextField
                control={form.control}
                name="notes"
                label="Notes"
                multiline
                maxLength={2000}
                className="sm:col-span-2"
              />
            </FieldGroup>
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {editing ? "Save changes" : "Add supplier"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
