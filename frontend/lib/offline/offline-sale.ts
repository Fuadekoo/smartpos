/** Turns a paid cart into an offline sale: the checkout request to sync later and a printable receipt. */
import type { Quote, Receipt, SaleContext, Tender } from "@/lib/api/pos";
import { CURRENCY } from "@/lib/format";
import { fromCents, toCents } from "@/lib/money";
import type { OfflinePack, OfflineSale } from "./types";

const NOTE_MAX = 500;

interface Input {
  id: string;
  number: string;
  at: Date;
  user: { id: string; fullName: string };
  context: SaleContext;
  note: string | null;
  tenders: Tender[];
  quote: Quote;
  pack: OfflinePack | null;
  customer: { name: string } | null;
}

/** Splits tenders over the total like the server: non-cash first, cash covers the rest. */
export function applyTenders(totalCents: number, tenders: Tender[]) {
  const order = (t: Tender) => (t.method === "CASH" ? 2 : t.method === "CUSTOMER_CREDIT" ? 1 : 0);
  let remaining = totalCents;
  let change = 0;
  const applied = [...tenders]
    .sort((a, b) => order(a) - order(b))
    .map((t) => {
      const amount = toCents(t.amount);
      const use = t.method === "CASH" ? Math.min(amount, remaining) : amount;
      if (t.method === "CASH") change += amount - use;
      remaining -= use;
      return { tender: t, applied: use, tendered: amount };
    })
    .filter((a) => a.applied > 0);
  return { applied, change, outstanding: Math.max(remaining, 0) };
}

/** Card paid on the shop's own terminal (no gateway): recorded with its approval code. */
export const MANUAL_CARD_PROVIDER = "card-terminal";

/** A manual card tender that still needs the terminal's approval code. */
export function needsApprovalCode(tenders: Tender[]): boolean {
  return tenders.some((t) => t.method === "CARD" && !t.reference?.trim());
}

export function buildOfflineSale(input: Input): OfflineSale {
  const { quote, pack } = input;
  // Offline, a card can only be taken on the shop's stand-alone terminal.
  const tenders = input.tenders.map((t) =>
    t.method === "CARD" ? { ...t, provider: MANUAL_CARD_PROVIDER } : t,
  );
  const total = quote.totals.grandTotal;
  const { applied, change } = applyTenders(toCents(total), tenders);
  const stamp = `Offline sale ${input.number}, rung up ${input.at.toISOString()}`;
  const note = (input.note ? `${input.note} · ${stamp}` : stamp).slice(0, NOTE_MAX);

  const baseQuantities: Record<string, string> = {};
  for (const item of quote.items) {
    const prev = Number(baseQuantities[item.productId] ?? 0);
    baseQuantities[item.productId] = String(
      Math.round((prev + Number(item.baseQuantity)) * 1000) / 1000,
    );
  }
  const customer = input.context.customerId
    ? (pack?.customers.find((c) => c.id === input.context.customerId) ?? null)
    : null;

  const receipt: Receipt = {
    business: pack?.receipt.business ?? {
      name: pack?.branch.name ?? "",
      legalName: null,
      tinNumber: null,
      address: null,
      phone: null,
    },
    branch: { code: pack?.branch.code ?? "", name: pack?.branch.name ?? "" },
    header: pack?.receipt.header ?? null,
    footer: pack?.receipt.footer ?? null,
    currency: pack?.settings.currency.code ?? CURRENCY.code,
    receiptNumber: input.number,
    invoiceNumber: null,
    status: "OFFLINE",
    date: input.at.toISOString(),
    cashier: input.user.fullName,
    customer: input.customer
      ? { name: input.customer.name, tinNumber: customer?.tinNumber ?? null }
      : null,
    lines: quote.items.map((i) => ({
      name: i.packaging
        ? `${i.productName} — ${i.packaging.name} ×${i.packaging.factor}`
        : i.productName,
      productName: i.productName,
      sku: i.sku,
      packaging: i.packaging ? { name: i.packaging.name, factor: i.packaging.factor } : null,
      quantity: i.quantity,
      baseQuantity: i.baseQuantity,
      unitPrice: i.unitPrice,
      discount: toCents(i.discountAmount) > 0 ? i.discountAmount : null,
      total: i.lineTotal,
    })),
    totals: {
      subtotal: quote.totals.subtotal,
      discount: quote.totals.discountTotal,
      tax: quote.totals.taxTotal,
      total,
      paid: fromCents(applied.reduce((n, a) => n + a.applied, 0)),
      change: fromCents(change),
      balanceDue: "0.00",
    },
    taxBreakdown: quote.taxBreakdown.map((b) => ({
      rate: b.rate,
      taxable: b.taxableAmount,
      tax: b.taxAmount,
    })),
    payments: applied.map((a) => ({
      method: a.tender.method,
      amount: fromCents(a.applied),
      tendered: a.tender.method === "CASH" ? fromCents(a.tendered) : null,
      reference: a.tender.reference ?? null,
    })),
  };

  return {
    id: input.id,
    number: input.number,
    userId: input.user.id,
    branchId: input.context.branchId,
    createdAt: input.at.toISOString(),
    request: { ...input.context, payments: tenders, note },
    baseQuantities,
    total,
    change: fromCents(change),
    receipt,
    status: needsApprovalCode(tenders) ? "held" : "pending",
    attempts: 0,
    error: null,
    errorCode: null,
    lastAttemptAt: null,
  };
}
