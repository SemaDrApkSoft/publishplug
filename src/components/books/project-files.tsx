import { useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Download, FileUp, Heart, Loader2, MessageSquareWarning, Paperclip, Ruler, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { TRIM_SIZES, PAPERS, BINDINGS, coverSize, toMm, type Binding, type Paper, type TrimSize } from "@/lib/print";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { uploadBookFile } from "@/lib/book-file-upload";
import { storageUploadLimitLabel } from "@/lib/storage-limits";
import type { ProjectFile } from "@/lib/books";
import { FilePreview } from "@/components/books/file-preview";
import { currentDeliverables } from "@/lib/writing";
import { designClient } from "@/lib/design-choices-data";
import { isDesignFile, DESIGN_KINDS, DESIGN_SAMPLE_TYPES, designSampleType, hasFavouriteForEachType, waitingForFinalDesigns, type DesignChoice, type DesignSampleType } from "@/lib/design";
import {
  acceptsFile,
  AUTHOR_KINDS,
  DELIVERABLE_KINDS,
  FILE_ACCEPT,
  FILE_KIND_LABELS,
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
  initialKind,
  onOpenManuscript,
  showPrint = true,
  choices,
  choicesFailed,
  choicesClosed = false,
  onChoicesChange,
  readOnly = false,
}: {
  projectId: string;
  files: ProjectFile[];
  userId: string;
  isStaff: boolean;
  onChange: () => Promise<unknown>;
  section?: "files" | "design";
  initialKind?: FileKind | undefined;
  onOpenManuscript?: ((file: ProjectFile) => void) | undefined;
  showPrint?: boolean;
  choices?: DesignChoice[] | undefined;
  choicesFailed?: boolean | undefined;
  choicesClosed?: boolean;
  onChoicesChange?: () => Promise<unknown>;
  readOnly?: boolean;
}) {
  const design = section === "design";
  const kinds: FileKind[] = isStaff ? (design ? [...DESIGN_KINDS] : STAFF_UPLOAD_KINDS.filter((k) => !isDesignFile({ kind: k }))) : AUTHOR_KINDS;
  const [kind, setKind] = useState<FileKind>(initialKind && kinds.includes(initialKind) ? initialKind : kinds[0] ?? "manuscript");
  const [sampleType, setSampleType] = useState<DesignSampleType>("cover");
  const [choosing, setChoosing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [results, setResults] = useState<{ name: string; status: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const yours = files.filter((f) => AUTHOR_KINDS.includes(f.kind as FileKind) && !f.storage_path.startsWith(`${projectId}/barcode/`) && !f.name.startsWith("Barcode — ") && !f.storage_path.startsWith(`${projectId}/store-fix/`));
  const current = currentDeliverables(files);
  const deliverables = current.filter((f) => isDesignFile(f) === design);
  const history = files.filter((f) => DELIVERABLE_KINDS.includes(f.kind as FileKind) &&
    isDesignFile(f) === design && !current.some((file) => file.id === f.id));
  const samples = files.filter((f) => f.kind === SAMPLE_KIND);
  const sampleTypes = Object.keys(DESIGN_SAMPLE_TYPES) as DesignSampleType[];
  const confirmed = choices?.some((choice) => !!choice.confirmed_at) ?? false;
  const canPick = !isStaff && !choicesClosed && !readOnly && choices !== undefined && !choicesFailed && !confirmed;

  async function changeChoice(
    action: PromiseLike<{ error: { message: string } | null }>,
    success?: string,
  ) {
    setChoosing(true);
    try {
      const { error } = await action;
      if (error) { toast.error(error.message); return false; }
      if (success) toast.success(success);
      return true;
    } finally {
      await onChoicesChange?.();
      setChoosing(false);
    }
  }


  async function upload(list: FileList | null) {
    if (!list?.length) return;
    const batch = Array.from(list);
    setResults(batch.map((file) => ({ name: file.name, status: "Queued" })));
    const report = (index: number, status: string) => setResults((items) =>
      items.map((item, position) => position === index ? { ...item, status } : item));
    setUploading(true);
    let uploaded = 0;
    let version = Math.max(0, ...files.filter((file) => file.kind === kind).map((file) => file.version));
    try {
      for (const [index, file] of batch.entries()) {
        report(index, "Uploading");
        try {
          if (!acceptsFile(kind, file.name)) throw new Error(`Choose a ${FILE_KIND_LABELS[kind].toLowerCase()} file (${FILE_ACCEPT[kind]})`);
          const path = storagePath(projectId, kind, file.name);
          await uploadBookFile("project-files", path, file, (percent) =>
            report(index, percent < 100 ? `Uploading ${percent}%` : "Saving file"));
          report(index, "Saving file");
          const ins = await designClient.from("project_files").insert({
            project_id: projectId, kind, name: file.name, storage_path: path, size_bytes: file.size, version: version + 1,
          });
          if (ins.error) {
            const cleanup = await supabase.storage.from("project-files").remove([path]);
            throw new Error(cleanup.error ? `${ins.error.message}. Couldn't remove the incomplete upload.` : ins.error.message);
          }
          version += 1;
          uploaded += 1;
          report(index, "Uploaded");
        } catch (error) {
          report(index, error instanceof Error ? error.message : "Upload failed");
        }
      }
      if (uploaded) await onChange();
      if (uploaded === batch.length) toast.success(`${uploaded} of ${batch.length} uploaded`);
      else toast.error(`${uploaded} of ${batch.length} uploaded`);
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
    if (f.kind === SAMPLE_KIND) {
      const { data, error } = await designClient.rpc("design_sample_in_use", { p_path: f.storage_path });
      if (error || data) {
        toast.error(error ? error.message : "This sample is someone’s favourite. Keep it until the author chooses another option.");
        return;
      }
    }
    const removal = await supabase.storage.from("project-files").remove([f.storage_path]);
    if (removal.error) { toast.error(removal.error.message); return; }
    const { error } = await supabase.from("project_files").delete().eq("id", f.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    await onChange();
  }

  async function changeKind(file: ProjectFile, next: FileKind) {
    if (next === file.kind) return;
    if (!acceptsFile(next, file.name)) {
      toast.error(`Choose a ${FILE_KIND_LABELS[next].toLowerCase()} file (${FILE_ACCEPT[next]})`);
      return;
    }
    const { error } = await supabase.from("project_files").update({ kind: next }).eq("id", file.id);
    if (error) { toast.error(error.message); return; }
    toast.success("File type updated");
    await onChange();
  }

  const renderList = ({ items, empty, review }: { items: ProjectFile[]; empty: string; review?: boolean }) => (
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
          {!review && !readOnly && !isStaff && f.uploaded_by === userId && AUTHOR_KINDS.includes(f.kind as FileKind) &&
            <Select value={f.kind} onValueChange={(value) => void changeKind(f, value as FileKind)}>
              <SelectTrigger className="mt-2 w-48" aria-label={`Type for ${f.name}`}><SelectValue /></SelectTrigger>
              <SelectContent>{AUTHOR_KINDS.map((value) => <SelectItem key={value} value={value}>{FILE_KIND_LABELS[value]}</SelectItem>)}</SelectContent>
            </Select>}
          {!review && f.kind === "manuscript" && onOpenManuscript && (
            /\.(docx|txt)$/i.test(f.name)
              ? <Button className="mt-2" size="sm" variant="outline" onClick={() => onOpenManuscript(f)}>Open in editor</Button>
              : <p className="mt-2 text-xs text-muted-foreground">The team can convert this file for the shared manuscript.</p>
          )}
          {review && f.kind === SAMPLE_KIND && <SamplePick key={`${f.id}-${choices?.find((choice) => choice.sample_id === f.id)?.note ?? ""}`}
            file={f} choice={choices?.find((choice) => choice.sample_id === f.id)} canPick={canPick} isStaff={isStaff}
            busy={choosing} onPick={(selected, note) => changeChoice(designClient.rpc("set_design_favourite", {
              p_project_id: projectId, p_sample_id: f.id, p_selected: selected, p_note: note,
            }))} />}
          {review && f.kind !== SAMPLE_KIND && <FileReview file={f} canReview={!isStaff && !readOnly} projectId={projectId} onChange={onChange} />}
        </li>
      ))}
      {items.length === 0 && <li className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{empty}</li>}
    </ul>
  );

  return (
    <div className="space-y-8">
      {design && showPrint && <PrintSizeHint projectId={projectId} />}
      {(!design || isStaff) && !readOnly && <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center">
        <Select disabled={uploading} value={kind} onValueChange={(v) => setKind(v as FileKind)}>
          <SelectTrigger className="sm:w-52" aria-label="File type"><SelectValue /></SelectTrigger>
          <SelectContent>
            {kinds.map((k) => <SelectItem key={k} value={k}>{FILE_KIND_LABELS[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        {design && kind === SAMPLE_KIND && (
          <Select disabled={uploading} value={sampleType} onValueChange={(value) => setSampleType(value as DesignSampleType)}>
            <SelectTrigger className="sm:w-44" aria-label="Sample design type"><SelectValue /></SelectTrigger>
            <SelectContent>{sampleTypes.filter((value) => value !== "general").map((value) =>
              <SelectItem key={value} value={value}>{DESIGN_SAMPLE_TYPES[value]}</SelectItem>)}</SelectContent>
          </Select>
        )}
        <input ref={input} type="file" multiple={!DELIVERABLE_KINDS.includes(kind)} accept={design ? ".jpg,.jpeg,.png,.webp,.gif,.avif,.pdf,.epub,.psd,.ai,.zip" : FILE_ACCEPT[kind]} className="sr-only" onChange={(e) => upload(e.target.files)} aria-label="Choose files to upload" />
        <p className="text-sm text-muted-foreground">Up to {storageUploadLimitLabel} per file</p>
        <Button variant="brand" className="sm:ml-auto" onClick={() => input.current?.click()} disabled={uploading}>
          {uploading ? <Loader2 className="animate-spin" /> : <FileUp />} {design ? (kind === SAMPLE_KIND ? "Send design samples" : "Send finished design") : "Upload files"}
        </Button>
      </div>}
      {results.length > 0 && (
        <ul aria-live="polite" className="space-y-1 rounded-xl bg-paper p-3 text-sm">
          {results.map((result, index) => <li key={index}><strong>{result.name}</strong> · {result.status}</li>)}
        </ul>
      )}
      {design && <section className="space-y-5">
        <header>
          <h4 className="text-lg font-medium">Design samples</h4>
          <p className="mt-1 text-sm text-muted-foreground">{isStaff
            ? "Send options by type. The author’s choices and notes appear here after confirmation."
            : "Pick one favourite for each type, then confirm your choices for the team."}</p>
        </header>
        {choicesFailed && samples.length > 0 && <p role="alert" className="text-sm text-destructive">Design choices couldn’t load.</p>}
        {samples.length > 0 && !choicesFailed && !choices && <p role="status" className="text-sm text-muted-foreground">Loading design choices…</p>}
        {samples.length === 0 && renderList({ items: [], empty: isStaff ? "Choose Design sample to send options." : "Design options from the team will appear here." })}
        {sampleTypes.map((type) => {
          const group = samples.filter((sample) => designSampleType(sample) === type);
          if (!group.length) return null;
          return (
            <section key={type}>
              <h5 className="font-semibold">{DESIGN_SAMPLE_TYPES[type]}</h5>
              {renderList({ items: group, review: true, empty: "" })}
            </section>
          );
        })}
        {choices && !choicesFailed && samples.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper p-4">
            <p role="status" className="text-sm">
              {confirmed ? (waitingForFinalDesigns(choices, files)
                ? (isStaff ? "Author choices confirmed. Prepare the final designs." : "Choices confirmed. Waiting for the team to prepare the final designs.")
                : "Choices confirmed. Final designs are available below.")
                : choicesClosed ? "Design selection is closed." : isStaff ? "Waiting for the author to confirm." : "Favourites are saved as you go. Confirm when you’re ready to send them."}
            </p>
            {canPick && <Button variant="brand" disabled={choosing || !hasFavouriteForEachType(samples, choices)} onClick={() =>
              void changeChoice(designClient.rpc("confirm_design_choices", {
                p_project_id: projectId, p_sample_ids: choices.map((choice) => choice.sample_id),
              }), "Design choices confirmed")}>Confirm choices</Button>}
            {confirmed && isStaff && !choicesClosed && !readOnly && <Button variant="outline" disabled={choosing} onClick={() => {
              if (window.confirm("Reopen these choices so the author can revise and confirm them again?")) {
                void changeChoice(designClient.rpc("reopen_design_choices", { p_project_id: projectId }), "Design choices reopened");
              }
            }}>Reopen choices</Button>}
          </div>
        )}
      </section>}
      <div>
        <p className="eyebrow">{design ? "Finished designs" : "From the team · final files"}</p>
        {renderList({ items: deliverables, review: true, empty: "Deliveries from the team will appear here." })}
        {history.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer">Earlier versions ({history.length})</summary>
          {renderList({ items: history, empty: "" })}
        </details>}
      </div>
      {!design && <div>
        <p className="eyebrow">{isStaff ? "From the author" : "Your files"}</p>
        {renderList({ items: yours, empty: isStaff ? "The author hasn't uploaded anything yet." : "Upload your manuscript, recordings or reference material." })}
      </div>}
      <p className="text-xs text-muted-foreground">Up to {storageUploadLimitLabel} per file. A newer delivery of the same type replaces the version up for approval.</p>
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

function SamplePick({ file, choice, canPick, isStaff, busy, onPick }: {
  file: ProjectFile;
  choice: DesignChoice | undefined;
  canPick: boolean;
  isStaff: boolean;
  busy: boolean;
  onPick: (selected: boolean, note: string) => Promise<boolean>;
}) {
  const [note, setNote] = useState(choice?.note ?? "");
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 border-t border-border pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {choice && <span className="inline-flex items-center gap-1 text-xs font-semibold text-flame">
          <Heart className="h-3.5 w-3.5 fill-current" /> {choice.confirmed_at ? "Confirmed favourite" : "Your favourite"}
        </span>}
        {canPick && !open && (
          <div className="flex gap-2">
            {choice && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onPick(false, "")}>Remove favourite</Button>}
            <Button size="sm" variant={choice ? "outline" : "brand"} disabled={busy} onClick={() => setOpen(true)}
              aria-label={choice ? `Edit note for ${file.name}` : `Pick ${file.name} as favourite`}>
              {choice ? "Edit note" : "Pick as favourite"}
            </Button>
          </div>
        )}
      </div>
      {choice?.note && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{isStaff ? "Author note" : "Your note"} · {choice.note}</p>}
      {canPick && open && (
        <form className="mt-2 space-y-2" onSubmit={async (event) => {
          event.preventDefault();
          if (await onPick(true, note.trim())) setOpen(false);
        }}>
          <Textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000}
            placeholder="Optional note for the team" aria-label={`Note for ${file.name}`} />
          <div className="flex justify-end gap-2">
            <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" type="submit" variant="brand" disabled={busy}>Save favourite</Button>
          </div>
        </form>
      )}
    </div>
  );
}
