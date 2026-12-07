import { StatusBadge } from "@/components/data/status-badge";
import type { ShiftReport } from "@/lib/api/pos";
import {
  formatDateTime,
  formatMoney,
  formatNumber,
  humanize,
  paymentMethodLabel,
} from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * X report (open shift) / Z report (closed shift): how much cash should be in
 * the drawer and where it came from. Printable as-is.
 */
export function ShiftReportView({
  report,
  className,
}: {
  report: ShiftReport;
  className?: string;
}) {
  const c = report.cash;
  const diff = c.difference === null ? null : Number(c.difference);
  return (
    <div className={cn("space-y-5 text-sm", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold">
            {report.status === "OPEN" ? "X report" : "Z report"} · {report.shiftNumber}
          </p>
          <p className="text-muted-foreground">
            {report.register.name} ({report.branch.code}) · {report.cashier.name}
          </p>
          <p className="text-muted-foreground">
            {formatDateTime(report.openedAt)}
            {report.closedAt && ` – ${formatDateTime(report.closedAt)}`}
          </p>
        </div>
        <StatusBadge status={report.status} />
      </div>

      <section aria-label="Cash drawer">
        <h3 className="mb-2 font-medium">Cash drawer</h3>
        <dl className="space-y-1.5 rounded-lg border p-3">
          <Line label="Opening float" value={c.openingBalance} />
          <Line label="Cash sales" value={c.cashSales} sign="+" />
          <Line label="Cash refunds" value={c.cashRefunds} sign="-" />
          <Line label="Customer payments" value={c.customerPayments} sign="+" />
          <Line label="Cash added" value={c.cashIn} sign="+" />
          <Line label="Cash removed" value={c.cashOut} sign="-" />
          <Line label="Supplier payments" value={c.supplierPayments} sign="-" />
          <Line label="Expenses paid" value={c.expenses} sign="-" />
          <Line label="Expected in drawer" value={c.expectedCash} strong />
          {c.actualCash !== null && <Line label="Counted" value={c.actualCash} />}
          {diff !== null && (
            <div
              className={cn(
                "flex justify-between font-semibold",
                diff < 0 && "text-destructive",
                diff > 0 && "text-amber-700 dark:text-amber-400",
                diff === 0 && "text-primary",
              )}
            >
              <dt>{diff === 0 ? "Balanced" : diff < 0 ? "Short" : "Over"}</dt>
              <dd className="tabular-nums">{formatMoney(c.difference)}</dd>
            </div>
          )}
        </dl>
      </section>

      <section aria-label="Sales" className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3">
          <p className="text-muted-foreground">Sales</p>
          <p className="text-lg font-semibold tabular-nums">
            {formatMoney(report.sales.grossSales)}
          </p>
          <p className="text-xs text-muted-foreground">
            {formatNumber(report.sales.completed)} completed ·{" "}
            {formatNumber(report.sales.cancelled)} cancelled
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-muted-foreground">Refunds</p>
          <p className="text-lg font-semibold tabular-nums">{formatMoney(report.sales.refunds)}</p>
        </div>
      </section>

      {report.paymentsByMethod.length > 0 && (
        <section aria-label="Takings by method">
          <h3 className="mb-2 font-medium">Takings by method</h3>
          <table className="w-full">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-1 font-medium">Method</th>
                <th className="pb-1 text-right font-medium">Received</th>
                <th className="pb-1 text-right font-medium">Refunded</th>
                <th className="pb-1 text-right font-medium">Net</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.paymentsByMethod.map((p) => (
                <tr key={p.method}>
                  <td className="py-1.5">{paymentMethodLabel(p.method)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatMoney(p.received)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatMoney(p.refunded)}</td>
                  <td className="py-1.5 text-right font-medium tabular-nums">
                    {formatMoney(p.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {report.transactions && report.transactions.length > 0 && (
        <section aria-label="Drawer activity">
          <h3 className="mb-2 font-medium">Drawer activity</h3>
          <ul className="divide-y rounded-lg border">
            {report.transactions.map((t, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                <div>
                  <p>{humanize(t.type)}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(t.createdAt)}
                    {t.reason && ` · ${t.reason}`}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p>{formatMoney(t.amount)}</p>
                  <p className="text-xs text-muted-foreground">
                    Balance {formatMoney(t.balanceAfter)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Line({
  label,
  value,
  sign,
  strong,
}: {
  label: string;
  value: string;
  sign?: "+" | "-";
  strong?: boolean;
}) {
  if (!strong && sign && Number(value) === 0) return null;
  return (
    <div className={cn("flex justify-between", strong && "border-t pt-1.5 font-semibold")}>
      <dt className={strong ? undefined : "text-muted-foreground"}>
        {sign && <span aria-hidden="true">{sign} </span>}
        {label}
      </dt>
      <dd className="tabular-nums">{formatMoney(value)}</dd>
    </div>
  );
}
