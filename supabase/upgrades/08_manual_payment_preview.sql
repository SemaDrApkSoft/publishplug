-- Manual bank-transfer proof uses an independent preview allowlist and admin review.
BEGIN;

CREATE TABLE public.manual_payment_preview_authors (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE public.manual_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('original', 'additional')),
  quote_snapshot jsonb NOT NULL,
  selections jsonb,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  receipt_path text NOT NULL UNIQUE,
  transfer_reference text NOT NULL,
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','replacement')),
  review_note text,
  reviewer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX manual_one_pending_payment ON public.manual_payment_requests(book_id,kind) WHERE decision='pending';
CREATE UNIQUE INDEX manual_bank_reference_once ON public.manual_payment_requests(lower(transfer_reference))
  WHERE decision='approved';
ALTER TABLE public.manual_payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_payment_preview_authors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.manual_payment_requests, public.manual_payment_preview_authors FROM PUBLIC, anon, authenticated;

ALTER TABLE public.payments ADD COLUMN payment_method text NOT NULL DEFAULT 'legacy'
  CHECK (payment_method IN ('legacy','paystack','manual'));

CREATE OR REPLACE FUNCTION public.guard_test_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(current_setting('app.paystack_sandbox_verified', true), '') = 'on' THEN
    NEW.payment_method := 'paystack';
  ELSIF coalesce(current_setting('app.manual_sandbox_verified', true), '') = 'on' THEN
    NEW.payment_method := 'manual';
  ELSIF NEW.test_mode AND NOT EXISTS (SELECT 1 FROM public.checkout_settings WHERE id AND allow_test_payments) THEN
    RAISE EXCEPTION 'Test payments are disabled for this database';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.manual_payment_preview_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.manual_payment_preview_authors WHERE user_id=auth.uid());
$$;

CREATE FUNCTION public.can_read_manual_receipt(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (split_part(p_path,'/',1)=auth.uid()::text OR public.has_role(auth.uid(),'admin'))
    AND EXISTS (SELECT 1 FROM public.manual_payment_requests WHERE receipt_path=p_path);
$$;

CREATE FUNCTION public.can_remove_manual_receipt(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT split_part(p_path,'/',1)=auth.uid()::text AND NOT EXISTS (
    SELECT 1 FROM public.manual_payment_requests WHERE receipt_path=p_path
  );
$$;

INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
VALUES ('manual-payment-receipts','manual-payment-receipts',false,10485760,
  ARRAY['application/pdf','image/png','image/jpeg']);

CREATE POLICY "Payers upload their manual receipt proof" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='manual-payment-receipts' AND public.manual_payment_preview_enabled()
    AND (storage.foldername(name))[1]=auth.uid()::text
    AND EXISTS (SELECT 1 FROM public.projects WHERE id::text=(storage.foldername(name))[2] AND owner_id=auth.uid()));
CREATE POLICY "Payers and admins read submitted receipt proof" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='manual-payment-receipts' AND (public.can_read_manual_receipt(name) OR public.can_remove_manual_receipt(name)));
CREATE POLICY "Payers remove unsubmitted receipt proof" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id='manual-payment-receipts' AND public.can_remove_manual_receipt(name));

CREATE FUNCTION public.manual_payment_quote(p_book public.projects, p_kind text, p_selections jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE quote jsonb; total numeric; valid_prices boolean;
BEGIN
  IF p_kind='original' THEN
    IF p_book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (p_book.source_type='monograph' AND NOT p_book.rights_confirmed)
      OR (p_book.source_type IN ('audio','interview') AND coalesce(p_book.audio_hours,0)<=0)
      OR (p_book.source_type='interview' AND NOT EXISTS (
        SELECT 1 FROM public.project_files WHERE project_id=p_book.id AND kind='consent'
      )) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    quote := public.paystack_original_quote(p_book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
  ELSIF p_kind='additional' THEN
    SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code), sum(line.price) INTO quote,total
      FROM public.quote_additional_services(p_book.id,p_selections) line;
  ELSE
    RAISE EXCEPTION 'Unknown payment type';
  END IF;
  IF total IS NULL OR total<=0 THEN RAISE EXCEPTION 'A valid payment total is unavailable'; END IF;
  RETURN jsonb_build_object('quote',quote,'amount_minor',total*100);
END;
$$;

CREATE FUNCTION public.prevent_paystack_during_manual_review()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.manual_payment_requests WHERE book_id=NEW.book_id AND kind=NEW.kind AND decision='pending') THEN
    RAISE EXCEPTION 'Manual payment proof is already awaiting admin review';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER no_paystack_during_manual_review BEFORE INSERT ON public.paystack_checkouts
  FOR EACH ROW EXECUTE FUNCTION public.prevent_paystack_during_manual_review();

CREATE FUNCTION public.submit_manual_payment(p_book uuid, p_kind text, p_amount bigint,
  p_selections jsonb, p_path text, p_reference text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE book public.projects%ROWTYPE; details jsonb; submitted_id uuid; existing public.manual_payment_requests%ROWTYPE;
BEGIN
  IF NOT public.manual_payment_preview_enabled() THEN RAISE EXCEPTION 'Manual payment preview is unavailable for this account'; END IF;
  SELECT * INTO book FROM public.projects WHERE id=p_book AND owner_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;
  IF p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 3 AND 80
    OR (storage.foldername(p_path))[1] IS DISTINCT FROM auth.uid()::text
    OR (storage.foldername(p_path))[2] IS DISTINCT FROM book.id::text
    OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='manual-payment-receipts' AND name=p_path AND owner_id=auth.uid()::text)
    THEN RAISE EXCEPTION 'Upload a receipt and enter its transfer reference'; END IF;
  SELECT * INTO existing FROM public.manual_payment_requests WHERE receipt_path=p_path AND owner_id=auth.uid();
  IF FOUND THEN RETURN existing.id; END IF;
  IF EXISTS (SELECT 1 FROM public.paystack_checkouts WHERE book_id=p_book AND kind=p_kind AND payment_id IS NULL) THEN
    RAISE EXCEPTION 'A Paystack payment is pending. Check its status before submitting a bank transfer';
  END IF;
  IF EXISTS (SELECT 1 FROM public.manual_payment_requests WHERE book_id=p_book AND kind=p_kind AND decision='pending') THEN
    RAISE EXCEPTION 'A receipt is already awaiting admin review';
  END IF;
  details := public.manual_payment_quote(book,p_kind,p_selections);
  IF (details->>'amount_minor')::numeric IS DISTINCT FROM p_amount::numeric THEN
    RAISE EXCEPTION 'The amount changed. Review the current quote before submitting proof';
  END IF;
  INSERT INTO public.manual_payment_requests(book_id,owner_id,kind,quote_snapshot,selections,amount_minor,receipt_path,transfer_reference)
    VALUES (book.id,auth.uid(),p_kind,details->'quote',p_selections,p_amount,p_path,btrim(p_reference))
    RETURNING id INTO submitted_id;
  RETURN submitted_id;
END;
$$;

CREATE FUNCTION public.get_manual_payment_preview(p_book uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', public.manual_payment_preview_enabled(), 'requests', coalesce((
    SELECT jsonb_agg(to_jsonb(found) ORDER BY found.created_at DESC)
    FROM (
      SELECT id,kind,decision,amount_minor,receipt_path,transfer_reference,review_note,created_at
      FROM public.manual_payment_requests WHERE book_id=p_book AND owner_id=auth.uid()
      ORDER BY created_at DESC LIMIT 20
    ) found
  ), '[]'::jsonb));
$$;

CREATE FUNCTION public.list_manual_payment_reviews()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Only administrators may review manual payments'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(found) ORDER BY found.created_at)
    FROM (
      SELECT request.id,request.book_id,book.title,request.kind,request.amount_minor,
        request.receipt_path,request.transfer_reference,request.created_at
      FROM public.manual_payment_requests request JOIN public.projects book ON book.id=request.book_id
      WHERE request.decision='pending' ORDER BY request.created_at
    ) found
  ), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.review_manual_payment(p_request uuid, p_approve boolean, p_note text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  administrator uuid := auth.uid();
  request public.manual_payment_requests%ROWTYPE;
  book public.projects%ROWTYPE;
  details jsonb;
  receipt public.payments%ROWTYPE;
BEGIN
  IF NOT public.has_role(administrator,'admin') THEN RAISE EXCEPTION 'Only administrators may review manual payments'; END IF;
  LOCK TABLE public.user_roles IN SHARE MODE;
  IF NOT public.has_role(administrator,'admin') THEN RAISE EXCEPTION 'Only administrators may review manual payments'; END IF;
  SELECT * INTO request FROM public.manual_payment_requests WHERE id=p_request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt not found'; END IF;
  IF request.decision<>'pending' THEN RETURN request.decision; END IF;
  IF p_approve IS DISTINCT FROM true THEN
    IF nullif(btrim(p_note),'') IS NULL THEN RAISE EXCEPTION 'Explain why the receipt needs replacing'; END IF;
    UPDATE public.manual_payment_requests SET decision='replacement',review_note=left(btrim(p_note),500),
      reviewer_id=administrator,reviewed_at=now() WHERE id=p_request;
    RETURN 'replacement';
  END IF;

  SELECT * INTO book FROM public.projects WHERE id=request.book_id AND owner_id=request.owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book ownership changed'; END IF;
  PERFORM set_config('request.jwt.claim.sub',request.owner_id::text,true);
  IF request.kind='original' THEN
    PERFORM 1 FROM public.orders WHERE project_id=book.id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.services WHERE code IN (
      SELECT item->>'code' FROM jsonb_array_elements(request.selections) item
    ) ORDER BY code FOR SHARE;
  END IF;
  details := public.manual_payment_quote(book,request.kind,request.selections);
  IF details->'quote' IS DISTINCT FROM request.quote_snapshot
    OR (details->>'amount_minor')::numeric IS DISTINCT FROM request.amount_minor::numeric THEN
    RAISE EXCEPTION 'The quote changed. Review the amount before confirming payment';
  END IF;
  PERFORM set_config('app.manual_sandbox_verified','on',true);
  IF request.kind='original' THEN
    SELECT * INTO receipt FROM public.pay_for_book(book.id,'Bank transfer','0000');
  ELSE
    SELECT * INTO receipt FROM public.pay_for_additional_services(book.id,request.id,request.selections,
      request.amount_minor / 100.0,'Bank transfer','0000');
  END IF;
  IF receipt.amount*100 IS DISTINCT FROM request.amount_minor::numeric OR NOT receipt.test_mode THEN
    RAISE EXCEPTION 'The confirmed receipt did not match the manual payment';
  END IF;
  UPDATE public.manual_payment_requests SET decision='approved',review_note=nullif(left(btrim(p_note),500),''),
    reviewer_id=administrator,reviewed_at=now(),payment_id=receipt.id WHERE id=p_request;
  PERFORM set_config('app.manual_sandbox_verified','',true);
  PERFORM set_config('request.jwt.claim.sub',administrator::text,true);
  RETURN 'approved';
END;
$$;

REVOKE ALL ON FUNCTION public.manual_payment_preview_enabled(),public.can_read_manual_receipt(text),
  public.can_remove_manual_receipt(text),public.manual_payment_quote(public.projects,text,jsonb),
  public.prevent_paystack_during_manual_review(),public.submit_manual_payment(uuid,text,bigint,jsonb,text,text),
  public.get_manual_payment_preview(uuid),public.list_manual_payment_reviews(),public.review_manual_payment(uuid,boolean,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manual_payment_preview_enabled(),public.can_read_manual_receipt(text),
  public.can_remove_manual_receipt(text),public.submit_manual_payment(uuid,text,bigint,jsonb,text,text),
  public.get_manual_payment_preview(uuid),public.list_manual_payment_reviews(),public.review_manual_payment(uuid,boolean,text)
  TO authenticated;

COMMIT;
