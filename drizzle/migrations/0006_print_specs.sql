CREATE TABLE public.print_specs (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  trim_size text NOT NULL DEFAULT '6x9',
  paper text NOT NULL DEFAULT 'cream',
  binding text NOT NULL DEFAULT 'paperback',
  page_count integer NOT NULL DEFAULT 200 CHECK (page_count BETWEEN 1 AND 2000),
  checks jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.print_specs TO authenticated;
GRANT ALL ON public.print_specs TO service_role;
ALTER TABLE public.print_specs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner or staff read print specs" ON public.print_specs
  FOR SELECT TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Owner or staff start print specs" ON public.print_specs
  FOR INSERT TO authenticated WITH CHECK (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Owner or staff edit print specs" ON public.print_specs
  FOR UPDATE TO authenticated
  USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()))
  WITH CHECK (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE TRIGGER touch_print_specs BEFORE INSERT OR UPDATE ON public.print_specs
  FOR EACH ROW EXECUTE FUNCTION public.touch_writing();