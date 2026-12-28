import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { manualPayments, receiptStorage, type ManualReview } from "@/lib/manual-payments";
import { formatMoney } from "@/lib/pricing";

export function ManualPaymentReviews({ onReviewed }: { onReviewed: () => Promise<unknown> }) {
  const queue = useQuery({
    queryKey: ["manual-payment-reviews"],
    queryFn: async () => {
      const result = await manualPayments.rpc("list_manual_payment_reviews", {});
      if (result.error) throw new Error(result.error.message);
      return result.data ?? [];
    },
    refetchInterval: 8000,
  });

  return <section className="mt-6 space-y-3 rounded-2xl border p-5">
    <h2 className="text-xl font-semibold">Manual payment reviews</h2>
    {queue.isError && <p role="alert">The payment queue could not load.</p>}
    {queue.isLoading && <p>Loading pending receipts…</p>}
    {queue.data?.length === 0 && <p className="text-sm text-muted-foreground">No receipts awaiting review.</p>}
    {queue.data?.map((request) => (
      <Review key={request.id} request={request} refresh={async () => { await Promise.all([queue.refetch(), onReviewed()]); }} />
    ))}
  </section>;
}

function Review({ request, refresh }: { request: ManualReview; refresh: () => Promise<unknown> }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function inspect() {
    const { data, error } = await receiptStorage().createSignedUrl(request.receipt_path, 60);
    if (error || !data) toast.error("The receipt could not be opened.");
    else window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }
  async function review(approved: boolean) {
    if (approved && !window.confirm("Confirm that you checked this sample receipt against the stated amount and reference?")) return;
    setBusy(true);
    try {
      const result = await manualPayments.rpc("review_manual_payment", { p_request: request.id, p_approve: approved, p_note: note });
      if (result.error) throw new Error(result.error.message);
      toast.success(result.data === "approved" ? "Manual payment confirmed." : "Replacement requested.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The decision could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return <article className="space-y-3 rounded-xl border p-4">
    <h3 className="font-medium">{request.title}</h3>
    <p className="text-sm">{request.kind === "original" ? "First order" : "Additional services"} · {formatMoney(request.amount_minor / 100, 2)} · {request.transfer_reference}</p>
    <Button variant="outline" onClick={() => void inspect()}>Open receipt</Button>
    <Input value={note} onChange={(event) => setNote(event.target.value)} aria-label="Review note" placeholder="Reason if requesting a replacement" maxLength={500} />
    <div className="flex flex-wrap gap-2">
      <Button variant="brand" onClick={() => void review(true)} disabled={busy}>Confirm payment</Button>
      <Button variant="outline" onClick={() => void review(false)} disabled={busy || !note.trim()}>Request replacement</Button>
    </div>
  </article>;
}
