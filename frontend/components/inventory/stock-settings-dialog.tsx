"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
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
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks/use-t";
import { inventoryApi, QUANTITY_PATTERN } from "@/lib/api/inventory";
import { applyApiError } from "@/lib/forms";

const makeSchema = (t: ReturnType<typeof useT>) =>
  z.object({
    minStockLevel: z
      .string()
      .trim()
      .refine((v) => v === "" || QUANTITY_PATTERN.test(v), t("inventory.err.maxDecimals3")),
    binLocation: z.string().trim().max(50, t("inventory.err.maxChars50")),
  });
type Values = z.infer<ReturnType<typeof makeSchema>>;

/** Branch reorder level and shelf location for one product. */
export function StockSettingsDialog({
  productId,
  productName,
  branchId,
  branchName,
  unit,
  current,
  open,
  onOpenChange,
}: {
  productId: string;
  productName: string;
  branchId: string;
  branchName: string;
  unit: string;
  current: { minStockLevel: string; binLocation: string | null };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const schema = useMemo(() => makeSchema(t), [t]);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: { minStockLevel: current.minStockLevel, binLocation: current.binLocation ?? "" },
  });

  const save = useMutation({
    mutationFn: (v: Values) =>
      inventoryApi.updateSettings(productId, {
        branchId,
        minStockLevel: v.minStockLevel === "" ? null : v.minStockLevel,
        binLocation: v.binLocation === "" ? null : v.binLocation,
      }),
    meta: { silent: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      toast.success(t("inventory.settings.saved"));
      onOpenChange(false);
    },
    onError: (e) => setError(applyApiError(e, form.setError, ["minStockLevel", "binLocation"])),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inventory.settings.title")}</DialogTitle>
          <DialogDescription>
            {t("inventory.settings.description", { product: productName, branch: branchName })}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            save.mutate(v);
          })}
        >
          <FormAlert message={error} />
          <FieldGroup>
            <TextField
              control={form.control}
              name="minStockLevel"
              label={t("inventory.detail.reorderLevel")}
              inputMode="decimal"
              suffix={unit}
              description={t("inventory.settings.reorderHint")}
            />
            <TextField
              control={form.control}
              name="binLocation"
              label={t("inventory.settings.binLocation")}
              maxLength={50}
              placeholder={t("inventory.settings.binPlaceholder")}
            />
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("inventory.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {t("inventory.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
