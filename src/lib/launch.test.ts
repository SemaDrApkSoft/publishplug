import { describe, expect, it } from "vitest";
import { isOverdue, websitePreviewUrl } from "./launch";

describe("launch dates", () => {
  it("marks an unfinished task overdue after its due date", () => {
    expect(isOverdue({ due_date: "2026-12-05", status: "in_progress" }, "2026-12-06")).toBe(true);
    expect(isOverdue({ due_date: "2026-12-06", status: "todo" }, "2026-12-06")).toBe(false);
  });
  it("does not mark completed or undated tasks overdue", () => {
    expect(isOverdue({ due_date: "2026-12-05", status: "done" }, "2026-12-06")).toBe(false);
    expect(isOverdue({ due_date: null, status: "todo" }, "2026-12-06")).toBe(false);
  });
});
describe("website previews", () => {
  it("accepts secure website links", () => {
    expect(websitePreviewUrl(" https://publishplug.lovable.app/book ")).toBe("https://publishplug.lovable.app/book");
  });
  it("rejects unsafe schemes and embedded credentials", () => {
    expect(websitePreviewUrl("javascript:alert(1)")).toBeNull();
    expect(websitePreviewUrl("http://example.com")).toBeNull();
    expect(websitePreviewUrl("https://user:password@example.com")).toBeNull();
    expect(websitePreviewUrl("")).toBeNull();
  });
});