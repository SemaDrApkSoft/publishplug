BEGIN;

CREATE TABLE public.book_print_rates (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  per_copy_minor bigint NOT NULL CHECK (per_copy_minor BETWEEN 0 AND 9999999999),
  per_page_minor bigint NOT NULL CHECK (per_page_minor BETWEEN 0 AND 9999999999),
  trim_size text NOT NULL,
  paper text NOT NULL,
  binding text NOT NULL,
  CHECK (per_copy_minor + per_page_minor > 0)
);
ALTER TABLE public.book_print_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.book_print_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.book_print_rates TO authenticated;
CREATE POLICY "Read rates for your book or team" ON public.book_print_rates
  FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));

-- This is a book-specific quote line, so it stays out of the public service catalog.
INSERT INTO public.services (code, name, module, pricing_type, active)
  VALUES ('print_run', 'Book printing', 'P', 'quote', false);

ALTER TABLE public.orders ADD COLUMN print_page_count integer,
  ADD CONSTRAINT valid_print_order CHECK (
    (service_code <> 'print_run' AND print_page_count IS NULL)
    OR (service_code = 'print_run' AND print_page_count IS NOT NULL
      AND print_page_count BETWEEN 1 AND 2000 AND quantity > 0 AND quantity = trunc(quantity)
      AND unit_price > 0 AND price = unit_price * quantity AND unit_price IS NOT NULL AND price IS NOT NULL
      AND tier IS NULL AND NOT in_package AND additional_payment_id IS NULL)
  );
CREATE UNIQUE INDEX orders_one_print_run ON public.orders(project_id) WHERE service_code='print_run';

CREATE POLICY "Print lines are added through the calculator" ON public.orders AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (service_code <> 'print_run');
CREATE POLICY "Print lines are edited through the calculator" ON public.orders AS RESTRICTIVE
  FOR UPDATE TO authenticated USING (service_code <> 'print_run') WITH CHECK (service_code <> 'print_run');
CREATE POLICY "Print lines are removed through the calculator" ON public.orders AS RESTRICTIVE
  FOR DELETE TO authenticated USING (service_code <> 'print_run');

-- Preserve ordinary catalog pricing and paid-order status updates.
CREATE OR REPLACE FUNCTION public.price_order_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE svc public.services%ROWTYPE;
BEGIN
  IF new.service_code = 'print_run' THEN
    IF coalesce(current_setting('app.saving_print_run', true), '') = 'on'
      OR (TG_OP = 'UPDATE' AND
        (new.project_id, new.service_code, new.quantity, new.unit_price, new.price, new.print_page_count)
        IS NOT DISTINCT FROM
        (old.project_id, old.service_code, old.quantity, old.unit_price, old.price, old.print_page_count)) THEN
      RETURN new;
    END IF;
    RAISE EXCEPTION 'Change the print run using the quote calculator';
  END IF;
  IF public.is_staff(auth.uid()) AND coalesce(current_setting('app.saving_quote', true), '') <> 'on' THEN
    RETURN new;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    new.service_code := old.service_code;
    new.quantity := old.quantity;
    new.tier := old.tier;
    new.unit_price := old.unit_price;
    new.price := old.price;
    new.in_package := old.in_package;
    RETURN new;
  END IF;
  SELECT * INTO svc FROM public.services WHERE code = new.service_code;
  IF NOT FOUND OR NOT svc.active THEN RAISE EXCEPTION 'Unknown service %', new.service_code; END IF;
  IF svc.pricing_type = 'quote' OR svc.base_price IS NULL THEN
    new.tier := NULL;
    new.unit_price := NULL;
    new.price := NULL;
  ELSIF svc.pricing_type = 'tiered' THEN
    new.tier := coalesce(new.tier, 'standard');
    new.quantity := 1;
    new.unit_price := CASE WHEN new.tier = 'premium' THEN coalesce(svc.premium_price, svc.base_price) ELSE svc.base_price END;
    new.price := round(new.unit_price, 2);
  ELSE
    new.tier := NULL;
    new.unit_price := svc.base_price;
    new.price := round(new.quantity * svc.base_price, 2);
  END IF;
  new.status := 'quoted';
  RETURN new;
END;
$$;

CREATE FUNCTION public.lock_book_print_quote(p_book uuid)
RETURNS public.projects LANGUAGE plpgsql SET search_path=public AS $$
DECLARE book public.projects%ROWTYPE;
BEGIN
  SELECT * INTO book FROM public.projects WHERE id=p_book AND deletion_started_at IS NULL
    AND (owner_id=auth.uid() OR public.is_staff(auth.uid())) FOR UPDATE;
  IF NOT FOUND OR book.stage <> 'quoted' THEN RAISE EXCEPTION 'Printing can only be changed on an open quote'; END IF;
  IF public.interview_payment_pending(p_book) THEN
    RAISE EXCEPTION 'The print quote is locked while payment is pending';
  END IF;
  RETURN book;
END;
$$;

CREATE FUNCTION public.write_book_print_line(p_rate public.book_print_rates, p_pages integer, p_copies integer,
  p_expected_unit_minor bigint)
RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
DECLARE
  unit_minor bigint;
  total_minor numeric;
BEGIN
  IF p_pages IS NULL OR p_pages NOT BETWEEN 1 AND 2000 OR p_copies IS NULL OR p_copies < 1 THEN
    RAISE EXCEPTION 'Enter a valid page count and number of copies';
  END IF;
  unit_minor := p_rate.per_copy_minor + p_rate.per_page_minor * p_pages;
  total_minor := unit_minor::numeric * p_copies;
  IF unit_minor NOT BETWEEN 1 AND 9999999999 OR total_minor > 99999999999999 THEN
    RAISE EXCEPTION 'This print run exceeds the supported quote amount';
  END IF;
  IF p_expected_unit_minor IS NOT NULL AND p_expected_unit_minor <> unit_minor THEN
    RAISE EXCEPTION 'The print rate changed. Review the new price before saving';
  END IF;

  PERFORM set_config('app.saving_print_run', 'on', true);
  INSERT INTO public.orders(project_id, service_code, quantity, unit_price, price, print_page_count)
  VALUES (p_rate.project_id, 'print_run', p_copies, unit_minor / 100.0, total_minor / 100, p_pages)
  ON CONFLICT (project_id) WHERE service_code='print_run' DO UPDATE SET
    quantity=excluded.quantity, unit_price=excluded.unit_price, price=excluded.price,
    print_page_count=excluded.print_page_count;
  PERFORM set_config('app.saving_print_run', '', true);
END;
$$;

CREATE FUNCTION public.set_book_print_rate(p_book uuid, p_per_copy_minor bigint, p_per_page_minor bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  book public.projects%ROWTYPE;
  rate public.book_print_rates%ROWTYPE;
  run public.orders%ROWTYPE;
BEGIN
  IF NOT public.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Only the team can set print rates' USING ERRCODE='42501'; END IF;
  book := public.lock_book_print_quote(p_book);
  INSERT INTO public.book_print_rates(project_id, per_copy_minor, per_page_minor, trim_size, paper, binding)
  VALUES (p_book, p_per_copy_minor, p_per_page_minor, book.trim_size, book.paper, book.binding)
  ON CONFLICT (project_id) DO UPDATE SET
    per_copy_minor=excluded.per_copy_minor, per_page_minor=excluded.per_page_minor,
    trim_size=excluded.trim_size, paper=excluded.paper, binding=excluded.binding
  RETURNING * INTO rate;

  SELECT * INTO run FROM public.orders WHERE project_id=p_book AND service_code='print_run';
  IF FOUND THEN PERFORM public.write_book_print_line(rate, run.print_page_count, run.quantity::integer, NULL); END IF;
END;
$$;

CREATE FUNCTION public.set_book_print_run(p_book uuid, p_copies integer, p_pages integer DEFAULT NULL,
  p_expected_unit_minor bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  book public.projects%ROWTYPE;
  rate public.book_print_rates%ROWTYPE;
BEGIN
  book := public.lock_book_print_quote(p_book);
  IF book.owner_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Only the author can choose a print run' USING ERRCODE='42501'; END IF;
  IF p_copies = 0 THEN
    DELETE FROM public.orders WHERE project_id=p_book AND service_code='print_run';
    RETURN;
  END IF;
  SELECT * INTO rate FROM public.book_print_rates WHERE project_id=p_book;
  IF NOT FOUND OR (rate.trim_size, rate.paper, rate.binding) IS DISTINCT FROM (book.trim_size, book.paper, book.binding) THEN
    RAISE EXCEPTION 'The team needs to price the current print specifications';
  END IF;
  IF p_expected_unit_minor IS NULL THEN RAISE EXCEPTION 'Review the print estimate before adding it'; END IF;
  PERFORM public.write_book_print_line(rate, p_pages, p_copies, p_expected_unit_minor);
END;
$$;

CREATE FUNCTION public.guard_print_quote_format()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF OLD.stage='quoted' AND (NEW.trim_size, NEW.paper, NEW.binding) IS DISTINCT FROM (OLD.trim_size, OLD.paper, OLD.binding)
    AND EXISTS (SELECT 1 FROM public.orders WHERE project_id=OLD.id AND service_code='print_run') THEN
    RAISE EXCEPTION 'Remove the print run before changing its format';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_print_quote_format BEFORE UPDATE OF trim_size, paper, binding ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_print_quote_format();

-- Keep earlier payment snapshots identical for quotes without printing.
CREATE OR REPLACE FUNCTION public.paystack_original_quote(p_book uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT jsonb_agg(jsonb_build_object('id', id, 'code', service_code, 'quantity', quantity, 'tier', tier,
    'unit_price', unit_price, 'price', price, 'in_package', in_package)
    || CASE WHEN service_code='print_run' THEN jsonb_build_object('print_page_count', print_page_count) ELSE '{}'::jsonb END ORDER BY id)
  FROM public.orders WHERE project_id=p_book AND additional_payment_id IS NULL;
$$;

REVOKE ALL ON FUNCTION public.lock_book_print_quote(uuid),
  public.write_book_print_line(public.book_print_rates, integer, integer, bigint), public.guard_print_quote_format()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_book_print_rate(uuid, bigint, bigint), public.set_book_print_run(uuid, integer, integer, bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_book_print_rate(uuid, bigint, bigint), public.set_book_print_run(uuid, integer, integer, bigint)
  TO authenticated;

COMMIT;
