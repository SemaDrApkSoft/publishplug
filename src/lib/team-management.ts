import type { SupabaseClient } from "@supabase/supabase-js";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type TeamRole = "author" | "staff" | "admin";
export type TeamAccount = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: Exclude<TeamRole, "author">;
};
export type TeamOwner = { project_id: string; user_id: string; display_name: string };

type TeamDatabase = Database & {
  public: {
    Functions: {
      list_book_team_owners: { Args: Record<never, never>; Returns: TeamOwner[] };
      list_team_role_accounts: { Args: Record<never, never>; Returns: TeamAccount[] };
      set_team_role: {
        Args: {
          p_user_id: string | null;
          p_email: string | null;
          p_role: TeamRole;
          p_expected_role: TeamRole;
        };
        Returns: undefined;
      };
      assign_book_team_owner: {
        Args: { p_project_id: string; p_user_id: string | null; p_expected_owner: string | null };
        Returns: undefined;
      };
    };
  };
};

// Regenerate the Supabase types after applying the team ownership upgrade.
export const teamClient = supabase as unknown as SupabaseClient<TeamDatabase>;

export const teamAccountsQuery = queryOptions({
  queryKey: ["team-role-accounts"],
  queryFn: async () => {
    const { data, error } = await teamClient.rpc("list_team_role_accounts", {});
    if (error) throw error;
    return data;
  },
  refetchInterval: 10000,
});

export const teamOwnersQuery = queryOptions({
  queryKey: ["book-team-owners"],
  queryFn: async () => {
    const { data, error } = await teamClient.rpc("list_book_team_owners", {});
    if (error) throw error;
    return data;
  },
  refetchInterval: 10000,
});

export const ROLE_LABELS: Record<TeamRole, string> = {
  author: "Author",
  staff: "Staff",
  admin: "Administrator",
};
