import { useRef, useState } from "react";
import { Barcode, Loader2, Plus, Save, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import type { IsbnRequest } from "@/lib/publishing-data";
import { BOOK_FORMATS, ISBN_STATUSES, normalizeIsbn } from "@/lib/publishing";
import { storagePath } from "@/lib/workspace";
import { FilePreview } from "@/components/books/file-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

type Props = { projectId: string; requests: IsbnRequest[]; files: ProjectFile[]; isStaff: boolean; additionalSlots: number; packageFormat: string | null; onChange: () => Promise<unknown> };
export function IsbnPanel({ projectId, requests, files, isStaff, additionalSlots, packageFormat, onChange }: Props) {
  const [format, setFormat] = useState("paperback");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<IsbnRequest | null>(null);
  const [isbn, setIsbn] = useState("");
  const [status, setStatus] = useState("processing");
  const [notes, setNotes] = useState("");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const usedExtras = requests.filter((request) => request.format !== packageFormat).length;
  const totalSlots = additionalSlots + (packageFormat ? 1 : 0);
  const available = Object.entries(BOOK_FORMATS).filter(
    ([key]) => (key === packageFormat || usedExtras < additionalSlots) &&
      !requests.some((request) => request.format === key),
  );
  const selected = available.some(([key]) => key === format) ? format : available[0]?.[0];

  async function request() {
    if (!selected) return;
    setBusy(true);
    try {
      const { error } = await supabase.from("isbn_requests").insert({ project_id: projectId, format: selected });
      if (error) throw error;
      await onChange(); toast.success("ISBN request sent to the team");
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error ? String(error.message) : "Couldn't request an ISBN.";
      toast.error(message);
      await onChange();
    }
    finally { setBusy(false); }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const normalized = normalizeIsbn(isbn);
    if ((isbn.trim() && !normalized) || (status === "assigned" && !normalized)) { toast.error("Enter a valid ISBN-13 with the correct check digit."); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from("isbn_requests").update({ isbn: normalized, status, notes }).eq("id", editing.id).eq("project_id", projectId);
      if (error) throw error;
      await onChange(); setEditing(null); toast.success("ISBN record saved");
    } catch { toast.error("Couldn't save the ISBN record"); }
    finally { setBusy(false); }
  }

  async function upload(file: File | undefined) {
    if (!file || !uploadId) return;
    if (!/\.(png|jpe?g|webp|pdf)$/i.test(file.name) || file.size > 20 * 1024 * 1024) { toast.error("Choose a PNG, JPEG, WebP or PDF no larger than 20 MB."); return; }
    const requestId = uploadId;
    const path = storagePath(projectId, "reference", `barcode-${file.name}`);
    let fileId: string | null = null;
    setBusy(true);
    try {
      const uploaded = await supabase.storage.from("project-files").upload(path, file);
      if (uploaded.error) throw uploaded.error;
      const record = await supabase.from("project_files").insert({ project_id: projectId, kind: "reference", name: `Barcode — ${file.name}`, storage_path: path, size_bytes: file.size }).select("id").single();
      if (record.error) throw record.error;
      fileId = record.data.id;
      const linked = await supabase.from("isbn_requests").update({ barcode_file_id: fileId }).eq("id", requestId).eq("project_id", projectId);
      if (linked.error) throw linked.error;
      await onChange(); toast.success("Barcode shared with the author");
    } catch {
      if (fileId) await supabase.from("project_files").delete().eq("id", fileId);
      await supabase.storage.from("project-files").remove([path]);
      toast.error("Couldn't upload the barcode. Please try again.");
    } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="flex items-center gap-2 text-lg font-medium"><Barcode className="h-5 w-5 text-primary" />ISBNs & barcodes</h4>{available.length > 0 && <div className="flex flex-wrap gap-2"><Select value={selected ?? ""} onValueChange={setFormat} disabled={busy}><SelectTrigger className="w-36" aria-label="ISBN format"><SelectValue /></SelectTrigger><SelectContent>{available.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select><Button variant="outline" disabled={busy} onClick={request}>{busy ? <Loader2 className="animate-spin" /> : <Plus />}Request ISBN</Button></div>}</div>
    {totalSlots > 0 && <p className="text-sm text-muted-foreground">
      {requests.length} of {totalSlots} ISBN requests used
      {packageFormat && ` · Includes one for ${BOOK_FORMATS[packageFormat as keyof typeof BOOK_FORMATS]}`}
    </p>}
    <input ref={input} type="file" accept=".png,.jpg,.jpeg,.webp,.pdf" className="hidden" aria-label="Upload barcode file" onChange={(e) => void upload(e.target.files?.[0])} />
    <div className="grid gap-4 md:grid-cols-2">{requests.map((r) => {
      const barcode = files.find((f) => f.id === r.barcode_file_id);
      return <article key={r.id} className="min-w-0 rounded-lg border border-border p-4"><div className="flex items-center justify-between gap-2"><h5 className="font-semibold">{BOOK_FORMATS[r.format as keyof typeof BOOK_FORMATS]}</h5><span className={r.status === "assigned" ? "text-sm font-medium text-success" : "text-sm text-muted-foreground"}>{ISBN_STATUSES[r.status as keyof typeof ISBN_STATUSES]}</span></div><p className="mt-3 break-all font-mono text-lg">{r.isbn ?? "Awaiting ISBN"}</p>{r.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-muted-foreground">{r.notes}</p>}<div className="mt-4">{barcode ? <FilePreview file={barcode} /> : <p className="text-sm text-muted-foreground">No barcode uploaded</p>}</div>{isStaff && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(r); setIsbn(r.isbn ?? ""); setStatus(r.status); setNotes(r.notes); }}><Save />Update ISBN</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => { setUploadId(r.id); input.current?.click(); }}><Upload />{barcode ? "Replace barcode" : "Upload barcode"}</Button></div>}</article>;
    })}</div>
    {requests.length === 0 && <p className="py-5 text-sm text-muted-foreground">
      {totalSlots === 0 ? "ISBN setup is not included in this order. Message the team if you need one." : "No ISBN requests yet."}
    </p>}
    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open && !busy) setEditing(null); }}><DialogContent><DialogHeader><DialogTitle>Update ISBN</DialogTitle><DialogDescription>{editing ? BOOK_FORMATS[editing.format as keyof typeof BOOK_FORMATS] : "ISBN record"}</DialogDescription></DialogHeader><form onSubmit={save} className="space-y-4"><div className="space-y-2"><Label htmlFor="isbn-number">ISBN-13</Label><Input id="isbn-number" value={isbn} onChange={(e) => setIsbn(e.target.value)} disabled={busy} /></div><div className="space-y-2"><Label>Status</Label><Select value={status} onValueChange={setStatus} disabled={busy}><SelectTrigger aria-label="ISBN status"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(ISBN_STATUSES).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label htmlFor="isbn-notes">Team note</Label><Textarea id="isbn-notes" value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} disabled={busy} /></div><Button disabled={busy} type="submit"><Save />Save ISBN</Button></form></DialogContent></Dialog>
  </section>;
}