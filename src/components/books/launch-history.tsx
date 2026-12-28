import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { dateLabel, LAUNCH_STATUSES } from "@/lib/launch";
import { launchHistoryQuery, type LaunchHistoryEntry } from "@/lib/launch-data";
import type { Json } from "@/integrations/supabase/types";

const HISTORY_BATCH = 25;
const fields = {
  title: "Title",
  details: "Notes",
  due_date: "Due date",
  assigned_to: "Assigned to",
  status: "Progress",
  kind: "Item type",
} as const;
type Field = keyof typeof fields;

function displayValue(field: Field, value: Json | undefined) {
  if (typeof value !== "string" || value === "") return "None";
  if (field === "status") return LAUNCH_STATUSES[value as keyof typeof LAUNCH_STATUSES] ?? value;
  if (field === "assigned_to") return value === "author" ? "Author" : "Publish Plug team";
  if (field === "due_date") return dateLabel(value);
  if (field === "kind") return value === "marketing" ? "Marketing request" : "Task";
  return value;
}

function ChangeDetails({ entry }: { entry: LaunchHistoryEntry }) {
  const changes = entry.changes;
  if (changes === null || typeof changes !== "object" || Array.isArray(changes)) return null;
  return (
    <dl className="mt-3 space-y-2 text-sm">
      {(Object.keys(fields) as Field[]).map((field) => {
        const change = changes[field];
        if (!change || typeof change !== "object" || Array.isArray(change)) return null;
        return (
          <div key={field} className="grid gap-0.5">
            <dt className="font-medium">{fields[field]}</dt>
            <dd className="whitespace-pre-wrap break-words text-muted-foreground">
              {entry.action === "updated"
                ? <><span>{displayValue(field, change['before'])}</span><span className="px-1.5">→</span><span>{displayValue(field, change['after'])}</span></>
                : displayValue(field, entry.action === "created" ? change['after'] : change['before'])}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function LaunchHistory({ projectId }: { projectId: string }) {
  const [limit, setLimit] = useState(HISTORY_BATCH);
  const history = useQuery(launchHistoryQuery(projectId, limit));

  return (
    <section className="border-t border-border pt-6" aria-label="Launch activity">
      <h4 className="text-lg font-medium">Launch activity</h4>
      {history.isPending && <p className="mt-2 text-sm text-muted-foreground">Loading activity…</p>}
      {history.isError && <Button className="mt-2" variant="outline" onClick={() => void history.refetch()}>Retry loading activity</Button>}
      {history.data?.entries.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Task changes will appear here.</p>}
      <ul className="mt-3 space-y-2">
        {history.data?.entries.map((entry) => (
          <li key={entry.id} className="rounded-xl border border-border px-4 py-3">
            <details>
              <summary className="cursor-pointer break-words text-sm">
                <strong>{entry.actor_name}</strong> {entry.action} <span>“{entry.item_title}”</span>
                <time dateTime={entry.changed_at} className="ml-2 text-muted-foreground">
                  {new Date(entry.changed_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </time>
              </summary>
              <ChangeDetails entry={entry} />
            </details>
          </li>
        ))}
      </ul>
      {history.data?.hasMore && <Button className="mt-3" variant="outline" onClick={() => setLimit((current) => current + HISTORY_BATCH)}>Show earlier activity</Button>}
    </section>
  );
}
