BEGIN;

CREATE FUNCTION public.owns_paystack_checkout(p_book uuid, p_intent uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.paystack_checkouts
    WHERE id = p_intent AND book_id = p_book AND owner_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.owns_paystack_checkout(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.owns_paystack_checkout(uuid,uuid) TO authenticated;

COMMIT;
