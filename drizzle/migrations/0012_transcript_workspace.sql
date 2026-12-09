CREATE TABLE public.transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  source_file_id uuid REFERENCES public.project_files(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
  content text NOT NULL DEFAULT '' CHECK (length(content) <= 500000),
  word_count integer NOT NULL DEFAULT 0 CHECK (word_count >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','changes_requested','approved','added')),
  review_note text NOT NULL DEFAULT '' CHECK (length(review_note) <= 5000),
  created_by uuid DEFAULT auth.uid(),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  approved_at timestamptz,
  added_at timestamptz,
  CHECK (status <> 'approved' OR approved_at IS NOT NULL),
  CHECK (status <> 'added' OR added_at IS NOT NULL),
  CHECK (status <> 'changes_requested' OR length(trim(review_note)) > 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.transcripts TO authenticated;
GRANT ALL ON public.transcripts TO service_role;
ALTER TABLE public.transcripts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Book members read transcripts" ON public.transcripts
  FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Staff create transcripts" ON public.transcripts
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));
CREATE POLICY "Staff edit transcript drafts" ON public.transcripts
  FOR UPDATE TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));
CREATE POLICY "Authors review sent transcripts" ON public.transcripts
  FOR UPDATE TO authenticated
  USING (public.is_project_owner(project_id))
  WITH CHECK (public.is_project_owner(project_id) AND status IN ('approved','changes_requested'));
CREATE POLICY "Staff remove unapproved transcripts" ON public.transcripts
  FOR DELETE TO authenticated
  USING (public.is_staff(auth.uid()) AND status IN ('draft','changes_requested'));
CREATE INDEX transcripts_project_idx ON public.transcripts(project_id, created_at);

CREATE FUNCTION public.guard_transcript_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.projects
      WHERE id = NEW.project_id AND source_type IN ('audio','interview')
    ) THEN
      RAISE EXCEPTION 'Transcripts are only available for audio and interview books';
    END IF;
    IF NEW.source_file_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.project_files
      WHERE id = NEW.source_file_id AND project_id = NEW.project_id AND kind = 'audio'
    ) THEN
      RAISE EXCEPTION 'The recording must belong to this book';
    END IF;
    IF NEW.status = 'in_review' AND length(trim(NEW.content)) = 0 THEN
      RAISE EXCEPTION 'Add transcript text before sending it for review';
    END IF;
    SELECT count(*) INTO NEW.word_count
      FROM regexp_matches(NEW.content, '[[:alpha:][:digit:]][[:alpha:][:digit:]''’-]*', 'g');
    NEW.updated_at := now();
    NEW.updated_by := auth.uid();
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Transcript ownership cannot be changed';
  END IF;

  IF current_setting('app.transcript_adding', true) = 'on' THEN
    IF OLD.status <> 'approved' OR NEW.status <> 'added'
       OR NEW.title IS DISTINCT FROM OLD.title OR NEW.content IS DISTINCT FROM OLD.content
       OR NEW.source_file_id IS DISTINCT FROM OLD.source_file_id OR NEW.review_note IS DISTINCT FROM OLD.review_note
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.added_at IS NULL THEN
      RAISE EXCEPTION 'Only the approved transcript can be marked as added';
    END IF;
    NEW.updated_at := now();
    NEW.updated_by := auth.uid();
    RETURN NEW;
  END IF;

  IF public.is_staff(auth.uid()) THEN
    IF OLD.status IN ('approved','added') THEN
      RAISE EXCEPTION 'Approved and added transcripts are locked';
    END IF;
    IF NEW.status NOT IN ('draft','in_review','changes_requested') THEN
      RAISE EXCEPTION 'The author must approve the transcript';
    END IF;
    IF NEW.status = 'in_review' AND length(trim(NEW.content)) = 0 THEN
      RAISE EXCEPTION 'Add transcript text before sending it for review';
    END IF;
    IF NEW.status = 'changes_requested' AND length(trim(NEW.review_note)) = 0 THEN
      RAISE EXCEPTION 'A change request needs a note';
    END IF;
  ELSIF public.is_project_owner(OLD.project_id) THEN
    IF OLD.status <> 'in_review' OR NEW.status NOT IN ('approved','changes_requested') THEN
      RAISE EXCEPTION 'Only a transcript sent for review can be approved or returned';
    END IF;
    IF NEW.title IS DISTINCT FROM OLD.title OR NEW.content IS DISTINCT FROM OLD.content
       OR NEW.source_file_id IS DISTINCT FROM OLD.source_file_id OR NEW.added_at IS DISTINCT FROM OLD.added_at THEN
      RAISE EXCEPTION 'Authors can only review transcript text';
    END IF;
    IF NEW.status = 'changes_requested' AND length(trim(NEW.review_note)) = 0 THEN
      RAISE EXCEPTION 'Tell the team what to change';
    END IF;
    NEW.reviewed_at := now();
    IF NEW.status = 'approved' THEN
      NEW.approved_at := now();
    END IF;
  ELSE
    RAISE EXCEPTION 'You cannot change this transcript';
  END IF;

  IF NEW.source_file_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_files
    WHERE id = NEW.source_file_id AND project_id = NEW.project_id AND kind = 'audio'
  ) THEN
    RAISE EXCEPTION 'The recording must belong to this book';
  END IF;
  SELECT count(*) INTO NEW.word_count
    FROM regexp_matches(NEW.content, '[[:alpha:][:digit:]][[:alpha:][:digit:]''’-]*', 'g');
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_transcript_write BEFORE INSERT OR UPDATE ON public.transcripts
  FOR EACH ROW EXECUTE FUNCTION public.guard_transcript_write();

CREATE FUNCTION public.add_transcript_to_manuscript(_transcript_id uuid)
RETURNS public.manuscripts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.transcripts%ROWTYPE;
  m public.manuscripts%ROWTYPE;
  doc jsonb;
  paragraphs jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Only the Publish Plug team can add transcripts to the manuscript';
  END IF;

  SELECT * INTO t FROM public.transcripts WHERE id = _transcript_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transcript not found';
  END IF;
  IF t.status = 'added' THEN
    RAISE EXCEPTION 'This transcript has already been added to the manuscript';
  END IF;
  IF t.status <> 'approved' THEN
    RAISE EXCEPTION 'The author must approve this transcript first';
  END IF;

  SELECT * INTO m FROM public.manuscripts WHERE project_id = t.project_id FOR UPDATE;
  IF m.project_id IS NOT NULL AND m.content ? 'content' AND jsonb_typeof(m.content -> 'content') = 'array' THEN
    doc := m.content;
  ELSE
    doc := '{"type":"doc","content":[]}'::jsonb;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'type','paragraph',
        'content',jsonb_build_array(jsonb_build_object('type','text','text',regexp_replace(trim(part), '[[:space:]]+', ' ', 'g')))
      ) ORDER BY ord
    ),
    '[]'::jsonb
  ) INTO paragraphs
  FROM regexp_split_to_table(t.content, E'\n[[:space:]]*\n') WITH ORDINALITY AS parts(part, ord)
  WHERE length(trim(part)) > 0;

  doc := jsonb_set(
    doc,
    '{content}',
    coalesce(doc -> 'content', '[]'::jsonb)
      || jsonb_build_array(jsonb_build_object(
        'type','heading',
        'attrs',jsonb_build_object('level',2),
        'content',jsonb_build_array(jsonb_build_object('type','text','text',t.title))
      ))
      || paragraphs,
    true
  );

  INSERT INTO public.manuscripts (project_id, content, word_count)
  VALUES (t.project_id, doc, coalesce(m.word_count, 0) + t.word_count)
  ON CONFLICT (project_id) DO UPDATE
    SET content = EXCLUDED.content, word_count = EXCLUDED.word_count
  RETURNING * INTO m;

  PERFORM set_config('app.transcript_adding', 'on', true);
  UPDATE public.transcripts
    SET status = 'added', added_at = now()
    WHERE id = t.id;

  RETURN m;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_transcript_to_manuscript(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.add_transcript_to_manuscript(uuid) TO authenticated, service_role;