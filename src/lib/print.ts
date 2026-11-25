/** Print cover maths (inches). Pure — tested in print.test.ts. */
export const TRIM_SIZES = {
  "5x8": { label: '5" × 8"', w: 5, h: 8 },
  "5.5x8.5": { label: '5.5" × 8.5"', w: 5.5, h: 8.5 },
  "6x9": { label: '6" × 9"', w: 6, h: 9 },
  "8.5x11": { label: '8.5" × 11"', w: 8.5, h: 11 },
} as const;
export type TrimSize = keyof typeof TRIM_SIZES;

/** Thickness per page (inches) by paper. */
export const PAPERS = {
  white: { label: "White paper", perPage: 0.002252 },
  cream: { label: "Cream paper", perPage: 0.0025 },
  color: { label: "Colour paper", perPage: 0.002347 },
} as const;
export type Paper = keyof typeof PAPERS;

export const BINDINGS = { paperback: "Paperback", hardcover: "Hardcover" } as const;
export type Binding = keyof typeof BINDINGS;

export const BLEED = 0.125;
/** Hardcover case wrap around the board edge, and hinge on each side of the spine. */
export const HARDCOVER_WRAP = 0.625;
export const HARDCOVER_HINGE = 0.4;
/** Below this page count the spine is too thin for text. */
export const MIN_SPINE_TEXT_PAGES = 100;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function spineWidth(pages: number, paper: Paper) {
  return r3(Math.max(0, pages) * PAPERS[paper].perPage);
}

export function coverSize(trim: TrimSize, paper: Paper, binding: Binding, pages: number) {
  const t = TRIM_SIZES[trim];
  const spine = spineWidth(pages, paper);
  const edge = binding === "hardcover" ? HARDCOVER_WRAP : BLEED;
  const hinge = binding === "hardcover" ? HARDCOVER_HINGE * 2 : 0;
  return {
    spine,
    width: r3(t.w * 2 + spine + hinge + edge * 2),
    height: r3(t.h + edge * 2),
    spineText: pages >= MIN_SPINE_TEXT_PAGES,
  };
}

export const toMm = (inches: number) => Math.round(inches * 25.4 * 10) / 10;

export const PRINT_CHECKS = [
  { id: "specs", label: "Trim size, paper and page count agreed", who: "Author" },
  { id: "front", label: "Front cover design approved", who: "Author" },
  { id: "back", label: "Back cover blurb and author bio final", who: "Author" },
  { id: "spine", label: "Spine sized to the final page count", who: "Team" },
  { id: "bleed", label: "Cover and interior include bleed", who: "Team" },
  { id: "fonts", label: "Fonts embedded, images at 300 dpi", who: "Team" },
  { id: "barcode", label: "ISBN barcode placed on back cover", who: "Team" },
  { id: "proof", label: "Printed proof checked", who: "Author" },
] as const;

export function printReady(checks: Record<string, boolean>) {
  return PRINT_CHECKS.every((c) => checks[c.id]);
}
