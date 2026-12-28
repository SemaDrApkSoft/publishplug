import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/books";
import { printSpecsQuery } from "@/lib/workspace";
import { PrintPrep } from "./print-prep";

const { upsert } = vi.hoisted(() => ({
  upsert: vi.fn().mockResolvedValue({ error: null }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ upsert }) },
}));
vi.mock("@/lib/workspace", () => ({
  printSpecsQuery: (id: string) => ({
    queryKey: ["print-specs", id],
    queryFn: async () => null,
    staleTime: Infinity,
  }),
}));

const project = {
  id: "test-book",
  trim_size: "6x9",
  paper: "white",
  binding: "paperback",
  page_count_est: 150,
  word_count: 40_000,
} as Project;

describe("Print prep page count", () => {
  let host: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    upsert.mockClear();
    queryClient = new QueryClient();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    queryClient.clear();
    host.remove();
    vi.unstubAllGlobals();
  });

  async function render(paidPageCount: number | null, savedPageCount?: number) {
    queryClient.setQueryData(printSpecsQuery(project.id).queryKey, savedPageCount === undefined ? null : {
      project_id: project.id,
      trim_size: project.trim_size,
      paper: project.paper,
      binding: project.binding,
      page_count: savedPageCount,
      checks: { proof: true },
      updated_at: "2026-01-01T00:00:00Z",
      updated_by: null,
    });
    await act(() => root.render(
      <QueryClientProvider client={queryClient}>
        <PrintPrep project={project} paidPageCount={paidPageCount} readOnly={false} />
      </QueryClientProvider>,
    ));
    return host.querySelector('input[aria-label="Page count"]');
  }

  it("starts with the paid count and sizes the spine from it", async () => {
    expect(await render(182)).toHaveValue(182);
    expect(host).toHaveTextContent('0.410"');
    expect(upsert).not.toHaveBeenCalled();
  });

  it("keeps the estimate for books without a paid print run", async () => {
    expect(await render(null)).toHaveValue(150);
  });

  it("keeps saved production specs and lets the user restore the paid count", async () => {
    const pageCount = await render(182, 190);
    expect(pageCount).toHaveValue(190);
    expect(host).toHaveTextContent("The current print specs use 190 pages.");
    expect(upsert).not.toHaveBeenCalled();
    const restore = [...host.querySelectorAll("button")].find((button) => button.textContent === "Use paid page count");
    expect(restore).toBeDefined();
    await act(async () => restore?.click());
    expect(pageCount).toHaveValue(182);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ page_count: 182, checks: { proof: true } }));
  });
});
