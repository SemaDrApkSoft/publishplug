ALTER TABLE public.projects ADD COLUMN website_preview_url text;
ALTER TABLE public.projects ADD CONSTRAINT projects_website_preview_https CHECK (website_preview_url IS NULL OR website_preview_url ~ '^https://[^[:space:]]+$');
CREATE TABLE public.launch_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('task','marketing')),
 title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 160),
 details text NOT NULL DEFAULT '' CHECK (length(details) <= 5000),
 due_date date,
 assigned_to text NOT NULL DEFAULT 'team' CHECK (assigned_to IN ('author','team')),
 status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done')),
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.launch_items TO authenticated;
GRANT ALL ON public.launch_items TO service_role;
ALTER TABLE public.launch_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Book members read launch items" ON public.launch_items FOR SELECT TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Book members create launch items" ON public.launch_items FOR INSERT TO authenticated WITH CHECK (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Book members update launch items" ON public.launch_items FOR UPDATE TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid())) WITH CHECK (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE POLICY "Book members remove launch items" ON public.launch_items FOR DELETE TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff(auth.uid()));
CREATE INDEX launch_items_project_date_idx ON public.launch_items(project_id, due_date);