import { describe, expect, it } from "vitest";
import {
  canAddTranscript,
  canEditTranscript,
  canReviewTranscript,
  canSendTranscript,
  isTranscriptSource,
} from "./transcripts";

describe("transcript workspace availability", () => {
  it("is available for audio and interview books only", () => {
    expect(isTranscriptSource("audio")).toBe(true);
    expect(isTranscriptSource("interview")).toBe(true);
    expect(isTranscriptSource("manuscript")).toBe(false);
    expect(isTranscriptSource("idea")).toBe(false);
    expect(isTranscriptSource("monograph")).toBe(false);
  });
});

describe("transcript editing and review", () => {
  it("lets the team edit drafts, sent text and requested changes, but not approved or added text", () => {
    expect(canEditTranscript("draft", true)).toBe(true);
    expect(canEditTranscript("in_review", true)).toBe(true);
    expect(canEditTranscript("changes_requested", true)).toBe(true);
    expect(canEditTranscript("approved", true)).toBe(false);
    expect(canEditTranscript("added", true)).toBe(false);
  });

  it("does not let authors edit the team's transcript text", () => {
    expect(canEditTranscript("draft", false)).toBe(false);
    expect(canEditTranscript("in_review", false)).toBe(false);
  });

  it("lets only the author review text sent by the team", () => {
    expect(canReviewTranscript("in_review", false)).toBe(true);
    expect(canReviewTranscript("draft", false)).toBe(false);
    expect(canReviewTranscript("approved", false)).toBe(false);
    expect(canReviewTranscript("in_review", true)).toBe(false);
  });

  it("requires transcript text before sending for review", () => {
    expect(canSendTranscript("draft", "A complete answer.", true)).toBe(true);
    expect(canSendTranscript("draft", "  ", true)).toBe(false);
    expect(canSendTranscript("approved", "Already approved", true)).toBe(false);
  });
});

describe("adding a transcript to the manuscript", () => {
  it("allows the team to add approved text", () => {
    expect(canAddTranscript("approved", true)).toBe(true);
  });

  it("does not allow unapproved, already added, or author-initiated additions", () => {
    expect(canAddTranscript("draft", true)).toBe(false);
    expect(canAddTranscript("in_review", true)).toBe(false);
    expect(canAddTranscript("changes_requested", true)).toBe(false);
    expect(canAddTranscript("added", true)).toBe(false);
    expect(canAddTranscript("approved", false)).toBe(false);
  });
});
