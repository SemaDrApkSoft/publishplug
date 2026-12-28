-- Publish Plug database upgrade 01: journey upgrade.
-- Apply after the existing migrations. The isolated preview uses these same rules.
BEGIN;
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
      if new.source_type = 'interview' and not exists (
        select 1 from public.project_files where project_id = new.id and kind = 'consent') then
        raise exception 'Please upload a consent form for each interviewee';
      end if;
    end if;
  end if;
  return new;
end;
$function$;


-- New author manuscripts are editable through Content. Staff can continue production edits.
CREATE OR REPLACE FUNCTION public.guard_manuscript_stage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_stage public.project_stage;
BEGIN
  SELECT stage INTO current_stage FROM public.projects WHERE id = NEW.project_id FOR SHARE;
  IF auth.uid() IS NOT NULL AND NOT public.is_staff(auth.uid())
    AND current_stage IN ('design', 'review', 'publishing', 'launched') THEN
    RAISE EXCEPTION 'The manuscript is locked for production';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_manuscript_stage
BEFORE INSERT OR UPDATE ON public.manuscripts
FOR EACH ROW EXECUTE FUNCTION public.guard_manuscript_stage();

-- Retain the text that went into layout, including after a project is reopened.
CREATE TABLE public.manuscript_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  content jsonb NOT NULL,
  word_count integer NOT NULL,
  manuscript_updated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, manuscript_updated_at)
);
ALTER TABLE public.manuscript_snapshots ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.manuscript_snapshots TO authenticated;
CREATE POLICY "Book members read manuscript snapshots" ON public.manuscript_snapshots
  FOR SELECT TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));

CREATE OR REPLACE FUNCTION public.capture_design_manuscript()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.stage <> 'design' AND NEW.stage = 'design' THEN
    INSERT INTO public.manuscript_snapshots (project_id, content, word_count, manuscript_updated_at)
    SELECT project_id, content, word_count, updated_at FROM public.manuscripts WHERE project_id = NEW.id
    ON CONFLICT (project_id, manuscript_updated_at) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER capture_design_manuscript
AFTER UPDATE OF stage ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.capture_design_manuscript();

-- Stage emails are a separate product decision. The in-app thread records each handoff.
CREATE OR REPLACE FUNCTION public.record_book_stage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE stage_label text;
BEGIN
  IF OLD.stage IS DISTINCT FROM NEW.stage AND auth.uid() IS NOT NULL THEN
    stage_label := CASE NEW.stage WHEN 'review' THEN 'In review' ELSE initcap(NEW.stage::text) END;
    INSERT INTO public.messages (project_id, sender_id, body)
      VALUES (NEW.id, auth.uid(), 'Book moved to ' || stage_label || '.');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_book_stage
AFTER UPDATE OF stage ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.record_book_stage();

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('project-files', 'project-files', false, 209715200)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

create or replace function public.price_order_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare svc public.services%rowtype;
begin
  if public.is_staff(auth.uid()) and coalesce(current_setting('app.saving_quote', true), '') <> 'on' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    new.service_code := old.service_code;
    new.quantity := old.quantity;
    new.tier := old.tier;
    new.unit_price := old.unit_price;
    new.price := old.price;
    new.in_package := old.in_package;
    return new;
  end if;
  select * into svc from public.services where code = new.service_code;
  if not found or not svc.active then
    raise exception 'Unknown service %', new.service_code;
  end if;
  if svc.pricing_type = 'quote' or svc.base_price is null then
    new.tier := null;
    new.unit_price := null;
    new.price := null;
  elsif svc.pricing_type = 'tiered' then
    new.tier := coalesce(new.tier, 'standard');
    new.quantity := 1;
    new.unit_price := case when new.tier = 'premium' then coalesce(svc.premium_price, svc.base_price) else svc.base_price end;
    new.price := round(new.unit_price, 2);
  else
    new.tier := null;
    new.unit_price := svc.base_price;
    new.price := round(new.quantity * svc.base_price, 2);
  end if;
  new.status := 'quoted';
  return new;
end;
$$;
-- A quote is one save, including the project and the line items.
CREATE OR REPLACE FUNCTION public.save_book_quote(
  book_id uuid, details jsonb, services jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  owner uuid := auth.uid();
  draft public.projects%rowtype;
  prior public.projects%rowtype;
  line record;
  line_id uuid;
  keep_ids uuid[] := '{}';
BEGIN
  IF owner IS NULL THEN RAISE EXCEPTION 'Sign in to save a book'; END IF;
  draft := jsonb_populate_record(NULL::public.projects, details);
  IF nullif(btrim(draft.title), '') IS NULL OR draft.stage NOT IN ('draft', 'quoted') OR draft.stage IS NULL THEN
    RAISE EXCEPTION 'Provide a title and valid stage';
  END IF;
  IF draft.stage = 'quoted' AND (jsonb_array_length(services) = 0 OR (
    draft.source_type IN ('audio', 'interview') AND coalesce(draft.audio_hours, 0) <= 0
  )) THEN
    RAISE EXCEPTION 'Complete the book setup before requesting a quote';
  END IF;

  IF book_id IS NOT NULL THEN
    SELECT * INTO prior FROM public.projects WHERE id = book_id AND owner_id = owner FOR UPDATE;
    IF NOT FOUND OR prior.stage NOT IN ('draft', 'quoted') THEN
      RAISE EXCEPTION 'This order is no longer editable';
    END IF;
    PERFORM id FROM public.orders WHERE project_id = book_id FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM public.orders o JOIN public.services s ON s.code = o.service_code
      WHERE o.project_id = book_id AND s.pricing_type = 'quote' AND o.price IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'The team has priced this quote. Message them to request any changes.';
    END IF;
    UPDATE public.projects SET
      title = draft.title, subtitle = draft.subtitle, author_name = draft.author_name,
      genre = draft.genre, language = draft.language, trim_size = draft.trim_size,
      binding = draft.binding, paper = draft.paper, word_count = draft.word_count,
      page_count_est = draft.page_count_est, ai_assisted = draft.ai_assisted,
      source_type = draft.source_type, audio_hours = draft.audio_hours,
      rights_confirmed = draft.rights_confirmed, package = draft.package,
      package_tier = draft.package_tier, notes = draft.notes, stage = draft.stage
    WHERE id = book_id;
  ELSE
    INSERT INTO public.projects (owner_id, title, subtitle, author_name, genre, language, trim_size, binding, paper,
      word_count, page_count_est, ai_assisted, source_type, audio_hours, rights_confirmed, package, package_tier, notes, stage)
    VALUES (owner, draft.title, draft.subtitle, draft.author_name, draft.genre, draft.language, draft.trim_size,
      draft.binding, draft.paper, draft.word_count, draft.page_count_est, draft.ai_assisted, draft.source_type,
      draft.audio_hours, draft.rights_confirmed, draft.package, draft.package_tier, draft.notes, draft.stage)
    RETURNING id INTO book_id;
  END IF;

  PERFORM set_config('app.saving_quote', 'on', true);
  FOR line IN SELECT * FROM jsonb_to_recordset(services) AS value(service_code text, quantity numeric, tier text, in_package boolean) LOOP
    SELECT id INTO line_id FROM public.orders
    WHERE project_id = book_id AND service_code = line.service_code AND quantity = line.quantity
      AND tier IS NOT DISTINCT FROM line.tier AND in_package = line.in_package AND id <> ALL(keep_ids)
    ORDER BY created_at, id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.orders (project_id, service_code, quantity, tier, in_package)
      VALUES (book_id, line.service_code, line.quantity, line.tier, line.in_package)
      RETURNING id INTO line_id;
    END IF;
    keep_ids := array_append(keep_ids, line_id);
  END LOOP;
  DELETE FROM public.orders WHERE project_id = book_id AND id <> ALL(keep_ids);
  PERFORM set_config('app.saving_quote', '', true);
  RETURN book_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_book_quote(uuid, jsonb, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_book_quote(uuid, jsonb, jsonb) TO authenticated;

-- Preserve existing file objects when an author corrects an intake label.
CREATE OR REPLACE FUNCTION public.guard_file_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_staff(auth.uid()) THEN RETURN NEW; END IF;
  IF (NEW.id, NEW.project_id, NEW.name, NEW.storage_path, NEW.size_bytes, NEW.version, NEW.uploaded_by, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.project_id, OLD.name, OLD.storage_path, OLD.size_bytes, OLD.version, OLD.uploaded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'File metadata is read-only';
  END IF;
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    IF OLD.uploaded_by IS DISTINCT FROM auth.uid() OR OLD.kind NOT IN ('audio','manuscript','reference')
      OR NEW.kind NOT IN ('audio','manuscript','reference')
      OR (NEW.review_status, NEW.review_note, NEW.reviewed_at) IS DISTINCT FROM (OLD.review_status, OLD.review_note, OLD.reviewed_at)
      OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id = OLD.project_id AND stage IN ('ordered','content','design','review')) THEN
      RAISE EXCEPTION 'Only your own handover files can change type';
    END IF;
    IF (NEW.kind = 'audio' AND NEW.name !~* '\.(mp3|wav|m4a|aac|flac|ogg|opus|webm|mp4)$')
      OR (NEW.kind = 'manuscript' AND NEW.name !~* '\.(doc|docx|txt|pdf|rtf|odt)$') THEN
      RAISE EXCEPTION 'The file extension does not match the selected type';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id = OLD.project_id AND stage IN ('ordered','content','design','review')) THEN
    RAISE EXCEPTION 'File review is closed for this stage';
  END IF;
  IF OLD.kind = 'design_sample' THEN
    IF NEW.review_status IS NOT NULL AND NEW.review_status <> 'favourite' THEN RAISE EXCEPTION 'Choose a favourite design'; END IF;
  ELSIF OLD.kind NOT IN ('transcript','cover','interior','epub','audio_final') OR NEW.review_status = 'favourite' THEN
    RAISE EXCEPTION 'Only team deliveries can be approved';
  END IF;
  NEW.reviewed_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_file_intake()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF split_part(NEW.storage_path, '/', 1) <> NEW.project_id::text THEN
    RAISE EXCEPTION 'The file must be stored under its own book';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_staff(auth.uid()) THEN
    IF NEW.kind NOT IN ('manuscript','audio','reference','consent') OR NEW.review_status IS NOT NULL THEN
      RAISE EXCEPTION 'Only the team can upload deliveries';
    END IF;
    IF (NEW.kind = 'audio' AND NEW.name !~* '\.(mp3|wav|m4a|aac|flac|ogg|opus|webm|mp4)$')
      OR (NEW.kind = 'manuscript' AND NEW.name !~* '\.(doc|docx|txt|pdf|rtf|odt)$') THEN
      RAISE EXCEPTION 'The file extension does not match the selected type';
    END IF;
    IF NEW.kind = 'consent' AND (nullif(btrim(NEW.review_note), '') IS NULL OR NEW.name !~* '\.(pdf|docx|jpe?g|png)$') THEN
      RAISE EXCEPTION 'Provide an interviewee name and signed release';
    END IF;
    IF split_part(NEW.storage_path, '/', 2) = 'store-fix' THEN
      IF NEW.kind <> 'reference' OR NEW.name !~* '\.(pdf|docx|epub|jpe?g|png|webp|zip)$' OR NOT EXISTS (
        SELECT 1 FROM public.store_submissions store
        JOIN public.projects book ON book.id = store.project_id
        WHERE store.project_id = NEW.project_id AND store.id::text = split_part(NEW.storage_path, '/', 3)
          AND store.status = 'changes_requested' AND book.stage IN ('publishing', 'launched')
      ) THEN RAISE EXCEPTION 'This store is not accepting corrected files'; END IF;
      RETURN NEW;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.projects
      WHERE id = NEW.project_id AND (
        (NEW.kind = 'consent' AND stage IN ('draft','quoted')) OR
        (NEW.kind <> 'consent' AND stage IN ('ordered','content','design','review'))
      )
    ) THEN RAISE EXCEPTION 'Uploads of this type are closed for this stage'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_file_intake
BEFORE INSERT ON public.project_files
FOR EACH ROW EXECUTE FUNCTION public.guard_file_intake();


-- Authors can create drafts and quotes. Later stages require the guarded transitions.
DROP POLICY "Authors create own projects" ON public.projects;
CREATE POLICY "Authors create own projects" ON public.projects FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() AND stage IN ('draft', 'quoted'));

COMMIT;
