import type { SourceType } from "./pricing";

/** Questions in the book brief. Required ones gate "Send brief to the team". */
export const BRIEF_QUESTIONS: { key: string; label: string; hint: string; required: boolean; long?: boolean }[] = [
  { key: "pitch", label: "Your book in one or two sentences", hint: "What is it about, and why does it matter?", required: true },
  { key: "audience", label: "Who is it for?", hint: "Age, background, what they are looking for.", required: true },
  { key: "message", label: "The story or key message", hint: "The main events, lessons or argument you want readers to take away.", required: true, long: true },
  { key: "outline", label: "Chapter outline", hint: "One line per chapter is enough. Rough is fine.", required: false, long: true },
  { key: "voice", label: "Tone and voice", hint: "e.g. warm and personal, witty, formal, inspirational.", required: false },
  { key: "comparables", label: "Books like yours", hint: "Titles or authors whose style you enjoy.", required: false },
  { key: "extra", label: "Anything else we should know", hint: "Names to include or avoid, deadlines, sensitive topics.", required: false, long: true },
];

export type BriefAnswers = Record<string, string>;

export function briefMissing(answers: BriefAnswers): string[] {
  return BRIEF_QUESTIONS.filter((q) => q.required && !(answers[q.key] ?? "").trim()).map((q) => q.label);
}

export function countWords(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

export interface StartInput {
  sourceType: SourceType;
  fileKinds: string[];
  manuscriptWords: number;
  briefSent: boolean;
}

export interface StartStep {
  key: string;
  label: string;
  done: boolean;
  /** Which workspace tab helps finish this step. */
  tab: "brief" | "manuscript" | "files";
  fileKind?: "manuscript" | "audio";
}

/** What an author must hand over before pressing "Start my book". */
export function startSteps(i: StartInput): StartStep[] {
  const has = (k: string) => i.fileKinds.includes(k);
  switch (i.sourceType) {
    case "idea":
      return [{ key: "brief", label: "Send your book brief to the team", done: i.briefSent, tab: "brief" }];
    case "manuscript":
      return [
        {
          key: "manuscript",
          label: "Write, paste or import your manuscript",
          done: has("manuscript") || i.manuscriptWords > 0,
          tab: "manuscript",
        },
      ];
    case "audio":
      return [{ key: "audio", label: "Upload your audio recordings", done: has("audio"), tab: "files", fileKind: "audio" }];
    case "interview":
      return [{ key: "audio", label: "Upload your interview recordings", done: has("audio"), tab: "files", fileKind: "audio" }];
    case "monograph":
      return [{ key: "manuscript", label: "Upload your monograph", done: has("manuscript"), tab: "files", fileKind: "manuscript" }];
    default:
      return [];
  }
}

export const canStart = (i: StartInput) => startSteps(i).every((s) => s.done);

/** Files the team delivers for the author to approve. */
export const DELIVERABLE_KIND_LIST = ["transcript", "cover", "interior", "epub", "audio_final"] as const;

export type ReviewStatus = "pending" | "approved" | "changes";

type Delivery = { kind: string; review_status: string | null; version?: number };

/** Upload versions are numbered per kind. Keep ties visible for concurrent or legacy uploads. */
export function currentDeliverables<T extends Delivery>(files: readonly T[]): T[] {
  const deliveries = files.filter((file) => (DELIVERABLE_KIND_LIST as readonly string[]).includes(file.kind));
  const latest = new Map<string, number>();
  for (const file of deliveries) {
    latest.set(file.kind, Math.max(latest.get(file.kind) ?? 0, file.version ?? 1));
  }
  return deliveries.filter((file) => (file.version ?? 1) === latest.get(file.kind));
}

export function allDeliverablesApproved(files: readonly Delivery[]): boolean {
  const current = currentDeliverables(files);
  return current.length > 0 && current.every((file) => file.review_status === "approved");
}
