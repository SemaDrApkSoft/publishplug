BEGIN;

CREATE OR REPLACE FUNCTION public.list_manual_payment_reviews()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(),'admin') THEN RAISE EXCEPTION 'Only administrators may review manual payments'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(queue_row) ORDER BY queue_row.created_at)
    FROM (
      SELECT request.id,request.book_id,book.title,request.kind,request.amount_minor,
        request.receipt_path,request.transfer_reference,request.created_at
      FROM public.manual_payment_requests request JOIN public.projects book ON book.id=request.book_id
      WHERE request.decision='pending' ORDER BY request.created_at
    ) queue_row
  ), '[]'::jsonb);
END;
$$;

COMMIT;
