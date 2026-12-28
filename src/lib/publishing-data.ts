import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type IsbnRequest = Database["public"]["Tables"]["isbn_requests"]["Row"];
export type StoreSubmission = Database["public"]["Tables"]["store_submissions"]["Row"];
export const publishingQuery = (projectId: string) =>
  queryOptions({
    queryKey: ["publishing", projectId],
    queryFn: async () => {
      const [requests, stores, allowance] = await Promise.all([
        supabase.from("isbn_requests").select("*").eq("project_id", projectId).order("created_at"),
        supabase
          .from("store_submissions")
          .select("*")
          .eq("project_id", projectId)
          .order("created_at"),
        supabase.rpc("book_isbn_allowance", { p_book: projectId }).maybeSingle(),
      ]);
      if (requests.error) throw requests.error;
      if (stores.error) throw stores.error;
      if (allowance.error) throw allowance.error;
      return {
        requests: requests.data ?? [],
        stores: stores.data ?? [],
        allowance: allowance.data,
      };
    },
    refetchInterval: 15000,
  });
