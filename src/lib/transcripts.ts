export const TRANSCRIPT_STATUSES = ["draft", "in_review", "changes_requested", "approved", "added"] as const;
export type TranscriptStatus = (typeof TRANSCRIPT_STATUSES)[number];

export const TRANSCRIPT_STATUS_LABELS: Record<TranscriptStatus, string> = {
  draft: "Team draft",
  in_review: "Ready for author review",
  changes_requested: "Changes requested",
  approved: "Approved by author",
  added: "Added to manuscript",
};

export function isTranscriptSource(sourceType: string): boolean {
  return sourceType === "audio" || sourceType === "interview";
}

/** Only the team can prepare text, and approval locks it against further edits. */
export function canEditTranscript(status: TranscriptStatus, isStaff: boolean): boolean {
  return isStaff && (status === "draft" || status === "in_review" || status === "changes_requested");
}

/** Authors review only text the team has explicitly sent to them. */
export function canReviewTranscript(status: TranscriptStatus, isStaff: boolean): boolean {
  return !isStaff && status === "in_review";
}

/** The database enforces the same rule: staff may append approved text exactly once. */
export function canAddTranscript(status: TranscriptStatus, isStaff: boolean): boolean {
  return isStaff && status === "approved";
}

export function canSendTranscript(status: TranscriptStatus, content: string, isStaff: boolean): boolean {
  return canEditTranscript(status, isStaff) && content.trim().length > 0;
}
