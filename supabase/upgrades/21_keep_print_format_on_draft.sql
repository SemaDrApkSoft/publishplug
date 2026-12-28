BEGIN;

-- A saved quote may return to draft. Keep its print format locked through both stages.
CREATE OR REPLACE FUNCTION public.guard_print_quote_format()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF OLD.stage IN ('draft', 'quoted')
    AND (NEW.trim_size, NEW.paper, NEW.binding) IS DISTINCT FROM (OLD.trim_size, OLD.paper, OLD.binding)
    AND EXISTS (SELECT 1 FROM public.orders WHERE project_id=OLD.id AND service_code='print_run') THEN
    RAISE EXCEPTION 'Remove the print run before changing its format';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
