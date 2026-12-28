-- Execute against the upgraded schema with a role that can seed and impersonate test users.
DO $test$
DECLARE
  author_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  book_id uuid;
  other_book uuid;
  file_id uuid;
  source_path text;
  store_id uuid;
  fix_path text;
  override_message text := 'Mark a store listing live before launching or enter a reason for the override';
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at)
    SELECT id, 'publishing-qa-' || id || '@example.invalid', now()
    FROM unnest(ARRAY[author_id, staff_id]) AS fixture(id);
  INSERT INTO public.user_roles (user_id, role) VALUES (staff_id, 'staff');
  INSERT INTO public.projects (owner_id, title, stage, binding)
    VALUES (author_id, 'Publishing QA', 'content', 'hardcover') RETURNING id INTO book_id;
  INSERT INTO public.projects (owner_id, title, stage)
    VALUES (author_id, 'Publishing QA without print specs', 'publishing') RETURNING id INTO other_book;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  INSERT INTO public.print_specs(project_id,page_count) VALUES (book_id, 150);
  source_path := book_id || '/manuscript/sample.docx';
  INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES ('project-files',source_path,author_id::text);
  INSERT INTO public.project_files(project_id,name,kind,storage_path)
    VALUES (book_id,'sample.docx','manuscript',source_path) RETURNING id INTO file_id;
  BEGIN
    PERFORM public.move_book_stage(book_id,'content','design','Author cannot use team controls');
    RAISE EXCEPTION 'Author could invoke staff stage controls';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only the Publish Plug team can move production stages' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub',staff_id::text,true);
  INSERT INTO public.orders(project_id,service_code,quantity,status,price)
    VALUES (book_id,'pkg_print',1,'paid',100), (book_id,'isbn_setup',1,'paid',100),
      (book_id,'isbn_setup',2,'quoted',200);
  BEGIN
    UPDATE public.projects SET stage='launched' WHERE id=book_id;
    RAISE EXCEPTION 'Unaudited direct staff stage change';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Use Team controls to change the stage' THEN RAISE; END IF;
  END;
  PERFORM public.move_book_stage(book_id,'content','design');
  BEGIN
    PERFORM public.move_book_stage(book_id,'design','review',E' \n\t');
    RAISE EXCEPTION 'Accepted empty override reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Send at least one finished delivery for the author to review or enter a reason for the override' THEN RAISE; END IF;
  END;
  PERFORM public.move_book_stage(book_id,'design','publishing','QA: final files were supplied externally');
  IF NOT EXISTS (SELECT FROM public.book_stage_overrides WHERE project_id=book_id AND actor_id=staff_id
    AND from_stage='design' AND to_stage='publishing' AND reason='QA: final files were supplied externally')
    OR (SELECT count(*) FROM public.book_stage_overrides WHERE project_id=book_id) <> 1 THEN
    RAISE EXCEPTION 'Transition history failed to distinguish overrides from normal moves';
  END IF;

  INSERT INTO public.store_submissions(project_id,store,format,status)
    VALUES (book_id,'QA store','hardcover','changes_requested') RETURNING id INTO store_id;
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  IF EXISTS (SELECT FROM public.book_stage_overrides WHERE project_id=book_id) THEN
    RAISE EXCEPTION 'Private staff override history visible to an author';
  END IF;
  BEGIN
    UPDATE public.print_specs SET page_count=160 WHERE project_id=book_id;
    RAISE EXCEPTION 'Author could update print specs during publishing';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Print specs are locked during publishing and launch' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.print_specs(project_id,page_count) VALUES (other_book,160);
    RAISE EXCEPTION 'Author could create print specs during publishing';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Print specs are locked during publishing and launch' THEN RAISE; END IF;
  END;
  DELETE FROM public.project_files WHERE id=file_id;
  IF FOUND THEN RAISE EXCEPTION 'Author could remove a locked file record'; END IF;
  IF public.publishing_storage_write_allowed(source_path, false, author_id::text) THEN
    RAISE EXCEPTION 'Storage delete policy would allow an author to remove a locked stored object';
  END IF;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,owner_id)
      VALUES ('project-files',book_id || '/reference/unrequested.pdf',author_id::text);
    RAISE EXCEPTION 'Author could upload a normal file during publishing';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  fix_path := book_id || '/store-fix/' || store_id || '/sample.pdf';
  INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES ('project-files',fix_path,author_id::text);
  INSERT INTO public.project_files(project_id,name,kind,storage_path)
    VALUES (book_id,'sample.pdf','reference',fix_path);

  INSERT INTO public.isbn_requests(project_id,format) VALUES (book_id,'ebook');
  BEGIN
    INSERT INTO public.isbn_requests(project_id,format) VALUES (book_id,'audio');
    RAISE EXCEPTION 'An unpaid extra ISBN was counted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This order has no available ISBN allowance for that format' THEN RAISE; END IF;
  END;
  INSERT INTO public.isbn_requests(project_id,format) VALUES (book_id,'hardcover');
  BEGIN
    INSERT INTO public.isbn_requests(project_id,format) VALUES (other_book,'ebook');
    RAISE EXCEPTION 'ISBN request accepted with no purchased allowance';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This order has no available ISBN allowance for that format' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub',staff_id::text,true);
  UPDATE public.print_specs SET page_count=165 WHERE project_id=book_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team could not maintain print specs'; END IF;
  UPDATE public.isbn_requests SET status='assigned',isbn='9780306406157'
    WHERE project_id=book_id AND format='hardcover';
  IF NOT FOUND THEN RAISE EXCEPTION 'Team could not assign a requested ISBN'; END IF;
  BEGIN
    INSERT INTO public.isbn_requests(project_id,format) VALUES (book_id,'paperback');
    RAISE EXCEPTION 'Team exceeded the purchased ISBN allowance';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This order has no available ISBN allowance for that format' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.move_book_stage(book_id,'publishing','launched');
    RAISE EXCEPTION 'Launched without a live listing or reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> override_message THEN RAISE; END IF;
  END;
  PERFORM public.move_book_stage(book_id,'publishing','launched','QA: launch was handled outside the listed stores');
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  DELETE FROM public.project_files WHERE id=file_id;
  IF FOUND THEN RAISE EXCEPTION 'Author removed a file after launch'; END IF;

  RAISE SQLSTATE 'QA014';
EXCEPTION WHEN SQLSTATE 'QA014' THEN
  RAISE NOTICE 'Publishing lock, ISBN allowance and staff override tests passed; fixtures rolled back.';
END;
$test$;
