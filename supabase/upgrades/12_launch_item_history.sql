BEGIN;

-- Existing tasks have no reliable creator attribution.
ALTER TABLE public.launch_items ADD COLUMN created_by uuid;

CREATE FUNCTION public.guard_launch_item_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid();
  ELSIF (NEW.id, NEW.project_id, NEW.created_by, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.project_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Launch task ownership cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_launch_item_identity BEFORE INSERT OR UPDATE ON public.launch_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_launch_item_identity();

DROP POLICY "Book members remove launch items" ON public.launch_items;
CREATE POLICY "Creators and team remove launch items" ON public.launch_items
  FOR DELETE TO authenticated USING (
    public.is_staff((select auth.uid())) OR
    (created_by = (select auth.uid()) AND public.is_project_owner(project_id))
  );

CREATE TABLE public.launch_item_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  item_id uuid NOT NULL,
  item_title text NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
  actor_id uuid,
  actor_name text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changes jsonb NOT NULL
);
CREATE INDEX launch_item_history_recent ON public.launch_item_history(project_id, changed_at DESC, id DESC);
ALTER TABLE public.launch_item_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_item_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.launch_item_history TO authenticated;
CREATE POLICY "Book members read launch item history" ON public.launch_item_history
  FOR SELECT TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff((select auth.uid())));

CREATE FUNCTION public.record_launch_item_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  item public.launch_items%ROWTYPE;
  actor uuid := auth.uid();
  actor_label text;
  previous jsonb := '{}'::jsonb;
  current_values jsonb := '{}'::jsonb;
  field_changes jsonb;
  event_action text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    item := OLD;
    previous := to_jsonb(OLD);
    event_action := 'deleted';
    -- A deleted book takes its tasks and activity with it.
    IF NOT EXISTS (SELECT 1 FROM public.projects WHERE id=item.project_id) THEN RETURN OLD; END IF;
  ELSE
    item := NEW;
    current_values := to_jsonb(NEW);
    event_action := 'created';
    IF TG_OP = 'UPDATE' THEN
      previous := to_jsonb(OLD);
      event_action := 'updated';
    END IF;
  END IF;

  SELECT jsonb_object_agg(field, jsonb_build_object('before', previous->field, 'after', current_values->field))
    INTO field_changes
  FROM unnest(ARRAY['kind','title','details','due_date','assigned_to','status']) AS fields(field)
  WHERE previous->field IS DISTINCT FROM current_values->field;
  IF field_changes IS NULL THEN RETURN NULL; END IF;

  SELECT nullif(left(btrim(full_name), 160), '') INTO actor_label FROM public.profiles WHERE id=actor;
  INSERT INTO public.launch_item_history(project_id,item_id,item_title,action,actor_id,actor_name,changes)
  VALUES(item.project_id,item.id,item.title,event_action,actor,
    coalesce(actor_label, CASE WHEN actor IS NULL THEN 'System'
      WHEN public.is_staff(actor) THEN 'Team member ' || left(actor::text,8)
      ELSE 'Author ' || left(actor::text,8) END), field_changes);
  RETURN NULL;
END;
$$;

CREATE TRIGGER record_launch_item_history AFTER INSERT OR UPDATE OR DELETE ON public.launch_items
  FOR EACH ROW EXECUTE FUNCTION public.record_launch_item_history();

REVOKE ALL ON FUNCTION public.guard_launch_item_identity(), public.record_launch_item_history()
  FROM PUBLIC, anon, authenticated;

COMMIT;
