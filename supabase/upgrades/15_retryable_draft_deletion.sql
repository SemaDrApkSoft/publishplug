BEGIN;

ALTER TABLE public.projects ADD COLUMN deletion_started_at timestamptz;
REVOKE DELETE ON public.projects FROM authenticated;

CREATE FUNCTION public.guard_book_deletion_state()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.deletion_started_at IS NOT NULL THEN
    RAISE EXCEPTION 'This book is being deleted. Finish deletion from the book page';
  END IF;
  IF NEW.deletion_started_at IS NOT NULL AND current_user = 'authenticated' THEN
    RAISE EXCEPTION 'Start deletion from the book page';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER book_deletion_state_guard BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_book_deletion_state();

-- Scope private objects by the same folder layouts used by the upload flows.
CREATE FUNCTION public.draft_file_book(p_bucket text, p_path text)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN folder ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    THEN folder::uuid END
  FROM (SELECT CASE
    WHEN p_bucket IN ('project-files','edited-manuscripts') AND p_path LIKE '%/%'
      THEN split_part(p_path,'/',1)
    WHEN p_bucket IN ('interview-consent','manual-payment-receipts') AND p_path LIKE '%/%/%'
      THEN split_part(p_path,'/',2)
    END AS folder) part;
$$;

CREATE FUNCTION public.draft_file_cleanup_allowed(p_bucket text, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects
    WHERE id = public.draft_file_book(p_bucket,p_path)
      AND owner_id = auth.uid() AND deletion_started_at IS NOT NULL
      AND (p_bucket IN ('project-files','edited-manuscripts')
        OR split_part(p_path,'/',1) = owner_id::text)
  );
$$;

-- Hold the project lock through storage registration so a deletion cannot miss an in-flight upload.
CREATE FUNCTION public.draft_file_upload_allowed(p_bucket text, p_path text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE started timestamptz;
BEGIN
  IF p_bucket NOT IN ('project-files','edited-manuscripts','interview-consent','manual-payment-receipts') THEN
    RETURN true;
  END IF;
  SELECT deletion_started_at INTO started FROM public.projects
    WHERE id = public.draft_file_book(p_bucket,p_path) FOR SHARE;
  RETURN FOUND AND started IS NULL;
END;
$$;
CREATE POLICY "Stop uploads during draft deletion" ON storage.objects AS RESTRICTIVE
  FOR INSERT TO authenticated WITH CHECK (public.draft_file_upload_allowed(bucket_id,name));
CREATE POLICY "Read files for a draft being deleted" ON storage.objects
  FOR SELECT TO authenticated USING (public.draft_file_cleanup_allowed(bucket_id,name));
CREATE POLICY "Remove files for a draft being deleted" ON storage.objects
  FOR DELETE TO authenticated USING (public.draft_file_cleanup_allowed(bucket_id,name));
ALTER POLICY "Respect the publishing lock on project object removal" ON storage.objects
  USING (bucket_id <> 'project-files' OR public.draft_file_cleanup_allowed(bucket_id,name)
    OR public.publishing_storage_write_allowed(name,false,owner_id));
ALTER POLICY "Keep chosen design samples in storage" ON storage.objects
  USING (bucket_id <> 'project-files' OR public.draft_file_cleanup_allowed(bucket_id,name)
    OR NOT public.design_sample_in_use(name));

CREATE FUNCTION public.guard_draft_file_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE started timestamptz;
BEGIN
  SELECT deletion_started_at INTO started FROM public.projects WHERE id = NEW.project_id FOR SHARE;
  IF started IS NOT NULL THEN RAISE EXCEPTION 'This book is being deleted'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER block_registration_during_deletion BEFORE INSERT ON public.project_files
  FOR EACH ROW EXECUTE FUNCTION public.guard_draft_file_registration();

CREATE OR REPLACE FUNCTION public.lock_interview_consent_edit(p_book uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM id FROM public.projects WHERE id = p_book AND owner_id = auth.uid()
    AND source_type = 'interview' AND stage IN ('draft','quoted') AND deletion_started_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the author can change interviewees before checkout or deletion'; END IF;
  IF public.interview_payment_pending(p_book) THEN
    RAISE EXCEPTION 'Interview consent is locked while the first payment is pending';
  END IF;
END;
$$;

CREATE FUNCTION public.guard_checkout_during_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE started timestamptz;
BEGIN
  SELECT deletion_started_at INTO started FROM public.projects WHERE id = NEW.book_id FOR SHARE;
  IF started IS NOT NULL THEN RAISE EXCEPTION 'This book is being deleted and cannot accept payment'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER block_card_checkout_during_deletion BEFORE INSERT ON public.paystack_checkouts
  FOR EACH ROW EXECUTE FUNCTION public.guard_checkout_during_deletion();
CREATE TRIGGER block_manual_checkout_during_deletion BEFORE INSERT ON public.manual_payment_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_checkout_during_deletion();

CREATE FUNCTION public.draft_deletion_files(p_book uuid, p_owner uuid)
RETURNS TABLE(bucket_id text, object_path text)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT o.bucket_id, o.name
  FROM storage.objects o
  WHERE (o.bucket_id IN ('project-files','edited-manuscripts') AND o.name LIKE p_book::text || '/%')
    OR (o.bucket_id IN ('interview-consent','manual-payment-receipts')
      AND o.name LIKE p_owner::text || '/' || p_book::text || '/%');
$$;

CREATE FUNCTION public.begin_draft_deletion(p_book uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE book public.projects%ROWTYPE;
BEGIN
  SELECT * INTO book FROM public.projects WHERE id = p_book AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;
  IF book.stage NOT IN ('draft','quoted') THEN RAISE EXCEPTION 'Only a draft or quote can be deleted'; END IF;
  IF public.interview_payment_pending(book.id) OR EXISTS (
    SELECT 1 FROM public.payments WHERE project_id = book.id AND status = 'succeeded'
  ) THEN RAISE EXCEPTION 'Resolve the book payment before deleting this book'; END IF;
  IF book.deletion_started_at IS NULL THEN
    UPDATE public.projects SET deletion_started_at = now() WHERE id = book.id;
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(to_jsonb(file) ORDER BY file.bucket_id,file.object_path),'[]'::jsonb)
    FROM public.draft_deletion_files(book.id,book.owner_id) file
  );
END;
$$;

CREATE FUNCTION public.finish_draft_deletion(p_book uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE book public.projects%ROWTYPE;
BEGIN
  SELECT * INTO book FROM public.projects WHERE id = p_book AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF book.deletion_started_at IS NULL OR book.stage NOT IN ('draft','quoted') THEN
    RAISE EXCEPTION 'Start deletion from the book page';
  END IF;
  IF EXISTS (SELECT 1 FROM public.draft_deletion_files(book.id,book.owner_id)) THEN
    RAISE EXCEPTION 'Some private files still need to be removed. Retry deletion';
  END IF;
  DELETE FROM public.projects WHERE id = book.id;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_book_deletion_state(), public.draft_file_book(text,text),
  public.draft_file_cleanup_allowed(text,text), public.draft_file_upload_allowed(text,text),
  public.guard_draft_file_registration(), public.guard_checkout_during_deletion(),
  public.draft_deletion_files(uuid,uuid), public.begin_draft_deletion(uuid), public.finish_draft_deletion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draft_file_cleanup_allowed(text,text), public.draft_file_upload_allowed(text,text),
  public.begin_draft_deletion(uuid), public.finish_draft_deletion(uuid) TO authenticated;

COMMIT;
