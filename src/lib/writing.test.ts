import { describe, expect, it } from "vitest";
import { allDeliverablesApproved, briefMissing, canStart, countWords } from "./writing";

const base = { fileKinds: [] as string[], manuscriptWords: 0, briefSent: false };

describe("starting a paid book", () => {
  it("idea books start once the brief is sent", () => {
    expect(canStart({ ...base, sourceType: "idea" })).toBe(false);
    expect(canStart({ ...base, sourceType: "idea", briefSent: true })).toBe(true);
  });
  it("manuscript books start with an uploaded file or words written in the app", () => {
    expect(canStart({ ...base, sourceType: "manuscript" })).toBe(false);
    expect(canStart({ ...base, sourceType: "manuscript", fileKinds: ["manuscript"] })).toBe(true);
    expect(canStart({ ...base, sourceType: "manuscript", manuscriptWords: 120 })).toBe(true);
  });
  it("audio and interview books need recordings", () => {
    expect(canStart({ ...base, sourceType: "audio", fileKinds: ["reference"] })).toBe(false);
    expect(canStart({ ...base, sourceType: "interview", fileKinds: ["audio"] })).toBe(true);
  });
  it("monographs need the monograph uploaded", () => {
    expect(canStart({ ...base, sourceType: "monograph", manuscriptWords: 500 })).toBe(false);
    expect(canStart({ ...base, sourceType: "monograph", fileKinds: ["manuscript"] })).toBe(true);
  });
});

describe("book brief", () => {
  it("needs the pitch, audience and key message", () => {
    expect(briefMissing({ pitch: "A love story", audience: " " })).toHaveLength(2);
    expect(briefMissing({ pitch: "A", audience: "B", message: "C" })).toEqual([]);
  });
});

describe("approving team files", () => {
  it("waits for the latest revision of each deliverable", () => {
    const old = { kind: "cover", version: 1, review_status: "changes" };
    const latest = { kind: "cover", version: 2, review_status: "approved" };
    const interior = { kind: "interior", version: 1, review_status: "approved" };
    expect(allDeliverablesApproved([old, latest, interior])).toBe(true);
    expect(allDeliverablesApproved([old, { ...latest, review_status: null }, interior])).toBe(false);
    expect(allDeliverablesApproved([old, latest, { ...latest, review_status: null }])).toBe(false);
  });

  it("only when every team file is approved", () => {
    expect(allDeliverablesApproved([])).toBe(false);
    expect(allDeliverablesApproved([{ kind: "cover", review_status: "approved" }, { kind: "manuscript", review_status: null }])).toBe(true);
    expect(allDeliverablesApproved([{ kind: "cover", review_status: "approved" }, { kind: "interior", review_status: "changes" }])).toBe(false);
  });
});

describe("word count", () => {
  it("counts words", () => {
    expect(countWords("  Hello, world — it’s me  ")).toBe(4);
  });
});
