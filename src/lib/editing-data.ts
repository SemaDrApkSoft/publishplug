import { queryOptions } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { EditedManuscript, EditingDecision, EditingService } from "./editing";

// Regenerate the Supabase schema types after the editing migration is applied.
type EditingDatabase = Database & {
  public: {
    Tables: {
      edited_manuscripts: {
        Row: EditedManuscript;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Functions: {
      deliver_edited_manuscript: {
        Args: {
          book_id: string;
          code: EditingService;
          object_path: string;
          original_name: string;
          note: string;
        };
        Returns: string;
      };
      review_edited_manuscript: {
        Args: { book_id: string; delivery_id: string; decision: EditingDecision; note: string };
        Returns: undefined;
      };
    };
  };
};

export const editingClient = supabase as unknown as SupabaseClient<EditingDatabase>;
export const EDITED_MANUSCRIPTS_BUCKET = "edited-manuscripts";
export const EDIT_MAX_BYTES = 50 * 1024 * 1024;

export const editsQuery = (bookId: string) =>
  queryOptions({
    queryKey: ["edited-manuscripts", bookId],
    queryFn: async (): Promise<EditedManuscript[]> => {
      const { data, error } = await editingClient
        .from("edited_manuscripts")
        .select("*")
        .eq("project_id", bookId)
        .order("version", { ascending: false });
      if (error) throw error;
      return data;
    },
    refetchInterval: 6000,
  });
