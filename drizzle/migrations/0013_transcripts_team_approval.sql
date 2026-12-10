DROP POLICY "Authors review sent transcripts" ON public.transcripts;
DROP POLICY "Book members read transcripts" ON public.transcripts;
CREATE POLICY "Book members read transcripts" ON public.transcripts
  FOR SELECT TO authenticated
  USING (public.is_staff((select auth.uid())) OR (public.is_project_owner(project_id) AND status IN ('approved','added')));

CREATE OR REPLACE FUNCTION public.guard_transcript_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = NEW.project_id AND source_type IN ('audio','interview')) THEN
      RAISE EXCEPTION 'Transcripts are only available for audio and interview books';
    END IF;
    IF NEW.status NOT IN ('draft','approved') THEN
      RAISE EXCEPTION 'New transcripts start as drafts or approved';
    END IF;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Transcript ownership cannot be changed';
    END IF;
    IF current_setting('app.transcript_adding', true) = 'on' THEN
      IF OLD.status <> 'approved' OR NEW.status <> 'added' OR NEW.content IS DISTINCT FROM OLD.content
         OR NEW.title IS DISTINCT FROM OLD.title OR NEW.added_at IS NULL THEN
        RAISE EXCEPTION 'Only the approved transcript can be marked as added';
      END IF;
      NEW.updated_at := now();
      NEW.updated_by := auth.uid();
      RETURN NEW;
    END IF;
    IF NOT public.is_staff(auth.uid()) THEN
      RAISE EXCEPTION 'Only the Publish Plug team can change transcripts';
    END IF;
    IF OLD.status = 'added' THEN
      RAISE EXCEPTION 'Transcripts already added to the manuscript are locked';
    END IF;
    IF NEW.status NOT IN ('draft','approved') THEN
      RAISE EXCEPTION 'Transcripts can only be drafts or approved';
    END IF;
  END IF;
  IF NEW.status = 'approved' THEN
    IF length(trim(NEW.content)) = 0 THEN
      RAISE EXCEPTION 'Add transcript text before approving it';
    END IF;
    NEW.approved_at := coalesce(NEW.approved_at, now());
    NEW.reviewed_at := now();
  ELSE
    NEW.approved_at := NULL;
  END IF;
  IF NEW.source_file_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_files WHERE id = NEW.source_file_id AND project_id = NEW.project_id AND kind = 'audio'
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