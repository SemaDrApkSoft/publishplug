import { useState } from "react";
import { toast } from "sonner";
import { ArrowRight, CheckCircle2, Circle, Loader2, PartyPopper, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Project, ProjectFile } from "@/lib/books";
import type { SourceType } from "@/lib/pricing";
import { allDeliverablesApproved, canStart, currentDeliverables, startSteps } from "@/lib/writing";
import { canOpenDesign, isDesignFile } from "@/lib/design";

export type WorkspaceTab = "start" | "brief" | "transcripts" | "manuscript" | "editing" | "files" | "design" | "print" | "publishing" | "launch" | "messages";

/** The author's to-do panel after paying: what to hand over, then what happens next. */
export function NextSteps({
  project,
  files,
  manuscriptWords,
  briefSent,
  isStaff,
  onGo,
  onChange,
}: {
  project: Project;
  files: ProjectFile[];
  manuscriptWords: number;
  briefSent: boolean;
  isStaff: boolean;
  onGo: (tab: WorkspaceTab, fileKind?: "audio" | "manuscript") => void;
  onChange: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const input = {
    sourceType: project.source_type as SourceType,
    fileKinds: files.map((f) => f.kind),
    manuscriptWords,
    briefSent,
  };
  const steps = startSteps(input);
  const ready = canStart(input);

  async function move(stage: "content" | "publishing", success: string) {
    setBusy(true);
    const { error } = await supabase.from("projects").update({ stage }).eq("id", project.id);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(success);
    await onChange();
  }

  if (project.stage === "ordered") {
    return (
      <div>
        <h3 className="text-xl font-medium">Get your book started</h3>
        <p className="mt-1 text-sm text-muted-foreground">Hand over your material, then press start — the team picks it up from there.</p>
        <ol className="mt-5 space-y-3">
          {steps.map((s, i) => (
            <li key={s.key} className="flex flex-col gap-3 rounded-2xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-center gap-3 text-sm">
                {s.done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success" /> : <Circle className="h-5 w-5 shrink-0 text-muted-foreground" />}
                <span><span className="font-semibold">Step {i + 1}.</span> {s.label}</span>
              </span>
              {!s.done && (
                <Button variant="outline" size="sm" onClick={() => onGo(s.tab, s.fileKind)}>
                  {s.fileKind === "audio" ? "Upload recordings" : s.fileKind === "manuscript" ? "Upload monograph" : s.tab === "brief" ? "Open brief" : "Open manuscript"} <ArrowRight />
                </Button>
              )}
            </li>
          ))}
          {project.source_type !== "idea" && <li className="flex items-center gap-3 rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            <Circle className="h-5 w-5 shrink-0" />
            <span><span className="font-semibold text-foreground">Optional.</span> Fill in the book brief and share reference files — it helps the team get your voice right.</span>
          </li>}
        </ol>
        <div className="mt-6 flex flex-col gap-3 rounded-2xl bg-paper p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {ready ? "All set. Starting moves your book to the Content stage." : "Finish the steps above to start your book."}
          </p>
          <Button
            variant="brand"
            size="lg"
            disabled={!ready || busy}
            onClick={() => move("content", "Your book is under way")}
          >
            {busy ? <Loader2 className="animate-spin" /> : <Rocket />} Start my book
          </Button>
        </div>
      </div>
    );
  }

  if (project.stage === "review" && !isStaff) {
    const approved = allDeliverablesApproved(files);
    const remaining = currentDeliverables(files).filter((file) => file.review_status !== "approved");
    return (
      <div>
        <h3 className="text-xl font-medium">Review your files</h3>
        <p className="mt-1 text-sm text-muted-foreground">Review the latest version of each delivery.</p>
        <div className="mt-6 flex flex-col gap-3 rounded-2xl bg-paper p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {approved ? "Everything is approved. Send your book to publishing." : remaining.length ? `${remaining.length} ${remaining.length === 1 ? "delivery needs" : "deliveries need"} your approval.` : "Waiting for the team to send your files."}
          </p>
          <div className="flex gap-2">
            {remaining.some(isDesignFile) && <Button variant="outline" onClick={() => onGo("design")}>Review designs <ArrowRight /></Button>}
            {remaining.some((file) => !isDesignFile(file)) && <Button variant="outline" onClick={() => onGo("files")}>Review other files <ArrowRight /></Button>}
            <Button
              variant="brand"
              disabled={!approved || busy}
              onClick={() => move("publishing", "Sent to publishing")}
            >
              {busy ? <Loader2 className="animate-spin" /> : <PartyPopper />} Approve & publish
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const NEXT: Record<string, { title: string; body: string }> = {
    content: { title: "Writing and editing are under way", body: "Keep working in the Manuscript tab — the team sees your changes and will message you with questions and drafts." },
    design: { title: "Your book is being designed", body: canOpenDesign(files, isStaff) ? "Your design options are ready for review." : "Your design options are being prepared by the team." },
    review: { title: "The author is reviewing the files", body: "Once every file from the team is approved, the author can send the book to publishing." },
    publishing: { title: "Publishing is under way", body: "ISBNs, final files and store listings are being set up. We'll message you when it goes live." },
    launched: { title: "Your book is live!", body: "Congratulations. Keep the launch going — message the team for marketing support." },
  };
  const n = NEXT[project.stage];
  if (!n) return null;
  return (
    <div className="rounded-2xl bg-paper p-5">
      <h3 className="text-xl font-medium">{n.title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{n.body}</p>
      {(project.stage === "publishing" || project.stage === "launched") && <Button className="mt-4" variant="outline" onClick={() => onGo("publishing")}>View publishing progress <ArrowRight /></Button>}
      {canOpenDesign(files, isStaff) && (project.stage === "content" || project.stage === "design") && <Button className="mt-4" variant="brand" onClick={() => onGo("design")}>Next: Design <ArrowRight /></Button>}
    </div>
  );
}
