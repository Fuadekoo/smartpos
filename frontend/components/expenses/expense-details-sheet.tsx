"use client";

import { Ban, ExternalLink, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/data/status-badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { Expense } from "@/lib/api/expenses";
import { formatBusinessDate, formatDateTime, formatMoney, paymentMethodLabel } from "@/lib/format";
import { toCents } from "@/lib/money";

/** Read-only view of one expense with edit and void actions. */
export function ExpenseDetailsSheet({
  expense,
  onOpenChange,
  onEdit,
  onVoid,
}: {
  expense: Expense | null;
  onOpenChange: (open: boolean) => void;
  /** Omitted when the user can't edit. */
  onEdit?: (expense: Expense) => void;
  /** Omitted when the user can't void. */
  onVoid?: (expense: Expense) => void;
}) {
  const e = expense;
  const rows: Array<[string, ReactNode]> = e
    ? [
        ["Date paid", formatBusinessDate(e.expenseDate)],
        ["Category", e.category.name],
        [
          "Amount",
          <span key="a" className="font-semibold">
            {formatMoney(e.amount)}
          </span>,
        ],
        ...(toCents(e.taxAmount) > 0
          ? ([["Tax included", formatMoney(e.taxAmount)]] as Array<[string, ReactNode]>)
          : []),
        ["Paid by", paymentMethodLabel(e.paymentMethod)],
        ["From cash drawer", e.paidFromCashDrawer ? "Yes" : "No"],
        ["Reference", e.reference],
        ["Paid to", e.payee],
        ["Branch", e.branch.code],
        ["Recorded by", `${e.createdBy.name} · ${formatDateTime(e.createdAt)}`],
      ]
    : [];

  return (
    <Sheet open={e !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {e && (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono">{e.expenseNumber}</span>
                {e.isVoided && <StatusBadge status="VOIDED" />}
              </SheetTitle>
              <SheetDescription className="whitespace-pre-line">{e.description}</SheetDescription>
            </SheetHeader>
            <div className="space-y-4 px-4">
              {e.isVoided && (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                  <span className="font-medium text-destructive">Voided</span>
                  {e.voidedAt && ` on ${formatDateTime(e.voidedAt)}`}
                  {e.voidReason && `: ${e.voidReason}`}
                </div>
              )}
              <dl className="space-y-2 text-sm">
                {rows.map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="shrink-0 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 text-right break-words tabular-nums">
                      {value ?? <span className="text-muted-foreground">—</span>}
                    </dd>
                  </div>
                ))}
              </dl>
              {e.receiptUrl && (
                <Button asChild variant="outline" size="sm">
                  <a href={e.receiptUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink /> Open receipt
                  </a>
                </Button>
              )}
            </div>
            {!e.isVoided && (onEdit || onVoid) && (
              <SheetFooter className="flex-row justify-end">
                {onVoid && (
                  <Button variant="destructive" onClick={() => onVoid(e)}>
                    <Ban /> Void
                  </Button>
                )}
                {onEdit && (
                  <Button variant="outline" onClick={() => onEdit(e)}>
                    <Pencil /> Edit
                  </Button>
                )}
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
