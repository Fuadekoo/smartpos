"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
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
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { type Customer, type CustomerInput, customersApi } from "@/lib/api/customers";
import { CURRENCY } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import { usePermission } from "@/stores/auth-store";

const money = z
  .string()
  .trim()
  .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, "Enter an amount like 5000 or 5000.50");
const text = (max: number) => z.string().trim().max(max, `At most ${max} characters`);

const schema = z.object({
  code: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9_-]*$/, "Letters, numbers, dashes or underscores only"),
  type: z.enum(["INDIVIDUAL", "BUSINESS"]),
  name: z.string().trim().min(1, "Enter the customer's name").max(200),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[0-9 ()-]{7,20})?$/, "Enter a valid phone number"),
  email: z.union([z.literal(""), z.email("Enter a valid email address").max(255)]),
  address: text(255),
  city: text(100),
  tinNumber: text(50),
  loyaltyCardNo: text(50),
  creditLimit: money,
  openingBalance: money,
  notes: text(2000),
});
type Values = z.infer<typeof schema>;
type FieldName = keyof Values;

const EMPTY: Values = {
  code: "",
  type: "INDIVIDUAL",
  name: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  tinNumber: "",
  loyaltyCardNo: "",
  creditLimit: "",
  openingBalance: "",
  notes: "",
};
const FIELDS = Object.keys(EMPTY) as FieldName[];
/** Profile fields that the API stores as null when cleared. */
const NULLABLE: FieldName[] = [
  "phone",
  "email",
  "address",
  "city",
  "tinNumber",
  "loyaltyCardNo",
  "notes",
];

function toValues(c: Customer): Values {
  return {
    code: c.code,
    type: c.type,
    name: c.name,
    phone: c.phone ?? "",
    email: c.email ?? "",
    address: c.address ?? "",
    city: c.city ?? "",
    tinNumber: c.tinNumber ?? "",
    loyaltyCardNo: c.loyaltyCardNo ?? "",
    creditLimit: c.creditLimit,
    openingBalance: "",
    notes: c.notes ?? "",
  };
}

/** Register a customer or edit their profile. Credit fields need customers:credit. */
export function CustomerFormDialog({
  customer,
  open,
  onOpenChange,
  branchId,
}: {
  /** Omit to register a new customer. */
  customer?: Customer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Registering branch for new customers (the API defaults to the user's branch). */
  branchId?: string | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const canCredit = usePermission("customers:credit");
  const [formError, setFormError] = useState<string | null>(null);
  const editing = Boolean(customer);

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: customer ? toValues(customer) : EMPTY,
    resetOptions: { keepDirtyValues: true },
  });
  // formState is a lazy proxy: read during render so react-hook-form tracks these for the save handler.
  const { isDirty, dirtyFields } = form.formState;

  function toBody(values: Values): CustomerInput {
    const body: Record<string, unknown> = {};
    const dirty = dirtyFields;
    for (const key of ["type", "name", ...NULLABLE] as FieldName[]) {
      if (editing && !dirty[key]) continue;
      const value = values[key].trim();
      if (NULLABLE.includes(key)) body[key] = value === "" ? (editing ? null : undefined) : value;
      else body[key] = value;
    }
    if (!editing) {
      if (values.code.trim()) body.code = values.code.trim().toUpperCase();
      if (branchId) body.branchId = branchId;
    }
    if (canCredit) {
      if (!editing || dirty.creditLimit) body.creditLimit = values.creditLimit.trim() || "0";
      if (!editing && values.openingBalance.trim())
        body.openingBalance = values.openingBalance.trim();
    }
    for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
    return body as CustomerInput;
  }

  const save = useMutation({
    mutationFn: (values: Values) =>
      customer
        ? customersApi.update(customer.id, toBody(values))
        : customersApi.create(toBody(values)),
    meta: { silent: true },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
      void queryClient.invalidateQueries({ queryKey: ["customer", saved.id] });
      void queryClient.invalidateQueries({ queryKey: ["pos", "customers"] });
      toast.success(editing ? "Customer saved" : `${saved.name} registered`, {
        description: editing ? undefined : `Customer code ${saved.code}`,
      });
      close();
      if (!editing) router.push(`/customers/view/?id=${saved.id}`);
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, FIELDS)),
  });

  function close() {
    setFormError(null);
    form.reset(customer ? toValues(customer) : EMPTY);
    onOpenChange(false);
  }

  const submit = form.handleSubmit((values) => {
    setFormError(null);
    if (editing && !isDirty) {
      toast.info("No changes to save");
      return;
    }
    save.mutate(values);
  });

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : !save.isPending && close())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit customer" : "New customer"}</DialogTitle>
          <DialogDescription>
            {customer
              ? `${customer.name} · ${customer.code}`
              : "Register a customer for credit sales, loyalty points and receipts with their details."}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="space-y-5">
          <FormAlert message={formError} />
          <fieldset disabled={save.isPending} className="space-y-5">
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="name"
                label="Name"
                maxLength={200}
                autoFocus={!editing}
                className="sm:col-span-2"
              />
              <SelectField
                control={form.control}
                name="type"
                label="Type"
                options={[
                  { value: "INDIVIDUAL", label: "Individual" },
                  { value: "BUSINESS", label: "Business" },
                ]}
              />
              <TextField
                control={form.control}
                name="code"
                label="Customer code"
                placeholder={editing ? undefined : "Generated if left empty"}
                className="[&_input]:uppercase"
                maxLength={30}
                disabled={editing}
                description={editing ? "Codes can't be changed." : undefined}
              />
              <TextField
                control={form.control}
                name="phone"
                label="Phone (optional)"
                type="tel"
                inputMode="tel"
                maxLength={20}
                placeholder="+251 91 234 5678"
              />
              <TextField
                control={form.control}
                name="email"
                label="Email (optional)"
                type="email"
                maxLength={255}
              />
              <TextField
                control={form.control}
                name="address"
                label="Address (optional)"
                maxLength={255}
              />
              <TextField
                control={form.control}
                name="city"
                label="City (optional)"
                maxLength={100}
              />
              <TextField
                control={form.control}
                name="tinNumber"
                label="TIN (optional)"
                maxLength={50}
                description="Printed on invoices for business customers."
              />
              <TextField
                control={form.control}
                name="loyaltyCardNo"
                label="Loyalty card number (optional)"
                maxLength={50}
              />
              <TextField
                control={form.control}
                name="notes"
                label="Notes (optional)"
                multiline
                maxLength={2000}
                className="sm:col-span-2"
              />
            </FieldGroup>

            {canCredit && (
              <>
                <FieldSeparator>Credit</FieldSeparator>
                <FieldGroup className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    control={form.control}
                    name="creditLimit"
                    label="Credit limit"
                    prefix={CURRENCY.symbol}
                    inputMode="decimal"
                    placeholder="0.00"
                    description="Most this customer may owe. 0 means cash only."
                  />
                  {!editing && (
                    <TextField
                      control={form.control}
                      name="openingBalance"
                      label="Opening balance (optional)"
                      prefix={CURRENCY.symbol}
                      inputMode="decimal"
                      placeholder="0.00"
                      description="Debt the customer already owes from before."
                    />
                  )}
                </FieldGroup>
              </>
            )}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {editing ? "Save changes" : "Register customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
