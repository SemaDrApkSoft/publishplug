import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Project } from "@/lib/books";
import { estimatePageCount } from "@/lib/pricing";
import { printSpecsQuery } from "@/lib/workspace";
import {
  BINDINGS, PAPERS, PRINT_CHECKS, TRIM_SIZES, coverSize, printReady, toMm,
  type Binding, type Paper, type TrimSize,
} from "@/lib/print";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Spec = { trim_size: TrimSize; paper: Paper; binding: Binding; page_count: number; checks: Record<string, boolean> };
export function PrintPrep({ project, paidPageCount, readOnly }: {
  project: Project;
  paidPageCount: number | null;
  readOnly: boolean;
}) {
  const qc = useQueryClient();
  const projectId = project.id;
  const { data, isLoading } = useQuery(printSpecsQuery(projectId));
  const [spec, setSpec] = useState<Spec>(() => ({
    trim_size: Object.hasOwn(TRIM_SIZES, project.trim_size) ? project.trim_size as TrimSize : "6x9",
    paper: project.paper === "cream" ? "cream" : "white",
    binding: project.binding === "hardcover" ? "hardcover" : "paperback",
    page_count: paidPageCount ?? Math.min(2000, Math.max(1, project.page_count_est || estimatePageCount(project.word_count) || 200)),
    checks: {},
  }));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setSpec({ ...(data as unknown as Spec), checks: (data.checks ?? {}) as Record<string, boolean> });
  }, [data]);

  async function save(next: Spec) {
    setSpec(next);
    setSaving(true);
    const { error } = await supabase.from("print_specs").upsert({ project_id: projectId, ...next });
    setSaving(false);
    if (error) { toast.error("Couldn't save print details. Update a field to retry."); return; }
    void qc.invalidateQueries({ queryKey: ["print-specs", projectId] });
  }

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-muted" />;
  const c = coverSize(spec.trim_size, spec.paper, spec.binding, spec.page_count);
  const ready = printReady(spec.checks);
  const done = PRINT_CHECKS.filter((x) => spec.checks[x.id]).length;
  const fmt = (n: number) => `${n.toFixed(3)}" (${toMm(n)} mm)`;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="rounded-2xl border border-border p-5">
        <h3 className="text-lg font-medium">Cover size calculator</h3>
        {paidPageCount !== null ? (
          <div className="mt-1 space-y-2 text-sm text-muted-foreground">
            <p>Your paid print order includes {paidPageCount} pages per copy.</p>
            {spec.page_count !== paidPageCount && (
              <>
                <p>The current print specs use {spec.page_count} pages.</p>
                {!readOnly && <Button type="button" variant="outline" size="sm" disabled={saving}
                  onClick={() => void save({ ...spec, page_count: paidPageCount })}>Use paid page count</Button>}
              </>
            )}
          </div>
        ) : !data && <p className="mt-1 text-sm text-muted-foreground">Starting with the print choices from your order.</p>}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Trim size">
            <Select disabled={readOnly || saving} value={spec.trim_size} onValueChange={(v) => save({ ...spec, trim_size: v as TrimSize })}>
              <SelectTrigger aria-label="Trim size"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(TRIM_SIZES).map(([k, t]) => <SelectItem key={k} value={k}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Paper">
            <Select disabled={readOnly || saving} value={spec.paper} onValueChange={(v) => save({ ...spec, paper: v as Paper })}>
              <SelectTrigger aria-label="Paper"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(PAPERS).map(([k, p]) => <SelectItem key={k} value={k}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Binding">
            <Select disabled={readOnly || saving} value={spec.binding} onValueChange={(v) => save({ ...spec, binding: v as Binding })}>
              <SelectTrigger aria-label="Binding"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(BINDINGS).map(([k, b]) => <SelectItem key={k} value={k}>{b}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="Page count">
            <Input
              aria-label="Page count" type="number" min={1} max={2000} disabled={readOnly || saving}
              value={spec.page_count}
              onChange={(e) => setSpec({ ...spec, page_count: Math.min(2000, Math.max(1, Number(e.target.value) || 1)) })}
              onBlur={() => save(spec)}
            />
          </Field>
        </div>
        <dl className="mt-6 grid gap-3 rounded-xl bg-muted p-4 text-sm">
          <Row k="Spine width" v={fmt(c.spine)} />
          <Row k="Full cover width" v={fmt(c.width)} />
          <Row k="Full cover height" v={fmt(c.height)} />
          <Row k="Spine text" v={c.spineText ? "Yes, title can go on the spine" : "Too thin — keep the spine blank"} />
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          Includes bleed{spec.binding === "hardcover" ? ", board wrap and hinges" : ""}. Final sizes come from the printer's template.
          {saving ? " Saving…" : ""}
        </p>
      </div>

      <div className="rounded-2xl border border-border p-5">
        <div className="flex items-baseline justify-between">
          <h3 className="text-lg font-medium">Print-ready checklist</h3>
          <span className={ready ? "text-sm font-medium text-primary" : "text-sm text-muted-foreground"}>
            {ready ? "Ready for print" : `${done} of ${PRINT_CHECKS.length} done`}
          </span>
        </div>
        <ul className="mt-4 space-y-3">
          {PRINT_CHECKS.map((x) => (
            <li key={x.id} className="flex items-start gap-3">
              <Checkbox
                id={`pc-${x.id}`} disabled={readOnly || saving} checked={!!spec.checks[x.id]}
                onCheckedChange={(v) => save({ ...spec, checks: { ...spec.checks, [x.id]: v === true } })}
              />
              <Label htmlFor={`pc-${x.id}`} className="flex-1 font-normal leading-snug">
                {x.label} <span className="text-xs text-muted-foreground">· {x.who}</span>
              </Label>
            </li>
          ))}
        </ul>
        {!readOnly && !saving && !ready && (
          <Button variant="outline" size="sm" className="mt-5" onClick={() => save({ ...spec, checks: {} })}>Clear ticks</Button>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="grid gap-1.5"><Label>{label}</Label>{children}</div>;
}
function Row({ k, v }: { k: string; v: string }) {
  return <div className="flex justify-between gap-4"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd></div>;
}
