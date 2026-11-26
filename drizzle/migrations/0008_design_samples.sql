ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_review_status_check;
ALTER TABLE public.project_files ADD CONSTRAINT project_files_review_status_check
  CHECK (review_status IS NULL OR review_status IN ('pending','approved','changes','favourite'));

CREATE OR REPLACE FUNCTION public.guard_file_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.is_staff(auth.uid()) then
    return new;
  end if;
  if new.project_id is distinct from old.project_id or new.kind is distinct from old.kind
     or new.name is distinct from old.name or new.storage_path is distinct from old.storage_path
     or new.size_bytes is distinct from old.size_bytes or new.version is distinct from old.version
     or new.uploaded_by is distinct from old.uploaded_by or new.created_at is distinct from old.created_at then
    raise exception 'Authors can only review files';
  end if;
  if old.kind not in ('transcript','cover','interior','epub','audio_final','design_sample') then
    raise exception 'Only files from the team can be reviewed';
  end if;
  if new.review_status = 'favourite' and old.kind <> 'design_sample' then
    raise exception 'Only design samples can be picked as a favourite';
  end if;
  new.reviewed_at := now();
  return new;
end;
$function$;