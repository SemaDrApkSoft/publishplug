import { useRef, useState } from "react";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  AudioLines,
  Check,
  CheckCircle2,
  FilePlus2,
  FileText,
  FileUp,
  Loader2,
  MessageSquareWarning,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import type { Project, ProjectFile } from "@/lib/books";
import { transcriptsQuery, type Transcript } from "@/lib/transcript-data";
import {
  TRANSCRIPT_STATUS_LABELS,
  canAddTranscript,
  canEditTranscript,
  canReviewTranscript,
  canSendTranscript,
  type TranscriptStatus,
} from "@/lib/transcripts";
import { cn } from "@/lib/utils";

export function TranscriptWorkspace({
  project,
  files,
  isStaff,
  readOnly,
  onOpenManuscript,
}: {
  project: Project;
  files: ProjectFile[];
  isStaff: boolean;
  readOnly: boolean;
  onOpenManuscript: () => void;
}) {
  const { data: transcripts } = useSuspenseQuery(transcriptsQuery(project.id));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const recordings = files.filter((file) => file.kind === "audio");
  const selected = selectedId ? transcripts.find((item) => item.id === selectedId) : transcripts[0];
  const interview = project.source_type === "interview";

  function selectTranscript(id: string) {
    setSelectedId(id);
    setCreating(false);
  }

  return (
    <div>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <h3 className="text-xl font-medium">{interview ? "Interview transcripts" : "Audio transcripts"}</h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {isStaff
              ? "Paste or type each transcript, check it against the recording, then send it to the author. Approved text can be added to the manuscript."
              : "Review the team's transcript, approve it, or explain what needs to change. Only approved text is added to your manuscript."}
          </p>
        </div>
        {isStaff && !readOnly && (
          <Button variant="brand" className="shrink-0" onClick={() => setCreating(true)}>
            <Plus /> New transcript
          </Button>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <aside className="min-w-0">
          <p className="eyebrow">Transcript list</p>
          <div className="mt-3 space-y-2">
            {transcripts.map((transcript) => (
              <button
                key={transcript.id}
                type="button"
                onClick={() => selectTranscript(transcript.id)}
                className={cn(
                  "w-full rounded-2xl border border-border p-4 text-left transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected?.id === transcript.id && !creating && "border-brand bg-brand-soft",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-medium leading-snug">{transcript.title}</span>
                  <FileText className="h-4 w-4 shrink-0 text-brand-deep" />
                </span>
                <span className="mt-2 block text-xs text-muted-foreground">
                  {transcript.word_count.toLocaleString()} words · {TRANSCRIPT_STATUS_LABELS[transcript.status as TranscriptStatus]}
                </span>
              </button>
            ))}
            {transcripts.length === 0 && (
              <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                {isStaff ? "No transcripts yet. Start with the first recording or conversation." : "Transcripts from the team will appear here."}
              </p>
            )}
          </div>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
            {recordings.length} {recordings.length === 1 ? "recording" : "recordings"} available. Transcription is prepared by the team, not generated automatically.
          </p>
        </aside>

        <div className="min-w-0">
          {creating || selected ? (
            <TranscriptDetail
              key={creating ? "new" : `${selected?.id}:${selected?.updated_at}`}
              projectId={project.id}
              transcript={creating ? null : (selected ?? null)}
              recordings={recordings}
              isStaff={isStaff}
              readOnly={readOnly}
              nextNumber={transcripts.length + 1}
              onCreated={(id) => {
                setCreating(false);
                setSelectedId(id);
              }}
              onCancel={() => setCreating(false)}
              onOpenManuscript={onOpenManuscript}
            />
          ) : (
            <div className="flex min-h-72 flex-col items-center justify-center rounded-3xl border border-dashed border-border bg-paper p-8 text-center">
              <AudioLines className="h-10 w-10 text-brand-deep" />
              <h4 className="mt-4 text-lg font-medium">From recording to manuscript</h4>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                {isStaff ? "Create a transcript to begin reviewing the recorded material." : "Your recordings stay in Files; the reviewed text will appear here."}
              </p>
              {isStaff && !readOnly && <Button className="mt-5" variant="outline" onClick={() => setCreating(true)}><FilePlus2 /> Create the first transcript</Button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TranscriptDetail({
  projectId,
  transcript,
  recordings,
  isStaff,
  readOnly,
  nextNumber,
  onCreated,
  onCancel,
  onOpenManuscript,
}: {
  projectId: string;
  transcript: Transcript | null;
  recordings: ProjectFile[];
  isStaff: boolean;
  readOnly: boolean;
  nextNumber: number;
  onCreated: (id: string) => void;
  onCancel: () => void;
  onOpenManuscript: () => void;
}) {
  const queryClient = useQueryClient();
  const importInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(transcript?.title ?? `Transcript ${nextNumber}`);
  const [content, setContent] = useState(transcript?.content ?? "");
  const [sourceFileId, setSourceFileId] = useState(transcript?.source_file_id ?? recordings[0]?.id ?? null);
  const [note, setNote] = useState(transcript?.review_note ?? "");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const status = (transcript?.status ?? "draft") as TranscriptStatus;
  const editable = !readOnly && (transcript === null || canEditTranscript(status, isStaff));
  const canReview = !readOnly && transcript !== null && canReviewTranscript(status, isStaff);
  const recording = recordings.find((file) => file.id === sourceFileId) ?? null;

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["transcripts", projectId] }),
      queryClient.invalidateQueries({ queryKey: ["messages", projectId] }),
    ]);
  }

  async function notify(body: string) {
    await supabase.from("messages").insert({ project_id: projectId, body });
  }

  async function save(nextStatus: "draft" | "in_review") {
    if (!title.trim()) {
      toast.error("Give this transcript a title");
      return;
    }
    if (nextStatus === "in_review" && !content.trim()) {
      toast.error("Add transcript text before sending it for review");
      return;
    }
    setBusy(nextStatus);
    const values = {
      title: title.trim(),
      content,
      source_file_id: sourceFileId,
      status: nextStatus,
    };
    const result = transcript
      ? await supabase.from("transcripts").update(values).eq("id", transcript.id).select().single()
      : await supabase.from("transcripts").insert({ ...values, project_id: projectId }).select().single();
    if (!result.error && nextStatus === "in_review") {
      await notify(`Transcript “${title.trim()}” is ready for author review.`);
    }
    setBusy(null);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    queryClient.setQueryData(transcriptsQuery(projectId).queryKey, (current: Transcript[] | undefined) => {
      const rows = current ?? [];
      return transcript ? rows.map((row) => row.id === result.data.id ? result.data : row) : [...rows, result.data];
    });
    if (!transcript) onCreated(result.data.id);
    await refresh();
    toast.success(nextStatus === "in_review" ? "Sent to the author for review" : "Transcript saved");
  }

  async function review(nextStatus: "approved" | "changes_requested") {
    if (!transcript) return;
    if (nextStatus === "changes_requested" && !note.trim()) {
      toast.error("Tell the team what to change");
      return;
    }
    setBusy(nextStatus);
    const { error } = await supabase
      .from("transcripts")
      .update({
        status: nextStatus,
        review_note: nextStatus === "changes_requested" ? note.trim() : "",
      })
      .eq("id", transcript.id);
    if (!error) {
      await notify(nextStatus === "approved"
        ? `I approved transcript “${transcript.title}”. It can now be added to the manuscript.`
        : `Changes requested on transcript “${transcript.title}”: ${note.trim()}`);
    }
    setBusy(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    setAsking(false);
    await refresh();
    toast.success(nextStatus === "approved" ? "Transcript approved" : "Change request sent to the team");
  }

  async function addToManuscript() {
    if (!transcript || !canAddTranscript(status, isStaff)) return;
    if (!window.confirm(`Add “${transcript.title}” to the end of the manuscript? This can only be done once.`)) return;
    setBusy("add");
    const { error } = await supabase.rpc("add_transcript_to_manuscript", { _transcript_id: transcript.id });
    if (!error) {
      await notify(`Approved transcript “${transcript.title}” was added to the manuscript.`);
      await queryClient.invalidateQueries({ queryKey: ["manuscript", projectId] });
    }
    setBusy(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success("Approved text added to the manuscript");
  }

  async function remove() {
    if (!transcript || !window.confirm(`Delete “${transcript.title}”? This cannot be undone.`)) return;
    setBusy("delete");
    const { error } = await supabase.from("transcripts").delete().eq("id", transcript.id);
    setBusy(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success("Transcript deleted");
  }

  async function importText(file: File | undefined) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Choose a text file smaller than 2 MB");
      return;
    }
    try {
      setContent(await file.text());
      if (!transcript && file.name.replace(/\.txt$/i, "").trim()) setTitle(file.name.replace(/\.txt$/i, "").slice(0, 160));
      toast.success(`Imported ${file.name}`);
    } catch {
      toast.error("Couldn't read that text file");
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  }

  return (
    <article className="rounded-3xl border border-border p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatusBadge status={status} />
        <span className="text-sm text-muted-foreground">{content.trim() ? content.trim().split(/\s+/).length.toLocaleString() : 0} words</span>
      </div>

      <div className="mt-5 grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="transcript-title">Transcript title</Label>
          <Input id="transcript-title" value={title} onChange={(event) => setTitle(event.target.value)} readOnly={!editable} maxLength={160} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="transcript-recording">Related recording</Label>
          <Select
            value={sourceFileId ?? "none"}
            onValueChange={(value) => setSourceFileId(value === "none" ? null : value)}
            disabled={!editable}
          >
            <SelectTrigger id="transcript-recording" aria-label="Related recording"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No recording linked</SelectItem>
              {recordings.map((file) => <SelectItem key={file.id} value={file.id}>{file.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {recording && <RecordingPlayer recording={recording} />}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <Label htmlFor="transcript-content">Transcript text</Label>
        {editable && (
          <>
            <input ref={importInput} type="file" accept=".txt,text/plain" className="sr-only" aria-label="Import transcript text" onChange={(event) => importText(event.target.files?.[0])} />
            <Button variant="ghost" size="sm" onClick={() => importInput.current?.click()}><FileUp /> Import .txt</Button>
          </>
        )}
      </div>
      <Textarea
        id="transcript-content"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        readOnly={!editable}
        maxLength={500000}
        rows={18}
        placeholder="Paste or type the reviewed transcript here. Separate paragraphs with a blank line…"
        className="mt-2 min-h-96 resize-y leading-relaxed read-only:bg-paper"
      />

      {transcript?.review_note && status !== "approved" && status !== "added" && (
        <div className="mt-4 rounded-2xl bg-sun/20 p-4 text-sm">
          <p className="flex items-center gap-2 font-semibold"><MessageSquareWarning className="h-4 w-4 text-flame" /> {status === "changes_requested" ? "Author's change request" : "Previous change request"}</p>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{transcript.review_note}</p>
        </div>
      )}

      {editable && (
        <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-border pt-5">
          {!transcript && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
          {transcript && (status === "draft" || status === "changes_requested") && (
            <Button variant="ghost" onClick={remove} disabled={busy !== null}><Trash2 /> Delete</Button>
          )}
          <Button variant="outline" onClick={() => save("draft")} disabled={busy !== null}>
            {busy === "draft" ? <Loader2 className="animate-spin" /> : <Check />} {transcript ? "Save changes" : "Save draft"}
          </Button>
          <Button variant="brand" onClick={() => save("in_review")} disabled={busy !== null || !canSendTranscript(status, content, isStaff)}>
            {busy === "in_review" ? <Loader2 className="animate-spin" /> : <Send />} {status === "changes_requested" ? "Send revised transcript" : status === "in_review" ? "Update & resend" : "Send for author review"}
          </Button>
        </div>
      )}

      {canReview && transcript && (
        <div className="mt-5 border-t border-border pt-5">
          {!asking ? (
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <p className="text-sm text-muted-foreground">Approve only when this text is ready to become part of your book.</p>
              <div className="flex shrink-0 gap-2">
                <Button variant="outline" onClick={() => setAsking(true)} disabled={busy !== null}>Request changes</Button>
                <Button variant="brand" onClick={() => review("approved")} disabled={busy !== null}>
                  {busy === "approved" ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Approve transcript
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              <Label htmlFor="transcript-review-note">What should the team change?</Label>
              <Textarea id="transcript-review-note" rows={4} value={note} onChange={(event) => setNote(event.target.value)} maxLength={5000} placeholder="Point out missing sections, incorrect names, or wording that needs another listen…" />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
                <Button variant="brand" onClick={() => review("changes_requested")} disabled={busy !== null || !note.trim()}>
                  {busy === "changes_requested" ? <Loader2 className="animate-spin" /> : <Send />} Send change request
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {transcript && (status === "approved" || status === "added") && (
        <div className="mt-5 flex flex-col justify-between gap-3 rounded-2xl bg-paper p-4 sm:flex-row sm:items-center">
          <p className="text-sm">
            <span className="flex items-center gap-2 font-semibold text-success"><CheckCircle2 className="h-4 w-4" /> {status === "added" ? "Added to the manuscript" : "Approved by the author"}</span>
            <span className="mt-1 block text-muted-foreground">
              {status === "added"
                ? `Added ${transcript.added_at ? new Date(transcript.added_at).toLocaleDateString(undefined, { dateStyle: "medium" }) : "successfully"}. This transcript is now locked.`
                : isStaff ? "Add this exact approved text to the end of the manuscript." : "The team can now add this text to your manuscript."}
            </span>
          </p>
          {status === "approved" && isStaff && !readOnly ? (
            <Button variant="brand" className="shrink-0" onClick={addToManuscript} disabled={busy !== null}>
              {busy === "add" ? <Loader2 className="animate-spin" /> : <FilePlus2 />} Add to manuscript
            </Button>
          ) : status === "added" ? (
            <Button variant="outline" className="shrink-0" onClick={onOpenManuscript}>View manuscript</Button>
          ) : null}
        </div>
      )}
    </article>
  );
}

function StatusBadge({ status }: { status: TranscriptStatus }) {
  return (
    <Badge variant={status === "approved" || status === "added" ? "default" : status === "changes_requested" ? "secondary" : "outline"}>
      {TRANSCRIPT_STATUS_LABELS[status]}
    </Badge>
  );
}

function RecordingPlayer({ recording }: { recording: ProjectFile }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["recording-preview", recording.id],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from("project-files").createSignedUrl(recording.storage_path, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
    staleTime: 50 * 60 * 1000,
  });
  return (
    <div className="mt-5 rounded-2xl bg-paper p-4">
      <p className="flex items-center gap-2 text-sm font-medium"><AudioLines className="h-4 w-4 text-brand-deep" /> Listen while reviewing</p>
      <p className="mt-1 truncate text-xs text-muted-foreground">{recording.name}</p>
      {isLoading && <div className="mt-3 h-8 animate-pulse rounded-lg bg-muted" />}
      {data && <audio className="mt-3 w-full" controls preload="metadata" src={data}>Your browser cannot play this recording.</audio>}
      {error && <p className="mt-2 text-xs text-muted-foreground">This recording can be downloaded from Files.</p>}
    </div>
  );
}
