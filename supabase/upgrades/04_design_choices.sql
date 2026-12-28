-- Publish Plug database upgrade 04: design choices.
BEGIN;

ALTER TABLE public.project_files ADD COLUMN design_type text;
UPDATE public.project_files SET design_type = 'general' WHERE kind = 'design_sample';
ALTER TABLE public.project_files ADD CONSTRAINT project_files_design_type_check CHECK (
  (kind = 'design_sample' AND design_type IS NOT NULL AND design_type IN ('cover','interior','ebook','general'))
  OR (kind <> 'design_sample' AND design_type IS NULL)
);

CREATE TABLE public.design_choices (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  design_type text NOT NULL CHECK (design_type IN ('cover', 'interior', 'ebook', 'general')),
  sample_id uuid NOT NULL REFERENCES public.project_files(id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  confirmed_at timestamptz,
  PRIMARY KEY (project_id, design_type)
);
ALTER TABLE public.design_choices ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.design_choices TO authenticated;
CREATE POLICY "Authors read drafts and team reads confirmed choices" ON public.design_choices FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR (confirmed_at IS NOT NULL AND public.is_staff(auth.uid())));

-- Existing untyped samples remain visible as General. Keep the latest saved favourite
-- as an unconfirmed draft when a legacy book has more than one.
INSERT INTO public.design_choices (project_id, design_type, sample_id, note)
SELECT DISTINCT ON (project_id, design_type) project_id, design_type, id, left(coalesce(review_note, ''), 2000)
FROM public.project_files WHERE kind = 'design_sample' AND review_status = 'favourite'
ORDER BY project_id, design_type, reviewed_at DESC NULLS LAST, created_at DESC, id DESC;

CREATE FUNCTION public.guard_design_sample_metadata()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.kind = 'design_sample' THEN
    PERFORM 1 FROM public.projects WHERE id = NEW.project_id FOR UPDATE;
    NEW.design_type := coalesce(NEW.design_type, 'general');
  ELSIF TG_OP = 'UPDATE' AND
    (OLD.design_type IS DISTINCT FROM NEW.design_type
      OR ((OLD.kind = 'design_sample' OR NEW.kind = 'design_sample')
        AND (OLD.kind, OLD.project_id, OLD.storage_path, OLD.review_status, OLD.review_note)
          IS DISTINCT FROM (NEW.kind, NEW.project_id, NEW.storage_path, NEW.review_status, NEW.review_note))) THEN
    RAISE EXCEPTION 'Design sample identity is read-only. Use Design choices to update favourites';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER design_sample_metadata BEFORE INSERT OR UPDATE ON public.project_files
  FOR EACH ROW EXECUTE FUNCTION public.guard_design_sample_metadata();

CREATE FUNCTION public.design_sample_in_use(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.design_choices choice
    JOIN public.project_files file ON file.id = choice.sample_id
    WHERE file.storage_path = p_path AND (public.is_staff(auth.uid()) OR public.is_project_owner(file.project_id))
  );
$$;
REVOKE ALL ON FUNCTION public.design_sample_in_use(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.design_sample_in_use(text) TO authenticated;
CREATE POLICY "Keep chosen design samples in storage" ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'project-files' OR NOT public.design_sample_in_use(name));

CREATE FUNCTION public.set_design_favourite(p_project_id uuid, p_sample_id uuid, p_selected boolean, p_note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE sample_type text;
BEGIN
  PERFORM 1 FROM public.projects WHERE id = p_project_id AND owner_id = auth.uid()
    AND stage IN ('ordered','content','design','review') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Design selection is unavailable for this book'; END IF;
  IF EXISTS (SELECT 1 FROM public.design_choices WHERE project_id = p_project_id AND confirmed_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Design choices are confirmed. Ask the team to reopen them'; END IF;
  SELECT design_type INTO sample_type FROM public.project_files
    WHERE id = p_sample_id AND project_id = p_project_id AND kind = 'design_sample' FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This design sample is unavailable'; END IF;
  IF p_selected THEN
    INSERT INTO public.design_choices (project_id, design_type, sample_id, note)
      VALUES (p_project_id, sample_type, p_sample_id, btrim(coalesce(p_note, '')))
    ON CONFLICT (project_id, design_type) DO UPDATE SET sample_id = EXCLUDED.sample_id, note = EXCLUDED.note;
  ELSE
    DELETE FROM public.design_choices WHERE project_id = p_project_id AND sample_id = p_sample_id;
  END IF;
END;
$$;

CREATE FUNCTION public.confirm_design_choices(p_project_id uuid, p_sample_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE actual_ids uuid[];
DECLARE summary text;
BEGIN
  PERFORM 1 FROM public.projects WHERE id = p_project_id AND owner_id = auth.uid()
    AND stage IN ('ordered','content','design','review') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Design selection is unavailable for this book'; END IF;
  SELECT array_agg(sample_id ORDER BY sample_id) INTO actual_ids FROM public.design_choices WHERE project_id = p_project_id;
  IF actual_ids IS NULL OR actual_ids IS DISTINCT FROM ARRAY(SELECT unnest(p_sample_ids) ORDER BY 1) THEN
    RAISE EXCEPTION 'Your choices changed. Review the current favourites and confirm again';
  END IF;
  IF EXISTS (SELECT 1 FROM public.design_choices WHERE project_id = p_project_id AND confirmed_at IS NOT NULL) THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM public.project_files sample
    WHERE sample.project_id = p_project_id AND sample.kind = 'design_sample' AND NOT EXISTS (
      SELECT 1 FROM public.design_choices choice
      WHERE choice.project_id = p_project_id AND choice.design_type = sample.design_type
    )
  ) THEN RAISE EXCEPTION 'Pick a favourite for each design type before confirming'; END IF;

  UPDATE public.design_choices SET confirmed_at = now() WHERE project_id = p_project_id;
  SELECT string_agg(format('%s · %s',
    CASE choice.design_type WHEN 'interior' THEN 'Interior layout' WHEN 'ebook' THEN 'Ebook'
      WHEN 'general' THEN 'General' ELSE 'Cover' END, left(file.name, 150)), E'\n' ORDER BY choice.design_type)
    INTO summary FROM public.design_choices choice JOIN public.project_files file ON file.id = choice.sample_id
    WHERE choice.project_id = p_project_id;
  INSERT INTO public.messages (project_id, sender_id, body)
    VALUES (p_project_id, auth.uid(), 'Design choices confirmed. The team can prepare the final designs.' || E'\n' || summary);
END;
$$;

CREATE FUNCTION public.reopen_design_choices(p_project_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT coalesce(public.is_staff(auth.uid()), false) THEN RAISE EXCEPTION 'Only the team can reopen design choices'; END IF;
  PERFORM 1 FROM public.projects WHERE id = p_project_id AND stage IN ('ordered','content','design','review') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Design selection is unavailable for this book'; END IF;
  UPDATE public.design_choices SET confirmed_at = NULL WHERE project_id = p_project_id AND confirmed_at IS NOT NULL;
  IF FOUND THEN INSERT INTO public.messages (project_id, sender_id, body)
    VALUES (p_project_id, auth.uid(), 'The team reopened design choices. Confirm your favourites when you are ready.'); END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_design_favourite(uuid, uuid, boolean, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.confirm_design_choices(uuid, uuid[]) FROM public, anon;
REVOKE ALL ON FUNCTION public.reopen_design_choices(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_design_favourite(uuid, uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_design_choices(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_design_choices(uuid) TO authenticated;

COMMIT;
