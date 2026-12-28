import { describe, expect, it } from "vitest";
import { normalizeIsbn, publishingChecks, publishingComplete, PUBLISHING_CHECKS } from "./publishing";

describe("ISBN records", () => {
  it("accepts a valid ISBN-13 with separators", () => {
    expect(normalizeIsbn("978-0-306-40615-7")).toBe("9780306406157");
  });
  it("rejects invalid checksums and non-ISBN identifiers", () => {
    expect(normalizeIsbn("9780306406158")).toBeNull();
    expect(normalizeIsbn("1230306406157")).toBeNull();
    expect(normalizeIsbn("")).toBeNull();
  });
});
describe("shared publishing checklist", () => {
  it("requires every check rather than a partial or truthy value", () => {
    expect(publishingComplete({ metadata: true })).toBe(false);
    const checks = Object.fromEntries(PUBLISHING_CHECKS.map(({ id }) => [id, true]));
    expect(publishingComplete(checks)).toBe(true);
    expect(publishingComplete({ ...checks, proof: "true" })).toBe(false);
  });
  it("preserves the AI declaration when another checklist item changes", () => {
    const saved = publishingChecks({ ai_declaration: true, proof: false });
    expect(publishingChecks({ ...saved, proof: true })["ai_declaration"]).toBe(true);

    const base = Object.fromEntries(PUBLISHING_CHECKS.map(({ id }) => [id, true]));
    expect(publishingComplete(base, true)).toBe(false);
    expect(publishingComplete({ ...base, ai_declaration: true }, true)).toBe(true);
  });
});
