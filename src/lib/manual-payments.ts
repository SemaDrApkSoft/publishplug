import { supabase } from "@/integrations/supabase/client";
import type { AddOnSelection } from "./additional-services";

export type ManualRequest = {
  id: string;
  kind: "original" | "additional";
  amount_minor: number;
  receipt_path: string;
  transfer_reference: string;
  created_at: string;
};

type BookManualRequest = ManualRequest & {
  decision: "pending" | "approved" | "replacement";
  review_note: string | null;
};
export type ManualReview = ManualRequest & { book_id: string; title: string };

type ManualRpc = {
  get_manual_payment_preview: { args: { p_book: string }; data: { enabled: boolean; requests: BookManualRequest[] } };
  list_manual_payment_reviews: { args: Record<string, never>; data: ManualReview[] };
  review_manual_payment: { args: { p_request: string; p_approve: boolean; p_note: string }; data: string };
  submit_manual_payment: {
    args: { p_book: string; p_kind: string; p_amount: number; p_selections: AddOnSelection[] | null; p_path: string; p_reference: string };
    data: string;
  };
};
export const manualPayments = supabase as unknown as {
  rpc<Name extends keyof ManualRpc>(name: Name, args: ManualRpc[Name]["args"]): PromiseLike<{
    data: ManualRpc[Name]["data"] | null;
    error: { message: string; code?: string } | null;
  }>;
};
export const receiptStorage = () => supabase.storage.from("manual-payment-receipts");

export async function manualPreview(book: string) {
  const result = await manualPayments.rpc("get_manual_payment_preview", { p_book: book });
  if (result.error) throw new Error(result.error.message);
  return result.data ?? { enabled: false, requests: [] };
}
