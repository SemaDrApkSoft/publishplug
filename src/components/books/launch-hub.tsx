import { LaunchHistory } from "@/components/books/launch-history";
import { useEffect, useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { CalendarDays, ExternalLink, Eye, Loader2, Megaphone, Pencil, Plus, Rocket, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Project } from "@/lib/books";
import { launchHistoryKey, launchItemsQuery, type LaunchItem } from "@/lib/launch-data";
import { dateLabel, isOverdue, LAUNCH_STATUSES, websitePreviewUrl } from "@/lib/launch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Draft = { title: string; details: string; due_date: string; assigned_to: string; kind: string };
const emptyDraft = (kind: string): Draft => ({ title: "", details: "", due_date: "", assigned_to: "team", kind });

export function LaunchHub({ project, userId, isStaff, onChange }: {
  project: Project; userId: string; isStaff: boolean; onChange: () => Promise<unknown>;
}) {
  const { data: items } = useSuspenseQuery(launchItemsQuery(project.id));
  const qc = useQueryClient();
  const [date, setDate] = useState(project.launch_date ?? "");
  const [website, setWebsite] = useState(project.website_preview_url ?? "");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [filter, setFilter] = useState("all");
  useEffect(() => { setDate(project.launch_date ?? ""); setWebsite(project.website_preview_url ?? ""); }, [project.launch_date, project.website_preview_url]);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const done = items.filter((item) => item.status === "done").length;
  const overdue = items.filter((item) => isOverdue(item, today)).length;
  const savedUrl = websitePreviewUrl(project.website_preview_url ?? "");

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries(launchItemsQuery(project.id)),
      qc.invalidateQueries({ queryKey: launchHistoryKey(project.id) }),
    ]);
  }

  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    const url = websitePreviewUrl(website);
    if (website.trim() && !url) { toast.error("Enter a full https:// website link without a username or password."); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from("projects").update({ launch_date: date || null, website_preview_url: url }).eq("id", project.id);
      if (error) throw error;
      await onChange(); toast.success("Launch details saved");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Couldn't save launch details"); }
    finally { setBusy(false); }
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !draft.title.trim()) return;
    setBusy(true);
    try {
      const values = { ...draft, title: draft.title.trim(), due_date: draft.due_date || null };
      const result = editing
        ? await supabase.from("launch_items").update(values).eq("id", editing).eq("project_id", project.id)
        : await supabase.from("launch_items").insert({ ...values, project_id: project.id });
      if (result.error) throw result.error;
      await refresh(); setDraft(null); toast.success(editing ? "Item updated" : draft.kind === "marketing" ? "Marketing request sent" : "Task added");
    } catch { toast.error("Couldn't save this item. Please try again."); }
    finally { setBusy(false); }
  }

  async function status(item: LaunchItem, value: string) {
    setBusy(true);
    try {
      const { error } = await supabase.from("launch_items").update({ status: value }).eq("id", item.id).eq("project_id", project.id);
      if (error) throw error;
      await refresh(); toast.success("Progress updated");
    } catch { toast.error("Couldn't update progress"); }
    finally { setBusy(false); }
  }

  async function remove(item: LaunchItem) {
    if (!window.confirm(`Delete “${item.title}”?`)) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.from("launch_items").delete()
        .eq("id", item.id).eq("project_id", project.id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) {
        await refresh();
        toast.error("This item is already gone or you don’t have permission to delete it.");
        return;
      }
      await refresh(); toast.success("Item removed");
    } catch { toast.error("Couldn't remove this item"); }
    finally { setBusy(false); }
  }

  function open(kind: string, item?: LaunchItem) {
    setEditing(item?.id ?? null);
    setDraft(item ? { title: item.title, details: item.details, due_date: item.due_date ?? "", assigned_to: item.assigned_to, kind: item.kind } : emptyDraft(kind));
  }

  return <div className="min-w-0 space-y-8">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
      <div><h3 className="flex items-center gap-2 text-2xl font-medium"><Rocket className="h-6 w-6 text-primary" />Launch hub</h3><p className="mt-2 text-sm text-muted-foreground">{dateLabel(project.launch_date)} · {done} of {items.length} complete{overdue > 0 && <span className="text-destructive"> · {overdue} overdue</span>}</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => open("marketing")}><Megaphone />Request marketing</Button><Button disabled={busy} onClick={() => open("task")}><Plus />Add task</Button></div>
    </div>
    <form onSubmit={savePlan} className="grid gap-5 sm:grid-cols-2">
      <div className="space-y-2"><Label htmlFor="launch-date">Launch date</Label><Input id="launch-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={busy} /></div>
      <div className="space-y-2"><Label htmlFor="website-link">Book website preview link</Label><Input id="website-link" type="url" placeholder="https://" value={website} onChange={(e) => setWebsite(e.target.value)} disabled={busy} /></div>
      <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" variant="outline" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />}Save launch details</Button>{savedUrl && <><Button type="button" variant="soft" onClick={() => setPreview(true)}><Eye />Preview website</Button><Button variant="ghost" asChild><a href={savedUrl} target="_blank" rel="noopener noreferrer"><ExternalLink />Open website</a></Button></>}</div>
    </form>
    <div className="flex items-center justify-between gap-4"><h4 className="text-lg font-medium">Launch schedule</h4><Select value={filter} onValueChange={setFilter}><SelectTrigger className="w-40" aria-label="Filter launch items"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All items</SelectItem><SelectItem value="task">Tasks</SelectItem><SelectItem value="marketing">Marketing requests</SelectItem></SelectContent></Select></div>
    <div className="space-y-3">
      {items.filter((item) => filter === "all" || item.kind === filter).map((item) => <article key={item.id} className="rounded-lg border border-border p-4">
        <div className="flex flex-col justify-between gap-4 sm:flex-row">
          <div className="min-w-0 flex-1"><span className="text-xs font-semibold uppercase text-primary">{item.kind === "marketing" ? "Marketing request" : "Task"}</span><h5 className="mt-1 break-words font-semibold">{item.title}</h5>{item.details && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.details}</p>}<p className={`mt-3 flex flex-wrap items-center gap-2 text-xs ${isOverdue(item, today) ? "text-destructive" : "text-muted-foreground"}`}><CalendarDays className="h-3.5 w-3.5" />{dateLabel(item.due_date)}{isOverdue(item, today) && " · Overdue"}<span>· {item.assigned_to === "author" ? "Author" : "Publish Plug team"}</span></p></div>
          <div className="flex shrink-0 items-start gap-1"><Select value={item.status} onValueChange={(v) => status(item, v)} disabled={busy}><SelectTrigger className="w-36" aria-label={`Progress for ${item.title}`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(LAUNCH_STATUSES).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select><Button variant="ghost" size="icon" title="Edit item" aria-label={`Edit ${item.title}`} disabled={busy} onClick={() => open(item.kind, item)}><Pencil /></Button>{(isStaff || item.created_by === userId) && (
            <Button variant="ghost" size="icon" title="Delete item" aria-label={`Delete ${item.title}`} disabled={busy} onClick={() => void remove(item)}><Trash2 /></Button>
          )}</div>
        </div>
      </article>)}
      {items.filter((item) => filter === "all" || item.kind === filter).length === 0 && <div className="py-10 text-center"><CalendarDays className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><p className="font-medium">No {filter === "marketing" ? "marketing requests" : filter === "task" ? "tasks" : "launch items"} yet</p></div>}
    </div>
    <LaunchHistory projectId={project.id} />
    <Dialog open={draft !== null} onOpenChange={(value) => { if (!value && !busy) setDraft(null); }}><DialogContent><DialogHeader><DialogTitle>{editing ? "Edit item" : draft?.kind === "marketing" ? "Marketing request" : "New launch task"}</DialogTitle><DialogDescription>{project.title}</DialogDescription></DialogHeader>{draft && <form onSubmit={saveItem} className="space-y-4">
      <div className="space-y-2"><Label htmlFor="item-title">Title</Label><Input id="item-title" required maxLength={160} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} disabled={busy} /></div>
      <div className="space-y-2"><Label htmlFor="item-details">{draft.kind === "marketing" ? "Campaign brief" : "Notes"}</Label><Textarea id="item-details" maxLength={5000} rows={4} value={draft.details} onChange={(e) => setDraft({ ...draft, details: e.target.value })} disabled={busy} /></div>
      <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="item-date">Due date</Label><Input id="item-date" type="date" value={draft.due_date} onChange={(e) => setDraft({ ...draft, due_date: e.target.value })} disabled={busy} /></div><div className="space-y-2"><Label>Assigned to</Label><Select value={draft.assigned_to} onValueChange={(v) => setDraft({ ...draft, assigned_to: v })} disabled={busy}><SelectTrigger aria-label="Assigned to"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="author">Author</SelectItem><SelectItem value="team">Publish Plug team</SelectItem></SelectContent></Select></div></div>
      <Button type="submit" disabled={busy || !draft.title.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Save />}{editing ? "Save changes" : draft.kind === "marketing" ? "Send request" : "Create task"}</Button>
    </form>}</DialogContent></Dialog>
    <Dialog open={preview} onOpenChange={setPreview}><DialogContent className="max-w-5xl"><DialogHeader><DialogTitle>Book website preview</DialogTitle><DialogDescription>Some websites only open in a separate tab.</DialogDescription></DialogHeader>{savedUrl && <><iframe title="Book website preview" src={savedUrl} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" className="h-[60vh] w-full rounded-lg border border-border bg-background" /><Button asChild variant="outline"><a href={savedUrl} target="_blank" rel="noopener noreferrer"><ExternalLink />Open website in a new tab</a></Button></>}</DialogContent></Dialog>
  </div>;
}
