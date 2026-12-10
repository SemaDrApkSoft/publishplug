import { describe, expect, it } from "vitest";
import { canAddTranscript, canApproveTranscript, canEditTranscript, isTranscriptSource, visibleToAuthor } from "./transcripts";

describe("transcript workspace availability", () => {
  it("is for audio and interview books only", () => {
    expect(isTranscriptSource("audio")).toBe(true);
    expect(isTranscriptSource("interview")).toBe(true);
    expect(isTranscriptSource("manuscript")).toBe(false);
    expect(isTranscriptSource("monograph")).toBe(false);
  });
});

describe("team approval", () => {
  it("only the team approves, and only text that isn't empty", () => {
    expect(canApproveTranscript("draft", "Some words", true)).toBe(true);
    expect(canApproveTranscript("draft", "  ", true)).toBe(false);
    expect(canApproveTranscript("draft", "Some words", false)).toBe(false);
  });
  it("authors never edit; added transcripts are locked", () => {
    expect(canEditTranscript("draft", false)).toBe(false);
    expect(canEditTranscript("approved", true)).toBe(true);
    expect(canEditTranscript("added", true)).toBe(false);
  });
  it("authors only see approved or added transcripts", () => {
    expect(visibleToAuthor("draft")).toBe(false);
    expect(visibleToAuthor("approved")).toBe(true);
    expect(visibleToAuthor("added")).toBe(true);
  });
});

describe("adding to the manuscript", () => {
  it("only approved text, only by the team, only once", () => {
    expect(canAddTranscript("approved", true)).toBe(true);
    expect(canAddTranscript("draft", true)).toBe(false);
    expect(canAddTranscript("added", true)).toBe(false);
    expect(canAddTranscript("approved", false)).toBe(false);
  });
});
