-- Exercise the book quote and sandbox amount validation without a provider charge.
BEGIN;
DO $test$
DECLARE
  author_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  book_id uuid := gen_random_uuid();
  book public.projects%ROWTYPE;
  amount_minor bigint;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (author_id, author_id || '@example.invalid', now()),
    (staff_id, staff_id || '@example.invalid', now()),
    (other_id, other_id || '@example.invalid', now());
  INSERT INTO public.user_roles (user_id, role) VALUES (staff_id, 'staff');
  INSERT INTO public.paystack_preview_authors VALUES (author_id);
  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  INSERT INTO public.projects (id, owner_id, title, stage, trim_size, paper, binding, page_count_est)
    VALUES (book_id, author_id, 'Print quote fixture', 'quoted', '6x9', 'white', 'paperback', 182);
  INSERT INTO public.orders (project_id, service_code) VALUES (book_id, 'pkg_print');

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_book_print_rate(book_id, 50000, 500);
    RAISE EXCEPTION 'An author assigned their own print rate';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM public.set_book_print_rate(book_id, 50000, 500);
  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  IF EXISTS (SELECT 1 FROM public.book_print_rates WHERE project_id=book_id) THEN
    RAISE EXCEPTION 'A different author read private print rates';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);

  BEGIN
    PERFORM public.set_book_print_run(book_id, 200, 182, 100);
    RAISE EXCEPTION 'An incorrect per-copy price was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The print rate changed. Review the new price before saving' THEN RAISE; END IF;
  END;
  PERFORM public.set_book_print_run(book_id, 200, 182, 141000);
  PERFORM public.set_book_print_run(book_id, 200, 182, 141000);
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE project_id=book_id AND service_code='print_run'
    AND quantity=200 AND print_page_count=182 AND unit_price=1410 AND price=282000) THEN
    RAISE EXCEPTION 'The print run did not price 200 copies at NGN 1,410 each';
  END IF;
  SELECT (sum(price)*100)::bigint INTO amount_minor FROM public.orders WHERE project_id=book_id;
  IF amount_minor <> 58200000 THEN RAISE EXCEPTION 'The quote must include exactly one NGN 282,000 print run'; END IF;

  UPDATE public.projects SET stage='draft' WHERE id=book_id;
  BEGIN
    UPDATE public.projects SET paper='cream' WHERE id=book_id;
    RAISE EXCEPTION 'Returning a quote to draft unlocked the print format';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Remove the print run before changing its format' THEN RAISE; END IF;
  END;
  UPDATE public.projects SET stage='quoted' WHERE id=book_id;

  RESET ROLE;
  SELECT * INTO STRICT book FROM public.projects WHERE id=book_id;
  IF (public.manual_payment_quote(book, 'original', NULL)->>'amount_minor')::numeric <> amount_minor OR NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(public.paystack_original_quote(book_id)) item
    WHERE item->>'code'='print_run' AND (item->>'print_page_count')::integer=182
  ) THEN RAISE EXCEPTION 'The checkout snapshot did not carry the print price and page count'; END IF;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.start_paystack_checkout(book_id, 'original', 30000000, NULL, 'test');
    RAISE EXCEPTION 'Paystack accepted a quote without the print amount';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The total changed. Review the current quote before continuing' THEN RAISE; END IF;
  END;
  IF (public.start_paystack_checkout(book_id, 'original', amount_minor, NULL, 'test')->>'amount_minor')::bigint <> amount_minor THEN
    RAISE EXCEPTION 'Paystack did not receive the complete quote total';
  END IF;
  BEGIN
    PERFORM public.set_book_print_run(book_id, 0);
    RAISE EXCEPTION 'The print line was removed during checkout';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The print quote is locked while payment is pending' THEN RAISE; END IF;
  END;
  UPDATE public.orders SET price=1 WHERE project_id=book_id AND service_code='print_run';
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE project_id=book_id AND service_code='print_run' AND price=282000) THEN
    RAISE EXCEPTION 'A direct write changed the print price';
  END IF;
END;
$test$;
ROLLBACK;
