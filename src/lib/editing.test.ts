import { describe, expect, it } from "vitest";
import { orderedEditingServices } from "./editing";

describe("editing services on a paid order", () => {
  it("includes package copy editing once alongside paid standalone services", () => {
    expect(
      orderedEditingServices([
        { service_code: "pkg_print", status: "paid" },
        { service_code: "edit_line", status: "in_progress" },
        { service_code: "edit_copy", status: "delivered" },
        { service_code: "proofreading", status: "quoted" },
      ]),
    ).toEqual(["edit_line", "edit_copy"]);
  });

  it("excludes unpaid packages and unrelated services", () => {
    expect(
      orderedEditingServices([
        { service_code: "pkg_ebook", status: "quoted" },
        { service_code: "ghostwriting", status: "paid" },
        { service_code: "cover_design", status: "approved" },
      ]),
    ).toEqual([]);
  });
});
