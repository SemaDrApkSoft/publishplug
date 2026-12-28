import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { OrderRow, Project } from "@/lib/books";
import { MAX_PRINT_COPIES, MAX_PRINT_PAGES, MAX_PRINT_UNIT_MINOR, formatMoney, pricePrintRun } from "@/lib/pricing";

type PrintRunQuoteProps = {
  project: Project;
  rate: Tables<"book_print_rates"> | null;
  line: OrderRow | undefined;
  isAuthor: boolean;
  isStaff: boolean;
  locked: boolean;
  onChange: () => Promise<unknown>;
};

function parseNaira(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const minor = Math.round(Number(value) * 100);
  return minor <= MAX_PRINT_UNIT_MINOR ? minor : null;
}

export function PrintRunQuote({ project, rate, line, isAuthor, isStaff, locked, onChange }: PrintRunQuoteProps) {
  const [pageInput, setPageInput] = useState<string>();
  const [copiesInput, setCopiesInput] = useState<string>();
  const [copyRateInput, setCopyRateInput] = useState<string>();
  const [pageRateInput, setPageRateInput] = useState<string>();
  const [saving, setSaving] = useState(false);

  const pages = pageInput ?? String(line?.print_page_count ?? (project.page_count_est || ""));
  const copies = copiesInput ?? String(line?.quantity ?? "");
  const copyRate = copyRateInput ?? String(rate ? rate.per_copy_minor / 100 : "");
  const pageRate = pageRateInput ?? String(rate ? rate.per_page_minor / 100 : "");
  const validRate = rate && rate.trim_size === project.trim_size && rate.paper === project.paper && rate.binding === project.binding;
  const estimate = validRate ? pricePrintRun(rate.per_copy_minor, rate.per_page_minor, Number(pages), Number(copies)) : null;
  const isSaved = !!line && Number(pages) === line.print_page_count && Number(copies) === Number(line.quantity) &&
    estimate?.unitMinor === Math.round(Number(line.unit_price) * 100);
  const disabled = locked || saving;

  async function save(action: () => PromiseLike<{ error: { message: string } | null }>, success: string) {
    setSaving(true);
    try {
      const { error } = await action();
      if (error) {
        toast.error(error.message);
        return false;
      }
      await onChange();
      toast.success(success);
      return true;
    } catch {
      toast.error("Couldn’t refresh the print quote. Reload the quote before checking out.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveRate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const perCopy = parseNaira(copyRate);
    const perPage = parseNaira(pageRate);
    if (perCopy === null || perPage === null || perCopy + perPage === 0) {
      toast.error("Enter the naira rates to price this print run.");
      return;
    }
    if (await save(() => supabase.rpc("set_book_print_rate", {
      p_book: project.id, p_per_copy_minor: perCopy, p_per_page_minor: perPage,
    }), "Print rates saved")) {
      setCopyRateInput(undefined);
      setPageRateInput(undefined);
    }
  }

  async function addRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!estimate) return;
    if (await save(() => supabase.rpc("set_book_print_run", {
      p_book: project.id, p_pages: Number(pages), p_copies: Number(copies), p_expected_unit_minor: estimate.unitMinor,
    }), "Print run saved to your quote")) {
      setPageInput(undefined);
      setCopiesInput(undefined);
    }
  }

  async function removeRun() {
    if (await save(() => supabase.rpc("set_book_print_run", { p_book: project.id, p_copies: 0 }), "Print run removed")) {
      setPageInput(undefined);
      setCopiesInput(undefined);
    }
  }

  return (
    <section aria-labelledby="print-quote-heading" className="mt-6 space-y-4 rounded-2xl border border-border bg-paper p-4 sm:p-5">
      <div>
        <h3 id="print-quote-heading" className="text-lg font-semibold">Print pricing</h3>
        <p className="mt-1 text-sm capitalize text-muted-foreground">
          {project.trim_size.replace("x", " × ")}&nbsp;in · {project.binding} · {project.paper} paper
        </p>
      </div>
      {!validRate && <p className="text-sm text-muted-foreground">The team needs to price these print specifications before we can calculate your run.</p>}
      {isStaff && (
        <form onSubmit={saveRate} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="print-copy-rate">Cover and binding per copy (₦)</Label>
              <Input id="print-copy-rate" type="number" min={0} step="0.01" required
                disabled={disabled} value={copyRate} onChange={(event) => setCopyRateInput(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="print-page-rate">Interior per page (₦)</Label>
              <Input id="print-page-rate" type="number" min={0} step="0.01" required
                disabled={disabled} value={pageRate} onChange={(event) => setPageRateInput(event.target.value)} />
            </div>
          </div>
          <Button type="submit" variant="outline" disabled={disabled}>Save print rates</Button>
        </form>
      )}
      {isAuthor && validRate && (
        <form onSubmit={addRun} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="print-run-pages">Pages per copy</Label>
              <Input id="print-run-pages" type="number" min={1} max={MAX_PRINT_PAGES} step={1} required
                disabled={disabled} value={pages} onChange={(event) => setPageInput(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="print-run-copies">Number of copies</Label>
              <Input id="print-run-copies" type="number" min={1} max={MAX_PRINT_COPIES} step={1} required
                disabled={disabled} value={copies} placeholder="200" onChange={(event) => setCopiesInput(event.target.value)} />
            </div>
          </div>
          {estimate && (
            <dl aria-live="polite" className="space-y-2 border-t border-border pt-3 text-sm tabular-nums">
              <div className="flex justify-between gap-3"><dt>Cost per copy</dt><dd>{formatMoney(estimate.unitMinor / 100, 2)}</dd></div>
              <div className="flex justify-between gap-3 font-semibold"><dt>Print total</dt><dd>{formatMoney(estimate.totalMinor / 100, 2)}</dd></div>
            </dl>
          )}
          {isSaved ? <p className="text-sm text-muted-foreground">This print run is included in your quote.</p> : (
            <Button type="submit" variant="outline" disabled={disabled || !estimate}>
              {line ? "Update print run in quote" : "Add print run to quote"}
            </Button>
          )}
          {line && <Button type="button" variant="ghost" disabled={disabled} onClick={() => void removeRun()}>Remove print run</Button>}
        </form>
      )}
      {locked && <p className="text-sm text-muted-foreground">Print pricing is locked while a payment or deletion is in progress.</p>}
    </section>
  );
}
