import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { PaystackMode } from "@/lib/paystack-mode";
import { Button } from "@/components/ui/button";
import { checkPaystackStatus, type PreviewCheckout } from "@/lib/paystack-preview";

export function PaystackPaymentStatus({ bookId, userId, checkout, mode }: {
  bookId: string;
  userId: string;
  checkout: PreviewCheckout;
  mode?: PaystackMode | null | undefined;
}) {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ["paystack-status", userId, bookId, checkout.id],
    queryFn: () => checkPaystackStatus(bookId, checkout.id),
    enabled: !!checkout.authorization_url,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });

  useEffect(() => {
    if (status.data !== "paid") return;
    toast.success(mode === "live" ? "Paystack payment confirmed." : "Paystack test payment confirmed.");
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["book", bookId] }),
      queryClient.invalidateQueries({ queryKey: ["books"] }),
      queryClient.invalidateQueries({ queryKey: ["paystack-preview", userId, bookId] }),
    ]);
  }, [bookId, mode, queryClient, status.data, userId]);

  const review = status.data === "review";
  const paid = status.data === "paid";
  return (
    <div className="mt-4 space-y-2 rounded-xl border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span>{checkout.kind === "original" ? "Order payment" : "Additional services payment"}{paid ? " confirmed" : " pending"}</span>
        {!review && !paid && checkout.authorization_url && <a className="underline" href={checkout.authorization_url}>Resume on Paystack</a>}
        {!paid && <Button variant="outline" size="sm" onClick={() => void status.refetch()} disabled={status.isFetching}>
          {status.isFetching ? "Checking payment…" : "Check payment status"}
        </Button>}
      </div>
      {review && <p role="alert" className="text-destructive">This payment needs team review. Contact the team before paying again.</p>}
      {status.isError && <p role="status" className="text-muted-foreground">{status.error.message}</p>}
    </div>
  );
}
