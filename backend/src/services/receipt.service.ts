/**
 * Printable receipts built from the stored sale (never recalculated), in three
 * formats: structured JSON for custom templates, fixed-width text for thermal
 * printers (ESC/POS-friendly), and simple HTML for browser printing.
 */
import type { SaleRecord } from '../repositories/sale.repository.js';
import { formatMoney, formatQuantity, roundMoney, sum, ZERO } from '../utils/decimal.js';
import { packagingView } from './pos.service.js';
import { settingsService } from './settings.service.js';

export async function buildReceipt(sale: SaleRecord) {
  const [business, currency, layout] = await Promise.all([
    settingsService.get('business.profile', sale.branchId),
    settingsService.get('currency', sale.branchId),
    settingsService.get('receipt', sale.branchId),
  ]);

  const byRate = new Map<
    string,
    { rate: string; taxable: ReturnType<typeof sum>; tax: ReturnType<typeof sum> }
  >();
  for (const item of sale.items) {
    const key = item.taxRate.toString();
    const row = byRate.get(key) ?? { rate: key, taxable: ZERO, tax: ZERO };
    row.tax = row.tax.plus(item.taxAmount);
    row.taxable = row.taxable.plus(item.lineTotal.minus(item.taxAmount));
    byRate.set(key, row);
  }

  return {
    business: {
      name: business.name,
      legalName: business.legalName,
      tinNumber: business.tinNumber ?? sale.branch.tinNumber,
      address: sale.branch.address ?? business.address,
      phone: sale.branch.phone ?? business.phone,
    },
    branch: { code: sale.branch.code, name: sale.branch.name },
    header: layout.header,
    footer: layout.footer,
    currency: currency.code,
    receiptNumber: sale.receiptNumber,
    invoiceNumber: sale.invoiceNumber,
    status: sale.status,
    date: sale.completedAt ?? sale.createdAt,
    cashier: `${sale.cashier.firstName} ${sale.cashier.lastName}`,
    customer: sale.customer
      ? { name: sale.customer.name, tinNumber: sale.customer.tinNumber }
      : null,
    lines: sale.items.map((i) => {
      // A package line prints as packages × package price ("2 x 500.00" for crates of 24).
      const pack = packagingView(i);
      return {
        name: pack.packaging
          ? `${i.productName} — ${pack.packaging.name} ×${pack.packaging.factor}`
          : i.productName,
        productName: i.productName,
        sku: i.sku,
        packaging: pack.packaging
          ? { name: pack.packaging.name, factor: pack.packaging.factor }
          : null,
        quantity: pack.packageQuantity ?? formatQuantity(i.quantity),
        baseQuantity: formatQuantity(i.quantity),
        unitPrice: pack.packagePrice ?? formatMoney(i.unitPrice),
        discount: i.discountAmount.greaterThan(0) ? formatMoney(i.discountAmount) : null,
        total: formatMoney(i.lineTotal),
      };
    }),
    totals: {
      subtotal: formatMoney(sale.subtotal),
      discount: formatMoney(sale.discountTotal),
      tax: formatMoney(sale.taxTotal),
      total: formatMoney(sale.grandTotal),
      paid: formatMoney(sale.amountPaid),
      change: formatMoney(sale.changeDue),
      balanceDue: formatMoney(sale.amountDue),
    },
    taxBreakdown: layout.showTaxBreakdown
      ? [...byRate.values()].map((r) => ({
          rate: r.rate,
          taxable: formatMoney(roundMoney(r.taxable)),
          tax: formatMoney(r.tax),
        }))
      : [],
    payments: sale.payments
      .filter((p) => p.direction === 'PAYMENT' && p.status === 'COMPLETED')
      .map((p) => ({
        method: p.method,
        amount: formatMoney(p.amount),
        tendered: p.tenderedAmount ? formatMoney(p.tenderedAmount) : null,
        reference: p.reference,
      })),
  };
}

export type Receipt = Awaited<ReturnType<typeof buildReceipt>>;

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  BANK_TRANSFER: 'Bank transfer',
  MOBILE_MONEY: 'Mobile money',
  CARD: 'Card',
  CHEQUE: 'Cheque',
  CUSTOMER_CREDIT: 'On account',
  OTHER: 'Other',
};

/** Fixed-width text receipt for 58/80 mm thermal printers. */
export function renderReceiptText(r: Receipt, width = 42): string {
  const line = (left: string, right = '') => {
    if (!right) return left.slice(0, width);
    const space = Math.max(1, width - left.length - right.length);
    return left + ' '.repeat(space) + right;
  };
  const center = (text: string) => {
    const t = text.slice(0, width);
    return ' '.repeat(Math.floor((width - t.length) / 2)) + t;
  };
  const rule = '-'.repeat(width);
  const out: string[] = [];

  out.push(center(r.business.name));
  if (r.business.address) out.push(center(r.business.address));
  if (r.business.phone) out.push(center(`Tel: ${r.business.phone}`));
  if (r.business.tinNumber) out.push(center(`TIN: ${r.business.tinNumber}`));
  if (r.header) out.push(center(r.header));
  if (r.status === 'CANCELLED') out.push(center('*** CANCELLED ***'));
  out.push(rule);
  out.push(line(`Receipt: ${r.receiptNumber ?? '-'}`));
  out.push(line(`Invoice: ${r.invoiceNumber ?? '-'}`));
  out.push(line(`Date: ${new Date(r.date).toISOString().replace('T', ' ').slice(0, 16)}`));
  out.push(line(`Cashier: ${r.cashier}`));
  if (r.customer) out.push(line(`Customer: ${r.customer.name}`));
  out.push(rule);
  for (const l of r.lines) {
    // Plain ASCII for thermal code pages: "Coca-Cola 330ml - Crate x24".
    const name = l.packaging
      ? `${l.productName} - ${l.packaging.name} x${l.packaging.factor}`
      : l.productName;
    out.push(name.slice(0, width));
    out.push(line(`  ${l.quantity} x ${l.unitPrice}`, l.total));
    if (l.discount) out.push(line('  Discount', `-${l.discount}`));
  }
  out.push(rule);
  out.push(line('Subtotal', r.totals.subtotal));
  if (r.totals.discount !== '0.00') out.push(line('Discount', `-${r.totals.discount}`));
  out.push(line('Tax', r.totals.tax));
  out.push(line(`TOTAL (${r.currency})`, r.totals.total));
  out.push(rule);
  for (const p of r.payments) {
    out.push(line(METHOD_LABELS[p.method] ?? p.method, p.tendered ?? p.amount));
    if (p.reference) out.push(line(`  Ref: ${p.reference}`));
  }
  if (r.totals.change !== '0.00') out.push(line('Change', r.totals.change));
  if (r.totals.balanceDue !== '0.00') out.push(line('Balance due', r.totals.balanceDue));
  if (r.taxBreakdown.length) {
    out.push(rule);
    for (const t of r.taxBreakdown) out.push(line(`Tax ${t.rate}% on ${t.taxable}`, t.tax));
  }
  if (r.footer) {
    out.push(rule);
    out.push(center(r.footer));
  }
  return `${out.join('\n')}\n`;
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** Minimal print-ready HTML (80 mm wide) wrapping the text receipt. */
export function renderReceiptHtml(r: Receipt): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(r.receiptNumber ?? 'Receipt')}</title>
<style>body{margin:0;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px}pre{width:80mm;margin:0 auto;padding:4mm;white-space:pre-wrap}@media print{@page{size:80mm auto;margin:0}}</style>
</head><body><pre>${escapeHtml(renderReceiptText(r, 42))}</pre></body></html>`;
}
