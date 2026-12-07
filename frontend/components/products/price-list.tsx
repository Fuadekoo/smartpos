"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { DataTable } from "@/components/data/data-table";
import { EmptyState, QueryError } from "@/components/data/query-state";
import { StatusBadge } from "@/components/data/status-badge";
import { SelectField, TextField } from "@/components/forms/fields";
import { FormAlert } from "@/components/forms/form-alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useActiveBranch } from "@/hooks/use-active-branch";
import { errorMessage } from "@/lib/api/client";
import { PRICE_TYPES, type Product, type ProductPrice, productsApi } from "@/lib/api/catalog";
import { businessDayBounds } from "@/lib/dates";
import { CURRENCY, formatBusinessDate, formatMoney, formatQuantity, humanize } from "@/lib/format";
import { applyApiError } from "@/lib/forms";

const DATE = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const schema = z
  .object({
    priceType: z.enum(PRICE_TYPES),
    price: z
      .string()
      .trim()
      .regex(/^\d{1,10}(\.\d{1,2})?$/, "Enter an amount like 45 or 45.50"),
    minQuantity: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d{1,3})?$/, "Enter a quantity"),
    ]),
    branchId: z.string(),
    startsOn: DATE,
    endsOn: DATE,
  })
  .refine((v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn, {
    path: ["endsOn"],
    message: "The end date must be on or after the start date",
  });
type Values = z.infer<typeof schema>;

const PRICE_TYPE_HELP: Record<(typeof PRICE_TYPES)[number], string> = {
  RETAIL: "Overrides the normal price",
  WHOLESALE: "From a minimum quantity",
  SPECIAL: "Promotion, usually with dates",
  MEMBER: "For loyalty members",
};

/** Extra prices that apply by quantity, branch, membership or date (promotions). */
export function PriceList({ product, canEdit }: { product: Product; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { branches } = useActiveBranch();
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const key = ["product", product.id, "prices"];
  const prices = useQuery({ queryKey: key, queryFn: () => productsApi.prices(product.id) });

  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      priceType: "SPECIAL",
      price: "",
      minQuantity: "",
      branchId: "all",
      startsOn: "",
      endsOn: "",
    },
  });

  const add = useMutation({
    mutationFn: (v: Values) =>
      productsApi.addPrice(product.id, {
        priceType: v.priceType,
        price: v.price,
        ...(v.minQuantity ? { minQuantity: v.minQuantity } : {}),
        branchId: v.branchId === "all" ? null : v.branchId,
        startsAt: v.startsOn ? businessDayBounds({ from: v.startsOn, to: v.startsOn }).from : null,
        endsAt: v.endsOn ? businessDayBounds({ from: v.endsOn, to: v.endsOn }).to : null,
      }),
    meta: { silent: true },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      toast.success("Price added");
      setAdding(false);
      form.reset();
    },
    onError: (e) => setFormError(applyApiError(e, form.setError, ["price", "minQuantity"])),
  });

  const remove = useMutation({
    mutationFn: (p: ProductPrice) => productsApi.removePrice(product.id, p.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      toast.success("Price removed");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const branchName = (id: string | null) =>
    id ? (branches.find((b) => b.id === id)?.name ?? "One branch") : "All branches";
  const dateOnly = (iso: string | null) => (iso ? formatBusinessDate(iso.slice(0, 10)) : null);

  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardTitle>Special prices</CardTitle>
        <CardDescription>
          The till picks the best matching price automatically. Normal price:{" "}
          {formatMoney(product.sellingPrice)}.
        </CardDescription>
        {canEdit && (
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Plus /> Add price
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {prices.isError ? (
        <QueryError error={prices.error} onRetry={() => void prices.refetch()} />
      ) : (
        <DataTable<ProductPrice>
          inset
          caption="Special prices"
          loading={prices.isPending}
          rows={prices.data}
          rowKey={(p) => p.id}
          skeletonRows={2}
          empty={
            <EmptyState
              title="No special prices"
              description="Add a promotion, member price or quantity break."
            />
          }
          columns={[
            { key: "type", header: "Type", cell: (p) => humanize(p.priceType) },
            {
              key: "price",
              header: "Price",
              align: "right",
              cell: (p) => <span className="font-medium">{formatMoney(p.price)}</span>,
            },
            {
              key: "from",
              header: "From qty",
              align: "right",
              cell: (p) => formatQuantity(p.minQuantity),
              hideBelow: "sm",
            },
            {
              key: "branch",
              header: "Branch",
              cell: (p) => branchName(p.branchId),
              hideBelow: "md",
            },
            {
              key: "dates",
              header: "Valid",
              cell: (p) =>
                p.startsAt || p.endsAt
                  ? `${dateOnly(p.startsAt) ?? "now"} – ${dateOnly(p.endsAt) ?? "no end"}`
                  : "Always",
              hideBelow: "md",
            },
            {
              key: "status",
              header: "Status",
              cell: (p) => <StatusBadge status={p.isActive ? "ACTIVE" : "INACTIVE"} />,
              hideBelow: "lg",
            },
            ...(canEdit
              ? [
                  {
                    key: "remove",
                    header: <span className="sr-only">Remove</span>,
                    align: "right" as const,
                    cell: (p: ProductPrice) => (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${humanize(p.priceType)} price`}
                        onClick={() => remove.mutate(p)}
                        disabled={remove.isPending}
                      >
                        <Trash2 />
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a price</DialogTitle>
            <DialogDescription>For {product.name}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="space-y-5"
            onSubmit={form.handleSubmit((v) => {
              setFormError(null);
              add.mutate(v);
            })}
          >
            <FormAlert message={formError} />
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="priceType"
                label="Type"
                options={PRICE_TYPES.map((t) => ({
                  value: t,
                  label: `${humanize(t)} · ${PRICE_TYPE_HELP[t]}`,
                }))}
                className="sm:col-span-2"
              />
              <TextField
                control={form.control}
                name="price"
                label="Price"
                prefix={CURRENCY.symbol}
                inputMode="decimal"
              />
              <TextField
                control={form.control}
                name="minQuantity"
                label="From quantity"
                inputMode="decimal"
                placeholder="1"
                suffix={product.unit.abbreviation}
              />
              <SelectField
                control={form.control}
                name="branchId"
                label="Branch"
                options={[
                  { value: "all", label: "All branches" },
                  ...branches.map((b) => ({ value: b.id, label: b.name })),
                ]}
                className="sm:col-span-2"
              />
              <TextField
                control={form.control}
                name="startsOn"
                label="Starts (optional)"
                type="date"
              />
              <TextField control={form.control} name="endsOn" label="Ends (optional)" type="date" />
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={add.isPending}>
                {add.isPending && <Spinner aria-hidden="true" />}
                Add price
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
