ALTER TABLE public.projects ADD COLUMN publishing_checks jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE public.isbn_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 format text NOT NULL CHECK (format IN ('paperback','hardcover','ebook','audio')),
 status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','processing','assigned')),
 isbn text CHECK (isbn IS NULL OR isbn ~ '^(978|979)[0-9]{10}$'),
 barcode_file_id uuid REFERENCES public.project_files(id) ON DELETE SET NULL,
 notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,format), CHECK (status <> 'assigned' OR isbn IS NOT NULL)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.isbn_requests TO authenticated;
GRANT ALL ON public.isbn_requests TO service_role;
ALTER TABLE public.isbn_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read ISBN requests" ON public.isbn_requests FOR SELECT TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff((select auth.uid())));
CREATE POLICY "Members request ISBNs" ON public.isbn_requests FOR INSERT TO authenticated WITH CHECK (public.is_staff((select auth.uid())) OR (public.is_project_owner(project_id) AND status='requested' AND isbn IS NULL AND barcode_file_id IS NULL AND notes=''));
CREATE POLICY "Staff update ISBNs" ON public.isbn_requests FOR UPDATE TO authenticated USING (public.is_staff((select auth.uid()))) WITH CHECK (public.is_staff((select auth.uid())));
CREATE POLICY "Staff remove ISBNs" ON public.isbn_requests FOR DELETE TO authenticated USING (public.is_staff((select auth.uid())));
CREATE TABLE public.store_submissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
 store text NOT NULL CHECK (length(trim(store)) BETWEEN 1 AND 120),
 format text NOT NULL CHECK (format IN ('paperback','hardcover','ebook','audio')),
 status text NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing','submitted','changes_requested','live')),
 submitted_on date, listing_url text CHECK (listing_url IS NULL OR listing_url ~ '^https://[^[:space:]]+$'),
 notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(status <> 'live' OR listing_url IS NOT NULL)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.store_submissions TO authenticated;
GRANT ALL ON public.store_submissions TO service_role;
ALTER TABLE public.store_submissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read store submissions" ON public.store_submissions FOR SELECT TO authenticated USING (public.is_project_owner(project_id) OR public.is_staff((select auth.uid())));
CREATE POLICY "Staff create store submissions" ON public.store_submissions FOR INSERT TO authenticated WITH CHECK (public.is_staff((select auth.uid())));
CREATE POLICY "Staff update store submissions" ON public.store_submissions FOR UPDATE TO authenticated USING (public.is_staff((select auth.uid()))) WITH CHECK (public.is_staff((select auth.uid())));
CREATE POLICY "Staff remove store submissions" ON public.store_submissions FOR DELETE TO authenticated USING (public.is_staff((select auth.uid())));
CREATE INDEX store_submissions_project_idx ON public.store_submissions(project_id);
CREATE FUNCTION public.guard_isbn_barcode() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.barcode_file_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.project_files WHERE id=NEW.barcode_file_id AND project_id=NEW.project_id AND kind='reference') THEN RAISE EXCEPTION 'Barcode must belong to this book'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER isbn_barcode_guard BEFORE INSERT OR UPDATE ON public.isbn_requests FOR EACH ROW EXECUTE FUNCTION public.guard_isbn_barcode();