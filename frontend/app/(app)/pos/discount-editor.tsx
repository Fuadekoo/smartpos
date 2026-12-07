"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useT } from "@/hooks/use-t";
import type { Discount } from "@/lib/api/pos";
import { CURRENCY } from "@/lib/format";
import { type Translate, translateEn } from "./i18n-helpers";

const makeSchema = (t: Translate) =>
  z
    .object({
      type: z.enum(["PERCENTAGE", "FIXED"]),
      value: z
        .string()
        .trim()
        .regex(/^\d+(\.\d{1,2})?$/, t("pos.discount.invalid")),
    })
    .refine((v) => v.type !== "PERCENTAGE" || Number(v.value) <= 100, {
      message: t("pos.discount.over100"),
      path: ["value"],
    })
    .refine((v) => Number(v.value) > 0, { message: t("pos.discount.zero"), path: ["value"] });

type Values = z.infer<ReturnType<typeof makeSchema>>;

/** Popover to set or clear a discount. The server validates limits and permissions. */
export function DiscountEditor({
  value,
  onChange,
  title,
  children,
}: {
  value: Discount | null;
  onChange: (discount: Discount | null) => void;
  title: string;
  children: ReactNode;
}) {
  const t = useT();
  const schema = useMemo(() => makeSchema(t), [t]);
  const [open, setOpen] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: { type: value?.type ?? "PERCENTAGE", value: value?.value ?? "" },
  });
  const type = useWatch({ control: form.control, name: "type" });

  function submit(values: Values) {
    onChange({ type: values.type, value: Number(values.value).toFixed(2) });
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-72" align="end">
        <form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-4">
          <p className="text-sm font-medium">{title}</p>
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <ToggleGroup
                type="single"
                variant="outline"
                value={field.value}
                onValueChange={(v) => v && field.onChange(v)}
                className="w-full"
                aria-label={t("pos.discount.type")}
              >
                <ToggleGroupItem value="PERCENTAGE" className="flex-1">
                  {t("pos.discount.percent")}
                </ToggleGroupItem>
                <ToggleGroupItem value="FIXED" className="flex-1">
                  {t("pos.discount.amount", { symbol: CURRENCY.symbol })}
                </ToggleGroupItem>
              </ToggleGroup>
            )}
          />
          <Controller
            control={form.control}
            name="value"
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="discount-value">
                  {type === "PERCENTAGE"
                    ? t("pos.discount.percentOff")
                    : t("pos.discount.amountOff", { symbol: CURRENCY.symbol })}
                </FieldLabel>
                <Input
                  {...field}
                  id="discount-value"
                  inputMode="decimal"
                  autoFocus
                  aria-invalid={fieldState.invalid}
                />
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!value}
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              {t("pos.discount.remove")}
            </Button>
            <Button type="submit" size="sm">
              {t("pos.discount.apply")}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function describeDiscount(d: Discount | null, t: Translate = translateEn): string | null {
  if (!d) return null;
  return d.type === "PERCENTAGE"
    ? t("pos.discount.percentLabel", { value: Number(d.value) })
    : t("pos.discount.amountLabel", { symbol: CURRENCY.symbol, value: d.value });
}
