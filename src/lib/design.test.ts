import { describe, expect, it } from "vitest";
import { canOpenDesign, isDesignFile, previewType } from "./design";

describe("design availability", () => {
  it("lets the team open Design before uploading", () => {
    expect(canOpenDesign([], true)).toBe(true);
  });
  it("unlocks the author's Design section once a proposal is sent, even before approval", () => {
    expect(canOpenDesign([], false)).toBe(false);
    expect(canOpenDesign([{ kind: "manuscript" }], false)).toBe(false);
    expect(canOpenDesign([{ kind: "design_sample" }], false)).toBe(true);
  });
  it("unlocks Design for finished cover and interior uploads", () => {
    expect(canOpenDesign([{ kind: "cover" }], false)).toBe(true);
    expect(canOpenDesign([{ kind: "interior" }], false)).toBe(true);
    expect(isDesignFile({ kind: "audio" })).toBe(false);
  });
});

describe("design previews", () => {
  it("previews images and PDF files, with download for other formats", () => {
    expect(previewType("Cover.PNG")).toBe("image");
    expect(previewType("Interior.pdf")).toBe("pdf");
    expect(previewType("Book.epub")).toBe("download");
  });
});