-- Keep the paid starting point and require stored material at author handoff.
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
  if old.stage not in ('draft', 'quoted') and new.source_type is distinct from old.source_type
      and not public.is_staff(auth.uid()) then
    raise exception 'The starting point is locked after checkout';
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
        select 1 from public.project_files f
        join storage.objects o on o.bucket_id = 'project-files' and o.name = f.storage_path
        where f.project_id = old.id and f.kind = 'audio'
      ) then
        raise exception 'Upload your recordings before starting';
      elsif old.source_type in ('monograph', 'manuscript') and not exists (
        select 1 from public.project_files f
        join storage.objects o on o.bucket_id = 'project-files' and o.name = f.storage_path
        where f.project_id = old.id and f.kind = 'manuscript'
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

COMMIT;
