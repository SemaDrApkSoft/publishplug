import { useRef, useState } from "react";
import { Download, ExternalLink, Pencil, Plus, Save, Store, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import { uploadBookFile } from "@/lib/book-file-upload";
import { storageUploadLimit, storageUploadLimitLabel } from "@/lib/storage-limits";
import type { StoreSubmission } from "@/lib/publishing-data";
import { BOOK_FORMATS, STORE_STATUSES } from "@/lib/publishing";
import { dateLabel, websitePreviewUrl } from "@/lib/launch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type Draft = { store: string; format: string; status: string; submitted_on: string; listing_url: string; notes: string };
const EMPTY: Draft = { store: "", format: "ebook", status: "preparing", submitted_on: "", listing_url: "", notes: "" };
export function StoreSubmissions({ projectId, stores, files, isStaff, onChange }: { projectId: string; stores: StoreSubmission[]; files: ProjectFile[]; isStaff: boolean; onChange: () => Promise<unknown> }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const selectedStore = useRef<StoreSubmission | null>(null);

  async function uploadFix(file: File | undefined) {
    const store = selectedStore.current;
    if (!file || !store) return;
    if (file.size > storageUploadLimit || !/\.(pdf|docx|epub|jpe?g|png|webp|zip)$/i.test(file.name)) {
      toast.error(`Choose a PDF, Word, EPUB, image or ZIP file up to ${storageUploadLimitLabel}.`);
      if (uploadInput.current) uploadInput.current.value = "";
      return;
    }
    const path = `${projectId}/store-fix/${store.id}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
    const bucket = supabase.storage.from("project-files");
    setBusy(true);
    try {
      await uploadBookFile("project-files", path, file);
      const record = await supabase.from("project_files").insert({
        project_id: projectId, storage_path: path, name: file.name, kind: "reference", size_bytes: file.size,
      });
      if (record.error) {
        await bucket.remove([path]);
        throw new Error(record.error.message);
      }
      const message = await supabase.from("messages").insert({ project_id: projectId, body: `I uploaded ${file.name.slice(0, 200)} for the changes requested by ${store.store}.` });
      await onChange();
      toast.success(message.error ? "Correction uploaded to the store record" : "Correction sent to the team");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't upload the correction");
    } finally {
      setBusy(false);
      if (uploadInput.current) uploadInput.current.value = "";
    }
  }

  async function downloadFix(file: ProjectFile) {
    const { data, error } = await supabase.storage.from("project-files").createSignedUrl(file.storage_path, 60, { download: file.name });
    if (error) { toast.error(error.message); return; }
    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.click();
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !draft.store.trim()) return;
    const url = websitePreviewUrl(draft.listing_url);
    if ((draft.listing_url.trim() && !url) || (draft.status === "live" && !url)) { toast.error("Add a secure https:// listing link before marking this store live."); return; }
    setBusy(true);
    try {
      const values = { ...draft, store: draft.store.trim(), listing_url: url, submitted_on: draft.submitted_on || null };
      const result = editId ? await supabase.from("store_submissions").update(values).eq("id", editId).eq("project_id", projectId) : await supabase.from("store_submissions").insert({ ...values, project_id: projectId });
      if (result.error) throw result.error;
      await onChange(); setDraft(null); toast.success("Store submission saved");
    } catch { toast.error("Couldn't save the store submission"); }
    finally { setBusy(false); }
  }
  async function remove(row: StoreSubmission) {
    if (!window.confirm(`Remove ${row.store} from this book?`)) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("store_submissions").delete().eq("id", row.id).eq("project_id", projectId);
      if (error) throw error;
      await onChange(); toast.success("Store removed");
    } catch { toast.error("Couldn't remove the store"); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5"><div className="flex flex-wrap items-center justify-between gap-3"><h4 className="flex items-center gap-2 text-lg font-medium"><Store className="h-5 w-5 text-primary" />Store submissions</h4>{isStaff && <Button variant="outline" disabled={busy} onClick={() => { setEditId(null); setDraft(EMPTY); }}><Plus />Add store</Button>}</div>
    <input ref={uploadInput} type="file" className="sr-only" accept=".pdf,.docx,.epub,.jpg,.jpeg,.png,.webp,.zip"
      aria-label="Choose corrected file" onChange={(event) => void uploadFix(event.target.files?.[0])} />
    <div className="space-y-3">{stores.map((row) => {
      const url = websitePreviewUrl(row.listing_url ?? "");
      const fixes = files.filter((file) => file.storage_path.startsWith(`${projectId}/store-fix/${row.id}/`));
      return <article key={row.id} className="rounded-lg border border-border p-4"><div className="flex flex-col justify-between gap-3 sm:flex-row"><div className="min-w-0"><h5 className="break-words font-semibold">{row.store}</h5><p className="mt-1 text-sm text-muted-foreground">{BOOK_FORMATS[row.format as keyof typeof BOOK_FORMATS]} · {STORE_STATUSES[row.status as keyof typeof STORE_STATUSES]}</p>{row.submitted_on && <p className="mt-1 text-xs text-muted-foreground">Submitted {dateLabel(row.submitted_on)}</p>}{row.notes && <p className="mt-3 whitespace-pre-wrap break-words text-sm">{row.notes}</p>}</div><div className="flex shrink-0 flex-wrap gap-1">{url && <Button variant="outline" size="sm" asChild><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink />View listing</a></Button>}{!isStaff && row.status === "changes_requested" && <Button variant="outline" size="sm" disabled={busy}
      onClick={() => { selectedStore.current = row; uploadInput.current?.click(); }}><Upload />Upload requested fix</Button>}
      {isStaff && <><Button variant="ghost" size="icon" title="Edit store" aria-label={`Edit ${row.store}`} disabled={busy} onClick={() => { setEditId(row.id); setDraft({ store: row.store, format: row.format, status: row.status, submitted_on: row.submitted_on ?? "", listing_url: row.listing_url ?? "", notes: row.notes }); }}><Pencil /></Button><Button variant="ghost" size="icon" title="Remove store" aria-label={`Remove ${row.store}`} disabled={busy} onClick={() => remove(row)}><Trash2 /></Button></>}</div></div>
      {fixes.length > 0 && <ul className="mt-3 space-y-1">
        {fixes.map((file) => <li key={file.id}><Button variant="ghost" size="sm" onClick={() => void downloadFix(file)}><Download />{file.name}</Button></li>)}
      </ul>}
      </article>;
    })}</div>{stores.length === 0 && <p className="py-5 text-sm text-muted-foreground">No store submissions yet.</p>}
    <Dialog open={draft !== null} onOpenChange={(open) => { if (!open && !busy) setDraft(null); }}><DialogContent><DialogHeader><DialogTitle>{editId ? "Update store submission" : "Add store submission"}</DialogTitle><DialogDescription>Store publishing record</DialogDescription></DialogHeader>{draft && <form onSubmit={save} className="space-y-4"><div className="space-y-2"><Label htmlFor="store-name">Store name</Label><Input id="store-name" required maxLength={120} value={draft.store} onChange={(e) => setDraft({ ...draft, store: e.target.value })} disabled={busy} /></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Format</Label><Select value={draft.format} onValueChange={(v) => setDraft({ ...draft, format: v })} disabled={busy}><SelectTrigger aria-label="Store format"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(BOOK_FORMATS).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>Status</Label><Select value={draft.status} onValueChange={(v) => setDraft({ ...draft, status: v })} disabled={busy}><SelectTrigger aria-label="Store status"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(STORE_STATUSES).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div></div><div className="space-y-2"><Label htmlFor="store-date">Submission date</Label><Input id="store-date" type="date" value={draft.submitted_on} onChange={(e) => setDraft({ ...draft, submitted_on: e.target.value })} disabled={busy} /></div><div className="space-y-2"><Label htmlFor="listing-url">Live listing link</Label><Input id="listing-url" type="url" placeholder="https://" value={draft.listing_url} onChange={(e) => setDraft({ ...draft, listing_url: e.target.value })} disabled={busy} /></div><div className="space-y-2"><Label htmlFor="store-notes">Progress note</Label><Textarea id="store-notes" maxLength={5000} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} disabled={busy} /></div><Button type="submit" disabled={busy || !draft.store.trim()}><Save />Save store</Button></form>}</DialogContent></Dialog>
  </section>;
}
