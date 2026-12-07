"use client";

import { useBranding } from "@/hooks/use-branding";
import { useT, useTDynamic } from "@/hooks/use-t";
import type { Receipt } from "@/lib/api/pos";
import { formatDateTime, formatQuantity, paymentMethodLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

const money = (v: string | null | undefined) =>
  v === null || v === undefined
    ? ""
    : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Customer receipt, laid out for 80 mm thermal paper (also fine on A4).
 * Built from the stored sale via GET /sales/:id/receipt, never recalculated.
 * Wrap in `.print-area` to make it the only thing printed.
 */
export function ReceiptView({ receipt, className }: { receipt: Receipt; className?: string }) {
  const t = useT();
  const tDynamic = useTDynamic();
  const r = receipt;
  const cancelled = r.status === "CANCELLED";
  const { logo } = useBranding();
  return (
    <article
      className={cn(
        "receipt mx-auto w-full max-w-[80mm] bg-white p-4 font-mono text-[12px] leading-snug text-black",
        className,
      )}
      aria-label={t("pos.receipt.receipt")}
    >
      <header className="space-y-0.5 text-center">
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element -- data URL logo
          <img
            src={logo}
            alt=""
            className="mx-auto mb-1 max-h-14 max-w-[60%] object-contain grayscale"
          />
        )}
        <p className="text-sm font-bold uppercase">{r.business.name}</p>
        {r.business.legalName && <p>{r.business.legalName}</p>}
        {r.business.address && <p>{r.business.address}</p>}
        {r.business.phone && <p>{t("pos.receipt.tel", { phone: r.business.phone })}</p>}
        {r.business.tinNumber && <p>{t("pos.receipt.tin", { tin: r.business.tinNumber })}</p>}
        {r.header && <p className="pt-1 whitespace-pre-line">{r.header}</p>}
      </header>

      {cancelled && (
        <p className="my-2 border border-black py-1 text-center font-bold">
          {t("pos.receipt.cancelled")}
        </p>
      )}

      <Rule />
      <dl className="space-y-0.5">
        <Row label={t("pos.receipt.receipt")} value={r.receiptNumber ?? "—"} />
        {r.invoiceNumber && <Row label={t("pos.receipt.invoice")} value={r.invoiceNumber} />}
        <Row label={t("pos.receipt.date")} value={formatDateTime(r.date)} />
        <Row label={t("pos.receipt.branch")} value={r.branch.name} />
        <Row label={t("pos.receipt.cashier")} value={r.cashier} />
        {r.customer && <Row label={t("pos.receipt.customer")} value={r.customer.name} />}
        {r.customer?.tinNumber && (
          <Row label={t("pos.receipt.customerTin")} value={r.customer.tinNumber} />
        )}
      </dl>
      <Rule />

      <table className="w-full">
        <thead className="sr-only">
          <tr>
            <th>{t("pos.receipt.item")}</th>
            <th>{t("pos.receipt.total")}</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l, i) => (
            <tr key={`${l.sku}-${i}`} className="align-top">
              <td className="py-0.5 pr-2">
                <p>{l.productName}</p>
                <p className="text-[11px]">
                  {/* Package lines: "2 × Crate (24) @ 500.00" (price of one package). */}
                  {l.packaging
                    ? `${formatQuantity(l.quantity)} × ${l.packaging.name} (${formatQuantity(l.packaging.factor)}) @ ${money(l.unitPrice)}`
                    : `${formatQuantity(l.quantity)} x ${money(l.unitPrice)}`}
                  {l.discount && ` (-${money(l.discount)})`}
                </p>
              </td>
              <td className="py-0.5 text-right tabular-nums">{money(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <Rule />
      <dl className="space-y-0.5 tabular-nums">
        <Row label={t("pos.receipt.subtotal")} value={money(r.totals.subtotal)} />
        {Number(r.totals.discount) > 0 && (
          <Row label={t("pos.receipt.discount")} value={`-${money(r.totals.discount)}`} />
        )}
        <Row label={t("pos.receipt.vat")} value={money(r.totals.tax)} />
        <Row
          label={t("pos.receipt.grandTotal", { currency: r.currency })}
          value={money(r.totals.total)}
          strong
        />
      </dl>

      {r.taxBreakdown.length > 0 && (
        <>
          <Rule />
          <dl className="space-y-0.5 text-[11px] tabular-nums">
            {r.taxBreakdown.map((tax) => (
              <Row
                key={tax.rate}
                label={t("pos.receipt.vatOn", {
                  rate: Number(tax.rate),
                  amount: money(tax.taxable),
                })}
                value={money(tax.tax)}
              />
            ))}
          </dl>
        </>
      )}

      <Rule />
      <dl className="space-y-0.5 tabular-nums">
        {r.payments.map((p, i) => (
          <Row
            key={i}
            label={`${tDynamic(`pos.payment.${p.method}`, paymentMethodLabel(p.method))}${p.reference ? ` (${p.reference})` : ""}`}
            value={money(p.tendered ?? p.amount)}
          />
        ))}
        {Number(r.totals.change) > 0 && (
          <Row label={t("pos.receipt.change")} value={money(r.totals.change)} strong />
        )}
        {Number(r.totals.balanceDue) > 0 && (
          <Row label={t("pos.receipt.balanceDue")} value={money(r.totals.balanceDue)} strong />
        )}
      </dl>

      <Rule />
      <footer className="space-y-0.5 text-center">
        {r.footer ? (
          <p className="whitespace-pre-line">{r.footer}</p>
        ) : (
          <p>{t("pos.receipt.thanks")}</p>
        )}
      </footer>
    </article>
  );
}

function Rule() {
  return <hr className="my-2 border-t border-dashed border-black" />;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "text-[13px] font-bold")}>
      <dt>{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
