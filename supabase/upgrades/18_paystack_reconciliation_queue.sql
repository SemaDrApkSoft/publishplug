BEGIN;

CREATE FUNCTION public.list_paystack_reconciliation()
RETURNS TABLE (
  id uuid, book_id uuid, title text, kind text, amount_minor bigint,
  created_at timestamptz, requires_review boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators can reconcile Paystack payments' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT checkout.id, checkout.book_id, book.title, checkout.kind,
      checkout.amount_minor, checkout.created_at, checkout.requires_review
    FROM public.paystack_checkouts checkout
    JOIN public.projects book ON book.id = checkout.book_id
    WHERE checkout.payment_id IS NULL
    ORDER BY checkout.created_at DESC, checkout.id DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_paystack_reconciliation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_paystack_reconciliation() TO authenticated;

COMMIT;
