-- Publish Plug database upgrade 03: additional services.
BEGIN;

ALTER TABLE public.payments ADD COLUMN additional_checkout_id uuid;
ALTER TABLE public.payments ADD CONSTRAINT payments_additional_checkout_unique
  UNIQUE (project_id, additional_checkout_id);
ALTER TABLE public.orders ADD COLUMN additional_payment_id uuid REFERENCES public.payments(id) ON DELETE RESTRICT;
CREATE INDEX orders_additional_payment_idx ON public.orders(additional_payment_id);

CREATE FUNCTION public.guard_additional_payment_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.additional_payment_id IS DISTINCT FROM OLD.additional_payment_id THEN
      RAISE EXCEPTION 'The receipt for a purchased service is immutable';
    END IF;
  ELSIF NEW.additional_payment_id IS NOT NULL
    AND coalesce(current_setting('app.additional_checkout', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Use the additional services checkout to link a receipt';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_guard_additional_payment BEFORE INSERT OR UPDATE OF additional_payment_id ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_additional_payment_link();

CREATE FUNCTION public.additional_service_catalog(p_book_id uuid)
RETURNS TABLE(code text, name text, description text, pricing_type text, base_price numeric, premium_price numeric,
  default_quantity numeric, max_quantity integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE book public.projects%ROWTYPE;
BEGIN
  SELECT * INTO book FROM public.projects WHERE id = p_book_id AND owner_id = auth.uid();
  IF NOT FOUND OR book.stage IN ('draft', 'quoted') OR NOT EXISTS (
    SELECT 1 FROM public.payments WHERE project_id = p_book_id AND status = 'succeeded' AND additional_checkout_id IS NULL
  ) THEN RAISE EXCEPTION 'Place the original order before adding services'; END IF;

  RETURN QUERY
  SELECT svc.code, svc.name, svc.description, svc.pricing_type::text, svc.base_price,
    coalesce(svc.premium_price, svc.base_price),
    CASE WHEN svc.pricing_type = 'per_word' THEN book.word_count::numeric ELSE 1::numeric END,
    CASE svc.code WHEN 'isbn_setup' THEN 3 WHEN 'distribution_setup' THEN 6 ELSE 1 END
  FROM public.services svc
  WHERE svc.active AND svc.base_price > 0
    AND svc.pricing_type IN ('flat', 'per_word', 'tiered')
    AND (
      svc.code IN ('isbn_setup', 'distribution_setup', 'launch_plan', 'book_website', 'digital_marketing')
      OR (book.stage IN ('ordered', 'content', 'design', 'review')
        AND svc.code IN ('edit_developmental', 'edit_line', 'edit_copy', 'proofreading', 'cover_design', 'interior_design', 'ebook_file', 'pkg_audio')
        AND (svc.pricing_type <> 'per_word' OR book.word_count > 0))
    )
    AND (
      svc.code IN ('isbn_setup', 'distribution_setup')
      OR NOT EXISTS (
        SELECT 1 FROM public.orders line WHERE line.project_id = book.id AND line.status <> 'quoted'
          AND (line.service_code = svc.code
            OR (line.service_code = 'pkg_print' AND svc.code IN ('edit_copy', 'cover_design', 'interior_design'))
            OR (line.service_code = 'pkg_ebook' AND svc.code IN ('edit_copy', 'ebook_file')))
      )
    )
  ORDER BY svc.sort_order, svc.code;
END;
$$;

CREATE FUNCTION public.quote_additional_services(p_book_id uuid, p_selections jsonb)
RETURNS TABLE(code text, name text, pricing_type text, quantity numeric, tier text, unit_price numeric, price numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  selected record;
  product record;
  seen text[] := '{}';
BEGIN
  IF jsonb_typeof(p_selections) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select services to add'; END IF;
  IF jsonb_array_length(p_selections) NOT BETWEEN 1 AND 15 THEN RAISE EXCEPTION 'Select between one and 15 services'; END IF;

  FOR selected IN SELECT * FROM jsonb_to_recordset(p_selections) AS item(code text, tier text, quantity numeric) LOOP
    SELECT * INTO product FROM public.additional_service_catalog(p_book_id) offer WHERE offer.code = selected.code;
    IF NOT FOUND OR selected.code = ANY(seen) THEN RAISE EXCEPTION 'One of these services is unavailable or already selected'; END IF;
    seen := array_append(seen, selected.code);
    code := product.code;
    name := product.name;
    pricing_type := product.pricing_type;
    tier := NULL;
    quantity := product.default_quantity;
    unit_price := product.base_price;

    IF pricing_type = 'tiered' THEN
      tier := coalesce(selected.tier, 'standard');
      IF tier NOT IN ('standard', 'premium') THEN RAISE EXCEPTION 'Choose a valid service tier'; END IF;
      IF tier = 'premium' THEN unit_price := product.premium_price; END IF;
    ELSIF product.max_quantity > 1 THEN
      quantity := coalesce(selected.quantity, 1);
      IF quantity <> trunc(quantity) OR quantity NOT BETWEEN 1 AND product.max_quantity THEN
        RAISE EXCEPTION 'Choose a valid quantity for %', name;
      END IF;
    END IF;

    price := round(unit_price * quantity, 2);
    IF unit_price IS NULL OR price <= 0 THEN RAISE EXCEPTION 'A valid price is unavailable for %', name; END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE FUNCTION public.pay_for_additional_services(
  p_book_id uuid, p_checkout_id uuid, p_selections jsonb, p_expected_total numeric, p_card_brand text, p_card_last4 text
)
RETURNS public.payments LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  receipt public.payments%ROWTYPE;
  total numeric;
  inserted_total numeric;
  priced_lines jsonb;
BEGIN
  PERFORM 1 FROM public.projects WHERE id = p_book_id AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;
  IF p_checkout_id IS NULL OR p_card_last4 IS NULL OR p_card_last4 !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'Invalid test checkout details';
  END IF;
  SELECT * INTO receipt FROM public.payments WHERE project_id = p_book_id AND additional_checkout_id = p_checkout_id;
  IF FOUND THEN RETURN receipt; END IF;
  IF jsonb_typeof(p_selections) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Select services to add'; END IF;

  -- Keep the same catalog prices through validation and the existing order pricing trigger.
  PERFORM 1 FROM public.services svc
    WHERE svc.code IN (SELECT item->>'code' FROM jsonb_array_elements(p_selections) item)
    ORDER BY svc.code FOR SHARE;
  SELECT jsonb_agg(to_jsonb(line)), sum(line.price) INTO priced_lines, total
    FROM public.quote_additional_services(p_book_id, p_selections) line;
  IF total IS NULL OR total IS DISTINCT FROM p_expected_total THEN
    RAISE EXCEPTION 'The price changed. Return to additional services and review the current total';
  END IF;

  INSERT INTO public.payments
    (project_id, owner_id, amount, currency, card_brand, card_last4, reference, additional_checkout_id)
  VALUES (p_book_id, auth.uid(), total, 'NGN', left(coalesce(nullif(p_card_brand, ''), 'Card'), 20),
    p_card_last4, 'PP-ADD-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), p_checkout_id)
  RETURNING * INTO receipt;

  PERFORM set_config('app.additional_checkout', 'on', true);
  PERFORM set_config('app.saving_quote', 'on', true);
  INSERT INTO public.orders (project_id, service_code, quantity, tier, in_package, additional_payment_id)
    SELECT p_book_id, line.code, line.quantity, line.tier, false, receipt.id
    FROM jsonb_to_recordset(priced_lines) AS line(code text, quantity numeric, tier text);
  SELECT sum(price) INTO inserted_total FROM public.orders WHERE additional_payment_id = receipt.id;
  IF inserted_total IS DISTINCT FROM total THEN RAISE EXCEPTION 'Could not confirm the new price'; END IF;
  UPDATE public.orders SET status = 'paid' WHERE additional_payment_id = receipt.id;
  PERFORM set_config('app.saving_quote', '', true);
  PERFORM set_config('app.additional_checkout', '', true);

  INSERT INTO public.messages (project_id, sender_id, body)
    VALUES (p_book_id, auth.uid(), 'Additional services purchased. Receipt ' || receipt.reference || '.');
  RETURN receipt;
END;
$$;

REVOKE ALL ON FUNCTION public.additional_service_catalog(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.quote_additional_services(uuid, jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.pay_for_additional_services(uuid, uuid, jsonb, numeric, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.additional_service_catalog(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.quote_additional_services(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pay_for_additional_services(uuid, uuid, jsonb, numeric, text, text) TO authenticated;

COMMIT;
