-- Paystack sandbox settlement. Keep the legacy synthetic receipt switch off.
BEGIN;

CREATE TABLE public.paystack_preview_authors (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE
);
CREATE TABLE public.paystack_server_credentials (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  proof_hash bytea NOT NULL
);
CREATE TABLE public.paystack_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('original', 'additional')),
  snapshot jsonb NOT NULL,
  selections jsonb,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  authorization_url text,
  provider_transaction_id text UNIQUE,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  requires_review boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX paystack_one_pending_checkout
  ON public.paystack_checkouts(book_id, kind) WHERE payment_id IS NULL;
ALTER TABLE public.paystack_preview_authors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paystack_server_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.paystack_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paystack_preview_authors, public.paystack_server_credentials, public.paystack_checkouts
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.pay_for_book(uuid, text, text),
  public.pay_for_additional_services(uuid, uuid, jsonb, numeric, text, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_test_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.test_mode AND coalesce(current_setting('app.paystack_sandbox_verified', true), '') <> 'on'
    AND NOT EXISTS (SELECT 1 FROM public.checkout_settings WHERE id AND allow_test_payments)
  THEN
    RAISE EXCEPTION 'Test payments are disabled for this database';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.paystack_preview_enabled()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.paystack_preview_authors WHERE user_id = auth.uid());
$$;

-- Snapshot every billable field, so an equal total with different services is also detected.
CREATE FUNCTION public.paystack_original_quote(p_book uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_agg(jsonb_build_object('id', id, 'code', service_code, 'quantity', quantity, 'tier', tier,
    'unit_price', unit_price, 'price', price, 'in_package', in_package) ORDER BY id)
  FROM public.orders WHERE project_id = p_book AND additional_payment_id IS NULL;
$$;

CREATE FUNCTION public.start_paystack_checkout(p_book uuid, p_kind text, p_total_minor bigint, p_selections jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book public.projects%ROWTYPE;
  intent public.paystack_checkouts%ROWTYPE;
  quote jsonb;
  total numeric;
  valid_prices boolean;
BEGIN
  IF NOT public.paystack_preview_enabled() THEN RAISE EXCEPTION 'Paystack test checkout is unavailable for this account'; END IF;
  SELECT * INTO book FROM public.projects WHERE id = p_book AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;

  IF p_kind = 'original' THEN
    IF book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (book.source_type = 'monograph' AND NOT book.rights_confirmed)
      OR (book.source_type IN ('audio','interview') AND coalesce(book.audio_hours, 0) <= 0)
      OR (book.source_type = 'interview' AND NOT EXISTS (
        SELECT 1 FROM public.project_files WHERE project_id = book.id AND kind = 'consent'
      )) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    quote := public.paystack_original_quote(book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
    p_selections := NULL;
  ELSIF p_kind = 'additional' THEN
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
    IF intent.requires_review OR intent.snapshot IS DISTINCT FROM quote THEN
      RAISE EXCEPTION 'This book already has a pending payment. Check its status before starting another';
    END IF;
  ELSE
    INSERT INTO public.paystack_checkouts (book_id, owner_id, kind, snapshot, selections, amount_minor)
      VALUES (book.id, auth.uid(), p_kind, quote, p_selections, p_total_minor)
      RETURNING * INTO intent;
  END IF;
  RETURN jsonb_build_object('id', intent.id, 'book_id', intent.book_id, 'amount_minor', intent.amount_minor,
    'authorization_url', intent.authorization_url);
END;
$$;

CREATE FUNCTION public.get_paystack_payment(p_intent uuid, p_proof text, p_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE intent public.paystack_checkouts%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.paystack_server_credentials
    WHERE id AND proof_hash = sha256(convert_to(p_proof,'UTF8'))) THEN
    RAISE EXCEPTION 'Payment verification is restricted';
  END IF;
  IF p_url IS NOT NULL THEN
    IF p_url !~ '^https://checkout\.paystack\.com/[A-Za-z0-9_-]+$' THEN RAISE EXCEPTION 'Invalid Paystack URL'; END IF;
    UPDATE public.paystack_checkouts SET authorization_url = coalesce(authorization_url, p_url) WHERE id = p_intent;
  END IF;
  SELECT * INTO intent FROM public.paystack_checkouts WHERE id = p_intent;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', intent.id, 'book_id', intent.book_id, 'amount_minor', intent.amount_minor,
    'authorization_url', intent.authorization_url, 'settled', intent.payment_id IS NOT NULL);
END;
$$;

CREATE FUNCTION public.confirm_paystack_payment(p_intent uuid, p_proof text, p_amount bigint,
  p_transaction text, p_brand text, p_last4 text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  intent public.paystack_checkouts%ROWTYPE;
  receipt public.payments%ROWTYPE;
  quote jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.paystack_server_credentials
    WHERE id AND proof_hash = sha256(convert_to(p_proof,'UTF8'))) THEN
    RAISE EXCEPTION 'Payment verification is restricted';
  END IF;
  SELECT * INTO intent FROM public.paystack_checkouts WHERE id = p_intent FOR UPDATE;
  IF NOT FOUND OR intent.amount_minor IS DISTINCT FROM p_amount OR p_transaction IS NULL
    OR p_transaction !~ '^[0-9]+$' OR p_last4 IS NULL OR p_last4 !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'Paystack verification did not match the checkout';
  END IF;
  IF intent.payment_id IS NOT NULL THEN RETURN 'paid'; END IF;
  UPDATE public.paystack_checkouts SET provider_transaction_id = p_transaction WHERE id = intent.id;

  BEGIN
    PERFORM 1 FROM public.projects WHERE id = intent.book_id AND owner_id = intent.owner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Book ownership changed'; END IF;
    PERFORM set_config('request.jwt.claim.sub', intent.owner_id::text, true);
    PERFORM set_config('app.paystack_sandbox_verified', 'on', true);
    IF intent.kind = 'original' THEN
      PERFORM 1 FROM public.orders WHERE project_id = intent.book_id FOR UPDATE;
      IF public.paystack_original_quote(intent.book_id) IS DISTINCT FROM intent.snapshot THEN
        RAISE EXCEPTION 'The original quote changed';
      END IF;
      SELECT * INTO receipt FROM public.pay_for_book(intent.book_id, p_brand, p_last4);
    ELSE
      PERFORM 1 FROM public.services WHERE code IN (
        SELECT item->>'code' FROM jsonb_array_elements(intent.selections) item
      ) ORDER BY code FOR SHARE;
      SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code) INTO quote
        FROM public.quote_additional_services(intent.book_id, intent.selections) line;
      IF quote IS DISTINCT FROM intent.snapshot THEN RAISE EXCEPTION 'The additional services quote changed'; END IF;
      SELECT * INTO receipt FROM public.pay_for_additional_services(intent.book_id, intent.id, intent.selections,
        intent.amount_minor / 100.0, p_brand, p_last4);
    END IF;
    IF receipt.amount * 100 IS DISTINCT FROM intent.amount_minor::numeric OR NOT receipt.test_mode THEN
      RAISE EXCEPTION 'The receipt did not match the Paystack sandbox checkout';
    END IF;
    UPDATE public.paystack_checkouts SET payment_id = receipt.id, requires_review = false WHERE id = intent.id;
    PERFORM set_config('app.paystack_sandbox_verified', '', true);
    PERFORM set_config('request.jwt.claim.sub', '', true);
    RETURN 'paid';
  EXCEPTION WHEN raise_exception OR check_violation OR foreign_key_violation THEN
    UPDATE public.paystack_checkouts SET requires_review = true WHERE id = intent.id;
    RETURN 'review';
  END;
END;
$$;

CREATE FUNCTION public.paystack_checkout_preview(p_book uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', public.paystack_preview_enabled(), 'pending', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', id, 'kind', kind,
      'authorization_url', CASE WHEN requires_review THEN NULL ELSE authorization_url END))
    FROM public.paystack_checkouts WHERE book_id=p_book AND owner_id=auth.uid() AND payment_id IS NULL
  ), '[]'::jsonb));
$$;

REVOKE ALL ON FUNCTION public.paystack_checkout_preview(uuid), public.paystack_preview_enabled(),
  public.paystack_original_quote(uuid), public.start_paystack_checkout(uuid, text, bigint, jsonb),
  public.get_paystack_payment(uuid, text, text), public.confirm_paystack_payment(uuid, text, bigint, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.paystack_checkout_preview(uuid), public.paystack_preview_enabled(), public.start_paystack_checkout(uuid, text, bigint, jsonb)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_paystack_payment(uuid, text, text),
  public.confirm_paystack_payment(uuid, text, bigint, text, text, text) TO anon;

COMMIT;
