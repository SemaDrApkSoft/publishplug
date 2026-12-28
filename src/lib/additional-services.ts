import type { SupabaseClient } from "@supabase/supabase-js";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import type { Payment } from "./books";
import type { PricingType, Tier } from "./pricing";

type AddOnOffer = {
  code: string;
  name: string;
  description: string | null;
  pricing_type: PricingType;
  base_price: number;
  premium_price: number;
  default_quantity: number;
  max_quantity: number;
};

type AddOnLine = {
  code: string;
  name: string;
  pricing_type: PricingType;
  quantity: number;
  tier: Tier | null;
  unit_price: number;
  price: number;
};

export type AddOnSelection = { code: string; quantity: number; tier: Tier };

type AddOnDatabase = Database & {
  public: {
    Functions: {
      additional_service_catalog: { Args: { p_book_id: string }; Returns: AddOnOffer[] };
      quote_additional_services: {
        Args: { p_book_id: string; p_selections: Json };
        Returns: AddOnLine[];
      };
      pay_for_additional_services: {
        Args: {
          p_book_id: string;
          p_checkout_id: string;
          p_selections: Json;
          p_expected_total: number;
          p_card_brand: string;
          p_card_last4: string;
        };
        Returns: Payment;
      };
    };
  };
};

// Refresh the generated Supabase types after applying the additional services migration.
export const addOnClient = supabase as unknown as SupabaseClient<AddOnDatabase>;

export const addOnOffersQuery = (bookId: string) =>
  queryOptions({
    queryKey: ["additional-service-catalog", bookId],
    queryFn: async () => {
      const { data, error } = await addOnClient.rpc("additional_service_catalog", {
        p_book_id: bookId,
      });
      if (error) throw error;
      return data;
    },
  });
