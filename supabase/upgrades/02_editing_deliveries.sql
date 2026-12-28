-- Publish Plug database upgrade 02: editing deliveries.
BEGIN;

CREATE TABLE public.edited_manuscripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  service_code text NOT NULL REFERENCES public.services(code)
    CHECK (service_code IN ('edit_developmental', 'edit_line', 'edit_copy', 'proofreading')),
  version integer NOT NULL CHECK (version > 0),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  storage_path text NOT NULL UNIQUE,
  delivery_note text NOT NULL DEFAULT '' CHECK (length(delivery_note) <= 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'changes', 'approved')),
  review_note text CHECK (length(review_note) <= 2000),
  delivered_at timestamptz NOT NULL DEFAULT now(),
  delivered_by uuid NOT NULL,
  reviewed_at timestamptz,
  UNIQUE (project_id, service_code, version)
);
ALTER TABLE public.edited_manuscripts ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.edited_manuscripts TO authenticated;
CREATE POLICY "Book members read edits" ON public.edited_manuscripts FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));

CREATE FUNCTION public.book_has_editing_service(book_id uuid, code text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (public.is_staff(auth.uid()) OR public.is_project_owner(book_id)) AND
    code IN ('edit_developmental', 'edit_line', 'edit_copy', 'proofreading') AND EXISTS (
      SELECT 1 FROM public.orders line
      WHERE line.project_id = book_id AND line.status <> 'quoted'
        AND (line.service_code = code OR (code = 'edit_copy' AND line.service_code IN ('pkg_print', 'pkg_ebook')))
    );
$$;
REVOKE ALL ON FUNCTION public.book_has_editing_service(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.book_has_editing_service(uuid, text) TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('edited-manuscripts', 'edited-manuscripts', false, 52428800, ARRAY[
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'
])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "Members download delivered edits" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'edited-manuscripts' AND (
    public.is_staff(auth.uid()) OR EXISTS (
      SELECT 1 FROM public.edited_manuscripts edit
      WHERE edit.storage_path = name AND public.is_project_owner(edit.project_id)
    )
  ));

CREATE POLICY "Team upload edits for an ordered service" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'edited-manuscripts' AND public.is_staff(auth.uid()) AND EXISTS (
    SELECT 1 FROM public.projects book
    WHERE book.id::text = split_part(name, '/', 1)
      AND book.stage IN ('content', 'design', 'review')
      AND public.book_has_editing_service(book.id, split_part(name, '/', 2))
  ));

CREATE POLICY "Team clean up unlinked editing uploads" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'edited-manuscripts' AND public.is_staff(auth.uid()) AND owner_id = auth.uid()::text AND NOT EXISTS (
    SELECT 1 FROM public.edited_manuscripts edit WHERE edit.storage_path = name
  ));

CREATE FUNCTION public.deliver_edited_manuscript(
  book_id uuid, code text, object_path text, original_name text, note text DEFAULT ''
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book_stage public.project_stage;
  previous public.edited_manuscripts%ROWTYPE;
  delivery_id uuid;
  revision integer;
  service_name text;
BEGIN
  IF NOT coalesce(public.is_staff(auth.uid()), false) THEN
    RAISE EXCEPTION 'Only the team can deliver an edited manuscript';
  END IF;
  SELECT stage INTO book_stage FROM public.projects WHERE id = book_id FOR UPDATE;
  IF NOT FOUND OR book_stage NOT IN ('content', 'design', 'review')
    OR NOT public.book_has_editing_service(book_id, code) THEN
    RAISE EXCEPTION 'This editing service is not available for delivery';
  END IF;

  -- A retry after a lost response returns the already-recorded delivery.
  SELECT id INTO delivery_id FROM public.edited_manuscripts
    WHERE storage_path = object_path AND project_id = book_id AND service_code = code;
  IF FOUND THEN RETURN delivery_id; END IF;

  SELECT * INTO previous FROM public.edited_manuscripts
    WHERE project_id = book_id AND service_code = code ORDER BY version DESC LIMIT 1;
  IF previous.status = 'approved' THEN
    RAISE EXCEPTION 'The author has already approved this service';
  END IF;
  IF split_part(object_path, '/', 1) <> book_id::text OR split_part(object_path, '/', 2) <> code
    OR original_name !~* '\.(docx|pdf)$' OR NOT EXISTS (
      SELECT 1 FROM storage.objects
      WHERE bucket_id = 'edited-manuscripts' AND name = object_path AND owner_id = auth.uid()::text
    ) THEN RAISE EXCEPTION 'Upload a Word or PDF document before sending it'; END IF;

  revision := coalesce(previous.version, 0) + 1;
  INSERT INTO public.edited_manuscripts
    (project_id, service_code, version, file_name, storage_path, delivery_note, delivered_by)
  VALUES (book_id, code, revision, original_name, object_path, btrim(coalesce(note, '')), auth.uid())
  RETURNING id INTO delivery_id;
  UPDATE public.orders SET status = 'delivered'
    WHERE project_id = book_id AND service_code = code AND status <> 'quoted';
  SELECT name INTO service_name FROM public.services WHERE services.code = deliver_edited_manuscript.code;
  INSERT INTO public.messages (project_id, sender_id, body)
    VALUES (book_id, auth.uid(), format('%s · Version %s is ready for your review in Editing.', service_name, revision));
  RETURN delivery_id;
END;
$$;

CREATE FUNCTION public.review_edited_manuscript(
  book_id uuid, delivery_id uuid, decision text, note text DEFAULT ''
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book_stage public.project_stage;
  delivery public.edited_manuscripts%ROWTYPE;
  service_name text;
BEGIN
  SELECT stage INTO book_stage FROM public.projects WHERE id = book_id AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR book_stage NOT IN ('content', 'design', 'review') THEN
    RAISE EXCEPTION 'Editing review is unavailable for this book';
  END IF;
  IF decision IS NULL OR decision NOT IN ('approved', 'changes')
    OR (decision = 'changes' AND nullif(btrim(note), '') IS NULL) THEN
    RAISE EXCEPTION 'Choose an approval or describe the changes you need';
  END IF;
  SELECT * INTO delivery FROM public.edited_manuscripts
    WHERE id = delivery_id AND project_id = book_id;
  IF NOT FOUND OR NOT public.book_has_editing_service(book_id, delivery.service_code)
    OR EXISTS (
      SELECT 1 FROM public.edited_manuscripts newer
      WHERE newer.project_id = book_id AND newer.service_code = delivery.service_code AND newer.version > delivery.version
    ) THEN RAISE EXCEPTION 'Review the current manuscript version'; END IF;
  IF delivery.status = decision AND delivery.review_note IS NOT DISTINCT FROM nullif(btrim(note), '') THEN
    RETURN;
  END IF;
  IF delivery.status <> 'pending' THEN RAISE EXCEPTION 'This version has already been reviewed'; END IF;

  UPDATE public.edited_manuscripts SET status = decision, review_note = nullif(btrim(note), ''), reviewed_at = now()
    WHERE id = delivery_id;
  UPDATE public.orders
    SET status = CASE WHEN decision = 'approved' THEN 'approved'::public.order_status ELSE 'in_progress'::public.order_status END
    WHERE project_id = book_id AND service_code = delivery.service_code AND status <> 'quoted';
  SELECT name INTO service_name FROM public.services WHERE code = delivery.service_code;
  INSERT INTO public.messages (project_id, sender_id, body)
    VALUES (book_id, auth.uid(), format('%s · Version %s %s.', service_name, delivery.version,
      CASE WHEN decision = 'approved' THEN 'approved by the author' ELSE 'returned with changes requested' END));
END;
$$;

REVOKE ALL ON FUNCTION public.deliver_edited_manuscript(uuid, text, text, text, text) FROM public, anon;
REVOKE ALL ON FUNCTION public.review_edited_manuscript(uuid, uuid, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.deliver_edited_manuscript(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_edited_manuscript(uuid, uuid, text, text) TO authenticated;

COMMIT;
