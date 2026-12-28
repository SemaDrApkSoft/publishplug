-- Publish Plug database upgrade 05: team ownership.
-- If the preflight reports no administrator, explicitly choose a verified
-- existing account's UUID in Supabase Auth and run this as the database owner:
-- INSERT INTO public.user_roles (user_id, role)
-- SELECT id, 'admin' FROM auth.users
-- WHERE id = '<verified administrator UUID>'::uuid AND email_confirmed_at IS NOT NULL
-- ON CONFLICT (user_id, role) DO NOTHING;
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles r JOIN auth.users u ON u.id = r.user_id
    WHERE r.role = 'admin' AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Assign an existing verified account the admin role before enabling managed team access';
  END IF;
END;
$$;

-- Preserve existing grants while ending automatic grants based on email.
DROP TRIGGER IF EXISTS on_auth_user_team_email ON auth.users;

CREATE TABLE public.book_team_owners (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX book_team_owners_user_idx ON public.book_team_owners(user_id);
ALTER TABLE public.book_team_owners ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.list_book_team_owners()
RETURNS TABLE(project_id uuid, user_id uuid, display_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_staff(auth.uid()) THEN RAISE EXCEPTION 'The team board is restricted to team members'; END IF;
  RETURN QUERY
  SELECT assignment.project_id, assignment.user_id, coalesce(nullif(btrim(profile.full_name), ''), account.email::text, 'Team member')
  FROM public.book_team_owners assignment
  JOIN auth.users account ON account.id = assignment.user_id
  LEFT JOIN public.profiles profile ON profile.id = assignment.user_id;
END;
$$;

CREATE FUNCTION public.list_team_role_accounts()
RETURNS TABLE(user_id uuid, email text, display_name text, role public.app_role)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators manage team roles'; END IF;
  RETURN QUERY
  SELECT account.id, account.email::text, nullif(btrim(profile.full_name), ''),
    CASE WHEN public.has_role(account.id, 'admin') THEN 'admin'::public.app_role ELSE 'staff'::public.app_role END
  FROM auth.users account LEFT JOIN public.profiles profile ON profile.id = account.id
  WHERE public.is_staff(account.id)
  ORDER BY coalesce(nullif(btrim(profile.full_name), ''), account.email), account.id;
END;
$$;

CREATE FUNCTION public.set_team_role(
  p_user_id uuid, p_email text, p_role public.app_role, p_expected_role public.app_role
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  target auth.users%ROWTYPE;
  prior_role public.app_role;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators manage team roles'; END IF;
  IF p_role IS NULL OR p_expected_role IS NULL OR (p_user_id IS NULL AND nullif(btrim(p_email), '') IS NULL) THEN
    RAISE EXCEPTION 'Choose an account and a role';
  END IF;
  -- Serialize role changes and assignment writes, including concurrent admin demotions.
  LOCK TABLE public.user_roles IN SHARE ROW EXCLUSIVE MODE;
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators manage team roles'; END IF;
  IF p_user_id IS NULL THEN
    SELECT * INTO target FROM auth.users WHERE lower(email) = lower(btrim(p_email)) AND email_confirmed_at IS NOT NULL;
  ELSE
    SELECT * INTO target FROM auth.users WHERE id = p_user_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'No eligible account found. The person must register and verify their email first'; END IF;
  IF target.id = auth.uid() THEN RAISE EXCEPTION 'Ask another administrator to change your role'; END IF;
  IF p_role <> 'author' AND target.email_confirmed_at IS NULL THEN RAISE EXCEPTION 'The account must verify its email first'; END IF;

  prior_role := CASE WHEN public.has_role(target.id, 'admin') THEN 'admin'::public.app_role
    WHEN public.has_role(target.id, 'staff') THEN 'staff'::public.app_role ELSE 'author'::public.app_role END;
  IF prior_role = p_role THEN RETURN; END IF;
  IF prior_role <> p_expected_role THEN RAISE EXCEPTION 'This role has changed. Refresh the team list and try again'; END IF;

  INSERT INTO public.user_roles (user_id, role) VALUES (target.id, 'author') ON CONFLICT DO NOTHING;
  DELETE FROM public.user_roles WHERE user_id = target.id AND role IN ('admin','staff') AND role <> p_role;
  IF p_role <> 'author' THEN
    INSERT INTO public.user_roles (user_id, role) VALUES (target.id, p_role) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.book_team_owners WHERE user_id = target.id;
  END IF;
END;
$$;

CREATE FUNCTION public.assign_book_team_owner(p_project_id uuid, p_user_id uuid, p_expected_owner uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_owner uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators assign book owners'; END IF;
  LOCK TABLE public.user_roles IN SHARE MODE;
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators assign book owners'; END IF;
  PERFORM 1 FROM public.projects WHERE id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Book not found'; END IF;

  SELECT user_id INTO current_owner FROM public.book_team_owners WHERE project_id = p_project_id;
  IF current_owner IS NOT DISTINCT FROM p_user_id THEN RETURN; END IF;
  IF current_owner IS DISTINCT FROM p_expected_owner THEN
    RAISE EXCEPTION 'The book owner has changed. Refresh the board and try again';
  END IF;
  IF p_user_id IS NULL THEN
    DELETE FROM public.book_team_owners WHERE project_id = p_project_id;
  ELSE
    IF NOT public.is_staff(p_user_id) THEN RAISE EXCEPTION 'Choose an active team member'; END IF;
    INSERT INTO public.book_team_owners (project_id, user_id, assigned_by, assigned_at)
      VALUES (p_project_id, p_user_id, auth.uid(), now())
    ON CONFLICT (project_id) DO UPDATE
      SET user_id = EXCLUDED.user_id, assigned_by = EXCLUDED.assigned_by, assigned_at = EXCLUDED.assigned_at;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.list_book_team_owners() FROM public, anon;
REVOKE ALL ON FUNCTION public.list_team_role_accounts() FROM public, anon;
REVOKE ALL ON FUNCTION public.set_team_role(uuid, text, public.app_role, public.app_role) FROM public, anon;
REVOKE ALL ON FUNCTION public.assign_book_team_owner(uuid, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.list_book_team_owners() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_team_role_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_team_role(uuid, text, public.app_role, public.app_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_book_team_owner(uuid, uuid, uuid) TO authenticated;

COMMIT;
