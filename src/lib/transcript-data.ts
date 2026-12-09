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
