import type { SupabaseClient } from "@supabase/supabase-js";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { DesignChoice, DesignSampleType } from "./design";

type DesignDatabase = Database & {
  public: {
    Tables: {
      design_choices: { Row: DesignChoice; Insert: never; Update: never; Relationships: [] };
      project_files: { Insert: { design_type?: DesignSampleType | null } };
    };
    Functions: {
      design_sample_in_use: { Args: { p_path: string }; Returns: boolean };
      set_design_favourite: {
        Args: { p_project_id: string; p_sample_id: string; p_selected: boolean; p_note: string };
        Returns: undefined;
      };
      confirm_design_choices: {
        Args: { p_project_id: string; p_sample_ids: string[] };
        Returns: undefined;
      };
      reopen_design_choices: { Args: { p_project_id: string }; Returns: undefined };
    };
  };
};

// Regenerate the Supabase types after applying the schema change.
export const designClient = supabase as unknown as SupabaseClient<DesignDatabase>;

export const designChoicesQuery = (bookId: string) =>
  queryOptions({
    queryKey: ["design-choices", bookId],
    queryFn: async () => {
      const { data, error } = await designClient
        .from("design_choices")
        .select("*")
        .eq("project_id", bookId);
      if (error) throw error;
      return data;
    },
    refetchInterval: 6000,
  });
