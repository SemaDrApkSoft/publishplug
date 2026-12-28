BEGIN;

-- Author file metadata, underlying objects and print specs share the publishing lock.
CREATE FUNCTION public.publishing_file_write_allowed(
  p_book uuid, p_path text, p_upload boolean, p_owner text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book public.projects%ROWTYPE;
  folders text[] := storage.foldername(p_path);
BEGIN
  IF public.is_staff(auth.uid()) THEN RETURN true; END IF;
  SELECT * INTO book FROM public.projects
    WHERE id = p_book AND owner_id = auth.uid() FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT p_upload THEN
    -- An author may remove only their own objects, including unfinished uploads.
    IF p_owner IS DISTINCT FROM auth.uid()::text THEN RETURN false; END IF;
    RETURN book.stage NOT IN ('publishing', 'launched') OR NOT EXISTS (
      SELECT 1 FROM public.project_files WHERE project_id = p_book AND storage_path = p_path
    );
  END IF;
  IF book.stage NOT IN ('publishing', 'launched') THEN RETURN true; END IF;
  -- A pending store request can still receive its specifically requested replacement.
  RETURN folders[2] = 'store-fix' AND cardinality(folders) = 3
    AND p_path ~* '\.(pdf|docx|epub|jpe?g|png|webp|zip)$'
    AND EXISTS (
      SELECT 1 FROM public.store_submissions s WHERE s.project_id = p_book
        AND s.id::text = folders[3] AND s.status = 'changes_requested'
    );
END;
$$;

CREATE FUNCTION public.publishing_storage_write_allowed(p_path text, p_upload boolean, p_owner text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN split_part(p_path, '/', 1) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN public.publishing_file_write_allowed(split_part(p_path, '/', 1)::uuid, p_path, p_upload, p_owner)
    ELSE public.is_staff(auth.uid()) END;
$$;

CREATE POLICY "Respect the publishing lock on project uploads" ON storage.objects AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id <> 'project-files' OR public.publishing_storage_write_allowed(name, true, owner_id));
CREATE POLICY "Respect the publishing lock on project object removal" ON storage.objects AS RESTRICTIVE
  FOR DELETE TO authenticated USING (
    bucket_id <> 'project-files' OR public.publishing_storage_write_allowed(name, false, owner_id));
CREATE POLICY "Respect the publishing lock on file registration" ON public.project_files AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (
    public.publishing_file_write_allowed(project_id, storage_path, true, NULL));
CREATE POLICY "Respect the publishing lock on file removal" ON public.project_files AS RESTRICTIVE
  FOR DELETE TO authenticated USING (
    public.publishing_file_write_allowed(project_id, storage_path, false, uploaded_by::text));

CREATE FUNCTION public.guard_print_specs_publishing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE book_stage public.project_stage;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'Print specs cannot be moved to another book';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_staff(auth.uid()) THEN
    SELECT stage INTO book_stage FROM public.projects WHERE id = NEW.project_id FOR SHARE;
    IF book_stage IN ('publishing', 'launched') THEN
      RAISE EXCEPTION 'Print specs are locked during publishing and launch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER print_specs_publishing_guard BEFORE INSERT OR UPDATE ON public.print_specs
  FOR EACH ROW EXECUTE FUNCTION public.guard_print_specs_publishing();

-- Use paid order lines, with the package slot reserved for its own format.
CREATE FUNCTION public.book_isbn_allowance(p_book uuid)
RETURNS TABLE(package_format text, additional_slots integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN bool_or(o.service_code = 'pkg_print') THEN p.binding
    WHEN bool_or(o.service_code = 'pkg_ebook') THEN 'ebook'
    END,
    least(4, floor(coalesce(sum(o.quantity) FILTER (WHERE o.service_code = 'isbn_setup'), 0)))::integer
  FROM public.projects p
  LEFT JOIN public.orders o ON o.project_id = p.id AND o.status <> 'quoted'
  WHERE p.id = p_book AND (p.owner_id = auth.uid() OR public.is_staff(auth.uid()))
  GROUP BY p.id;
$$;

CREATE FUNCTION public.guard_purchased_isbn()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE allowance record; extras_used integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.project_id, NEW.format) IS DISTINCT FROM (OLD.project_id, OLD.format) THEN
      RAISE EXCEPTION 'An ISBN request cannot be moved to a different book or format';
    END IF;
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  -- Updating the parent serializes requests for different formats, including concurrent inserts.
  UPDATE public.projects SET updated_at = now() WHERE id = NEW.project_id
    AND (owner_id = auth.uid() OR public.is_staff(auth.uid()))
    AND stage IN ('publishing', 'launched');
  IF NOT FOUND THEN RAISE EXCEPTION 'ISBN requests are available during publishing and launch'; END IF;
  SELECT * INTO allowance FROM public.book_isbn_allowance(NEW.project_id);
  IF NEW.format = allowance.package_format THEN RETURN NEW; END IF;
  SELECT count(*) INTO extras_used FROM public.isbn_requests
    WHERE project_id = NEW.project_id AND format IS DISTINCT FROM allowance.package_format;
  IF extras_used >= allowance.additional_slots THEN
    RAISE EXCEPTION 'This order has no available ISBN allowance for that format';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER purchased_isbn_guard BEFORE INSERT OR UPDATE ON public.isbn_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_purchased_isbn();

CREATE TABLE public.book_stage_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  from_stage public.project_stage NOT NULL,
  to_stage public.project_stage NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_stage_overrides_project_idx ON public.book_stage_overrides(project_id, created_at DESC);
ALTER TABLE public.book_stage_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.book_stage_overrides FROM anon, authenticated;
GRANT SELECT ON public.book_stage_overrides TO authenticated;
CREATE POLICY "Team reads stage overrides" ON public.book_stage_overrides FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));

-- This trigger runs as the caller. Team members change production stages through the
-- audited function below; the existing owner actions and checkout retain their guards.
CREATE FUNCTION public.guard_staff_stage_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage
    AND NOT (OLD.stage IN ('draft','quoted') AND NEW.stage IN ('draft','quoted'))
    AND current_user = 'authenticated' AND public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'Use Team controls to change the stage';
  END IF;
  IF OLD.stage NOT IN ('draft','quoted') AND NEW.binding IS DISTINCT FROM OLD.binding
    AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'The ordered binding is fixed. Update production specs in Print prep';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER staff_stage_update_guard BEFORE UPDATE OF stage, binding ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_staff_stage_update();

CREATE FUNCTION public.move_book_stage(
  p_book uuid, p_expected public.project_stage, p_target public.project_stage, p_reason text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book public.projects%ROWTYPE;
  reason text := nullif(btrim(p_reason, E' \t\n\r'), '');
  missing text;
BEGIN
  IF NOT public.is_staff(auth.uid()) THEN RAISE EXCEPTION 'Only the Publish Plug team can move production stages'; END IF;
  SELECT * INTO book FROM public.projects WHERE id = p_book FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;
  IF book.stage IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'The stage changed. Refresh and try again'; END IF;
  IF book.stage < 'ordered' OR p_target IS NULL OR p_target < 'content' OR p_target = book.stage THEN
    RAISE EXCEPTION 'Choose a different production stage for an ordered book';
  END IF;

  IF (book.stage, p_target) = ('content'::public.project_stage, 'design'::public.project_stage) THEN
    missing := NULL;
  ELSIF (book.stage, p_target) = ('design'::public.project_stage, 'review'::public.project_stage) THEN
    IF NOT EXISTS (SELECT 1 FROM public.project_files WHERE project_id = book.id
      AND kind IN ('transcript','cover','interior','epub','audio_final')) THEN
      missing := 'Send at least one finished delivery for the author to review';
    END IF;
  ELSIF (book.stage, p_target) = ('publishing'::public.project_stage, 'launched'::public.project_stage) THEN
    IF NOT EXISTS (SELECT 1 FROM public.store_submissions WHERE project_id = book.id AND status = 'live') THEN
      missing := 'Mark a store listing live before launching';
    END IF;
  ELSE
    missing := 'This change bypasses the usual author or team handoff';
  END IF;

  IF missing IS NOT NULL AND reason IS NULL THEN
    RAISE EXCEPTION '% or enter a reason for the override', missing;
  END IF;
  IF char_length(reason) > 1000 THEN RAISE EXCEPTION 'Use at most 1,000 characters for the override reason'; END IF;

  UPDATE public.projects SET stage = p_target WHERE id = book.id;
  IF reason IS NOT NULL THEN
    INSERT INTO public.book_stage_overrides (project_id, actor_id, from_stage, to_stage, reason)
      VALUES (book.id, auth.uid(), book.stage, p_target, reason);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.publishing_file_write_allowed(uuid,text,boolean,text),
  public.publishing_storage_write_allowed(text,boolean,text), public.guard_print_specs_publishing(),
  public.book_isbn_allowance(uuid), public.guard_purchased_isbn(), public.guard_staff_stage_update(),
  public.move_book_stage(uuid,public.project_stage,public.project_stage,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publishing_file_write_allowed(uuid,text,boolean,text),
  public.publishing_storage_write_allowed(text,boolean,text), public.book_isbn_allowance(uuid),
  public.move_book_stage(uuid,public.project_stage,public.project_stage,text) TO authenticated;

COMMIT;
