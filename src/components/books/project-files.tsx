import { useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Download, FileUp, Heart, Loader2, MessageSquareWarning, Paperclip, Ruler, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { TRIM_SIZES, PAPERS, BINDINGS, coverSize, toMm, type Binding, type Paper, type TrimSize } from "@/lib/print";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import { FilePreview } from "@/components/books/file-preview";
import { isDesignFile, DESIGN_KINDS } from "@/lib/design";
import {
  AUTHOR_KINDS,
  DELIVERABLE_KINDS,
  FILE_KIND_LABELS,
  MAX_UPLOAD_BYTES,
  SAMPLE_KIND,
  STAFF_UPLOAD_KINDS,
  printSpecsQuery,
  formatBytes,
  storagePath,
  type FileKind,
} from "@/lib/workspace";

export function ProjectFiles({
  projectId,
  files,
  userId,
  isStaff,
  onChange,
  section = "files",
  readOnly = false,
}: {
  projectId: string;
  files: ProjectFile[];
  userId: string;
  isStaff: boolean;
  onChange: () => Promise<unknown>;
  section?: "files" | "design";
  readOnly?: boolean;
}) {
  const design = section === "design";
  const kinds: FileKind[] = isStaff ? (design ? [...DESIGN_KINDS] : STAFF_UPLOAD_KINDS.filter((k) => !isDesignFile({ kind: k }))) : AUTHOR_KINDS;
  const [kind, setKind] = useState<FileKind>(kinds[0] ?? "manuscript");
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const yours = files.filter((f) => AUTHOR_KINDS.includes(f.kind as FileKind));
  const deliverables = files.filter((f) => DELIVERABLE_KINDS.includes(f.kind as FileKind) && isDesignFile(f) === design);
  const samples = files.filter((f) => f.kind === SAMPLE_KIND);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setUploading(true);
    try {
      let version = Math.max(0, ...files.filter((f) => f.kind === kind).map((f) => f.version));
      for (const file of Array.from(list)) {
        if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is larger than 200 MB`);
        const path = storagePath(projectId, kind, file.name);
        const up = await supabase.storage.from("project-files").upload(path, file);
        if (up.error) throw up.error;
        version += 1;
        // samples are options, not versions: number them as Option 1, 2, 3…
        const ins = await supabase.from("project_files").insert({
          project_id: projectId,
          kind,
          name: file.name,
          storage_path: path,
          size_bytes: file.size,
          version,
        });
        if (ins.error) {
          await supabase.storage.from("project-files").remove([path]);
          throw ins.error;
        }
      }
      toast.success(design ? "Designs sent to the author" : "Uploaded");
      await onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }

  async function download(f: ProjectFile) {
    const { data, error } = await supabase.storage.from("project-files").createSignedUrl(f.storage_path, 60);
    if (error || !data) {
      toast.error(error?.message ?? "Could not open the file");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener");
  }

  async function remove(f: ProjectFile) {
    if (!window.confirm(`Remove ${f.name}?`)) return;
    await supabase.storage.from("project-files").remove([f.storage_path]);
    const { error } = await supabase.from("project_files").delete().eq("id", f.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await onChange();
  }

  const List = ({ items, empty, review }: { items: ProjectFile[]; empty: string; review?: boolean }) => (
    <ul className={design ? "mt-3 grid gap-4 md:grid-cols-2" : "mt-3 space-y-2"}>
      {items.map((f) => (
        <li key={f.id} className="min-w-0 rounded-lg border border-border bg-paper px-3 py-2.5 text-sm">
         {design && <FilePreview file={f} />}
         <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            <Paperclip className="h-4 w-4 shrink-0 text-brand-deep" />
            <span className="min-w-0">
              <span className="block truncate font-medium">{f.name}</span>
              <span className="block text-xs text-muted-foreground">
                {FILE_KIND_LABELS[f.kind as FileKind] ?? f.kind} · {f.kind === SAMPLE_KIND ? `Option ${f.version}` : `v${f.version}`}
                {f.size_bytes ? ` · ${formatBytes(f.size_bytes)}` : ""} ·{" "}
                {new Date(f.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}
              </span>
            </span>
          </span>
          <span className="flex shrink-0 gap-1">
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => download(f)} aria-label={`Download ${f.name}`}>
              <Download />
            </Button>
            {!readOnly && (f.uploaded_by === userId || isStaff) && (
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => remove(f)} aria-label={`Remove ${f.name}`}>
                <Trash2 />
              </Button>
            )}
          </span>
         </div>
          {review && f.kind === SAMPLE_KIND && <SamplePick file={f} canPick={!isStaff && !readOnly} projectId={projectId} onChange={onChange} />}
          {review && f.kind !== SAMPLE_KIND && <FileReview file={f} canReview={!isStaff && !readOnly} projectId={projectId} onChange={onChange} />}
        </li>
      ))}
      {items.length === 0 && <li className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{empty}</li>}
    </ul>
  );

  return (
    <div className="space-y-8">
      {design && <PrintSizeHint projectId={projectId} />}
      {(!design || isStaff) && !readOnly && <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center">
        <Select value={kind} onValueChange={(v) => setKind(v as FileKind)}>
          <SelectTrigger className="sm:w-52" aria-label="File type"><SelectValue /></SelectTrigger>
          <SelectContent>
            {kinds.map((k) => <SelectItem key={k} value={k}>{FILE_KIND_LABELS[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <input ref={input} type="file" multiple accept={design ? ".jpg,.jpeg,.png,.webp,.gif,.avif,.pdf,.epub,.psd,.ai,.zip" : undefined} className="sr-only" onChange={(e) => upload(e.target.files)} aria-label="Choose files to upload" />
        <Button variant="brand" className="sm:ml-auto" onClick={() => input.current?.click()} disabled={uploading}>
          {uploading ? <Loader2 className="animate-spin" /> : <FileUp />} {design ? (kind === SAMPLE_KIND ? "Send design samples" : "Send finished design") : "Upload files"}
        </Button>
      </div>}
      {design && <div>
        <p className="eyebrow">Design samples</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {isStaff
            ? "Send as many cover or layout options as you like. The author picks a favourite and can leave a note."
            : "Options from our designers. Pick the one you like best and tell us why."}
        </p>
        <List items={samples} review empty={isStaff ? "No samples yet. Choose “Design sample” below and upload your options." : "Design options from our team will appear here."} />
      </div>}
      <div>
        <p className="eyebrow">{design ? "Finished designs" : "From the team · final files"}</p>
        <List items={deliverables} review empty="Drafts, covers and final files from our team will appear here." />
      </div>
      {!design && <div>
        <p className="eyebrow">{isStaff ? "From the author" : "Your files"}</p>
        <List items={yours} empty={isStaff ? "The author hasn't uploaded anything yet." : "Upload your manuscript, recordings or reference material."} />
      </div>}
      <p className="text-xs text-muted-foreground">Up to 200 MB per file. Uploading the same type again keeps earlier versions.</p>
    </div>
  );
}

function FileReview({
  file,
  canReview,
  projectId,
  onChange,
}: {
  file: ProjectFile;
  canReview: boolean;
  projectId: string;
  onChange: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const status = file.review_status ?? "pending";

  async function review(next: "approved" | "changes") {
    if (next === "changes" && !note.trim()) {
      toast.error("Tell the team what to change");
      return;
    }
    setBusy(true);
    const { error } = await supabase
      .from("project_files")
      .update({ review_status: next, review_note: next === "changes" ? note.trim().slice(0, 2000) : null })
      .eq("id", file.id);
    if (!error) {
      await supabase.from("messages").insert({
        project_id: projectId,
        body: next === "approved" ? `Approved ${file.name}.` : `Changes requested on ${file.name}: ${note.trim().slice(0, 2000)}`,
      });
    }
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(next === "approved" ? "Approved" : "Change request sent");
    setAsking(false);
    setNote("");
    await onChange();
  }

  return (
    <div className="mt-2 border-t border-border pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs">
          {status === "approved" && <span className="inline-flex items-center gap-1 font-semibold text-success"><CheckCircle2 className="h-3.5 w-3.5" /> Approved</span>}
          {status === "changes" && <span className="inline-flex items-center gap-1 font-semibold text-flame"><MessageSquareWarning className="h-3.5 w-3.5" /> Changes requested</span>}
          {status === "pending" && <span className="text-muted-foreground">Waiting for {canReview ? "your" : "the author's"} review</span>}
        </span>
        {canReview && status !== "approved" && !asking && (
          <span className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setAsking(true)} disabled={busy}>Request changes</Button>
            <Button size="sm" variant="brand" onClick={() => review("approved")} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Approve
            </Button>
          </span>
        )}
      </div>
      {file.review_note && status === "changes" && <p className="mt-1 text-xs text-muted-foreground">“{file.review_note}”</p>}
      {asking && (
        <div className="mt-2 space-y-2">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should the team change?" aria-label={`Changes for ${file.name}`} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
            <Button size="sm" variant="brand" onClick={() => review("changes")} disabled={busy}>Send request</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function PrintSizeHint({ projectId }: { projectId: string }) {
  const { data } = useQuery(printSpecsQuery(projectId));
  if (!data) {
    return <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground"><Ruler className="mr-1 inline h-4 w-4" /> No print size set yet — fill in the Print prep tab first so the cover is made to the right size.</p>;
  }
  const t = data.trim_size as TrimSize, p = data.paper as Paper, b = data.binding as Binding;
  const c = coverSize(t, p, b, data.page_count);
  return (
    <div className="rounded-2xl bg-muted p-4 text-sm">
      <p className="font-medium"><Ruler className="mr-1 inline h-4 w-4" /> Make the cover to this size</p>
      <p className="mt-1 text-muted-foreground">
        {TRIM_SIZES[t]?.label ?? t} · {PAPERS[p]?.label ?? p} · {BINDINGS[b] ?? b} · {data.page_count} pages
      </p>
      <p className="mt-1">
        Full cover {c.width.toFixed(3)}" × {c.height.toFixed(3)}" ({toMm(c.width)} × {toMm(c.height)} mm) · spine {c.spine.toFixed(3)}" ({toMm(c.spine)} mm)
      </p>
    </div>
  );
}

function SamplePick({ file, canPick, projectId, onChange }: { file: ProjectFile; canPick: boolean; projectId: string; onChange: () => Promise<unknown> }) {
  const [note, setNote] = useState(file.review_note ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fav = file.review_status === "favourite";

  async function pick(next: boolean) {
    setBusy(true);
    const { error } = await supabase
      .from("project_files")
      .update({ review_status: next ? "favourite" : null, review_note: next ? note.trim().slice(0, 2000) || null : null })
      .eq("id", file.id);
    if (!error && next) {
      await supabase.from("messages").insert({
        project_id: projectId,
        body: `My favourite sample is ${file.name} (Option ${file.version}).${note.trim() ? ` ${note.trim().slice(0, 2000)}` : ""}`,
      });
    }
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(next ? "Favourite sent to the team" : "Favourite removed");
    setOpen(false);
    await onChange();
  }

  return (
    <div className="mt-2 border-t border-border pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs">
          {fav
            ? <span className="inline-flex items-center gap-1 font-semibold text-flame"><Heart className="h-3.5 w-3.5 fill-current" /> {canPick ? "Your favourite" : "Author's favourite"}</span>
            : <span className="text-muted-foreground">{canPick ? "Not picked" : "Not picked by the author"}</span>}
        </span>
        {canPick && !open && (
          fav
            ? <Button size="sm" variant="ghost" onClick={() => pick(false)} disabled={busy}>Unpick</Button>
            : <Button size="sm" variant="brand" onClick={() => setOpen(true)} disabled={busy}><Heart /> Pick as favourite</Button>
        )}
      </div>
      {fav && file.review_note && <p className="mt-1 text-xs text-muted-foreground">“{file.review_note}”</p>}
      {open && (
        <div className="mt-2 space-y-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional: what do you like, or what should change?" aria-label={`Note for ${file.name}`} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="brand" onClick={() => pick(true)} disabled={busy}>Send favourite</Button>
          </div>
        </div>
      )}
    </div>
  );
}
