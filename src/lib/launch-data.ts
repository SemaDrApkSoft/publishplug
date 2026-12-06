import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type LaunchItem = Database["public"]["Tables"]["launch_items"]["Row"];
export const launchItemsQuery = (projectId: string) => queryOptions({
  queryKey: ["launch-items", projectId],
  queryFn: async () => {
    const { data, error } = await supabase.from("launch_items").select("*").eq("project_id", projectId)
      .order("due_date", { ascending: true, nullsFirst: false }).order("created_at");
    if (error) throw error;
    return data ?? [];
  },
  refetchInterval: 15000,
});