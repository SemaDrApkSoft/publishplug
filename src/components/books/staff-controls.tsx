import { useState } from "react";
import { toast } from "sonner";
import { Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { OrderRow, Project, ProjectFile } from "@/lib/books";
import { stageInfo, type Stage } from "@/lib/stages";
import { currentDeliverables } from "@/lib/writing";
import { publishingQuery } from "@/lib/publishing-data";
import { useQuery, useQueryClient } from "@tanstack/react-query";

/** Team-only panel: move the book along and price custom-quote services. */
export function StaffControls({
  project,
  orders,
  files,
  onChange,
}: {
  project: Project;
  orders: OrderRow[];
  files: ProjectFile[];
  onChange: () => Promise<unknown>;
}) {
  const qc = useQueryClient();
  const { data: publishing } = useQuery({
    ...publishingQuery(project.id),
    enabled: project.stage === "publishing" || project.stage === "launched",
    refetchInterval: 6000,
  });
  const nextStages: Partial<Record<Stage, Stage>> = {
    content: "design",
    design: "review",
    publishing: "launched",
  };
  const next = nextStages[project.stage];
  const storeNeedsChanges = publishing?.stores.some(
    (store) => store.status === "changes_requested",
  );
  const historyKey = ["book-stage-overrides", project.id];
  const { data: overrides, isError: historyFailed } = useQuery({
    queryKey: historyKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("book_stage_overrides")
        .select("*")
        .eq("project_id", project.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const [override, setOverride] = useState<{ target: Stage; explanation: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const pending = orders.filter((o) => o.price == null);

  const missing =
    next === "review" && !currentDeliverables(files).length
      ? "Send at least one finished delivery for the author to review."
      : next === "launched" && !publishing?.stores.some((store) => store.status === "live")
        ? "Mark a store listing live before launching, or confirm the book launched elsewhere."
        : null;

  function askForReason(target: Stage, explanation: string) {
    setReason("");
    setOverride({ target, explanation });
  }

  async function saveStage(stage: Stage, overrideReason?: string) {
    setBusy("stage");
    try {
      const { error } = await supabase.rpc("move_book_stage", {
        p_book: project.id,
        p_expected: project.stage,
        p_target: stage,
        ...(overrideReason ? { p_reason: overrideReason } : {}),
      });
      if (error) {
        toast.error(error.message);
        await onChange();
        return;
      }
      setOverride(null);
      toast.success(`Moved to ${stageInfo(stage).label}`);
      await Promise.all([onChange(), qc.invalidateQueries({ queryKey: historyKey })]);
    } finally {
      setBusy(null);
    }
  }

  async function savePrice(o: OrderRow) {
    const value = Number(prices[o.id]);
    if (!(value > 0)) {
      toast.error("Enter a price in Naira");
      return;
    }
    setBusy(o.id);
    const { error } = await supabase
      .from("orders")
      .update({ price: value, unit_price: value })
      .eq("id", o.id);
    setBusy(null);
    if (error) {
      toast.error(error.message);
      return;
    }
    if (pending.length === 1) {
      const message = await supabase
        .from("messages")
        .insert({
          project_id: project.id,
          body: "Your custom quote is ready. You can review it and place your order.",
        });
      if (message.error) toast.error("Price saved. The quote message couldn't be sent.");
      await qc.invalidateQueries({ queryKey: ["messages", project.id] });
    }
    toast.success("Quote updated");
    await onChange();
  }

  return (
    <section className="rounded-3xl border border-brand/40 bg-accent/50 p-6 shadow-soft">
      <h2 className="flex items-center gap-2 text-xl font-medium">
        <ShieldCheck className="h-5 w-5 text-brand-deep" /> Team controls
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Only Publish Plug staff see this.</p>
      {next ? (
        <div className="mt-4 space-y-2">
          {missing && <p className="text-sm text-muted-foreground">{missing}</p>}
          <Button
            variant="brand"
            onClick={() => (missing ? askForReason(next, missing) : void saveStage(next))}
            disabled={busy !== null}
          >
            {busy === "stage" && <Loader2 className="animate-spin" />}{" "}
            {next === "launched" ? "Mark as launched" : `Move to ${stageInfo(next).label}`}
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          {project.stage === "quoted" && "The author places the order once the quote is ready."}
          {project.stage === "ordered" && "Waiting for the author to hand over their material."}
          {project.stage === "review" && "Waiting for the author to approve the latest deliveries."}
          {project.stage === "launched" && "The book has launched."}
        </p>
      )}
      {storeNeedsChanges && (
        <Button
          className="mt-3"
          variant="outline"
          disabled={busy !== null}
          onClick={() =>
            askForReason(
              "content",
              "Reopening lets the author edit the manuscript and handover files again.",
            )
          }
        >
          Reopen for author edits
        </Button>
      )}
      {pending.length > 0 && (
        <div className="mt-5 space-y-3">
          <p className="eyebrow">Custom quotes</p>
          {pending.map((o) => (
            <div key={o.id} className="flex items-center gap-2">
              <span className="flex-1 text-sm font-semibold">
                {o.services?.name ?? o.service_code}
              </span>
              <Input
                type="number"
                min={0}
                step={1000}
                placeholder="₦"
                className="w-32"
                value={prices[o.id] ?? ""}
                onChange={(e) => setPrices((p) => ({ ...p, [o.id]: e.target.value }))}
                aria-label={`Price for ${o.services?.name ?? o.service_code}`}
              />
              <Button variant="outline" onClick={() => savePrice(o)} disabled={busy === o.id}>
                {busy === o.id && <Loader2 className="animate-spin" />} Set
              </Button>
            </div>
          ))}
        </div>
      )}
      {historyFailed && (
        <p className="mt-4 text-sm text-destructive">Stage override history could not load.</p>
      )}
      {!!overrides?.length && (
        <details className="mt-5">
          <summary className="cursor-pointer text-sm font-semibold">Stage overrides</summary>
          <ul className="mt-2 space-y-3 text-sm">
            {overrides.map((entry) => (
              <li key={entry.id}>
                <p className="font-medium">
                  {stageInfo(entry.from_stage).label} → {stageInfo(entry.to_stage).label}
                </p>
                <p className="whitespace-pre-wrap break-words">{entry.reason}</p>
                <time className="text-muted-foreground" dateTime={entry.created_at}>
                  {new Date(entry.created_at).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Dialog
        open={!!override}
        onOpenChange={(open) => {
          if (!open && busy !== "stage") setOverride(null);
        }}
      >
        {override && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Move to {stageInfo(override.target).label} with an override</DialogTitle>
              <DialogDescription>
                {override.explanation} The reason is recorded for your team.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim() && busy !== "stage")
                  void saveStage(override.target, reason.trim());
              }}
              className="space-y-4"
            >
              <div className="grid gap-2">
                <Label htmlFor="stage-override-reason">Reason for the override</Label>
                <Textarea
                  id="stage-override-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={1000}
                  required
                  disabled={busy === "stage"}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy === "stage"}
                  onClick={() => setOverride(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="brand" disabled={!reason.trim() || busy === "stage"}>
                  Confirm override
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
