export const LAUNCH_STATUSES = { todo: "To do", in_progress: "In progress", done: "Done" } as const;
export type LaunchStatus = keyof typeof LAUNCH_STATUSES;

export function websitePreviewUrl(value: string): string | null {
  if (!value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}

export function isOverdue(item: { due_date: string | null; status: string }, today: string) {
  return item.status !== "done" && item.due_date !== null && item.due_date < today;
}

export function dateLabel(value: string | null) {
  if (!value) return "Not scheduled";
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });
}