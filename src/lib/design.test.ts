import { describe, expect, it } from "vitest";
import {
  canOpenDesign,
  hasFavouriteForEachType,
  isDesignFile,
  previewType,
  waitingForFinalDesigns,
  type DesignChoice,
} from "./design";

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

describe("design choices", () => {
  const samples = [
    { id: "cover-a", design_type: "cover" },
    { id: "cover-b", design_type: "cover" },
    { id: "layout", design_type: "interior" },
  ] as const;
  const cover: DesignChoice = {
    project_id: "book",
    design_type: "cover",
    sample_id: "cover-b",
    note: "",
    confirmed_at: "2026-01-02T00:00:00Z",
  };
  const layout: DesignChoice = { ...cover, design_type: "interior", sample_id: "layout" };

  it("requires a current favourite for every offered type, including legacy samples", () => {
    expect(hasFavouriteForEachType([...samples], [cover])).toBe(false);
    expect(hasFavouriteForEachType([...samples], [cover, layout])).toBe(true);
    expect(hasFavouriteForEachType([...samples, { id: "untyped" }], [cover, layout])).toBe(false);
    expect(
      hasFavouriteForEachType([...samples], [{ ...cover, sample_id: "removed" }, layout]),
    ).toBe(false);
  });

  it("waits for each matching final design delivered after confirmation", () => {
    const oldCover = { kind: "cover", created_at: "2026-01-01T00:00:00Z" };
    const newCover = { ...oldCover, created_at: "2026-01-03T00:00:00Z" };
    expect(waitingForFinalDesigns([{ ...cover, confirmed_at: null }], [])).toBe(false);
    expect(waitingForFinalDesigns([cover], [oldCover])).toBe(true);
    expect(waitingForFinalDesigns([cover, layout], [newCover])).toBe(true);
    expect(
      waitingForFinalDesigns([cover, layout], [newCover, { ...newCover, kind: "interior" }]),
    ).toBe(false);
  });
});
