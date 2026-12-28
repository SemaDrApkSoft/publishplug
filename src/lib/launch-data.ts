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

export type LaunchHistoryEntry = Database["public"]["Tables"]["launch_item_history"]["Row"];
export const launchHistoryKey = (projectId: string) => ["launch-item-history", projectId] as const;
export const launchHistoryQuery = (projectId: string, limit: number) => queryOptions({
  queryKey: [...launchHistoryKey(projectId), limit],
  queryFn: async () => {
    const { data, error } = await supabase.from("launch_item_history").select("*").eq("project_id", projectId)
      .order("changed_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
    if (error) throw error;
    return { entries: data.slice(0, limit), hasMore: data.length > limit };
  },
  refetchInterval: 15000,
});
