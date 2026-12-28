-- Database-only fixtures. No Paystack requests are made.
DO $qa$
DECLARE
  author_id uuid := gen_random_uuid();
  live_book uuid;
  test_book uuid;
  original_id uuid;
  test_id uuid;
  extra_id uuid;
  original_amount bigint;
  extra_amount bigint;
  extras jsonb := '[{"code":"isbn_setup","quantity":1}]';
  sandbox_proof text := 'sandbox-fixture-' || gen_random_uuid();
  live_proof text := 'live-fixture-' || gen_random_uuid();
  original_tx text := '91' || (random() * 1000000000)::bigint::text;
  extra_tx text := '92' || (random() * 1000000000)::bigint::text;
  paid_book public.projects%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id,email,email_confirmed_at) VALUES (author_id,author_id || '@example.invalid',now());
  INSERT INTO public.paystack_preview_authors VALUES (author_id);
  INSERT INTO public.paystack_server_credentials(id,proof_hash,live_proof_hash)
    VALUES (true,sha256(convert_to(sandbox_proof,'UTF8')),sha256(convert_to(live_proof,'UTF8')))
    ON CONFLICT (id) DO UPDATE SET proof_hash=excluded.proof_hash, live_proof_hash=excluded.live_proof_hash;
  INSERT INTO public.checkout_settings(id,allow_test_payments,allow_live_paystack) VALUES (true,false,false)
    ON CONFLICT (id) DO UPDATE SET allow_test_payments=false, allow_live_paystack=false;
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  INSERT INTO public.projects(title,stage) VALUES ('Live fixture','quoted') RETURNING id INTO live_book;
  INSERT INTO public.projects(title,stage) VALUES ('Test fixture','quoted') RETURNING id INTO test_book;
  INSERT INTO public.orders(project_id,service_code,quantity,status)
    VALUES (live_book,'ebook_file',1,'quoted'),(test_book,'ebook_file',1,'quoted');
  SELECT (price*100)::bigint INTO STRICT original_amount FROM public.orders WHERE project_id=live_book;

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.start_paystack_checkout(live_book,'original',original_amount,NULL,'live');
    RAISE EXCEPTION 'Live checkout was enabled by default';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Paystack checkout is unavailable for this account' THEN RAISE; END IF;
  END;
  test_id := (public.start_paystack_checkout(test_book,'original',original_amount,NULL)->>'id')::uuid;

  RESET ROLE;
  UPDATE public.checkout_settings SET allow_live_paystack=true WHERE id;
  SET LOCAL ROLE authenticated;
  original_id := (public.start_paystack_checkout(live_book,'original',original_amount,NULL,'live')->>'id')::uuid;
  IF public.owns_paystack_checkout(live_book,original_id,'test') OR
    jsonb_array_length(public.paystack_checkout_preview(live_book,'test')->'pending') <> 0 THEN
    RAISE EXCEPTION 'Sandbox could see a live intent';
  END IF;
  BEGIN
    PERFORM public.start_paystack_checkout(live_book,'original',original_amount,NULL,'test');
    RAISE EXCEPTION 'Started a sandbox checkout over a pending live order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This book already has a pending payment. Check its status before starting another' THEN RAISE; END IF;
  END;

  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.confirm_paystack_payment(original_id,sandbox_proof,original_amount,original_tx,'Visa','4242','live');
    RAISE EXCEPTION 'Sandbox proof confirmed a live checkout';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Payment verification is restricted' THEN RAISE; END IF;
  END;
  IF public.get_paystack_payment(original_id,sandbox_proof) IS NOT NULL THEN
    RAISE EXCEPTION 'Sandbox proof could read a live checkout';
  END IF;
  IF public.confirm_paystack_payment(test_id,sandbox_proof,original_amount,original_tx,'Visa','4242') <> 'paid'
    OR public.confirm_paystack_payment(original_id,live_proof,original_amount,original_tx,'Visa','4242','live') <> 'paid' THEN
    RAISE EXCEPTION 'Could not settle both checkout modes';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  SELECT (sum(price)*100)::bigint INTO extra_amount FROM public.quote_additional_services(live_book,extras);
  BEGIN
    PERFORM public.start_paystack_checkout(test_book,'additional',extra_amount,extras,'live');
    RAISE EXCEPTION 'Sandbox first receipt unlocked live add-ons';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The original order must have a confirmed payment in this environment' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.start_paystack_checkout(live_book,'additional',extra_amount,extras,'test');
    RAISE EXCEPTION 'A sandbox add-on could change a live order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The original order must have a confirmed payment in this environment' THEN RAISE; END IF;
  END;
  extra_id := (public.start_paystack_checkout(live_book,'additional',extra_amount,extras,'live')->>'id')::uuid;
  RESET ROLE;
  SELECT * INTO paid_book FROM public.projects WHERE id=live_book;
  BEGIN
    PERFORM public.manual_payment_quote(paid_book,'additional',extras);
    RAISE EXCEPTION 'Manual sandbox checkout could add services to a live order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The original order must have a confirmed payment in this environment' THEN RAISE; END IF;
  END;
  -- Disable new live checkouts while an existing paid transaction awaits confirmation.
  UPDATE public.checkout_settings SET allow_live_paystack=false WHERE id;
  SET LOCAL ROLE anon;
  FOR replay IN 1..2 LOOP
    IF public.confirm_paystack_payment(extra_id,live_proof,extra_amount,extra_tx,'Visa','4242','live') <> 'paid' THEN
      RAISE EXCEPTION 'Live add-on settlement or replay failed';
    END IF;
  END LOOP;

  RESET ROLE;
  IF (SELECT count(*) FROM public.payments WHERE project_id=live_book) <> 2
    OR (SELECT count(*) FROM public.payments WHERE project_id=live_book AND NOT test_mode AND payment_method='paystack') <> 2
    OR (SELECT count(*) FROM public.payments WHERE project_id=test_book AND test_mode AND payment_method='paystack') <> 1
    OR (SELECT count(*) FROM public.orders WHERE project_id=live_book AND additional_payment_id IS NOT NULL AND status='paid') <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one receipt per checkout and one live add-on line';
  END IF;

  RAISE SQLSTATE 'QA019';
EXCEPTION WHEN SQLSTATE 'QA019' THEN
  RAISE NOTICE 'Paystack mode, receipt and replay checks passed; fixtures rolled back.';
END;
$qa$;
