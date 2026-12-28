-- Live activation requires a mode-specific server credential and a database opt-in.
BEGIN;

ALTER TABLE public.checkout_settings ADD COLUMN allow_live_paystack boolean NOT NULL DEFAULT false;
ALTER TABLE public.paystack_server_credentials
  ADD COLUMN live_proof_hash bytea CHECK (octet_length(live_proof_hash) = 32 AND live_proof_hash <> proof_hash);
ALTER TABLE public.paystack_checkouts
  ADD COLUMN provider_mode text NOT NULL DEFAULT 'test' CHECK (provider_mode IN ('test', 'live')),
  DROP CONSTRAINT paystack_checkouts_provider_transaction_id_key,
  ADD CONSTRAINT paystack_checkouts_mode_transaction_key UNIQUE (provider_mode, provider_transaction_id);

DROP FUNCTION public.start_paystack_checkout(uuid,text,bigint,jsonb),
  public.get_paystack_payment(uuid,text,text),
  public.confirm_paystack_payment(uuid,text,bigint,text,text,text),
  public.paystack_checkout_preview(uuid), public.owns_paystack_checkout(uuid,uuid),
  public.list_paystack_reconciliation();

CREATE FUNCTION public.paystack_mode_enabled(p_mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_mode
    WHEN 'test' THEN public.paystack_preview_enabled()
    WHEN 'live' THEN EXISTS (SELECT 1 FROM public.checkout_settings WHERE id AND allow_live_paystack)
      AND EXISTS (SELECT 1 FROM public.paystack_server_credentials WHERE id AND live_proof_hash IS NOT NULL)
      AND EXISTS (SELECT 1 FROM auth.users WHERE id = auth.uid() AND email_confirmed_at IS NOT NULL)
    ELSE false
  END;
$$;

CREATE FUNCTION public.paystack_proof_matches(p_proof text, p_mode text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.paystack_server_credentials
    WHERE id AND sha256(convert_to(p_proof, 'UTF8')) =
      CASE p_mode WHEN 'test' THEN proof_hash WHEN 'live' THEN live_proof_hash END
  );
$$;

CREATE FUNCTION public.assert_original_payment_mode(p_book uuid, p_mode text)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payments WHERE project_id = p_book AND status = 'succeeded'
      AND additional_checkout_id IS NULL AND test_mode = (p_mode = 'test')
  ) THEN
    RAISE EXCEPTION 'The original order must have a confirmed payment in this environment';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_test_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(current_setting('app.paystack_live_verified', true), '') = 'on' THEN
    NEW.test_mode := false;
    NEW.payment_method := 'paystack';
  ELSIF coalesce(current_setting('app.paystack_sandbox_verified', true), '') = 'on' THEN
    NEW.payment_method := 'paystack';
  ELSIF coalesce(current_setting('app.manual_sandbox_verified', true), '') = 'on' THEN
    NEW.payment_method := 'manual';
  ELSIF NEW.test_mode AND NOT EXISTS (SELECT 1 FROM public.checkout_settings WHERE id AND allow_test_payments) THEN
    RAISE EXCEPTION 'Test payments are disabled for this database';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.start_paystack_checkout(p_book uuid, p_kind text, p_total_minor bigint, p_selections jsonb,
  p_mode text DEFAULT 'test')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book public.projects%ROWTYPE;
  intent public.paystack_checkouts%ROWTYPE;
  quote jsonb;
  total numeric;
  valid_prices boolean;
BEGIN
  IF NOT public.paystack_mode_enabled(p_mode) THEN RAISE EXCEPTION 'Paystack checkout is unavailable for this account'; END IF;
  SELECT * INTO book FROM public.projects WHERE id = p_book AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;

  IF p_kind = 'original' THEN
    IF book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (book.source_type = 'monograph' AND NOT book.rights_confirmed)
      OR (book.source_type IN ('audio','interview') AND coalesce(book.audio_hours, 0) <= 0) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    IF book.source_type = 'interview' THEN PERFORM public.assert_interview_consent(book.id); END IF;
    quote := public.paystack_original_quote(book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
    p_selections := NULL;
  ELSIF p_kind = 'additional' THEN
    PERFORM public.assert_original_payment_mode(book.id, p_mode);
    SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code), sum(line.price) INTO quote, total
      FROM public.quote_additional_services(book.id, p_selections) line;
  ELSE
    RAISE EXCEPTION 'Unknown checkout type';
  END IF;
  IF total IS NULL OR total <= 0 OR total * 100 IS DISTINCT FROM p_total_minor::numeric THEN
    RAISE EXCEPTION 'The total changed. Review the current quote before continuing';
  END IF;

  SELECT * INTO intent FROM public.paystack_checkouts WHERE book_id = book.id AND kind = p_kind AND payment_id IS NULL;
  IF FOUND THEN
    IF intent.provider_mode <> p_mode OR intent.requires_review OR intent.snapshot IS DISTINCT FROM quote THEN
      RAISE EXCEPTION 'This book already has a pending payment. Check its status before starting another';
    END IF;
  ELSE
    INSERT INTO public.paystack_checkouts (book_id, owner_id, kind, snapshot, selections, amount_minor, provider_mode)
      VALUES (book.id, auth.uid(), p_kind, quote, p_selections, p_total_minor, p_mode)
      RETURNING * INTO intent;
  END IF;
  RETURN jsonb_build_object('id', intent.id, 'book_id', intent.book_id, 'amount_minor', intent.amount_minor,
    'authorization_url', intent.authorization_url, 'provider_mode', intent.provider_mode);
END;
$$;

CREATE FUNCTION public.get_paystack_payment(p_intent uuid, p_proof text, p_url text DEFAULT NULL,
  p_mode text DEFAULT 'test')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE intent public.paystack_checkouts%ROWTYPE;
BEGIN
  IF NOT public.paystack_proof_matches(p_proof, p_mode) THEN
    RAISE EXCEPTION 'Payment verification is restricted';
  END IF;
  IF p_url IS NOT NULL THEN
    IF p_url !~ '^https://checkout\.paystack\.com/[A-Za-z0-9_-]+$' THEN RAISE EXCEPTION 'Invalid Paystack URL'; END IF;
    UPDATE public.paystack_checkouts SET authorization_url = coalesce(authorization_url, p_url) WHERE id = p_intent AND provider_mode = p_mode;
  END IF;
  SELECT * INTO intent FROM public.paystack_checkouts WHERE id = p_intent AND provider_mode = p_mode;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', intent.id, 'book_id', intent.book_id, 'amount_minor', intent.amount_minor,
    'authorization_url', intent.authorization_url, 'provider_mode', intent.provider_mode, 'settled', intent.payment_id IS NOT NULL);
END;
$$;

CREATE FUNCTION public.confirm_paystack_payment(p_intent uuid, p_proof text, p_amount bigint,
  p_transaction text, p_brand text, p_last4 text, p_mode text DEFAULT 'test')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  intent public.paystack_checkouts%ROWTYPE;
  receipt public.payments%ROWTYPE;
  quote jsonb;
BEGIN
  IF NOT public.paystack_proof_matches(p_proof, p_mode) THEN
    RAISE EXCEPTION 'Payment verification is restricted';
  END IF;
  SELECT * INTO intent FROM public.paystack_checkouts WHERE id = p_intent AND provider_mode = p_mode FOR UPDATE;
  IF NOT FOUND OR intent.amount_minor IS DISTINCT FROM p_amount OR p_transaction IS NULL
    OR p_transaction !~ '^[0-9]+$' OR p_last4 IS NULL OR p_last4 !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'Paystack verification did not match the checkout';
  END IF;
  IF intent.payment_id IS NOT NULL THEN
    IF intent.provider_transaction_id IS DISTINCT FROM p_transaction THEN
      RAISE EXCEPTION 'Paystack verification did not match the settled transaction';
    END IF;
    RETURN 'paid';
  END IF;
  UPDATE public.paystack_checkouts SET provider_transaction_id = p_transaction WHERE id = intent.id;

  BEGIN
    PERFORM 1 FROM public.projects WHERE id = intent.book_id AND owner_id = intent.owner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Book ownership changed'; END IF;
    PERFORM set_config('request.jwt.claim.sub', intent.owner_id::text, true);
    PERFORM set_config('app.paystack_' || CASE WHEN p_mode = 'live' THEN 'live' ELSE 'sandbox' END || '_verified', 'on', true);
    IF intent.kind = 'original' THEN
      PERFORM 1 FROM public.orders WHERE project_id = intent.book_id FOR UPDATE;
      IF public.paystack_original_quote(intent.book_id) IS DISTINCT FROM intent.snapshot THEN
        RAISE EXCEPTION 'The original quote changed';
      END IF;
      SELECT * INTO receipt FROM public.pay_for_book(intent.book_id, p_brand, p_last4);
    ELSE
      PERFORM public.assert_original_payment_mode(intent.book_id, p_mode);
      PERFORM 1 FROM public.services WHERE code IN (
        SELECT item->>'code' FROM jsonb_array_elements(intent.selections) item
      ) ORDER BY code FOR SHARE;
      SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code) INTO quote
        FROM public.quote_additional_services(intent.book_id, intent.selections) line;
      IF quote IS DISTINCT FROM intent.snapshot THEN RAISE EXCEPTION 'The additional services quote changed'; END IF;
      SELECT * INTO receipt FROM public.pay_for_additional_services(intent.book_id, intent.id, intent.selections,
        intent.amount_minor / 100.0, p_brand, p_last4);
    END IF;
    IF receipt.amount * 100 IS DISTINCT FROM intent.amount_minor::numeric OR receipt.test_mode IS DISTINCT FROM (p_mode = 'test')
      OR receipt.payment_method <> 'paystack' THEN
      RAISE EXCEPTION 'The receipt did not match the Paystack checkout';
    END IF;
    UPDATE public.paystack_checkouts SET payment_id = receipt.id, requires_review = false WHERE id = intent.id;
    PERFORM set_config('app.paystack_' || CASE WHEN p_mode = 'live' THEN 'live' ELSE 'sandbox' END || '_verified', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN 'paid';
  EXCEPTION WHEN raise_exception OR check_violation OR foreign_key_violation THEN
    UPDATE public.paystack_checkouts SET requires_review = true WHERE id = intent.id;
    RETURN 'review';
  END;
END;
$$;

CREATE FUNCTION public.paystack_checkout_preview(p_book uuid, p_mode text DEFAULT 'test')
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', public.paystack_mode_enabled(p_mode), 'pending', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', id, 'kind', kind,
      'authorization_url', CASE WHEN requires_review THEN NULL ELSE authorization_url END))
    FROM public.paystack_checkouts WHERE book_id=p_book AND owner_id=auth.uid() AND payment_id IS NULL AND provider_mode = p_mode
  ), '[]'::jsonb));
$$;

CREATE FUNCTION public.owns_paystack_checkout(p_book uuid, p_intent uuid, p_mode text DEFAULT 'test')
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.paystack_checkouts
    WHERE id = p_intent AND book_id = p_book AND owner_id = auth.uid() AND provider_mode = p_mode
  );
$$;

CREATE FUNCTION public.list_paystack_reconciliation(p_mode text DEFAULT 'test')
RETURNS TABLE (
  id uuid, book_id uuid, title text, kind text, amount_minor bigint,
  created_at timestamptz, requires_review boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators can reconcile Paystack payments' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT checkout.id, checkout.book_id, book.title, checkout.kind,
      checkout.amount_minor, checkout.created_at, checkout.requires_review
    FROM public.paystack_checkouts checkout
    JOIN public.projects book ON book.id = checkout.book_id
    WHERE checkout.payment_id IS NULL AND checkout.provider_mode = p_mode
    ORDER BY checkout.created_at DESC, checkout.id DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.manual_payment_quote(p_book public.projects, p_kind text, p_selections jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE quote jsonb; total numeric; valid_prices boolean;
BEGIN
  IF p_kind='original' THEN
    IF p_book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (p_book.source_type='monograph' AND NOT p_book.rights_confirmed)
      OR (p_book.source_type IN ('audio','interview') AND coalesce(p_book.audio_hours,0)<=0) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    IF p_book.source_type = 'interview' THEN PERFORM public.assert_interview_consent(p_book.id); END IF;
    quote := public.paystack_original_quote(p_book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
  ELSIF p_kind='additional' THEN
    PERFORM public.assert_original_payment_mode(p_book.id, 'test');
    SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code), sum(line.price) INTO quote,total
      FROM public.quote_additional_services(p_book.id,p_selections) line;
  ELSE
    RAISE EXCEPTION 'Unknown payment type';
  END IF;
  IF total IS NULL OR total<=0 THEN RAISE EXCEPTION 'A valid payment total is unavailable'; END IF;
  RETURN jsonb_build_object('quote',quote,'amount_minor',total*100);
END;
$$;

REVOKE ALL ON FUNCTION public.paystack_mode_enabled(text), public.paystack_proof_matches(text,text),
  public.assert_original_payment_mode(uuid,text), public.start_paystack_checkout(uuid,text,bigint,jsonb,text),
  public.get_paystack_payment(uuid,text,text,text),
  public.confirm_paystack_payment(uuid,text,bigint,text,text,text,text),
  public.paystack_checkout_preview(uuid,text), public.owns_paystack_checkout(uuid,uuid,text),
  public.list_paystack_reconciliation(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_paystack_checkout(uuid,text,bigint,jsonb,text),
  public.paystack_checkout_preview(uuid,text), public.owns_paystack_checkout(uuid,uuid,text),
  public.list_paystack_reconciliation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_paystack_payment(uuid,text,text,text),
  public.confirm_paystack_payment(uuid,text,bigint,text,text,text,text) TO anon;

COMMIT;
