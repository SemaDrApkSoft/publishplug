import { supabase } from "@/integrations/supabase/client";
import type { PaystackMode } from "./paystack-mode";

export type PreviewCheckout = {
  id: string;
  kind: "original" | "additional";
  authorization_url: string | null;
};

export async function paystackConfig() {
  const response = await fetch("/api/paystack/config");
  if (!response.ok) throw new Error("Could not load payment configuration.");
  const config = await response.json() as { mode?: PaystackMode | null; available?: boolean };
  const mode = config.mode === "test" || config.mode === "live" ? config.mode : null;
  return { mode, available: !!mode && config.available === true };
}

export async function paystackPreview(bookId: string) {
  const { mode, available } = await paystackConfig();
  if (!mode || !available) return { mode, enabled: false, pending: [] };
  const client = supabase as unknown as {
    rpc(name: "paystack_checkout_preview", args: { p_book: string; p_mode: PaystackMode }): PromiseLike<{
      data: { enabled: boolean; pending: PreviewCheckout[] } | null;
      error: { message: string } | null;
    }>;
  };
  const { data, error } = await client.rpc("paystack_checkout_preview", { p_book: bookId, p_mode: mode });
  return { mode, enabled: !error && data?.enabled === true, pending: error ? [] : data?.pending ?? [] };
}
export function checkPaystackStatus(bookId: string, checkoutId: string) {
  return verifyPaystackPayment("status", { bookId, checkoutId });
}

export function reconcilePaystackCheckout(checkoutId: string) {
  return verifyPaystackPayment("reconcile", { checkoutId });
}

async function verifyPaystackPayment(route: "status" | "reconcile", request: { bookId?: string; checkoutId: string }) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in again to check your payment.");
  const response = await fetch(`/api/paystack/${route}`, {
    method: "POST",
    headers: { authorization: `Bearer ${data.session.access_token}`, "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const result = await response.json().catch(() => null) as { status?: string; error?: string } | null;
  if (!response.ok) throw new Error(result?.error ?? "Payment status is unavailable. Please retry.");
  if (result?.status === "pending" || result?.status === "paid" || result?.status === "review") return result.status;
  throw new Error("Payment status is unavailable. Please retry.");
}
