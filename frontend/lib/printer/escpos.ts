/**
 * ESC/POS command builder for 58 mm / 80 mm thermal receipt printers (the
 * common language of portable Bluetooth printers).
 *
 * Text is sent in code page 437/ASCII, so it is limited to Latin characters:
 * anything else is transliterated or replaced. Receipts with other scripts
 * (Amharic) are printed as an image instead; see render.ts.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export type Align = "left" | "center" | "right";

/** Characters per line at normal size (font A). */
export const COLUMNS = { 58: 32, 80: 48 } as const;
/** Printable dots per line. */
export const DOTS = { 58: 384, 80: 576 } as const;
export type PaperWidth = keyof typeof COLUMNS;

const REPLACEMENTS: Record<string, string> = {
  "–": "-",
  "—": "-",
  "−": "-",
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "…": "...",
  "·": "-",
  "•": "*",
  "×": "x",
  "→": "->",
  " ": " ",
};

/** Plain ASCII for the printer's text mode (accents stripped, unknown symbols → "?"). */
export function toPrintable(text: string): string {
  return text
    .replace(/[–—−‘’“”…·•×→ ]/g, (c) => REPLACEMENTS[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e\n]/g, "?");
}

/** True when the text needs more than the printer's built-in Latin characters. */
export function needsImageMode(text: string): boolean {
  return /[^\x00-\x7f–—−‘’“”…·•×→ À-ſ]/.test(text);
}

/** Splits text into lines of at most `width` characters, breaking at spaces where possible. */
function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    for (let piece = word; piece.length > 0; piece = piece.slice(width)) {
      const chunk = piece.slice(0, width);
      if (!current) current = chunk;
      else if (current.length + 1 + chunk.length <= width) current += ` ${chunk}`;
      else {
        lines.push(current);
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export class EscPos {
  private chunks: number[] = [];

  constructor(readonly paper: PaperWidth = 58) {}

  get columns(): number {
    return COLUMNS[this.paper];
  }

  private push(...bytes: number[]) {
    for (const b of bytes) this.chunks.push(b);
    return this;
  }

  init() {
    // Reset, then select code page 437 (USA, standard Europe).
    return this.push(ESC, 0x40, ESC, 0x74, 0);
  }

  align(align: Align) {
    return this.push(ESC, 0x61, align === "left" ? 0 : align === "center" ? 1 : 2);
  }

  bold(on: boolean) {
    return this.push(ESC, 0x45, on ? 1 : 0);
  }

  /** 1 = normal, 2 = double width and height. */
  size(scale: 1 | 2) {
    return this.push(GS, 0x21, scale === 2 ? 0x11 : 0x00);
  }

  text(value: string) {
    for (const ch of toPrintable(value)) this.chunks.push(ch.charCodeAt(0));
    return this;
  }

  line(value = "") {
    return this.text(value).push(LF);
  }

  /** Left and right text on one line, the left side truncated or wrapped to fit. */
  row(left: string, right: string, columns = this.columns) {
    const r = toPrintable(right);
    const l = toPrintable(left);
    if (l.length + r.length + 1 <= columns) return this.line(l.padEnd(columns - r.length) + r);
    // Too long for one line: wrap the left text at spaces, right value on the last line.
    const lines = wrapWords(l, columns);
    const last = lines.pop() ?? "";
    for (const line of lines) this.line(line);
    if (last.length + r.length + 1 <= columns)
      return this.line(last.padEnd(columns - r.length) + r);
    return this.line(last).line(r.padStart(columns));
  }

  divider(char = "-") {
    return this.line(char.repeat(this.columns));
  }

  feed(lines = 1) {
    return this.push(ESC, 0x64, Math.max(0, Math.min(255, lines)));
  }

  /** Native QR code (GS ( k); supported by most ESC/POS printers. */
  qr(data: string, moduleSize = 6) {
    const bytes = new TextEncoder().encode(data);
    const len = bytes.length + 3;
    this.push(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00); // model 2
    this.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.max(1, Math.min(16, moduleSize))); // size
    this.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31); // error correction M
    this.push(GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30, ...bytes); // store
    return this.push(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30); // print
  }

  /**
   * Monochrome raster image (GS v 0). `bits` is row-major, 1 bit per dot,
   * `widthBytes` bytes per row. Sent in bands so small printers' buffers cope.
   */
  raster(bits: Uint8Array, widthBytes: number, height: number, band = 128) {
    for (let y = 0; y < height; y += band) {
      const h = Math.min(band, height - y);
      this.push(GS, 0x76, 0x30, 0, widthBytes & 0xff, widthBytes >> 8, h & 0xff, h >> 8);
      const slice = bits.subarray(y * widthBytes, (y + h) * widthBytes);
      for (const b of slice) this.chunks.push(b);
    }
    return this;
  }

  /** Feed paper past the tear bar and cut where supported (ignored by most mini printers). */
  cut() {
    return this.feed(4).push(GS, 0x56, 0x42, 0);
  }

  bytes(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}
