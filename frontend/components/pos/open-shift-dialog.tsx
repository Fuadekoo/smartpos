"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/use-t";
import { posApi } from "@/lib/api/pos";
import { CURRENCY } from "@/lib/format";
import { applyApiError } from "@/lib/forms";
import type { MessageKey } from "@/lib/i18n";

const makeSchema = (t: (key: MessageKey) => string) =>
  z.object({
    cashRegisterId: z.string().min(1, t("pos.shift.chooseRegister")),
    openingBalance: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, t("pos.shift.amountInvalid")),
    note: z.string().max(500).optional(),
  });
type Values = z.infer<ReturnType<typeof makeSchema>>;

/** Opens a cash shift: pick a free register and count the float into the drawer. */
export function OpenShiftDialog({
  open,
  onOpenChange,
  branchId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchId: string;
}) {
  const t = useT();
  const schema = useMemo(() => makeSchema(t), [t]);
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const registers = useQuery({
    queryKey: ["cash-registers", branchId],
    queryFn: () => posApi.registers(branchId),
    enabled: open,
  });
  const available = registers.data?.items.filter((r) => !r.openShift) ?? [];

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { cashRegisterId: "", openingBalance: "", note: "" },
  });

  const openShift = useMutation({
    mutationFn: (v: Values) =>
      posApi.openShift({
        cashRegisterId: v.cashRegisterId,
        openingBalance: Number(v.openingBalance).toFixed(2),
        note: v.note?.trim() || null,
      }),
    meta: { silent: true },
    onSuccess: (shift) => {
      queryClient.setQueryData(["cash-shifts", "current"], shift);
      void queryClient.invalidateQueries({ queryKey: ["cash-registers"] });
      toast.success(
        t("pos.shift.opened", { number: shift.shiftNumber, register: shift.register.name }),
      );
      form.reset();
      onOpenChange(false);
    },
    onError: (error) =>
      setFormError(applyApiError(error, form.setError, ["cashRegisterId", "openingBalance"])),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("pos.shift.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("pos.shift.dialogHint")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={form.handleSubmit((v) => {
            setFormError(null);
            openShift.mutate(v);
          })}
          className="space-y-5"
        >
          <FormAlert message={formError} />
          <FieldGroup>
            <Controller
              control={form.control}
              name="cashRegisterId"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="register">{t("pos.shift.register")}</FieldLabel>
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={registers.isPending}
                  >
                    <SelectTrigger
                      id="register"
                      className="w-full"
                      aria-invalid={fieldState.invalid}
                    >
                      <SelectValue
                        placeholder={
                          registers.isPending
                            ? t("pos.shift.loadingRegisters")
                            : t("pos.shift.chooseRegister")
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {available.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name} <span className="text-muted-foreground">({r.code})</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {registers.data && available.length === 0 && (
                    <FieldDescription>
                      {registers.data.items.length === 0
                        ? t("pos.shift.noRegisters")
                        : t("pos.shift.allBusy")}
                    </FieldDescription>
                  )}
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="openingBalance"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="opening">
                    {t("pos.shift.openingCash", { symbol: CURRENCY.symbol })}
                  </FieldLabel>
                  <Input
                    {...field}
                    id="opening"
                    inputMode="decimal"
                    placeholder="0.00"
                    aria-invalid={fieldState.invalid}
                  />
                  <FieldDescription>{t("pos.shift.openingHint")}</FieldDescription>
                  <FieldError errors={[fieldState.error]} />
                </Field>
              )}
            />
            <Controller
              control={form.control}
              name="note"
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="shift-note">{t("pos.shift.note")}</FieldLabel>
                  <Textarea {...field} id="shift-note" rows={2} maxLength={500} />
                </Field>
              )}
            />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("pos.cancel")}
            </Button>
            <Button type="submit" disabled={openShift.isPending}>
              {openShift.isPending && <Spinner aria-hidden="true" />}
              {t("pos.shift.open")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
