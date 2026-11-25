import { describe, expect, it } from "vitest";
import { coverSize, printReady, spineWidth, PRINT_CHECKS } from "./print";

describe("print maths", () => {
  it("cream paper spine for 200 pages is 0.5in", () => expect(spineWidth(200, "cream")).toBe(0.5));
  it("white paper spine for 300 pages", () => expect(spineWidth(300, "white")).toBe(0.676));
  it("6x9 paperback cover, 200 cream pages", () => {
    expect(coverSize("6x9", "cream", "paperback", 200)).toEqual({ spine: 0.5, width: 12.75, height: 9.25, spineText: true });
  });
  it("hardcover adds wrap and hinges", () => {
    const c = coverSize("6x9", "cream", "hardcover", 200);
    expect(c.width).toBe(14.55);
    expect(c.height).toBe(10.25);
  });
  it("no spine text under 100 pages", () => expect(coverSize("5x8", "white", "paperback", 99).spineText).toBe(false));
  it("print-ready only when all checks ticked", () => {
    const all = Object.fromEntries(PRINT_CHECKS.map((c) => [c.id, true]));
    expect(printReady(all)).toBe(true);
    expect(printReady({ ...all, proof: false })).toBe(false);
  });
});
