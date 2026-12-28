-- These tests roll back their fixtures. The Sites smoke test uses the Storage API
-- to exercise real object removals, since Supabase protects storage metadata from SQL DELETE.
DO $test$
DECLARE
  author_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  draft_id uuid;
  quote_id uuid;
  empty_id uuid;
  paid_id uuid;
  pending_id uuid;
  person_id uuid;
  form_path text;
  stale_path text;
  plan jsonb;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at)
    SELECT id, 'deletion-qa-' || id || '@example.invalid', now()
    FROM unnest(ARRAY[author_id, stranger_id]) AS fixture(id);
  INSERT INTO public.projects(owner_id,title,stage) VALUES (author_id,'Deletion QA paid','ordered') RETURNING id INTO paid_id;
  INSERT INTO public.projects(owner_id,title,stage) VALUES (author_id,'Deletion QA pending','quoted') RETURNING id INTO pending_id;
  INSERT INTO public.paystack_checkouts(book_id,owner_id,kind,snapshot,amount_minor)
    VALUES (pending_id,author_id,'original','[]',10000);

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  INSERT INTO public.projects(title,stage,source_type) VALUES ('Deletion QA draft','draft','interview') RETURNING id INTO draft_id;
  INSERT INTO public.projects(title,stage) VALUES ('Deletion QA quote','quoted') RETURNING id INTO quote_id;
  INSERT INTO public.projects(title,stage) VALUES ('Deletion QA empty','quoted') RETURNING id INTO empty_id;
  form_path := author_id || '/' || draft_id || '/signed.png';
  stale_path := draft_id || '/legacy/unfinished.txt';
  person_id := public.add_interviewee(draft_id,'Fictional interviewee');
  INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES
    ('interview-consent',form_path,author_id::text,'{"size":100}'),
    ('project-files',stale_path,author_id::text,'{"size":100}'),
    ('project-files',quote_id || '/reference/unrelated.txt',author_id::text,'{"size":100}');
  PERFORM public.save_interviewee_form(draft_id,person_id,form_path,'signed.png',true);
  IF public.draft_file_cleanup_allowed('interview-consent',form_path) THEN
    RAISE EXCEPTION 'A signed form was eligible before deletion started';
  END IF;
  BEGIN
    DELETE FROM public.projects WHERE id=draft_id;
    RAISE EXCEPTION 'Bypassed the private file cleanup workflow';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.begin_draft_deletion(paid_id);
    RAISE EXCEPTION 'Began deletion on an ordered book';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only a draft or quote can be deleted' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.begin_draft_deletion(pending_id);
    RAISE EXCEPTION 'Began deletion on a quote with a pending payment';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Resolve the book payment before deleting this book' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub',stranger_id::text,true);
  IF public.draft_file_upload_allowed('project-files',stale_path) THEN
    RAISE EXCEPTION 'An unrelated author could check upload availability for a private draft';
  END IF;
  BEGIN
    PERFORM public.begin_draft_deletion(draft_id);
    RAISE EXCEPTION 'An unrelated author began deletion';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Book not found' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub',author_id::text,true);
  plan := public.begin_draft_deletion(draft_id);
  IF jsonb_array_length(plan) <> 2 OR NOT plan @> jsonb_build_array(
    jsonb_build_object('bucket_id','interview-consent','object_path',form_path),
    jsonb_build_object('bucket_id','project-files','object_path',stale_path)
  ) THEN RAISE EXCEPTION 'The cleanup plan did not include exactly the book’s stored files'; END IF;
  IF NOT public.draft_file_cleanup_allowed('interview-consent',form_path)
    OR public.draft_file_cleanup_allowed('project-files',quote_id || '/reference/unrelated.txt') THEN
    RAISE EXCEPTION 'Cleanup permissions were incorrectly scoped';
  END IF;
  BEGIN
    PERFORM public.finish_draft_deletion(draft_id);
    RAISE EXCEPTION 'Deleted a book after an incomplete cleanup';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Some private files still need to be removed. Retry deletion' THEN RAISE; END IF;
  END;
  IF public.begin_draft_deletion(draft_id) IS DISTINCT FROM plan OR NOT EXISTS (
    SELECT FROM public.projects WHERE id=draft_id AND deletion_started_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Retry state or file inventory was lost'; END IF;
  BEGIN
    INSERT INTO storage.objects(bucket_id,name,owner_id,metadata)
      VALUES ('interview-consent',author_id || '/' || draft_id || '/new.png',author_id::text,'{"size":100}');
    RAISE EXCEPTION 'Accepted a new upload during cleanup';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.projects SET title='Concurrent update' WHERE id=draft_id;
    RAISE EXCEPTION 'Allowed changes to a deleting draft';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This book is being deleted. Finish deletion from the book page' THEN RAISE; END IF;
  END;

  IF public.begin_draft_deletion(empty_id) <> '[]'::jsonb THEN
    RAISE EXCEPTION 'An empty quote returned unrelated files';
  END IF;
  PERFORM public.finish_draft_deletion(empty_id);
  PERFORM public.finish_draft_deletion(empty_id);
  IF EXISTS (SELECT FROM public.projects WHERE id=empty_id) THEN
    RAISE EXCEPTION 'An empty quote did not finish deleting';
  END IF;

  RAISE SQLSTATE 'QA015';
EXCEPTION WHEN SQLSTATE 'QA015' THEN
  RAISE NOTICE 'Draft deletion scope, payment safety and retry state passed; fixtures rolled back.';
END;
$test$;
