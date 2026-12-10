export const TRANSCRIPT_STATUSES = ["draft", "approved", "added"] as const;
export type TranscriptStatus = (typeof TRANSCRIPT_STATUSES)[number];

export const TRANSCRIPT_STATUS_LABELS: Record<string, string> = {
  draft: "Team draft",
  approved: "Approved by team",
  added: "Added to manuscript",
};

export function isTranscriptSource(sourceType: string): boolean {
  return sourceType === "audio" || sourceType === "interview";
}

/** The team edits drafts and approved text until it is added to the manuscript. */
export function canEditTranscript(status: string, isStaff: boolean): boolean {
  return isStaff && (status === "draft" || status === "approved");
}

/** The team approves; authors never approve or edit (also enforced in the database). */
export function canApproveTranscript(status: string, content: string, isStaff: boolean): boolean {
  return isStaff && status === "draft" && content.trim().length > 0;
}

/** Authors only see transcripts the team has approved. */
export function visibleToAuthor(status: string): boolean {
  return status === "approved" || status === "added";
}

/** The database enforces the same rule: staff append approved text exactly once. */
export function canAddTranscript(status: string, isStaff: boolean): boolean {
  return isStaff && status === "approved";
}
