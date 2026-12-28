import { useEffect, useRef, useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { BRIEF_QUESTIONS, briefMissing, type BriefAnswers } from "@/lib/writing";
import { briefQuery } from "@/lib/workspace";

export function BookBrief({ projectId, isIdea, onSent }: { projectId: string; isIdea: boolean; onSent: () => void }) {
  const queryClient = useQueryClient();
  const { data: row } = useSuspenseQuery(briefQuery(projectId));
  const [answers, setAnswers] = useState<BriefAnswers>((row?.answers as BriefAnswers) ?? {});
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [sending, setSending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(answers);
  const saving = useRef<Promise<boolean> | null>(null);
  latest.current = answers;

  async function persist(extra: { submitted_at?: string } = {}) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setState("saving");
    while (saving.current) await saving.current;
    const submitted = latest.current;
    const request = (async () => {
      const { data, error } = await supabase
        .from("book_briefs")
        .upsert({ project_id: projectId, answers: submitted, ...extra })
        .select()
        .single();
      if (error) {
        setState("error");
        toast.error(`Couldn't save: ${error.message}`);
        return false;
      }
      setState(latest.current === submitted ? "saved" : "dirty");
      queryClient.setQueryData(briefQuery(projectId).queryKey, data);
      return true;
    })();
    saving.current = request;
    try {
      return await request;
    } finally {
      saving.current = null;
    }
  }

  useEffect(
    () => () => {
      if (timer.current) void persist();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function set(key: string, value: string) {
    setAnswers((a) => ({ ...a, [key]: value }));
    setState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist(), 1200);
  }

  const missing = briefMissing(answers);
  const sentAt = row?.submitted_at ? new Date(row.submitted_at) : null;

  async function send() {
    if (missing.length) {
      toast.error(`Please answer: ${missing.join(", ")}`);
      return;
    }
    setSending(true);
    const ok = await persist({ submitted_at: new Date().toISOString() });
    if (ok) {
      await supabase.from("messages").insert({
        project_id: projectId,
        body: sentAt ? "I've updated my book brief." : "I've sent my book brief — it's in the Brief tab.",
      });
      await queryClient.invalidateQueries({ queryKey: ["messages", projectId] });
      toast.success("Brief sent to the team");
      onSent();
    }
    setSending(false);
  }

  return (
    <div>
      <p className="max-w-2xl text-sm text-muted-foreground">
        {isIdea
          ? "Tell your ghostwriter about the book you want. Short answers are fine — we'll talk through the details with you."
          : "Help the team understand your book: who it's for and how it should feel."}
      </p>
      <div className="mt-6 grid gap-5">
        {BRIEF_QUESTIONS.map((q) => (
          <div key={q.key} className="grid gap-1.5">
            <Label htmlFor={`brief-${q.key}`}>
              {q.label} {q.required && <span className="text-flame">*</span>}
            </Label>
            {q.long ? (
              <Textarea id={`brief-${q.key}`} rows={5} value={answers[q.key] ?? ""} onChange={(e) => set(q.key, e.target.value)} placeholder={q.hint} />
            ) : (
              <Input id={`brief-${q.key}`} value={answers[q.key] ?? ""} onChange={(e) => set(q.key, e.target.value)} placeholder={q.hint} />
            )}
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-col gap-3 rounded-2xl bg-paper p-4 sm:flex-row sm:items-center sm:justify-between">
        <span role="status" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          {state === "saving" ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : state === "dirty" ? "Editing…" : state === "error" ? "Not saved" : <><Check className="h-4 w-4 text-success" /> Saved</>}
          {sentAt && ` · sent ${sentAt.toLocaleDateString(undefined, { dateStyle: "medium" })}`}
        </span>
        {state === "error" && <Button variant="outline" onClick={() => void persist()}>Retry save</Button>}
        <Button variant="brand" onClick={send} disabled={sending}>
          {sending ? <Loader2 className="animate-spin" /> : <Send />} {sentAt ? "Send update to the team" : "Send brief to the team"}
        </Button>
      </div>
    </div>
  );
}
