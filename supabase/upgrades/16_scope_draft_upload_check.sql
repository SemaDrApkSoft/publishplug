BEGIN;

CREATE OR REPLACE FUNCTION public.draft_file_upload_allowed(p_bucket text, p_path text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE started timestamptz;
BEGIN
  IF p_bucket NOT IN ('project-files','edited-manuscripts','interview-consent','manual-payment-receipts') THEN
    RETURN true;
  END IF;
  SELECT deletion_started_at INTO started FROM public.projects
    WHERE id = public.draft_file_book(p_bucket,p_path)
      AND (owner_id = auth.uid() OR public.is_staff(auth.uid())) FOR SHARE;
  RETURN FOUND AND started IS NULL;
END;
$$;

COMMIT;
