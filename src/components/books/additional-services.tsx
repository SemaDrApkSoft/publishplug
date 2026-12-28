import type { PaystackMode } from "@/lib/paystack-mode";
import { PaystackCheckoutDialog } from "./paystack-checkout-dialog";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addOnClient, addOnOffersQuery, type AddOnSelection } from "@/lib/additional-services";
import { formatMoney, formatUnitPrice, quoteTotals } from "@/lib/pricing";
import { CheckoutDialog } from "./checkout-dialog";
import { QuoteTable, type DisplayLine } from "./quote-table";

type AdditionalCheckout = {
  id: string;
  selections: AddOnSelection[];
  lines: DisplayLine[];
  total: number;
};

export function AddServices({
  bookId,
  title,
  onPaid,
  paystackEnabled = false,
  manualEnabled = false,
  paystackMode,
}: {
  bookId: string;
  title: string;
  onPaid: () => Promise<unknown>;
  paystackEnabled?: boolean;
  manualEnabled?: boolean;
  paystackMode?: PaystackMode | null | undefined;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [checkout, setCheckout] = useState<AdditionalCheckout | null>(null);
  const [selections, setSelections] = useState<AddOnSelection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const offers = useQuery({ ...addOnOffersQuery(bookId), enabled: open });

  function choose(selection: AddOnSelection, enabled = true) {
    setSelections((items) =>
      enabled
        ? [...items.filter((item) => item.code !== selection.code), selection]
        : items.filter((item) => item.code !== selection.code),
    );
    setError(undefined);
  }

  async function prepareCheckout() {
    setBusy(true);
    setError(undefined);
    try {
      const result = await addOnClient.rpc("quote_additional_services", {
        p_book_id: bookId,
        p_selections: selections,
      });
      if (result.error || !result.data?.length) {
        setError(result.error?.message ?? "Select at least one service.");
        const refreshed = await offers.refetch();
        if (refreshed.data) {
          const available = new Set(refreshed.data.map((offer) => offer.code));
          setSelections((items) => items.filter((item) => available.has(item.code)));
        }
        return;
      }
      const lines = result.data.map((line) => ({
        key: line.code,
        name: line.name,
        pricingType: line.pricing_type,
        quantity: Number(line.quantity),
        tier: line.tier,
        unitPrice: Number(line.unit_price),
        price: Number(line.price),
        inPackage: false,
      }));
      setCheckout({ id: crypto.randomUUID(), selections, lines, total: quoteTotals(lines).total });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setError(undefined);
          setOpen(true);
        }}
      >
        Add services
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Add services to your book</DialogTitle>
            <DialogDescription>
              Choose extra services for {title}. You’ll review a separate total before checkout.
            </DialogDescription>
          </DialogHeader>
          {offers.isLoading && <p role="status">Loading available services…</p>}
          {offers.isError && (
            <div role="alert" className="space-y-2">
              <p>Services couldn’t load. Please try again.</p>
              <Button variant="outline" onClick={() => void offers.refetch()}>
                Retry
              </Button>
            </div>
          )}
          {offers.data?.length === 0 && (
            <p>There are no extra services available for this book at its current stage.</p>
          )}
          <div className="space-y-3">
            {offers.data?.map((offer) => {
              const selected = selections.find((item) => item.code === offer.code);
              return (
                <div key={offer.code} className="space-y-2 rounded-xl border border-border p-3">
                  <div className="flex justify-between gap-3">
                    <div className="flex gap-2">
                      <Checkbox
                        id={`add-${offer.code}`}
                        disabled={busy}
                        checked={!!selected}
                        onCheckedChange={(checked) =>
                          choose(
                            { code: offer.code, quantity: 1, tier: "standard" },
                            checked === true,
                          )
                        }
                      />
                      <Label htmlFor={`add-${offer.code}`}>{offer.name}</Label>
                    </div>
                    <span className="shrink-0 text-sm">
                      {formatUnitPrice({ ...offer, price_note: null })}
                    </span>
                  </div>
                  {offer.description && (
                    <p className="text-sm text-muted-foreground">{offer.description}</p>
                  )}
                  {offer.pricing_type === "per_word" && (
                    <p className="text-sm">
                      {Number(offer.default_quantity).toLocaleString()} words
                    </p>
                  )}
                  {selected && offer.pricing_type === "tiered" && (
                    <div className="flex items-center gap-2 text-sm">
                      <Label htmlFor={`tier-${offer.code}`}>Tier</Label>
                      <select
                        id={`tier-${offer.code}`}
                        value={selected.tier}
                        disabled={busy}
                        className="rounded-md border border-border bg-background p-1.5"
                        onChange={(event) =>
                          choose({
                            ...selected,
                            tier: event.target.value === "premium" ? "premium" : "standard",
                          })
                        }
                      >
                        <option value="standard">
                          Standard · {formatMoney(Number(offer.base_price))}
                        </option>
                        <option value="premium">
                          Premium · {formatMoney(Number(offer.premium_price))}
                        </option>
                      </select>
                    </div>
                  )}
                  {selected && offer.max_quantity > 1 && (
                    <div className="flex items-center gap-2 text-sm">
                      <Label htmlFor={`qty-${offer.code}`}>Quantity</Label>
                      <Input
                        id={`qty-${offer.code}`}
                        className="w-20"
                        type="number"
                        min={1}
                        max={offer.max_quantity}
                        disabled={busy}
                        value={selected.quantity}
                        onChange={(event) =>
                          choose({
                            ...selected,
                            quantity: Math.min(
                              offer.max_quantity,
                              Math.max(1, Math.trunc(Number(event.target.value)) || 1),
                            ),
                          })
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button
            variant="brand"
            onClick={() => void prepareCheckout()}
            disabled={busy || !selections.length || offers.isError}
          >
            {busy ? "Preparing checkout…" : "Review additional charges"}
          </Button>
        </DialogContent>
      </Dialog>
      {checkout && (paystackEnabled || manualEnabled) && (
        <PaystackCheckoutDialog open bookId={bookId} title={title} total={checkout.total}
          selections={checkout.selections} allowPaystack={paystackEnabled} allowManual={manualEnabled} paystackMode={paystackMode} onSubmitted={() => { void onPaid(); }} summary={<QuoteTable lines={checkout.lines} />}
          onOpenChange={(next) => { if (!next) setCheckout(null); }}
          onBack={() => { setCheckout(null); setOpen(true); }} />
      )}
      {checkout && !paystackEnabled && !manualEnabled && (
        <CheckoutDialog
          open
          projectId={bookId}
          title={title}
          total={checkout.total}
          additionalSummary={<QuoteTable lines={checkout.lines} />}
          onOpenChange={(next) => {
            if (!next) setCheckout(null);
          }}
          onBack={() => {
            setCheckout(null);
            setOpen(true);
          }}
          onCharge={(brand, last4) =>
            addOnClient.rpc("pay_for_additional_services", {
              p_book_id: bookId,
              p_checkout_id: checkout.id,
              p_selections: checkout.selections,
              p_expected_total: checkout.total,
              p_card_brand: brand,
              p_card_last4: last4,
            })
          }
          onPaid={async () => {
            setSelections([]);
            await Promise.all([
              onPaid(),
              queryClient.invalidateQueries(addOnOffersQuery(bookId)),
              queryClient.invalidateQueries({ queryKey: ["messages", bookId] }),
            ]);
          }}
        />
      )}
    </>
  );
}
