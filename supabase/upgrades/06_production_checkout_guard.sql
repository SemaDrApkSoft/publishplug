-- Publish Plug database upgrade 06: production checkout guard.
-- Apply after the journey and additional services upgrades.
-- Leave the table empty on production. Test environments may enable it explicitly.
BEGIN;

CREATE TABLE public.checkout_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  allow_test_payments boolean NOT NULL DEFAULT false
);
ALTER TABLE public.checkout_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_settings FROM anon, authenticated;

CREATE FUNCTION public.guard_test_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.test_mode AND NOT EXISTS (
    SELECT 1 FROM public.checkout_settings WHERE id AND allow_test_payments
  ) THEN
    RAISE EXCEPTION 'Test payments are disabled for this database';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_guard_test_mode BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_test_payment();

COMMIT;
