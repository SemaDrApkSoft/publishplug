import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EDIT_MAX_BYTES, EDITED_MANUSCRIPTS_BUCKET, editingClient } from "@/lib/editing-data";
import {
  EDITING_SERVICES,
  editingStatus,
  type EditedManuscript,
  type EditingDecision,
  type EditingService,
} from "@/lib/editing";

const bucket = () => editingClient.storage.from(EDITED_MANUSCRIPTS_BUCKET);

export function EditingSummary({
  services,
  deliveries,
  onOpen,
}: {
  services: EditingService[];
  deliveries: EditedManuscript[];
  onOpen: () => void;
}) {
  return (
    <section className="mt-6 rounded-2xl border border-border p-5">
      <h3 className="text-lg font-medium">Editing progress</h3>
      <ul className="mt-3 space-y-2 text-sm">
        {services.map((code) => (
          <li key={code} className="flex flex-wrap justify-between gap-2">
            <span>{EDITING_SERVICES[code]}</span>
            <span className="text-muted-foreground">
              {editingStatus(deliveries.find((edit) => edit.service_code === code))}
            </span>
          </li>
        ))}
      </ul>
      <Button variant="outline" className="mt-4" onClick={onOpen}>
        Open editing workspace
      </Button>
    </section>
  );
}

export function EditingWorkspace({
  bookId,
  services,
  deliveries,
  isStaff,
  canEdit,
  onChange,
}: {
  bookId: string;
  services: EditingService[];
  deliveries: EditedManuscript[];
  isStaff: boolean;
  canEdit: boolean;
  onChange: () => Promise<unknown>;
}) {
  return (
    <section className="space-y-4">
      <h3 className="text-xl font-medium">Edited manuscripts</h3>
      <p className="text-sm text-muted-foreground">
        Each editing service has its own delivery, review and version history.
      </p>
      {services.map((code) => (
        <EditingServiceCard
          key={code}
          bookId={bookId}
          code={code}
          deliveries={deliveries.filter((edit) => edit.service_code === code)}
          isStaff={isStaff}
          canEdit={canEdit}
          onChange={onChange}
        />
      ))}
    </section>
  );
}

function EditingServiceCard({
  bookId,
  code,
  deliveries,
  isStaff,
  canEdit,
  onChange,
}: {
  bookId: string;
  code: EditingService;
  deliveries: EditedManuscript[];
  isStaff: boolean;
  canEdit: boolean;
  onChange: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [failure, setFailure] = useState("");
  const [current, ...history] = deliveries;
  const reviewTarget = current?.id;
  const [feedbackTarget, setFeedbackTarget] = useState<string>();

  async function download(edit: EditedManuscript) {
    const { data, error } = await bucket().createSignedUrl(edit.storage_path, 90, {
      download: edit.file_name,
    });
    if (error || !data) {
      toast.error(error?.message ?? "Could not download the manuscript.");
      return;
    }
    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.click();
  }

  async function deliver(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("document");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > EDIT_MAX_BYTES ||
      file.name.length > 255 ||
      !/\.(docx|pdf)$/i.test(file.name)
    ) {
      setFailure("Choose a Word (.docx) or PDF document up to 50 MB.");
      return;
    }
    const path = `${bookId}/${code}/${crypto.randomUUID()}${file.name.toLowerCase().endsWith(".pdf") ? ".pdf" : ".docx"}`;
    setBusy(true);
    try {
      const { error: uploadError } = await bucket().upload(path, file);
      if (uploadError) throw uploadError;
      const result = await editingClient.rpc("deliver_edited_manuscript", {
        book_id: bookId,
        code,
        object_path: path,
        original_name: file.name,
        note: String(data.get("note") ?? "").trim(),
      });
      if (result.error) {
        // A committed delivery protects its object from deletion even if the response was lost.
        await bucket().remove([path]);
        throw result.error;
      }
      form.reset();
      toast.success("Edited manuscript sent for review");
      await onChange();
    } catch (error) {
      setFailure(
        error && typeof error === "object" && "message" in error
          ? String(error.message)
          : "Could not send the delivery.",
      );
      await onChange();
    } finally {
      setBusy(false);
    }
  }

  async function review(decision: EditingDecision) {
    if (!current || (decision === "changes" && (!feedback.trim() || feedbackTarget !== current.id)))
      return;
    setBusy(true);
    setFailure("");
    try {
      const { error } = await editingClient.rpc("review_edited_manuscript", {
        book_id: bookId,
        delivery_id: current.id,
        decision,
        note: decision === "changes" ? feedback.trim() : "",
      });
      if (error) {
        setFailure(error.message);
        return;
      }
      setRequesting(false);
      setFeedback("");
      toast.success(
        decision === "approved" ? "Edited manuscript approved" : "Changes sent to the team",
      );
    } finally {
      setBusy(false);
      await onChange();
    }
  }

  function fileRow(edit: EditedManuscript, earlier = false) {
    return (
      <div className="space-y-1">
        <p className="text-sm">
          <strong>Version {edit.version}</strong> ·{" "}
          {earlier && edit.status === "pending" ? "Superseded" : editingStatus(edit)}
        </p>
        <Button
          variant="link"
          className="h-auto whitespace-normal break-all p-0 text-left"
          onClick={() => void download(edit)}
        >
          {edit.file_name}
        </Button>
        {edit.delivery_note && <p className="whitespace-pre-wrap text-sm">{edit.delivery_note}</p>}
        {edit.review_note && (
          <p className="whitespace-pre-wrap text-sm">
            <strong>Author feedback</strong> {edit.review_note}
          </p>
        )}
      </div>
    );
  }

  return (
    <article className="space-y-4 rounded-2xl border border-border p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">{EDITING_SERVICES[code]}</h4>
        <span className="rounded-full bg-paper px-3 py-1 text-sm">{editingStatus(current)}</span>
      </header>
      {current ? (
        fileRow(current)
      ) : (
        <p className="text-sm text-muted-foreground">
          The edited manuscript will appear here when the team sends it.
        </p>
      )}
      {!isStaff && canEdit && current?.status === "pending" && (
        <div className="space-y-3">
          {requesting && feedbackTarget === reviewTarget ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void review("changes");
              }}
              className="space-y-3"
            >
              <Label htmlFor={`feedback-${code}`}>What should the team change?</Label>
              <Textarea
                id={`feedback-${code}`}
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
                maxLength={2000}
                required
              />
              <Button type="submit" disabled={busy || !feedback.trim()}>
                Send change request
              </Button>
              <Button variant="ghost" type="button" onClick={() => setRequesting(false)}>
                Cancel
              </Button>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="brand" disabled={busy} onClick={() => void review("approved")}>
                Approve manuscript
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setFeedbackTarget(reviewTarget);
                  setFeedback("");
                  setRequesting(true);
                }}
              >
                Request changes
              </Button>
            </div>
          )}
        </div>
      )}
      {isStaff && canEdit && current?.status !== "approved" && (
        <form className="space-y-2" onSubmit={(event) => void deliver(event)}>
          <Label htmlFor={`edited-file-${code}`}>Edited Word or PDF file</Label>
          <Input
            id={`edited-file-${code}`}
            type="file"
            name="document"
            accept=".docx,.pdf"
            required
            disabled={busy}
          />
          <Label htmlFor={`edited-note-${code}`}>Note for the author (optional)</Label>
          <Textarea
            id={`edited-note-${code}`}
            name="note"
            maxLength={2000}
            rows={2}
            disabled={busy}
          />
          <Button variant="brand" type="submit" disabled={busy}>
            {busy ? "Sending…" : current ? "Send revised manuscript" : "Send edited manuscript"}
          </Button>
        </form>
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">Earlier versions ({history.length})</summary>
          <ul className="mt-3 space-y-3">
            {history.map((edit) => (
              <li key={edit.id}>{fileRow(edit, true)}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}
