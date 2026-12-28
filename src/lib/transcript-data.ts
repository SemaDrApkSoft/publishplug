import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type Transcript = Database["public"]["Tables"]["transcripts"]["Row"];

export const transcriptsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["transcripts", projectId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("transcripts")
        .select("*")
        .eq("project_id", projectId)
        .order("created_at");
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15000,
  });

export const transcriptCorrectionsQuery = (transcriptId: string | undefined) =>
  queryOptions({
    queryKey: ["transcript-corrections", transcriptId],
    queryFn: async () => {
      if (!transcriptId) return [];
      const { data, error } = await supabase
        .from("transcript_corrections")
        .select("id,note,created_at,resolved_at,resolution")
        .eq("transcript_id", transcriptId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!transcriptId,
    refetchInterval: 6000,
  });
