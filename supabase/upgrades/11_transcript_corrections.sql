BEGIN;

CREATE TABLE public.transcript_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transcript_id uuid NOT NULL REFERENCES public.transcripts(id) ON DELETE CASCADE,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolution text,
  CHECK ((resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL)
    OR (resolved_at IS NOT NULL AND resolution IS NOT NULL
      AND char_length(btrim(resolution)) BETWEEN 1 AND 2000))
);
CREATE UNIQUE INDEX transcript_one_open_correction ON public.transcript_corrections(transcript_id)
  WHERE resolved_at IS NULL;
CREATE INDEX transcript_correction_history ON public.transcript_corrections(transcript_id, created_at);
ALTER TABLE public.transcript_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transcript_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.transcript_corrections TO authenticated;
CREATE POLICY "Book author and team read transcript corrections" ON public.transcript_corrections
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.transcripts t WHERE t.id = transcript_id
      AND (public.is_project_owner(t.project_id) OR public.is_staff((select auth.uid()))))
  );

CREATE FUNCTION public.flag_transcript_correction(p_transcript uuid, p_note text, p_updated_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE book public.projects%ROWTYPE; transcript public.transcripts%ROWTYPE; correction_id uuid;
BEGIN
  SELECT p.* INTO book FROM public.projects p JOIN public.transcripts t ON t.project_id = p.id
    WHERE t.id = p_transcript AND p.owner_id = auth.uid() FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the book author can flag a transcript correction'; END IF;
  SELECT * INTO transcript FROM public.transcripts WHERE id = p_transcript FOR UPDATE;
  IF NOT FOUND OR transcript.status <> 'approved' OR book.stage NOT IN ('ordered','content') THEN
    RAISE EXCEPTION 'Corrections can be flagged on approved transcripts before production';
  END IF;
  IF transcript.updated_at IS DISTINCT FROM p_updated_at THEN
    RAISE EXCEPTION 'The transcript changed. Review the latest text before flagging a correction';
  END IF;
  IF p_note IS NULL OR char_length(btrim(p_note)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Describe the correction in 1 to 2,000 characters';
  END IF;
  SELECT id INTO correction_id FROM public.transcript_corrections
    WHERE transcript_id = p_transcript AND resolved_at IS NULL;
  IF FOUND THEN RAISE EXCEPTION 'A correction is already awaiting team review'; END IF;
  INSERT INTO public.transcript_corrections(transcript_id,note,created_by)
    VALUES(p_transcript,btrim(p_note),auth.uid()) RETURNING id INTO correction_id;
  INSERT INTO public.messages(project_id,sender_id,body)
    VALUES(book.id,auth.uid(),'Correction flagged for transcript “' || transcript.title || '”.');
  RETURN correction_id;
END;
$$;

CREATE FUNCTION public.resolve_transcript_correction(p_correction uuid, p_resolution text, p_updated_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE transcript public.transcripts%ROWTYPE;
BEGIN
  IF NOT public.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Only the Publish Plug team can resolve transcript corrections'; END IF;
  SELECT t.* INTO transcript FROM public.transcripts t JOIN public.transcript_corrections c ON c.transcript_id=t.id
    WHERE c.id=p_correction FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Transcript correction not found'; END IF;
  IF transcript.status <> 'approved' OR transcript.updated_at IS DISTINCT FROM p_updated_at THEN
    RAISE EXCEPTION 'Save and approve the current transcript before resolving the correction';
  END IF;
  IF p_resolution IS NULL OR char_length(btrim(p_resolution)) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Explain how the correction was handled in 1 to 2,000 characters';
  END IF;
  UPDATE public.transcript_corrections SET resolved_at=now(), resolved_by=auth.uid(), resolution=btrim(p_resolution)
    WHERE id=p_correction AND resolved_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.messages(project_id,sender_id,body)
    VALUES(transcript.project_id,auth.uid(),'The team resolved a correction for transcript “' || transcript.title || '”.');
END;
$$;

CREATE FUNCTION public.transcript_has_open_correction(p_transcript uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.transcript_corrections c JOIN public.transcripts t ON t.id=c.transcript_id
    WHERE c.transcript_id=p_transcript AND c.resolved_at IS NULL
      AND (public.is_project_owner(t.project_id) OR public.is_staff(auth.uid()))
  );
$$;

CREATE POLICY "Keep transcripts with open corrections" ON public.transcripts AS RESTRICTIVE
  FOR DELETE TO authenticated USING (NOT public.transcript_has_open_correction(id));

CREATE FUNCTION public.guard_transcript_production()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage AND NEW.stage IN ('design','review','publishing','launched')
    AND EXISTS (
      SELECT 1 FROM public.transcripts t JOIN public.transcript_corrections c ON c.transcript_id=t.id
      WHERE t.project_id=OLD.id AND c.resolved_at IS NULL
    ) THEN RAISE EXCEPTION 'Resolve open transcript corrections before moving the book into production'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER transcript_production_gate BEFORE UPDATE OF stage ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_transcript_production();

REVOKE ALL ON FUNCTION public.flag_transcript_correction(uuid,text,timestamptz),
  public.resolve_transcript_correction(uuid,text,timestamptz), public.transcript_has_open_correction(uuid),
  public.guard_transcript_production() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flag_transcript_correction(uuid,text,timestamptz),
  public.resolve_transcript_correction(uuid,text,timestamptz), public.transcript_has_open_correction(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_transcript_to_manuscript(_transcript_id uuid)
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

  -- Use the same lock order as the author correction action.
  PERFORM p.id FROM public.projects p JOIN public.transcripts target ON target.project_id=p.id
    WHERE target.id=_transcript_id FOR UPDATE OF p;
  SELECT * INTO t FROM public.transcripts WHERE id = _transcript_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transcript not found';
  END IF;
  IF t.status = 'added' THEN
    RAISE EXCEPTION 'This transcript has already been added to the manuscript';
  END IF;
  IF t.status <> 'approved' THEN
    RAISE EXCEPTION 'The Publish Plug team must approve this transcript first';
  END IF;

  IF public.transcript_has_open_correction(t.id) THEN
    RAISE EXCEPTION 'Resolve the open transcript correction before adding it to the manuscript';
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

  PERFORM set_config('app.transcript_adding', '', true);
  RETURN m;
END;
$$;

COMMIT;
