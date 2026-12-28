import { ManualPaymentDialog } from "./manual-payment-dialog";
import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import type { PaystackMode } from "@/lib/paystack-mode";
import { formatMoney } from "@/lib/pricing";
import type { AddOnSelection } from "@/lib/additional-services";

export function PaystackCheckoutDialog({ bookId, title, total, selections, summary, open, onOpenChange, onBack, allowPaystack = true, allowManual = false, paystackMode, onSubmitted }: {
  bookId: string;
  title: string;
  total: number;
  selections?: AddOnSelection[];
  summary?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBack?: () => void;
  allowPaystack?: boolean;
  allowManual?: boolean;
  paystackMode?: PaystackMode | null | undefined;
  onSubmitted?: () => void;
}) {
  const [manualOpen, setManualOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setError("");
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again to continue.");
      const response = await fetch("/api/paystack/start", {
        method: "POST",
        headers: { authorization: `Bearer ${data.session.access_token}`, "content-type": "application/json" },
        body: JSON.stringify({
          bookId, amountMinor: Math.round(total * 100),
          ...(selections ? { kind: "additional", selections } : { kind: "original" }),
        }),
      });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url || !/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/.test(result.url)) {
        throw new Error(result.error ?? "Paystack checkout could not open.");
      }
      window.location.assign(result.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Paystack checkout could not open.");
    } finally {
      setBusy(false);
    }
  }

  if (open && manualOpen) return <ManualPaymentDialog bookId={bookId} total={total} selections={selections}
    onClose={() => setManualOpen(false)} onSubmitted={() => {
      setManualOpen(false);
      onOpenChange(false);
      onSubmitted?.();
    }} />;

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!busy) {
        if (!next) setError("");
        onOpenChange(next);
      }
    }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{selections ? "Pay for additional services" : "Pay for your order"}</DialogTitle>
          <DialogDescription>{title} · {formatMoney(total, 2)}</DialogDescription>
        </DialogHeader>
        {summary}
        <p className="text-sm text-muted-foreground">{paystackMode === "live" ? "Continue to Paystack to pay securely by card." : "Use test card details or a sample bank transfer receipt. No real money is charged."}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {onBack && <Button variant="outline" onClick={onBack} disabled={busy}>Back</Button>}
          {allowManual && <Button variant="outline" onClick={() => setManualOpen(true)} disabled={busy}>Upload bank transfer receipt</Button>}
          {allowPaystack && <Button variant="brand" onClick={() => void start()} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Continue to Paystack
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
