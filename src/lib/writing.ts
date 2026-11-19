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
          label: "Upload your manuscript, or write or paste it in the Manuscript tab",
          done: has("manuscript") || i.manuscriptWords > 0,
          tab: "manuscript",
        },
      ];
    case "audio":
      return [{ key: "audio", label: "Upload your audio recordings", done: has("audio"), tab: "files" }];
    case "interview":
      return [{ key: "audio", label: "Upload your interview recordings", done: has("audio"), tab: "files" }];
    case "monograph":
      return [{ key: "manuscript", label: "Upload your monograph", done: has("manuscript"), tab: "files" }];
    default:
      return [];
  }
}

export const canStart = (i: StartInput) => startSteps(i).every((s) => s.done);

/** Files the team delivers for the author to approve. */
export const DELIVERABLE_KIND_LIST = ["transcript", "cover", "interior", "epub", "audio_final"] as const;

export type ReviewStatus = "pending" | "approved" | "changes";

/** Author may move review → publishing once every team file is approved (also enforced in the DB). */
export function allDeliverablesApproved(files: { kind: string; review_status: string | null }[]): boolean {
  const d = files.filter((f) => (DELIVERABLE_KIND_LIST as readonly string[]).includes(f.kind));
  return d.length > 0 && d.every((f) => f.review_status === "approved");
}
