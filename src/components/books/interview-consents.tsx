import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import type { ProjectFile } from "@/lib/books";
import { interviewConsentBucket, intervieweeConsentsQuery, type IntervieweeConsent } from "@/lib/interview-consent";
import { acceptsFile, FILE_ACCEPT } from "@/lib/workspace";
import { uploadBookFile } from "@/lib/book-file-upload";
import { storageUploadLimit, storageUploadLimitLabel } from "@/lib/storage-limits";
import { previewType } from "@/lib/design";

const message = (error: unknown) =>
  typeof error === "object" && error && "message" in error && typeof error.message === "string"
    ? error.message : "The consent checklist could not be updated.";

export function InterviewConsents({ bookId, authorId, people, legacyFiles, canEdit, loading, loadFailed, onRetry }: {
  bookId: string;
  authorId: string;
  people: IntervieweeConsent[];
  legacyFiles: ProjectFile[];
  canEdit: boolean;
  loading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState<IntervieweeConsent | null>(null);
  const [preview, setPreview] = useState<{ name: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const complete = people.filter((person) => person.signed_at && person.form_path).length;

  const refresh = () => queryClient.invalidateQueries(intervieweeConsentsQuery(bookId));

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const { error } = await supabase.rpc("add_interviewee", { p_book: bookId, p_name: name });
      if (error) throw error;
      setName("");
      await refresh();
    } catch (error) {
      toast.error(message(error));
    } finally {
      setSaving(false);
    }
  }

  async function open(name: string, path: string, legacy = false) {
    setBusy(true);
    try {
      const bucket = legacy ? supabase.storage.from("project-files") : interviewConsentBucket();
      const { data, error } = await bucket.createSignedUrl(path, 120);
      if (error) throw error;
      setPreview({ name, url: data.signedUrl });
    } catch (error) {
      toast.error(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(person: IntervieweeConsent) {
    if (!window.confirm(`Remove ${person.full_name} from this interview?`)) return;
    setBusy(true);
    try {
      const { data: path, error } = await supabase.rpc("remove_interviewee", { p_book: bookId, p_person: person.id });
      if (error) throw error;
      if (path) {
        const removed = await interviewConsentBucket().remove([path]);
        if (removed.error) toast.error("Interviewee removed, but the old file could not be deleted.");
      }
      await refresh();
    } catch (error) {
      toast.error(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="interview-consent" className="scroll-mt-6 rounded-3xl border border-border bg-card p-6 shadow-soft">
      <h2 className="text-xl font-medium">Interviewee consent</h2>
      <p className="mt-1 text-sm text-muted-foreground">List everyone interviewed and upload one signed form for each person before checkout.</p>
      {loading && <p className="mt-4 text-sm" role="status">Loading interviewees…</p>}
      {loadFailed && <Button className="mt-4" variant="outline" onClick={onRetry}>Retry loading interviewees</Button>}
      {!loading && !loadFailed && <p role="status" className="mt-4 text-sm font-medium">
        {people.length ? `${complete} of ${people.length} signed forms recorded` : "No interviewees added yet"}
      </p>}
      <ul className="mt-3 space-y-2">
        {people.map((person) => (
          <li key={person.id} className="rounded-xl bg-paper p-3 text-sm">
            <p className="break-words font-medium">{person.full_name}</p>
            <p className="break-words text-muted-foreground">{person.form_name ?? "Signed form missing"}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {person.form_path && person.form_name && <Button size="sm" variant="outline" disabled={busy}
                onClick={() => void open(person.form_name!, person.form_path!)}>
                Open form<span className="sr-only"> for {person.full_name}</span>
              </Button>}
              {canEdit && <>
                <Button size="sm" variant="outline" onClick={() => setActive(person)}>
                  <FileUp /> {person.form_path ? "Replace form" : "Upload form"}<span className="sr-only"> for {person.full_name}</span>
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(person)}>
                  Remove<span className="sr-only"> {person.full_name}</span>
                </Button>
              </>}
            </div>
          </li>
        ))}
      </ul>
      {canEdit && !loadFailed && (
        <form className="mt-4 space-y-2" onSubmit={(event) => void add(event)}>
          <Label htmlFor="interviewee-name">Interviewee name</Label>
          <div className="flex flex-wrap gap-2">
            <Input className="min-w-32 flex-1" id="interviewee-name" maxLength={160} required value={name} onChange={(event) => setName(event.target.value)} />
            <Button variant="outline" disabled={saving || !name.trim()} type="submit">Add interviewee</Button>
          </div>
        </form>
      )}
      {legacyFiles.length > 0 && (
        <div className="mt-5 border-t pt-4">
          <h3 className="font-medium">Earlier consent uploads</h3>
          <p className="mt-1 text-sm text-muted-foreground">These remain available. Upload a signed copy against each name to complete the checklist.</p>
          {legacyFiles.map((file) => <Button key={file.id} className="mt-2" variant="outline" size="sm" disabled={busy}
            onClick={() => void open(file.name, file.storage_path, true)}>Open {file.name}</Button>)}
        </div>
      )}
      {active && <UploadConsentForm bookId={bookId} authorId={authorId} person={active}
        onClose={() => setActive(null)} onSaved={() => { setActive(null); void refresh(); }} />}
      <Dialog open={!!preview} onOpenChange={(next) => { if (!next) setPreview(null); }}>
        {preview && (
          <DialogContent className="flex max-h-[90dvh] max-w-4xl flex-col overflow-auto">
            <DialogHeader>
              <DialogTitle className="break-words">{preview.name}</DialogTitle>
              <DialogDescription>Signed interview consent form</DialogDescription>
            </DialogHeader>
            {previewType(preview.name) === "pdf" && <iframe className="h-[65dvh] w-full" src={preview.url} title={preview.name} />}
            {previewType(preview.name) === "image" && <img className="max-h-[65dvh] object-contain" src={preview.url} alt={preview.name} />}
            <Button variant="outline" asChild><a href={preview.url} target="_blank" rel="noopener noreferrer">Open or download original</a></Button>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

function UploadConsentForm({ bookId, authorId, person, onClose, onSaved }: {
  bookId: string;
  authorId: string;
  person: IntervieweeConsent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [signed, setSigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number>();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !signed) return;
    if (!file.size || file.size > storageUploadLimit || !acceptsFile("consent", file.name)) {
      setError(`Choose a PDF, DOCX, JPG or PNG file up to ${storageUploadLimitLabel}.`);
      return;
    }
    setBusy(true);
    setError("");
    setProgress(undefined);
    const extension = file.name.split(".").pop()!.toLowerCase();
    const path = `${authorId}/${bookId}/${crypto.randomUUID()}.${extension}`;
    const acceptedMime: Record<string, string> = {
      pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    };
    try {
      await uploadBookFile("interview-consent", path, file, setProgress, file.type || acceptedMime[extension]);
      const result = await supabase.rpc("save_interviewee_form", {
        p_book: bookId, p_person: person.id, p_path: path, p_name: file.name, p_signed: signed,
      });
      if (result.error) {
        const cleanup = await interviewConsentBucket().remove([path]);
        if (cleanup.error) toast.error("The temporary upload could not be deleted.");
        throw result.error;
      }
      if (result.data) {
        const cleanup = await interviewConsentBucket().remove([result.data]);
        if (cleanup.error) toast.error("The new form was saved, but the old file could not be deleted.");
      }
      toast.success("Signed consent form saved");
      onSaved();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Signed form for {person.full_name}</DialogTitle>
          <DialogDescription>Upload the completed release signed by this interviewee.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <Label htmlFor="interview-form-file">Consent form file</Label>
            <Input id="interview-form-file" type="file" accept={FILE_ACCEPT.consent} required
              onChange={(event) => { setFile(event.currentTarget.files?.[0]); setSigned(false); }} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={signed} onCheckedChange={(value) => setSigned(value === true)} />
            This form is signed by {person.full_name}.
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" variant="brand" disabled={busy || !file || !signed}>
            {busy && <Loader2 className="animate-spin" />} {progress !== undefined && busy && progress < 100 ? `Uploading ${progress}%` : "Save signed form"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
