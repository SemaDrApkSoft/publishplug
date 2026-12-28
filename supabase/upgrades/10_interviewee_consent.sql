BEGIN;

CREATE TABLE public.interviewee_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 160 AND full_name = btrim(full_name)),
  form_path text UNIQUE,
  form_name text,
  signed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((form_path IS NULL AND form_name IS NULL AND signed_at IS NULL)
    OR (form_path IS NOT NULL AND form_name IS NOT NULL AND signed_at IS NOT NULL))
);
CREATE UNIQUE INDEX interviewee_name_per_book ON public.interviewee_consents
  (project_id, lower(regexp_replace(full_name, '[[:space:]]+', ' ', 'g')));
ALTER TABLE public.interviewee_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interviewee_consents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.interviewee_consents TO authenticated;
CREATE POLICY "Book author and team read interviewee roster" ON public.interviewee_consents
  FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('interview-consent', 'interview-consent', false, 209715200,
  ARRAY['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg']);

CREATE FUNCTION public.can_manage_interview_consent(p_path text, p_delete boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE folder text[] := storage.foldername(p_path); book_id uuid;
BEGIN
  IF auth.uid() IS NULL OR cardinality(folder) <> 2 OR folder[1] <> auth.uid()::text
    OR folder[2] !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN false; END IF;

  IF p_delete THEN
    -- Serialize storage deletion against attaching the staged upload to a roster entry.
    PERFORM id FROM public.projects WHERE id = folder[2]::uuid AND owner_id = auth.uid() FOR UPDATE;
    RETURN NOT EXISTS (SELECT 1 FROM public.interviewee_consents WHERE form_path = p_path);
  END IF;

  SELECT id INTO book_id FROM public.projects WHERE id = folder[2]::uuid AND owner_id = auth.uid()
    AND source_type = 'interview' AND stage IN ('draft', 'quoted');
  RETURN book_id IS NOT NULL;
END;
$$;

CREATE POLICY "Authors stage uploads to their interview book" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'interview-consent' AND public.can_manage_interview_consent(name, false));
CREATE POLICY "Payer and book team read private signed releases" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'interview-consent' AND (
    owner_id = auth.uid()::text OR EXISTS (
      SELECT 1 FROM public.interviewee_consents roster
      WHERE roster.form_path = name AND (public.is_project_owner(roster.project_id) OR public.is_staff(auth.uid()))
    )
  ));
CREATE POLICY "Authors delete their unattached uploads" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'interview-consent' AND owner_id = auth.uid()::text AND public.can_manage_interview_consent(name, true));

CREATE FUNCTION public.interview_payment_pending(p_book uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.paystack_checkouts
      WHERE book_id = p_book AND kind = 'original' AND payment_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.manual_payment_requests
      WHERE book_id = p_book AND kind = 'original' AND decision = 'pending');
$$;

CREATE FUNCTION public.lock_interview_consent_edit(p_book uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM id FROM public.projects WHERE id = p_book AND owner_id = auth.uid()
    AND source_type = 'interview' AND stage IN ('draft', 'quoted') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the author can change interviewees before checkout'; END IF;
  IF public.interview_payment_pending(p_book) THEN
    RAISE EXCEPTION 'Interview consent is locked while the first payment is pending';
  END IF;
END;
$$;

CREATE FUNCTION public.add_interviewee(p_book uuid, p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id uuid;
BEGIN
  PERFORM public.lock_interview_consent_edit(p_book);
  p_name := btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Enter the interviewee’s name';
  END IF;
  INSERT INTO public.interviewee_consents (project_id, full_name) VALUES (p_book, p_name)
    RETURNING id INTO new_id;
  RETURN new_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'That name is already on the roster. Add an initial to distinguish two people with the same name';
END;
$$;

CREATE FUNCTION public.save_interviewee_form(p_book uuid, p_person uuid, p_path text, p_name text, p_signed boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE person public.interviewee_consents%ROWTYPE;
BEGIN
  PERFORM public.lock_interview_consent_edit(p_book);
  SELECT * INTO person FROM public.interviewee_consents WHERE project_id = p_book AND id = p_person FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Interviewee not found'; END IF;
  IF p_signed IS DISTINCT FROM true THEN RAISE EXCEPTION 'Confirm this person signed the form'; END IF;
  IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 255
    OR p_name !~* '\.(pdf|docx|jpe?g|png)$'
    OR split_part(p_path, '/', 1) IS DISTINCT FROM auth.uid()::text
    OR split_part(p_path, '/', 2) IS DISTINCT FROM p_book::text
    OR NOT EXISTS (
      SELECT 1 FROM storage.objects WHERE bucket_id = 'interview-consent'
        AND name = p_path AND owner_id = auth.uid()::text
        AND coalesce((metadata->>'size')::bigint, 0) > 0
    ) THEN RAISE EXCEPTION 'Upload a PDF, Word document, JPG or PNG for this interviewee'; END IF;
  IF person.form_path = p_path THEN RETURN NULL; END IF;
  UPDATE public.interviewee_consents SET form_path = p_path, form_name = p_name, signed_at = now()
    WHERE project_id = p_book AND id = p_person;
  RETURN person.form_path;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Upload a separate signed form for each interviewee';
END;
$$;

CREATE FUNCTION public.remove_interviewee(p_book uuid, p_person uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE old_path text;
BEGIN
  PERFORM public.lock_interview_consent_edit(p_book);
  DELETE FROM public.interviewee_consents WHERE project_id = p_book AND id = p_person RETURNING form_path INTO old_path;
  RETURN old_path;
END;
$$;

CREATE FUNCTION public.assert_interview_consent(p_book uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.interviewee_consents WHERE project_id = p_book) THEN
    RAISE EXCEPTION 'Add the names of everyone interviewed before checkout';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.interviewee_consents roster
    WHERE roster.project_id = p_book AND (
      roster.signed_at IS NULL OR NOT EXISTS (
        SELECT 1 FROM storage.objects WHERE bucket_id = 'interview-consent' AND name = roster.form_path
      )
    )
  ) THEN RAISE EXCEPTION 'Upload one signed consent form per named interviewee before checkout'; END IF;
END;
$$;

CREATE FUNCTION public.guard_interview_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.source_type = 'interview' AND public.interview_payment_pending(OLD.id) THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Resolve the pending first payment before deleting this book'; END IF;
    IF NEW.source_type IS DISTINCT FROM OLD.source_type OR NEW.stage = 'draft' THEN
      RAISE EXCEPTION 'Resolve the pending first payment before changing this interview book';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.source_type = 'interview' AND NEW.stage = 'ordered' AND OLD.stage <> 'ordered' THEN
    PERFORM public.assert_interview_consent(OLD.id);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER interview_order_gate BEFORE UPDATE OF stage, source_type OR DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.guard_interview_order();

REVOKE ALL ON FUNCTION public.can_manage_interview_consent(text, boolean), public.interview_payment_pending(uuid),
  public.lock_interview_consent_edit(uuid), public.add_interviewee(uuid, text),
  public.save_interviewee_form(uuid, uuid, text, text, boolean), public.remove_interviewee(uuid, uuid),
  public.assert_interview_consent(uuid), public.guard_interview_order() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_interview_consent(text, boolean), public.add_interviewee(uuid, text),
  public.save_interviewee_form(uuid, uuid, text, text, boolean), public.remove_interviewee(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_project_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  new.updated_at := now();
  if new.owner_id is distinct from old.owner_id and not public.is_staff(auth.uid()) then
    raise exception 'Cannot change the owner of a project';
  end if;
  if new.stage = 'ordered' and old.stage <> 'ordered'
      and coalesce(current_setting('app.paying', true), '') <> 'on' then
    raise exception 'Place the order through checkout';
  end if;
  if new.stage in ('quoted', 'ordered') and new.stage is distinct from old.stage
      and new.source_type in ('audio', 'interview') and coalesce(new.audio_hours, 0) <= 0 then
    raise exception 'Enter the recording length before ordering';
  end if;
  if new.stage is distinct from old.stage and not public.is_staff(auth.uid()) then
    if old.stage = 'ordered' and new.stage = 'content' then
      if old.source_type = 'idea' and not exists (
        select 1 from public.book_briefs
        where project_id = old.id and submitted_at is not null
          and nullif(btrim(answers->>'pitch'), '') is not null
          and nullif(btrim(answers->>'audience'), '') is not null
          and nullif(btrim(answers->>'message'), '') is not null
      ) then
        raise exception 'Send your completed book brief before starting';
      elsif old.source_type in ('audio', 'interview') and not exists (
        select 1 from public.project_files where project_id = old.id and kind = 'audio'
      ) then
        raise exception 'Upload your recordings before starting';
      elsif old.source_type in ('monograph', 'manuscript') and not exists (
        select 1 from public.project_files where project_id = old.id and kind = 'manuscript'
      ) and (old.source_type = 'monograph' or not exists (
        select 1 from public.manuscripts where project_id = old.id and word_count > 0
      )) then
        raise exception 'Provide your manuscript before starting';
      end if;
      return new;
    end if;

    if old.stage = 'review' and new.stage = 'publishing' then
      if not coalesce((
        select bool_and(files.review_status is not distinct from 'approved')
        from (
          select review_status, dense_rank() over (partition by kind order by version desc) as revision
          from public.project_files
          where project_id = old.id and kind in ('transcript','cover','interior','epub','audio_final')
        ) as files
        where revision = 1
      ), false) then
        raise exception 'The latest version of each delivery must be approved';
      end if;
      return new;
    end if;
    if not (old.stage in ('draft','quoted') and new.stage in ('draft','quoted','ordered')) then
      raise exception 'Only Publish Plug staff can move a book to this stage';
    end if;
    if new.stage = 'ordered' then
      if coalesce(current_setting('app.paying', true), '') <> 'on' then
        raise exception 'Please pay for your order to place it';
      end if;
      if not exists (select 1 from public.orders where project_id = new.id) then
        raise exception 'Add at least one service before placing the order';
      end if;
      if exists (select 1 from public.orders where project_id = new.id and price is null) then
        raise exception 'Some services are waiting for a custom quote from our team';
      end if;
      if new.source_type = 'monograph' and not new.rights_confirmed then
        raise exception 'Please confirm you hold the rights to this monograph';
      end if;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_paystack_checkout(p_book uuid, p_kind text, p_total_minor bigint, p_selections jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  book public.projects%ROWTYPE;
  intent public.paystack_checkouts%ROWTYPE;
  quote jsonb;
  total numeric;
  valid_prices boolean;
BEGIN
  IF NOT public.paystack_preview_enabled() THEN RAISE EXCEPTION 'Paystack test checkout is unavailable for this account'; END IF;
  SELECT * INTO book FROM public.projects WHERE id = p_book AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;

  IF p_kind = 'original' THEN
    IF book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (book.source_type = 'monograph' AND NOT book.rights_confirmed)
      OR (book.source_type IN ('audio','interview') AND coalesce(book.audio_hours, 0) <= 0) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    IF book.source_type = 'interview' THEN PERFORM public.assert_interview_consent(book.id); END IF;
    quote := public.paystack_original_quote(book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
    p_selections := NULL;
  ELSIF p_kind = 'additional' THEN
    SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code), sum(line.price) INTO quote, total
      FROM public.quote_additional_services(book.id, p_selections) line;
  ELSE
    RAISE EXCEPTION 'Unknown checkout type';
  END IF;
  IF total IS NULL OR total <= 0 OR total * 100 IS DISTINCT FROM p_total_minor::numeric THEN
    RAISE EXCEPTION 'The total changed. Review the current quote before continuing';
  END IF;

  SELECT * INTO intent FROM public.paystack_checkouts WHERE book_id = book.id AND kind = p_kind AND payment_id IS NULL;
  IF FOUND THEN
    IF intent.requires_review OR intent.snapshot IS DISTINCT FROM quote THEN
      RAISE EXCEPTION 'This book already has a pending payment. Check its status before starting another';
    END IF;
  ELSE
    INSERT INTO public.paystack_checkouts (book_id, owner_id, kind, snapshot, selections, amount_minor)
      VALUES (book.id, auth.uid(), p_kind, quote, p_selections, p_total_minor)
      RETURNING * INTO intent;
  END IF;
  RETURN jsonb_build_object('id', intent.id, 'book_id', intent.book_id, 'amount_minor', intent.amount_minor,
    'authorization_url', intent.authorization_url);
END;
$$;

CREATE OR REPLACE FUNCTION public.manual_payment_quote(p_book public.projects, p_kind text, p_selections jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE quote jsonb; total numeric; valid_prices boolean;
BEGIN
  IF p_kind='original' THEN
    IF p_book.stage <> 'quoted' THEN RAISE EXCEPTION 'This book is not waiting for payment'; END IF;
    IF (p_book.source_type='monograph' AND NOT p_book.rights_confirmed)
      OR (p_book.source_type IN ('audio','interview') AND coalesce(p_book.audio_hours,0)<=0) THEN RAISE EXCEPTION 'Complete the book requirements before ordering'; END IF;
    IF p_book.source_type = 'interview' THEN PERFORM public.assert_interview_consent(p_book.id); END IF;
    quote := public.paystack_original_quote(p_book.id);
    SELECT sum(line.price), bool_and(line.price IS NOT NULL) INTO total, valid_prices
    FROM jsonb_to_recordset(quote) AS line(price numeric);
    IF valid_prices IS DISTINCT FROM true THEN RAISE EXCEPTION 'The team must finish pricing this quote'; END IF;
  ELSIF p_kind='additional' THEN
    SELECT jsonb_agg(to_jsonb(line) ORDER BY line.code), sum(line.price) INTO quote,total
      FROM public.quote_additional_services(p_book.id,p_selections) line;
  ELSE
    RAISE EXCEPTION 'Unknown payment type';
  END IF;
  IF total IS NULL OR total<=0 THEN RAISE EXCEPTION 'A valid payment total is unavailable'; END IF;
  RETURN jsonb_build_object('quote',quote,'amount_minor',total*100);
END;
$$;

COMMIT;
