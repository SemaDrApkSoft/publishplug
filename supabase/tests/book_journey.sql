-- Run with psql -v ON_ERROR_STOP=1 -f supabase/tests/book_journey.sql.
-- Every fixture is inside an exception block, so this also rolls back when
-- the file is executed as one SQL request through Supabase.
DO $test$
DECLARE
  author_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  book_id uuid;
  source public.source_type;
  audio_book uuid;
  recording_id uuid;
  edit_v1 uuid;
  edit_v2 uuid;
  edit_path text;
  cover_v1 uuid;
  cover_v2 uuid;
  draft_id uuid;
  correction_id uuid;
  transcript_revision timestamptz;
  affected integer;
  expected_message text;
  material_kind text;
  material_name text;
  manuscript public.manuscripts;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at)
    SELECT id, 'journey-' || id || '@example.invalid', now()
    FROM unnest(ARRAY[author_id, stranger_id, staff_id]) AS ids(id);
  INSERT INTO public.user_roles (user_id, role) VALUES (staff_id, 'staff');
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);

  INSERT INTO public.projects (title) VALUES ('F27 test draft') RETURNING id INTO book_id;
  BEGIN
    UPDATE public.projects SET stage = 'ordered' WHERE id = book_id;
    RAISE EXCEPTION 'Accepted a direct transition that bypasses checkout';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Place the order through checkout' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.projects(title, stage) VALUES ('Invalid intake', 'content');
    RAISE EXCEPTION 'Accepted a new book already in Content';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Start from a paid-stage fixture here. Browser smoke tests cover checkout.
  FOREACH source IN ARRAY enum_range(NULL::public.source_type) LOOP
    RESET ROLE;
    INSERT INTO public.projects (owner_id, title, source_type, stage, audio_hours)
      VALUES (author_id, 'F27 test ' || source, source, 'ordered', 1) RETURNING id INTO book_id;
    SET LOCAL ROLE authenticated;
    expected_message := CASE
      WHEN source = 'idea' THEN 'Send your completed book brief before starting'
      WHEN source IN ('audio', 'interview') THEN 'Upload your recordings before starting'
      ELSE 'Provide your manuscript before starting'
    END;
    BEGIN
      UPDATE public.projects SET stage = 'content' WHERE id = book_id;
      RAISE EXCEPTION 'Started % without handing over material', source;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> expected_message THEN RAISE; END IF;
    END;

    CASE source
      WHEN 'idea' THEN
        INSERT INTO public.book_briefs (project_id, answers, submitted_at)
          VALUES (book_id, '{"pitch":"A book","audience":"Readers","message":"Test manuscript"}', now());
      WHEN 'manuscript' THEN
        INSERT INTO public.manuscripts (project_id, content, word_count)
          VALUES (book_id, '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Fixture text"}]}]}', 2);
      ELSE
        material_kind := CASE WHEN source = 'monograph' THEN 'manuscript' ELSE 'audio' END;
        material_name := CASE WHEN source = 'monograph' THEN 'monograph.txt' ELSE 'recording.wav' END;
        INSERT INTO public.project_files (project_id, kind, name, storage_path)
          VALUES (book_id, material_kind, material_name, book_id || '/' || material_name);
        BEGIN
          UPDATE public.projects SET stage = 'content' WHERE id = book_id;
          RAISE EXCEPTION 'Started % with metadata but no stored file', source;
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM <> expected_message THEN RAISE; END IF;
        END;
        -- Only the Storage catalogue entry is needed for this database test.
        INSERT INTO storage.objects (bucket_id, name, owner_id)
          VALUES ('project-files', book_id || '/' || material_name, author_id::text);
    END CASE;

    BEGIN
      UPDATE public.projects SET source_type = CASE WHEN source = 'idea' THEN 'audio'::public.source_type ELSE 'idea'::public.source_type END
        WHERE id = book_id;
      RAISE EXCEPTION 'Changed the paid starting point of %', source;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'The starting point is locked after checkout' THEN RAISE; END IF;
    END;
    BEGIN
      UPDATE public.projects SET stage = 'content',
        source_type = CASE WHEN source = 'idea' THEN 'audio'::public.source_type ELSE 'idea'::public.source_type END
        WHERE id = book_id;
      RAISE EXCEPTION 'Changed the starting point while handing off %', source;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'The starting point is locked after checkout' THEN RAISE; END IF;
    END;
    UPDATE public.projects SET stage = 'content' WHERE id = book_id;
    IF NOT FOUND OR NOT EXISTS (
      SELECT FROM public.messages WHERE project_id = book_id AND sender_id = author_id
        AND body = 'Book moved to Content.'
    ) THEN RAISE EXCEPTION 'Missing % handoff or team notification', source; END IF;
    IF source = 'audio' THEN audio_book := book_id; END IF;
  END LOOP;
  RAISE NOTICE 'PASS: author handoff and stage history for all five starting points';

  BEGIN
    UPDATE public.projects SET stage = 'design' WHERE id = audio_book;
    RAISE EXCEPTION 'Author moved a book into design';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only Publish Plug staff can move a book to this stage' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', stranger_id::text, true);
  IF EXISTS (SELECT FROM public.projects WHERE id = audio_book)
    OR EXISTS (SELECT FROM public.project_files WHERE project_id = audio_book)
    OR EXISTS (SELECT FROM public.messages WHERE project_id = audio_book) THEN
    RAISE EXCEPTION 'An unrelated author could read private book data';
  END IF;
  UPDATE public.projects SET title = 'Unauthorized' WHERE id = audio_book;
  IF FOUND THEN RAISE EXCEPTION 'An unrelated author could change a book'; END IF;

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  SELECT id INTO STRICT recording_id FROM public.project_files WHERE project_id = audio_book AND kind = 'audio';
  INSERT INTO public.transcripts (project_id, source_file_id, title, content)
    VALUES (audio_book, recording_id, 'F27 transcript', E'First paragraph.\n\nSecond paragraph.') RETURNING id INTO draft_id;
  BEGIN
    PERFORM public.add_transcript_to_manuscript(draft_id);
    RAISE EXCEPTION 'Appended an unapproved transcript';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The Publish Plug team must approve this transcript first' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  IF EXISTS (SELECT FROM public.transcripts WHERE id = draft_id) THEN
    RAISE EXCEPTION 'Author could read a transcript draft';
  END IF;
  UPDATE public.transcripts SET status = 'approved' WHERE id = draft_id;
  IF FOUND THEN RAISE EXCEPTION 'Author approved a draft transcript'; END IF;
  BEGIN
    PERFORM public.add_transcript_to_manuscript(draft_id);
    RAISE EXCEPTION 'Author could invoke the append action';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only the Publish Plug team can add transcripts to the manuscript' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  UPDATE public.transcripts SET status = 'approved' WHERE id = draft_id
    RETURNING updated_at INTO STRICT transcript_revision;

  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  IF NOT EXISTS (SELECT FROM public.transcripts WHERE id = draft_id AND status = 'approved') THEN
    RAISE EXCEPTION 'Author could not read an approved transcript';
  END IF;
  UPDATE public.transcripts SET content = 'Unauthorized text' WHERE id = draft_id;
  IF FOUND THEN RAISE EXCEPTION 'Author could edit approved transcript text'; END IF;
  BEGIN
    PERFORM public.flag_transcript_correction(draft_id, 'Change the heading', transcript_revision - interval '1 second');
    RAISE EXCEPTION 'Accepted a correction against a stale version';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The transcript changed. Review the latest text before flagging a correction' THEN RAISE; END IF;
  END;
  correction_id := public.flag_transcript_correction(draft_id, 'Change the heading', transcript_revision);

  PERFORM set_config('request.jwt.claim.sub', stranger_id::text, true);
  IF EXISTS (SELECT FROM public.transcripts WHERE id = draft_id)
    OR EXISTS (SELECT FROM public.transcript_corrections WHERE id = correction_id) THEN
    RAISE EXCEPTION 'An unrelated author could read private transcripts or corrections';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  BEGIN
    PERFORM public.add_transcript_to_manuscript(draft_id);
    RAISE EXCEPTION 'Appended a transcript with an open correction';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Resolve the open transcript correction before adding it to the manuscript' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.move_book_stage(audio_book, 'content', 'design', 'QA exception attempt');
    RAISE EXCEPTION 'Entered production with an open transcript correction';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Resolve open transcript corrections before moving the book into production' THEN RAISE; END IF;
  END;

  UPDATE public.transcripts SET title = 'Corrected heading' WHERE id = draft_id
    RETURNING updated_at INTO STRICT transcript_revision;
  PERFORM public.resolve_transcript_correction(correction_id, 'Updated the heading', transcript_revision);
  SELECT * INTO STRICT manuscript FROM public.add_transcript_to_manuscript(draft_id);
  IF manuscript.word_count <> 4 OR manuscript.content #>> '{content,0,content,0,text}' <> 'Corrected heading'
    OR jsonb_array_length(manuscript.content->'content') <> 3 THEN
    RAISE EXCEPTION 'The approved transcript was not appended with its revised heading and paragraphs';
  END IF;
  IF NOT EXISTS (
    SELECT FROM public.transcript_corrections WHERE id = correction_id AND resolved_by = staff_id AND resolved_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Correction did not retain its resolution history'; END IF;
  BEGIN
    PERFORM public.add_transcript_to_manuscript(draft_id);
    RAISE EXCEPTION 'Appended the same transcript twice';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This transcript has already been added to the manuscript' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS: transcript privacy, team approval, correction gates and single append';

  INSERT INTO public.orders (project_id, service_code, status, unit_price, price)
    VALUES (audio_book, 'edit_copy', 'paid', 100, 100);
  edit_path := audio_book || '/edit_copy/first.pdf';
  INSERT INTO storage.objects (bucket_id, name, owner_id)
    VALUES ('edited-manuscripts', edit_path, staff_id::text);
  edit_v1 := public.deliver_edited_manuscript(audio_book, 'edit_copy', edit_path, 'first.pdf');
  BEGIN
    PERFORM public.review_edited_manuscript(audio_book, edit_v1, 'approved');
    RAISE EXCEPTION 'Team approved its own editing delivery';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Editing review is unavailable for this book' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  PERFORM public.review_edited_manuscript(audio_book, edit_v1, 'changes', 'Check the chapter title');
  IF NOT EXISTS (SELECT FROM public.orders WHERE project_id = audio_book AND service_code = 'edit_copy' AND status = 'in_progress') THEN
    RAISE EXCEPTION 'Requesting revisions did not reopen the editing service';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  edit_path := audio_book || '/edit_copy/revision.pdf';
  INSERT INTO storage.objects (bucket_id, name, owner_id)
    VALUES ('edited-manuscripts', edit_path, staff_id::text);
  edit_v2 := public.deliver_edited_manuscript(audio_book, 'edit_copy', edit_path, 'revision.pdf');
  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  BEGIN
    PERFORM public.review_edited_manuscript(audio_book, edit_v1, 'approved');
    RAISE EXCEPTION 'Author approved a superseded editing delivery';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Review the current manuscript version' THEN RAISE; END IF;
  END;
  PERFORM public.review_edited_manuscript(audio_book, edit_v2, 'approved');
  IF NOT EXISTS (SELECT FROM public.orders WHERE project_id = audio_book AND service_code = 'edit_copy' AND status = 'approved') THEN
    RAISE EXCEPTION 'Author approval did not complete the editing service';
  END IF;
  RAISE NOTICE 'PASS: staff editing delivery, author revision request and latest editing approval';

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  PERFORM public.move_book_stage(audio_book, 'content', 'design');
  IF NOT EXISTS (
    SELECT FROM public.manuscript_snapshots WHERE project_id = audio_book AND word_count = 4
  ) THEN RAISE EXCEPTION 'Staff handoff into design did not store a manuscript snapshot'; END IF;
  PERFORM public.move_book_stage(audio_book, 'design', 'review', 'QA fixture needs to exercise the author review gate');
  INSERT INTO public.project_files (project_id, kind, name, storage_path, version)
    VALUES (audio_book, 'cover', 'cover-1.pdf', audio_book || '/cover-1.pdf', 1) RETURNING id INTO cover_v1;
  INSERT INTO public.project_files (project_id, kind, name, storage_path, version)
    VALUES (audio_book, 'cover', 'cover-2.pdf', audio_book || '/cover-2.pdf', 2) RETURNING id INTO cover_v2;

  PERFORM set_config('request.jwt.claim.sub', author_id::text, true);
  UPDATE public.project_files SET review_status = 'approved' WHERE id = cover_v1;
  BEGIN
    UPDATE public.projects SET stage = 'publishing' WHERE id = audio_book;
    RAISE EXCEPTION 'Entered publishing on approval of a superseded draft';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The latest version of each delivery must be approved' THEN RAISE; END IF;
  END;
  UPDATE public.project_files SET review_status = 'changes', review_note = 'Revise the cover' WHERE id = cover_v2;
  BEGIN
    UPDATE public.projects SET stage = 'publishing' WHERE id = audio_book;
    RAISE EXCEPTION 'Entered publishing with changes requested on the latest delivery';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The latest version of each delivery must be approved' THEN RAISE; END IF;
  END;
  UPDATE public.project_files SET review_status = 'approved' WHERE id = cover_v2;
  UPDATE public.projects SET stage = 'publishing' WHERE id = audio_book;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Approval of current deliveries did not unlock publishing'; END IF;
  RAISE NOTICE 'PASS: author and staff permissions, design snapshot and latest delivery approval';

  RAISE SQLSTATE 'QA027';
EXCEPTION WHEN SQLSTATE 'QA027' THEN
  RAISE NOTICE 'F-27 database tests passed. All fixtures were rolled back.';
END;
$test$;
