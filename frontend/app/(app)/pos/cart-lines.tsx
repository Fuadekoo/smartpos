"use client";

import { AlertTriangle, Minus, Percent, Plus, ShoppingBasket, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/hooks/use-t";
import type { Discount, QuoteLine } from "@/lib/api/pos";
import { formatMoney, formatQuantity } from "@/lib/format";
import { formatPackagedQuantity } from "@/lib/packaging";
import { cn } from "@/lib/utils";
import type { CartLine, CartPackaging } from "@/stores/pos-store";
import { addQuantity, sameItem, wholeOnly } from "@/stores/pos-store";

const UNIT_VALUE = "__unit";

/**
 * Sell the line per base unit or per package (crate, carton…). Switching keeps
 * the amount of goods when it divides evenly (24 loose ⇄ 1 crate).
 */
function PackagingSelect({
  line,
  onChange,
}: {
  line: CartLine;
  onChange: (packaging: CartPackaging | null) => void;
}) {
  const t = useT();
  const options = line.packagingOptions ?? [];
  if (options.length === 0 && !line.packaging) return null;
  const all =
    line.packaging && !options.some((o) => o.id === line.packaging?.id)
      ? [line.packaging, ...options]
      : options;
  return (
    <Select
      value={line.packaging?.id ?? UNIT_VALUE}
      onValueChange={(v) =>
        onChange(v === UNIT_VALUE ? null : (all.find((o) => o.id === v) ?? null))
      }
    >
      <SelectTrigger
        size="sm"
        className="h-8 w-auto min-w-20"
        aria-label={t("pos.cart.sellAs", { name: line.name })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={UNIT_VALUE}>{line.unit}</SelectItem>
        {all.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name} ×{formatQuantity(o.factor)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
import { describeDiscount, DiscountEditor } from "./discount-editor";
import { Rich } from "./i18n-helpers";

/** Quantity box that accepts decimals only for weighed goods. Commits on blur or Enter. */
function QuantityInput({ line, onCommit }: { line: CartLine; onCommit: (q: string) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  const decimal = !wholeOnly(line);
  const pattern = decimal ? /^\d*(\.\d{0,3})?$/ : /^\d*$/;

  function commit() {
    if (draft === null) return;
    const value = draft.trim();
    setDraft(null);
    if (value && Number(value) > 0 && value !== line.quantity) onCommit(String(Number(value)));
  }

  return (
    <Input
      value={draft ?? line.quantity}
      inputMode={decimal ? "decimal" : "numeric"}
      aria-label={t("pos.cart.quantityOf", { name: line.name })}
      className="h-8 w-16 text-center tabular-nums"
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => pattern.test(e.target.value) && setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function CartLines({
  lines,
  quoteLines,
  pricesLoading,
  canDiscount,
  onQuantity,
  onPackaging,
  onRemove,
  onDiscount,
}: {
  lines: CartLine[];
  quoteLines: QuoteLine[] | undefined;
  pricesLoading: boolean;
  canDiscount: boolean;
  onQuantity: (index: number, quantity: string) => void;
  onPackaging: (index: number, packaging: CartPackaging | null) => void;
  onRemove: (index: number) => void;
  onDiscount: (index: number, discount: Discount | null) => void;
}) {
  const t = useT();
  if (lines.length === 0) {
    return (
      <Empty className="h-full border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShoppingBasket />
          </EmptyMedia>
          <EmptyTitle>{t("pos.cart.emptyTitle")}</EmptyTitle>
          <EmptyDescription>
            <Rich text={t("pos.cart.emptyHint")} parts={{ key: <Kbd>3*</Kbd> }} />
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  // Quote lines come back in request order; match them by position, product and packaging.
  const priceFor = (i: number) => {
    const q = quoteLines?.[i];
    return q && sameItem({ productId: q.productId, packaging: q.packaging }, lines[i])
      ? q
      : undefined;
  };

  return (
    <ul className="divide-y" aria-label={t("pos.cart.label")}>
      {lines.map((line, i) => {
        const q = priceFor(i);
        const short = q && !q.stock.sufficient;
        const step = wholeOnly(line) ? "1" : "0.5";
        const pk = line.packaging;
        const baseQty = pk ? Number(line.quantity) * Number(pk.factor) : null;
        return (
          <li
            key={`${line.productId}-${pk?.id ?? "unit"}-${i}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
          >
            <div className="min-w-0 flex-1 basis-48">
              <p className="truncate font-medium" title={line.name}>
                {line.name}
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span className="font-mono">{line.sku}</span>
                {q ? (
                  <span className="tabular-nums">
                    {formatMoney(q.unitPrice)} / {pk ? pk.name : line.unit}
                  </span>
                ) : (
                  <Skeleton className="h-3 w-20" />
                )}
                {pk && baseQty !== null && (
                  <span className="font-medium text-foreground tabular-nums">
                    {formatPackagedQuantity(baseQty, pk, line.unit)} ({formatQuantity(baseQty)}{" "}
                    {line.unit})
                  </span>
                )}
                {line.discount && (
                  <span className="font-medium text-primary">
                    {describeDiscount(line.discount, t)}
                  </span>
                )}
                {short && (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="size-3" aria-hidden="true" />
                    {t("pos.cart.onlyInStock", { qty: formatQuantity(q.stock.available) })}
                  </span>
                )}
              </p>
            </div>

            <div className="flex items-center gap-1">
              <PackagingSelect line={line} onChange={(next) => onPackaging(i, next)} />
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("pos.cart.decrease", { name: line.name })}
                onClick={() => onQuantity(i, addQuantity(line.quantity, `-${step}`))}
              >
                <Minus />
              </Button>
              <QuantityInput line={line} onCommit={(value) => onQuantity(i, value)} />
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={t("pos.cart.increase", { name: line.name })}
                onClick={() => onQuantity(i, addQuantity(line.quantity, step))}
              >
                <Plus />
              </Button>
            </div>

            <div className="w-28 text-right tabular-nums">
              {q && !pricesLoading ? (
                <>
                  <p className="font-semibold">{formatMoney(q.lineTotal)}</p>
                  {Number(q.discountAmount) > 0 && (
                    <p className="text-xs text-muted-foreground line-through">
                      {formatMoney(q.lineSubtotal)}
                    </p>
                  )}
                </>
              ) : (
                <Skeleton className="ml-auto h-5 w-20" />
              )}
            </div>

            <div className="flex items-center">
              {canDiscount && (
                <DiscountEditor
                  title={t("pos.cart.discountOn", { name: line.name })}
                  value={line.discount}
                  onChange={(d) => onDiscount(i, d)}
                >
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("pos.cart.discountOn", { name: line.name })}
                    className={cn(line.discount && "text-primary")}
                  >
                    <Percent />
                  </Button>
                </DiscountEditor>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("pos.cart.removeItem", { name: line.name })}
                    onClick={() => onRemove(i)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("pos.cart.remove")}</TooltipContent>
              </Tooltip>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
