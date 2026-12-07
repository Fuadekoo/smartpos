"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { ProductPicker, type PickedProduct } from "@/components/products/product-picker";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT } from "@/hooks/use-t";
import { api, errorMessage } from "@/lib/api/client";
import { inventoryApi, transfersApi } from "@/lib/api/inventory";
import type { BranchRef } from "@/lib/api/types";
import { formatQuantity } from "@/lib/format";
import type { MessageKey } from "@/lib/i18n";
import { useAuthStore } from "@/stores/auth-store";
import { QUANTITY_TYPING, quantityProblem } from "./quantity";

interface Line {
  key: string;
  product: PickedProduct | null;
  quantity: string;
}

const newLine = (): Line => ({ key: crypto.randomUUID(), product: null, quantity: "" });

/** Create a stock transfer between two branches, optionally dispatching it at once. */
export function TransferSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { branchId: activeBranchId, branches: myBranches } = useActiveBranch();
  const canListBranches = useAuthStore((s) => s.permissions.has("branches:view"));

  // Destinations can be any active branch, not only the ones the user works in.
  const allBranches = useQuery({
    queryKey: ["branches", "options"],
    queryFn: async () =>
      (await api.list<BranchRef>("/branches", { isActive: true, limit: 100, sortBy: "name" }))
        .items,
    enabled: canListBranches,
    staleTime: 5 * 60_000,
  });
  const destinations = allBranches.data ?? myBranches;

  const [fromBranchId, setFromBranchId] = useState(activeBranchId ?? myBranches[0]?.id ?? "");
  const [toBranchId, setToBranchId] = useState("");
  const [note, setNote] = useState("");
  const [dispatchNow, setDispatchNow] = useState(true);
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = {
    from: !fromBranchId ? t("inventory.err.chooseSource") : null,
    to: !toBranchId
      ? t("inventory.err.chooseDestination")
      : toBranchId === fromBranchId
        ? t("inventory.err.differentDestination")
        : null,
  };
  const lineProblems = lines.map((l): LineProblems =>
    !l.product
      ? { product: "inventory.err.chooseProduct", quantity: null }
      : {
          product: null,
          quantity: quantityProblem(l.quantity, { allowDecimal: l.product.unit.allowDecimal }),
        },
  );
  const invalid =
    Object.values(problems).some(Boolean) || lineProblems.some((p) => p.product || p.quantity);

  const save = useMutation({
    mutationFn: () =>
      transfersApi.create({
        fromBranchId,
        toBranchId,
        note: note.trim() || null,
        dispatch: dispatchNow,
        items: lines.map((l) => ({ productId: l.product!.id, quantity: l.quantity.trim() })),
      }),
    meta: { silent: true },
    onSuccess: (transfer) => {
      void queryClient.invalidateQueries({ queryKey: ["stock-transfers"] });
      if (dispatchNow) {
        void queryClient.invalidateQueries({ queryKey: ["inventory"] });
        void queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
      }
      toast.success(
        t(dispatchNow ? "inventory.transfer.toastDispatched" : "inventory.transfer.toastDraft", {
          number: transfer.transferNumber,
        }),
      );
      onOpenChange(false);
      router.push(`/transfers/view/?id=${transfer.id}`);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const update = (key: string, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const chosen = lines.flatMap((l) => (l.product ? [l.product.id] : []));

  return (
    <Sheet open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <SheetContent className="w-full gap-0 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{t("inventory.transfers.new")}</SheetTitle>
          <SheetDescription>{t("inventory.transfer.newDescription")}</SheetDescription>
        </SheetHeader>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (!invalid) save.mutate();
          }}
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
            <FormAlert message={error} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field data-invalid={touched && Boolean(problems.from)}>
                <FieldLabel htmlFor="transfer-from">{t("inventory.transfer.from")}</FieldLabel>
                <Select value={fromBranchId || undefined} onValueChange={setFromBranchId}>
                  <SelectTrigger
                    id="transfer-from"
                    className="w-full"
                    aria-invalid={touched && Boolean(problems.from)}
                  >
                    <SelectValue placeholder={t("inventory.transfer.sourceBranch")} />
                  </SelectTrigger>
                  <SelectContent>
                    {myBranches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {touched && problems.from && <FieldError>{problems.from}</FieldError>}
              </Field>
              <Field data-invalid={touched && Boolean(problems.to)}>
                <FieldLabel htmlFor="transfer-to">{t("inventory.transfer.toLabel")}</FieldLabel>
                <Select value={toBranchId || undefined} onValueChange={setToBranchId}>
                  <SelectTrigger
                    id="transfer-to"
                    className="w-full"
                    aria-invalid={touched && Boolean(problems.to)}
                  >
                    <SelectValue placeholder={t("inventory.transfer.destinationBranch")} />
                  </SelectTrigger>
                  <SelectContent>
                    {destinations.map((b) => (
                      <SelectItem key={b.id} value={b.id} disabled={b.id === fromBranchId}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {touched && problems.to && <FieldError>{problems.to}</FieldError>}
              </Field>
            </div>

            <div className="space-y-3">
              {lines.map((line, index) => (
                <TransferLine
                  key={line.key}
                  index={index}
                  line={line}
                  fromBranchId={fromBranchId}
                  problems={touched ? lineProblems[index] : { product: null, quantity: null }}
                  excludeIds={chosen.filter((id) => id !== line.product?.id)}
                  onChange={(patch) => update(line.key, patch)}
                  onRemove={
                    lines.length > 1
                      ? () => setLines((all) => all.filter((l) => l.key !== line.key))
                      : undefined
                  }
                />
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((all) => [...all, newLine()])}
                disabled={lines.length >= 100}
              >
                <Plus /> {t("inventory.addProduct")}
              </Button>
            </div>

            <Field>
              <FieldLabel htmlFor="transfer-note">{t("inventory.noteOptional")}</FieldLabel>
              <Textarea
                id="transfer-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder={t("inventory.transfer.notePlaceholder")}
              />
            </Field>

            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="transfer-dispatch">
                  {t("inventory.transfer.dispatchNow")}
                </FieldLabel>
                <FieldDescription>{t("inventory.transfer.dispatchNowHint")}</FieldDescription>
              </FieldContent>
              <Switch
                id="transfer-dispatch"
                checked={dispatchNow}
                onCheckedChange={setDispatchNow}
              />
            </Field>
          </div>
          <Separator />
          <SheetFooter className="mt-0 flex-row justify-end">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("inventory.cancel")}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Spinner aria-hidden="true" />}
              {t(
                dispatchNow
                  ? "inventory.transfer.createAndDispatch"
                  : "inventory.transfer.saveDraft",
              )}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

interface LineProblems {
  product: MessageKey | null;
  quantity: MessageKey | null;
}

function TransferLine({
  index,
  line,
  fromBranchId,
  problems,
  excludeIds,
  onChange,
  onRemove,
}: {
  index: number;
  line: Line;
  fromBranchId: string;
  problems: LineProblems;
  excludeIds: string[];
  onChange: (patch: Partial<Line>) => void;
  onRemove?: () => void;
}) {
  const t = useT();
  const product = line.product;
  const id = (name: string) => `transfer-${line.key}-${name}`;
  const stock = useQuery({
    queryKey: ["inventory", "product", product?.id, fromBranchId],
    queryFn: () => inventoryApi.productStock(product!.id, fromBranchId),
    enabled: Boolean(product && fromBranchId),
    staleTime: 15_000,
  });
  const available = stock.data?.branches.find((b) => b.branch.id === fromBranchId)?.quantity ?? "0";
  const unit = product?.unit.abbreviation;
  const short =
    product && stock.data && Number(line.quantity) > Number(available)
      ? t("inventory.transfer.onlyAvailable", { qty: formatQuantity(available), unit: unit ?? "" })
      : null;

  return (
    <fieldset className="rounded-lg border p-3">
      <legend className="sr-only">{t("inventory.line", { n: index + 1 })}</legend>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Field data-invalid={Boolean(problems.product)} className="min-w-0 flex-1">
          <FieldLabel htmlFor={id("product")}>{t("inventory.product")}</FieldLabel>
          <ProductPicker
            id={id("product")}
            value={product}
            excludeIds={excludeIds}
            invalid={Boolean(problems.product)}
            onChange={(p) => onChange({ product: p })}
          />
          {problems.product && <FieldError>{t(problems.product)}</FieldError>}
        </Field>
        <div className="flex items-start gap-2">
          <Field data-invalid={Boolean(problems.quantity || short)} className="flex-1 sm:w-40">
            <FieldLabel htmlFor={id("qty")}>{t("inventory.quantity")}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id={id("qty")}
                inputMode="decimal"
                value={line.quantity}
                onChange={(e) =>
                  QUANTITY_TYPING.test(e.target.value) && onChange({ quantity: e.target.value })
                }
                aria-invalid={Boolean(problems.quantity || short)}
              />
              {unit && (
                <InputGroupAddon align="inline-end">
                  <InputGroupText>{unit}</InputGroupText>
                </InputGroupAddon>
              )}
            </InputGroup>
            {product && stock.data && !problems.quantity && !short && (
              <FieldDescription>
                {t("inventory.transfer.available", {
                  qty: formatQuantity(available),
                  unit: unit ?? "",
                })}
              </FieldDescription>
            )}
            {(problems.quantity || short) && (
              <FieldError>{problems.quantity ? t(problems.quantity) : short}</FieldError>
            )}
          </Field>
          {onRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="mt-6"
              onClick={onRemove}
              aria-label={t("inventory.removeLine", { n: index + 1 })}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      </div>
    </fieldset>
  );
}
