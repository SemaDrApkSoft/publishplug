import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type IntervieweeConsent = Tables<"interviewee_consents">;

export const interviewConsentBucket = () => supabase.storage.from("interview-consent");

export function intervieweeConsentsQuery(bookId: string) {
  return queryOptions({
    queryKey: ["interviewee-consents", bookId],
    refetchInterval: 6000,
    queryFn: async () => {
      const { data, error } = await supabase.from("interviewee_consents").select("*")
        .eq("project_id", bookId).order("created_at").order("id");
      if (error) throw error;
      return data;
    },
  });
}
