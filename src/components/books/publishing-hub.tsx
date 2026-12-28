import { useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { BookOpenCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Project, ProjectFile } from "@/lib/books";
import { publishingQuery } from "@/lib/publishing-data";
import { publishingChecklist, publishingChecks } from "@/lib/publishing";
import { allDeliverablesApproved } from "@/lib/writing";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { IsbnPanel } from "./isbn-panel";
import { StoreSubmissions } from "./store-submissions";

export function PublishingHub({ project, files, isStaff, onChange }: { project: Project; files: ProjectFile[]; isStaff: boolean; onChange: () => Promise<unknown> }) {
  const { data } = useSuspenseQuery(publishingQuery(project.id));
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const checks = publishingChecks(project.publishing_checks);
  const rows = publishingChecklist(project.ai_assisted);
  const derived: Record<string, boolean> = {
    files: allDeliverablesApproved(files),
  };
  if (data.requests.length) derived["identifiers"] = data.requests.every((request) => request.status === "assigned" && !!request.isbn &&
    (!["hardcover", "paperback"].includes(request.format) || !!request.barcode_file_id));
  if (data.stores.length) derived["stores"] = data.stores.every((store) => store.status === "submitted" || store.status === "live");
  const checked = { ...checks, ...derived };
  const done = rows.filter(({ id }) => checked[id]).length;
  const complete = done === rows.length;
  const refresh = async () => { await Promise.all([onChange(), qc.invalidateQueries({ queryKey: ["publishing", project.id] })]); };
  async function check(id: string, value: boolean) {
    setSaving(true);
    try {
      const { error } = await supabase.from("projects").update({ publishing_checks: { ...checks, [id]: value } }).eq("id", project.id);
      if (error) throw error;
      await onChange();
    } catch { toast.error("Couldn't save the publishing checklist"); }
    finally { setSaving(false); }
  }
  return <div className="min-w-0 space-y-8">
    <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-border pb-5"><h3 className="flex items-center gap-2 text-2xl font-medium"><BookOpenCheck className="h-6 w-6 text-primary" />Publishing</h3><span className="text-sm text-muted-foreground">{data.requests.filter((r) => r.status === "assigned").length} ISBNs assigned · {data.stores.filter((r) => r.status === "live").length} stores live</span></div>
    <IsbnPanel projectId={project.id} requests={data.requests} files={files} isStaff={isStaff} additionalSlots={data.allowance?.additional_slots ?? 0} packageFormat={data.allowance?.package_format ?? null} onChange={refresh} />
    <div className="border-t border-border pt-8"><StoreSubmissions projectId={project.id} stores={data.stores} files={files} isStaff={isStaff} onChange={refresh} /></div>
    <section className="border-t border-border pt-8"><div className="flex flex-wrap items-center justify-between gap-3"><h4 className="text-lg font-medium">Shared publishing checklist</h4><span className={complete ? "text-sm font-medium text-success" : "text-sm text-muted-foreground"}>{complete ? "Checklist complete" : `${done} of ${rows.length} checked`}</span></div><ul className="mt-5 grid gap-4 sm:grid-cols-2">{rows.map(({ id, label }) => <li key={id} className="flex items-start gap-3"><Checkbox id={`publish-${id}`} disabled={saving || Object.hasOwn(derived, id)} checked={checked[id] === true} onCheckedChange={(v) => void check(id, v === true)} /><Label className="font-normal leading-snug" htmlFor={`publish-${id}`}>{label}{Object.hasOwn(derived, id) && <span className="ml-1 text-xs text-muted-foreground">Updated from workspace records</span>}</Label></li>)}</ul></section>
  </div>;
}