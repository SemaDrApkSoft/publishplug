import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { paystackConfig, reconcilePaystackCheckout } from "@/lib/paystack-preview";
import { formatMoney } from "@/lib/pricing";

type Checkout = Database["public"]["Functions"]["list_paystack_reconciliation"]["Returns"][number];
const PAGE_SIZE = 15;

export function PaystackReconciliation({ userId, onSettled }: {
  userId: string;
  onSettled: () => Promise<unknown>;
}) {
  const [page, setPage] = useState(0);
  const queryClient = useQueryClient();
  const configuration = useQuery({ queryKey: ["paystack-mode"], queryFn: paystackConfig });
  const mode = configuration.data?.available ? configuration.data.mode : null;
  const queryKey = ["paystack-reconciliation", userId, mode];
  const queue = useQuery({
    queryKey: [...queryKey, page],
    enabled: !!mode,
    queryFn: async () => {
      const start = page * PAGE_SIZE;
      const { data, error } = await supabase.rpc("list_paystack_reconciliation", { p_mode: mode ?? "test" })
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(start, start + PAGE_SIZE);
      if (error) throw error;
      return data;
    },
    refetchInterval: 15000,
  });

  async function refresh(bookId: string) {
    await Promise.all([
      onSettled(),
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: ["book", bookId] }),
    ]);
  }

  if (!mode && !configuration.isPending) return null;
  return (
    <section aria-labelledby="paystack-reconciliation-heading" className="mt-6 space-y-3 rounded-2xl border p-5">
      <h2 id="paystack-reconciliation-heading" className="text-xl font-semibold">Paystack reconciliation</h2>
      <p className="text-sm text-muted-foreground">Check a {mode === "live" ? "" : "sandbox "}card payment when the customer didn’t return.</p>
      {queue.isPending && <p role="status" className="text-sm">Loading Paystack checkouts…</p>}
      {queue.isError && <div role="alert" className="flex items-center gap-3 text-sm">
        Couldn’t load Paystack checkouts.
        <Button size="sm" variant="outline" onClick={() => void queue.refetch()}>Retry</Button>
      </div>}
      {queue.data?.length === 0 && <p className="text-sm text-muted-foreground">No unreconciled Paystack checkouts on this page.</p>}
      {queue.data?.slice(0, PAGE_SIZE).map((checkout) => (
        <PaystackReview key={checkout.id} checkout={checkout} isLive={mode === "live"} onSettled={() => refresh(checkout.book_id)} />
      ))}
      {(page > 0 || (queue.data?.length ?? 0) > PAGE_SIZE) && (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page === 0 || queue.isFetching} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" size="sm" disabled={queue.isFetching || (queue.data?.length ?? 0) <= PAGE_SIZE} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </section>
  );
}

function PaystackReview({ checkout, isLive, onSettled }: { checkout: Checkout; isLive: boolean; onSettled: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setBusy(true);
    setMessage("");
    try {
      const result = await reconcilePaystackCheckout(checkout.id);
      if (result === "paid") {
        setMessage("Confirmed by Paystack.");
        toast.success(isLive ? "Paystack payment reconciled." : "Paystack test payment reconciled.");
        await onSettled();
      } else if (result === "review") {
        setMessage("Paystack reported a payment that needs review. No receipt was issued.");
      } else {
        setMessage("Paystack hasn’t confirmed this payment yet.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Payment status is unavailable. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="space-y-3 rounded-xl border p-4">
      <h3 className="font-medium">
        <Link to="/books/$bookId" params={{ bookId: checkout.book_id }} className="underline">{checkout.title}</Link>
      </h3>
      <p className="text-sm">{checkout.kind === "original" ? "First order" : "Additional services"} · {formatMoney(checkout.amount_minor / 100, 2)}</p>
      <p className="break-all font-mono text-xs text-muted-foreground">PP-{checkout.id}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => void check()} disabled={busy}>{busy ? "Checking…" : "Check with Paystack"}</Button>
        <span role="status" className="text-sm text-muted-foreground">{message || (checkout.requires_review ? "Needs review" : "Awaiting confirmation")}</span>
      </div>
    </article>
  );
}
