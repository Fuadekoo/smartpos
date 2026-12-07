/**
 * Turns a receipt into printer bytes.
 *
 * The receipt is first described as simple blocks (text, two-column rows,
 * dividers, QR). Those blocks are then either sent as ESC/POS text (fast,
 * Latin only) or drawn on a canvas and sent as a raster image, which prints
 * any script (Amharic, Afaan Oromo accents) exactly as on screen.
 */
import QRCode from "qrcode";
import type { Receipt } from "@/lib/api/pos";
import {
  type Locale,
  type MessageKey,
  type MessageVars,
  translate,
  translateDynamic,
} from "@/lib/i18n";
import { formatDateTime, formatMoney, formatQuantity, paymentMethodLabel } from "@/lib/format";
import { DOTS, EscPos, needsImageMode, type PaperWidth } from "./escpos";

export type Block =
  | {
      kind: "text";
      text: string;
      align?: "left" | "center" | "right";
      bold?: boolean;
      big?: boolean;
    }
  | { kind: "row"; left: string; right: string; bold?: boolean; big?: boolean }
  | { kind: "divider" }
  | { kind: "qr"; data: string }
  | { kind: "feed"; lines: number }
  | { kind: "image"; src: string };

export interface ReceiptPrintOptions {
  locale: Locale;
  qr: boolean;
  /** Printed above the receipt for extra copies. */
  copy?: boolean;
  /** Company logo (data URL) printed at the top, if any. */
  logo?: string | null;
}

const isPositive = (v: string | null | undefined) => Number(v ?? 0) > 0;

export function receiptBlocks(r: Receipt, options: ReceiptPrintOptions): Block[] {
  const t = (key: MessageKey, vars?: MessageVars) => translate(options.locale, key, vars);
  const method = (m: string) =>
    translateDynamic(options.locale, `pos.payment.${m}`, paymentMethodLabel(m));
  const b: Block[] = [];

  if (options.copy)
    b.push({ kind: "text", text: t("printer.receipt.copy"), align: "center", bold: true });
  if (options.logo) b.push({ kind: "image", src: options.logo });
  b.push({ kind: "text", text: r.business.name, align: "center", bold: true, big: true });
  if (r.business.legalName && r.business.legalName !== r.business.name) {
    b.push({ kind: "text", text: r.business.legalName, align: "center" });
  }
  if (r.business.address) b.push({ kind: "text", text: r.business.address, align: "center" });
  if (r.business.phone) {
    b.push({
      kind: "text",
      text: `${t("printer.receipt.phone")}: ${r.business.phone}`,
      align: "center",
    });
  }
  if (r.business.tinNumber) {
    b.push({
      kind: "text",
      text: `${t("printer.receipt.tin")}: ${r.business.tinNumber}`,
      align: "center",
    });
  }
  if (r.header) b.push({ kind: "text", text: r.header, align: "center" });
  b.push({ kind: "divider" });

  if (r.receiptNumber)
    b.push({ kind: "row", left: t("printer.receipt.receipt"), right: r.receiptNumber });
  if (r.invoiceNumber)
    b.push({ kind: "row", left: t("printer.receipt.invoice"), right: r.invoiceNumber });
  b.push({ kind: "row", left: t("printer.receipt.date"), right: formatDateTime(r.date) });
  b.push({ kind: "row", left: t("printer.receipt.branch"), right: r.branch.name });
  b.push({ kind: "row", left: t("printer.receipt.cashier"), right: r.cashier });
  if (r.customer) {
    b.push({ kind: "row", left: t("printer.receipt.customer"), right: r.customer.name });
    if (r.customer.tinNumber) {
      b.push({ kind: "row", left: t("printer.receipt.tin"), right: r.customer.tinNumber });
    }
  }
  if (r.status === "CANCELLED" || r.status === "RETURNED") {
    b.push({
      kind: "text",
      text: t(`printer.receipt.status.${r.status}`),
      align: "center",
      bold: true,
    });
  }
  b.push({ kind: "divider" });

  for (const line of r.lines) {
    b.push({ kind: "text", text: line.productName, bold: true });
    // Package lines: "2 x Crate (24) @ 500.00" — quantity in packages, price of one package.
    const qty = line.packaging
      ? `${formatQuantity(line.quantity)} x ${line.packaging.name} (${formatQuantity(line.packaging.factor)}) @`
      : `${formatQuantity(line.quantity)} x`;
    b.push({
      kind: "row",
      left: `  ${qty} ${formatMoney(line.unitPrice, { symbol: false })}`,
      right: formatMoney(line.total, { symbol: false }),
    });
    if (isPositive(line.discount)) {
      b.push({
        kind: "row",
        left: `  ${t("printer.receipt.discount")}`,
        right: `-${formatMoney(line.discount ?? "0", { symbol: false })}`,
      });
    }
  }
  b.push({ kind: "divider" });

  b.push({
    kind: "row",
    left: t("printer.receipt.subtotal"),
    right: formatMoney(r.totals.subtotal),
  });
  if (isPositive(r.totals.discount)) {
    b.push({
      kind: "row",
      left: t("printer.receipt.discount"),
      right: `-${formatMoney(r.totals.discount)}`,
    });
  }
  if (isPositive(r.totals.tax)) {
    b.push({ kind: "row", left: t("printer.receipt.tax"), right: formatMoney(r.totals.tax) });
  }
  b.push({
    kind: "row",
    left: t("printer.receipt.total"),
    right: formatMoney(r.totals.total),
    bold: true,
    big: true,
  });
  b.push({ kind: "divider" });

  for (const p of r.payments) {
    b.push({ kind: "row", left: method(p.method), right: formatMoney(p.amount) });
    if (p.tendered && Number(p.tendered) !== Number(p.amount)) {
      b.push({
        kind: "text",
        text: `  ${t("printer.receipt.tendered", { amount: formatMoney(p.tendered) })}`,
      });
    }
    if (p.reference) b.push({ kind: "text", text: `  ${p.reference}` });
  }
  b.push({ kind: "row", left: t("printer.receipt.paid"), right: formatMoney(r.totals.paid) });
  if (isPositive(r.totals.change)) {
    b.push({
      kind: "row",
      left: t("printer.receipt.change"),
      right: formatMoney(r.totals.change),
      bold: true,
    });
  }
  if (isPositive(r.totals.balanceDue)) {
    b.push({
      kind: "row",
      left: t("printer.receipt.balanceDue"),
      right: formatMoney(r.totals.balanceDue),
      bold: true,
    });
  }
  for (const tax of r.taxBreakdown) {
    if (!isPositive(tax.tax)) continue;
    b.push({
      kind: "row",
      left: t("printer.receipt.taxRate", {
        rate: Number(tax.rate),
        amount: formatMoney(tax.taxable, { symbol: false }),
      }),
      right: formatMoney(tax.tax, { symbol: false }),
    });
  }

  if (r.footer) {
    b.push({ kind: "divider" });
    b.push({ kind: "text", text: r.footer, align: "center" });
  }
  if (options.qr && (r.receiptNumber || r.invoiceNumber)) {
    b.push({ kind: "feed", lines: 1 });
    b.push({
      kind: "qr",
      data: [r.receiptNumber ?? r.invoiceNumber, r.date, r.totals.total, r.business.tinNumber]
        .filter(Boolean)
        .join("|"),
    });
  }
  return b;
}

export function testBlocks(locale: Locale, deviceName: string): Block[] {
  const t = (key: MessageKey) => translate(locale, key);
  return [
    { kind: "text", text: t("printer.receipt.test"), align: "center", bold: true, big: true },
    { kind: "divider" },
    { kind: "text", text: t("printer.receipt.testBody"), align: "center" },
    { kind: "text", text: "English · አማርኛ · Afaan Oromoo", align: "center" },
    { kind: "row", left: deviceName, right: formatDateTime(new Date()) },
    { kind: "divider" },
    { kind: "qr", data: "TEST-PRINT" },
  ];
}

/** Whether these blocks need image mode (any non-Latin text). */
export function blocksNeedImage(blocks: Block[]): boolean {
  return blocks.some((b) =>
    b.kind === "text"
      ? needsImageMode(b.text)
      : b.kind === "row"
        ? needsImageMode(b.left + b.right)
        : false,
  );
}

// --- Text mode ------------------------------------------------------------------------------

export async function blocksToEscPos(blocks: Block[], paper: PaperWidth): Promise<Uint8Array> {
  const p = new EscPos(paper).init();
  for (const block of blocks) {
    switch (block.kind) {
      case "text":
        p.align(block.align ?? "left")
          .bold(Boolean(block.bold))
          .size(block.big ? 2 : 1);
        p.line(block.text);
        p.size(1).bold(false).align("left");
        break;
      case "row":
        p.bold(Boolean(block.bold));
        if (block.big)
          p.size(2)
            .row(block.left, block.right, Math.floor(p.columns / 2))
            .size(1);
        else p.row(block.left, block.right);
        p.bold(false);
        break;
      case "divider":
        p.divider();
        break;
      case "qr":
        p.align("center")
          .qr(block.data, paper === 58 ? 5 : 7)
          .line()
          .align("left");
        break;
      case "feed":
        p.feed(block.lines);
        break;
      case "image": {
        // Text mode has no images: send just the logo as a small raster.
        const logo = await blocksToRaster([block], paper);
        p.align("left").raster(logo.bits, logo.widthBytes, logo.height);
        break;
      }
    }
  }
  return p.cut().bytes();
}

// --- Image mode -----------------------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't load the logo"));
    img.src = src;
  });
}

function fontFamily(): string {
  const root = getComputedStyle(document.documentElement);
  const ethiopic = root.getPropertyValue("--font-ethiopic").trim();
  const sans = root.getPropertyValue("--font-geist-sans").trim();
  return [sans, ethiopic, "Nyala", "Noto Sans Ethiopic", "Arial", "sans-serif"]
    .filter(Boolean)
    .join(", ");
}

/** Draws the blocks on a canvas the printer's width and returns 1-bit raster data. */
export async function blocksToRaster(blocks: Block[], paper: PaperWidth) {
  const width = DOTS[paper];
  const pad = 6;
  const inner = width - pad * 2;
  const base = paper === 58 ? 21 : 24;
  const family = fontFamily();
  await document.fonts?.load(`${base}px ${family}`, "Aaሀ").catch(() => undefined);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  // Images (the logo) must be loaded before layout.
  const images = new Map<string, HTMLImageElement>();
  for (const block of blocks) {
    if (block.kind === "image" && !images.has(block.src)) {
      const img = await loadImage(block.src).catch(() => null);
      if (img) images.set(block.src, img);
    }
  }

  const font = (big?: boolean, bold?: boolean) =>
    `${bold ? "700" : "400"} ${big ? Math.round(base * 1.45) : base}px ${family}`;

  const wrap = (text: string, max: number): string[] => {
    const lines: string[] = [];
    for (const paragraph of text.split("\n")) {
      let current = "";
      for (const word of paragraph.split(/(\s+)/)) {
        const next = current + word;
        if (ctx.measureText(next.trimEnd()).width <= max || !current.trim()) current = next;
        else {
          lines.push(current.trimEnd());
          current = word.trimStart();
        }
      }
      lines.push(current.trimEnd());
    }
    return lines;
  };

  // Layout pass: compute draw operations and total height.
  type Op =
    | { op: "text"; text: string; x: number; y: number; font: string; align: CanvasTextAlign }
    | { op: "line"; y: number }
    | { op: "qr"; y: number; size: number; data: string }
    | { op: "image"; img: HTMLImageElement; x: number; y: number; w: number; h: number };
  const ops: Op[] = [];
  let y = pad;
  for (const block of blocks) {
    if (block.kind === "text") {
      const f = font(block.big, block.bold);
      ctx.font = f;
      const lh = Math.round((block.big ? base * 1.45 : base) * 1.3);
      const align: CanvasTextAlign =
        block.align === "center" ? "center" : block.align === "right" ? "right" : "left";
      const x = align === "center" ? width / 2 : align === "right" ? width - pad : pad;
      for (const text of wrap(block.text, inner)) {
        ops.push({ op: "text", text, x, y, font: f, align });
        y += lh;
      }
    } else if (block.kind === "row") {
      const f = font(block.big, block.bold);
      ctx.font = f;
      const lh = Math.round((block.big ? base * 1.45 : base) * 1.3);
      const rightWidth = ctx.measureText(block.right).width;
      const lefts = wrap(block.left, Math.max(40, inner - rightWidth - 10));
      lefts.forEach((text, i) => {
        ops.push({ op: "text", text, x: pad, y, font: f, align: "left" });
        if (i === 0)
          ops.push({ op: "text", text: block.right, x: width - pad, y, font: f, align: "right" });
        y += lh;
      });
    } else if (block.kind === "divider") {
      y += 6;
      ops.push({ op: "line", y });
      y += 8;
    } else if (block.kind === "image") {
      const img = images.get(block.src);
      if (img) {
        const maxW = Math.round(inner * 0.7);
        const maxH = paper === 58 ? 110 : 140;
        const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 4);
        const w = Math.round(img.naturalWidth * scale);
        const h = Math.round(img.naturalHeight * scale);
        ops.push({ op: "image", img, x: Math.round((width - w) / 2), y, w, h });
        y += h + 8;
      }
    } else if (block.kind === "qr") {
      const size = paper === 58 ? 180 : 220;
      ops.push({ op: "qr", y, size, data: block.data });
      y += size + 8;
    } else {
      y += block.lines * base;
    }
  }
  const height = Math.ceil(y + pad);

  // Draw pass.
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "top";
  for (const o of ops) {
    if (o.op === "text") {
      ctx.font = o.font;
      ctx.textAlign = o.align;
      ctx.fillText(o.text, o.x, o.y);
    } else if (o.op === "image") {
      ctx.drawImage(o.img, o.x, o.y, o.w, o.h);
    } else if (o.op === "line") {
      for (let x = pad; x < width - pad; x += 8) ctx.fillRect(x, o.y, 5, 2);
    } else {
      const qr = QRCode.create(o.data, { errorCorrectionLevel: "M" });
      const count = qr.modules.size;
      const cell = Math.floor(o.size / count);
      const left = Math.floor((width - cell * count) / 2);
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.modules.get(r, c)) ctx.fillRect(left + c * cell, o.y + r * cell, cell, cell);
        }
      }
    }
  }

  // To 1 bit per dot, MSB first. Text is thresholded (crisp); images are
  // Floyd–Steinberg dithered so logos with shading or gradients print well.
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const lum = new Float32Array(width * height);
  for (let p = 0; p < lum.length; p += 1) {
    lum[p] = 0.299 * pixels[p * 4]! + 0.587 * pixels[p * 4 + 1]! + 0.114 * pixels[p * 4 + 2]!;
  }
  const isImage = new Uint8Array(width * height);
  for (const o of ops) {
    if (o.op !== "image") continue;
    for (let row = o.y; row < Math.min(height, o.y + o.h); row += 1) {
      isImage.fill(1, row * width + o.x, row * width + Math.min(width, o.x + o.w));
    }
  }
  const widthBytes = width / 8;
  const bits = new Uint8Array(widthBytes * height);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const p = row * width + col;
      const value = lum[p]!;
      const black = isImage[p] ? value < 128 : value < 150;
      if (black)
        bits[row * widthBytes + (col >> 3)] =
          bits[row * widthBytes + (col >> 3)]! | (0x80 >> (col & 7));
      if (!isImage[p]) continue;
      const error = value - (black ? 0 : 255);
      if (col + 1 < width && isImage[p + 1]) lum[p + 1]! += (error * 7) / 16;
      if (row + 1 < height) {
        if (col > 0 && isImage[p + width - 1]) lum[p + width - 1]! += (error * 3) / 16;
        if (isImage[p + width]) lum[p + width]! += (error * 5) / 16;
        if (col + 1 < width && isImage[p + width + 1]) lum[p + width + 1]! += error / 16;
      }
    }
  }
  return { bits, widthBytes, height, canvas };
}

export async function blocksToImageEscPos(blocks: Block[], paper: PaperWidth): Promise<Uint8Array> {
  const { bits, widthBytes, height } = await blocksToRaster(blocks, paper);
  return new EscPos(paper).init().align("left").raster(bits, widthBytes, height).cut().bytes();
}
