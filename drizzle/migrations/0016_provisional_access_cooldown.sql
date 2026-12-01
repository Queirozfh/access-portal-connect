CREATE TABLE IF NOT EXISTS public.provisional_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payment_order_id uuid NOT NULL UNIQUE REFERENCES public.payment_orders(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS provisional_access_grants_user_date_idx
  ON public.provisional_access_grants (user_id, granted_at DESC);

ALTER TABLE public.provisional_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provisional_access_grants FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.provisional_access_grants TO service_role;

-- Every existing Loja order was issued with the former 24-hour pre-access flow.
-- Backfill it so those users also respect the new 30-day interval.
INSERT INTO public.provisional_access_grants (user_id, payment_order_id, granted_at)
SELECT user_id, id, created_at
FROM public.payment_orders
WHERE checkout_url LIKE 'https://loja.infinitepay.io/%'
ON CONFLICT (payment_order_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.try_grant_provisional_access(
  p_user_id uuid,
  p_payment_order_id uuid
)
RETURNS TABLE (
  granted boolean,
  granted_at timestamptz,
  next_eligible_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_user uuid;
  v_last_grant timestamptz;
  v_now timestamptz := now();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT user_id INTO v_order_user
  FROM public.payment_orders
  WHERE id = p_payment_order_id
    AND status = 'pending'
    AND checkout_url LIKE 'https://loja.infinitepay.io/%'
  FOR UPDATE;

  IF NOT FOUND OR v_order_user IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Pedido de pré-acesso inválido' USING ERRCODE = '22023';
  END IF;

  SELECT max(g.granted_at) INTO v_last_grant
  FROM public.provisional_access_grants AS g
  WHERE g.user_id = p_user_id;

  IF v_last_grant IS NOT NULL AND v_last_grant + interval '30 days' > v_now THEN
    RETURN QUERY SELECT false, v_last_grant, v_last_grant + interval '30 days';
    RETURN;
  END IF;

  INSERT INTO public.provisional_access_grants (user_id, payment_order_id, granted_at)
  VALUES (p_user_id, p_payment_order_id, v_now);

  RETURN QUERY SELECT true, v_now, v_now + interval '30 days';
END;
$$;

REVOKE ALL ON FUNCTION public.try_grant_provisional_access(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.try_grant_provisional_access(uuid, uuid) TO service_role;
