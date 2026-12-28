import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import type { AddOnSelection } from "@/lib/additional-services";
import { manualPayments, receiptStorage } from "@/lib/manual-payments";
import { formatMoney } from "@/lib/pricing";

export function ManualPaymentDialog({ bookId, total, selections, onClose, onSubmitted }: {
  bookId: string;
  total: number;
  selections: AddOnSelection[] | undefined;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [reference, setReference] = useState("");
  const [uploadedPath, setUploadedPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || reference.trim().length < 3) return;
    if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError("Use a PDF, JPG or PNG no larger than 10 MB.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again to send your receipt.");
      const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
      const path = uploadedPath || `${data.session.user.id}/${bookId}/${crypto.randomUUID()}.${ext}`;
      if (!uploadedPath) {
        const upload = await receiptStorage().upload(path, file, { contentType: file.type });
        if (upload.error) throw new Error(upload.error.message);
        setUploadedPath(path);
      }
      const result = await manualPayments.rpc("submit_manual_payment", {
        p_book: bookId, p_kind: selections ? "additional" : "original",
        p_amount: Math.round(total * 100), p_selections: selections ?? null, p_path: path, p_reference: reference,
      });
      if (result.error) throw new Error(result.error.message);
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The receipt could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => {
      if (!next && !busy) {
        if (uploadedPath) void receiptStorage().remove([uploadedPath]);
        onClose();
      }
    }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Upload bank transfer receipt</DialogTitle>
          <DialogDescription>{formatMoney(total, 2)} · An administrator reviews the receipt before marking this payment as paid.</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">This is a preview. Use a sample receipt and transfer reference. Do not transfer money.</p>
        <form className="space-y-4" onSubmit={(event) => void submit(event)}>
          <div className="space-y-2">
            <Label htmlFor="manual-reference">Transfer reference</Label>
            <Input id="manual-reference" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={80} minLength={3} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="manual-receipt">Receipt file</Label>
            <Input id="manual-receipt" type="file" accept="application/pdf,image/jpeg,image/png" required
              onChange={(event) => {
                if (uploadedPath) void receiptStorage().remove([uploadedPath]);
                setUploadedPath("");
                setFile(event.currentTarget.files?.[0]);
              }} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter><Button variant="brand" disabled={busy || !file} type="submit">{busy ? "Submitting…" : "Submit for admin review"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
