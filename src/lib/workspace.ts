import { DELIVERABLE_KIND_LIST } from "./writing";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const messagesQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["messages", projectId],
    refetchInterval: 6000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .eq("project_id", projectId)
        .order("created_at");
      if (error) throw error;
      return data ?? [];
    },
  });

export const allBooksQuery = (includeDrafts: boolean) => queryOptions({
  queryKey: ["staff-books", includeDrafts],
  refetchInterval: 10000,
  queryFn: async () => {
    const query = supabase.from("projects").select("*, orders(price, in_package)");
    if (!includeDrafts) query.neq("stage", "draft");
    const { data, error } = await query.order("updated_at", { ascending: false });
    if (error) throw error;
    return data ?? [];
  },
});

export type FileKind =
  | "manuscript"
  | "audio"
  | "transcript"
  | "consent"
  | "cover"
  | "interior"
  | "epub"
  | "audio_final"
  | "reference"
  | "design_sample";

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  manuscript: "Manuscript",
  audio: "Audio recording",
  transcript: "Transcript",
  consent: "Consent form",
  cover: "Cover",
  interior: "Interior",
  epub: "Ebook (EPUB)",
  audio_final: "Final audio",
  reference: "Reference",
  design_sample: "Design sample",
};

/** What authors upload vs. what the team delivers. */
export const AUTHOR_KINDS: FileKind[] = ["manuscript", "audio", "reference"];
export const DELIVERABLE_KINDS: FileKind[] = [...DELIVERABLE_KIND_LIST];
/** Team-only options the author can pick a favourite from; they never block publishing. */
export const SAMPLE_KIND: FileKind = "design_sample";
export const STAFF_UPLOAD_KINDS: FileKind[] = [SAMPLE_KIND, ...DELIVERABLE_KINDS];

export { MAX_UPLOAD_BYTES } from "@/lib/storage-limits";

export function storagePath(projectId: string, kind: FileKind, fileName: string) {
  return `${projectId}/${kind}/${crypto.randomUUID()}-${fileName.replace(/[^\w.-]+/g, "_")}`;
}

export const FILE_ACCEPT: Partial<Record<FileKind, string>> = {
  manuscript: ".doc,.docx,.txt,.pdf,.rtf,.odt",
  audio: ".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.webm,.mp4",
  consent: ".pdf,.docx,.jpg,.jpeg,.png",
};

export function acceptsFile(kind: FileKind, name: string): boolean {
  const extensions = FILE_ACCEPT[kind];
  return !extensions || extensions.split(",").some((extension) => name.toLowerCase().endsWith(extension));
}

export function formatBytes(n: number | null | undefined) {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const manuscriptQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["manuscript", projectId],
    refetchInterval: 6000,
    queryFn: async () => {
      const { data, error } = await supabase.from("manuscripts").select("*").eq("project_id", projectId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

export const briefQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["brief", projectId],
    queryFn: async () => {
      const { data, error } = await supabase.from("book_briefs").select("*").eq("project_id", projectId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

export const printSpecsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["print-specs", projectId],
    queryFn: async () => {
      const { data, error } = await supabase.from("print_specs").select("*").eq("project_id", projectId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
