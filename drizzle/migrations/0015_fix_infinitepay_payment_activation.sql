-- The activation function returns a user_id output column. Qualifying the
-- conflict target by constraint name avoids PL/pgSQL treating user_id as an
-- ambiguous reference when a paid order upserts the user's subscription.
CREATE OR REPLACE FUNCTION public.confirm_infinitepay_payment(
  p_order_nsu text,
  p_transaction_nsu text,
  p_invoice_slug text,
  p_amount_cents integer,
  p_paid_amount_cents integer,
  p_capture_method text
)
RETURNS TABLE (
  user_id uuid,
  plan_id uuid,
  access_level integer,
  expires_at timestamptz,
  already_paid boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.payment_orders%ROWTYPE;
  v_subscription public.user_subscriptions%ROWTYPE;
  v_base timestamptz;
  v_expires timestamptz;
BEGIN
  IF p_amount_cents IS NULL OR p_paid_amount_cents IS NULL OR p_paid_amount_cents < p_amount_cents THEN
    RAISE EXCEPTION 'Valor pago incompatível' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order
  FROM public.payment_orders
  WHERE order_nsu = p_order_nsu
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_order.status = 'refunded' THEN
    RAISE EXCEPTION 'Pedido estornado' USING ERRCODE = '22023';
  END IF;
  IF p_amount_cents <> v_order.amount_cents THEN
    RAISE EXCEPTION 'Valor do pedido incompatível' USING ERRCODE = '22023';
  END IF;

  IF v_order.status = 'paid' THEN
    IF v_order.transaction_nsu IS DISTINCT FROM p_transaction_nsu
      OR v_order.invoice_slug IS DISTINCT FROM p_invoice_slug THEN
      RAISE EXCEPTION 'Confirmação diverge do pagamento já aplicado' USING ERRCODE = '22023';
    END IF;
    UPDATE public.payment_orders
    SET provider_checked_at = now(), updated_at = now()
    WHERE id = v_order.id;
    RETURN QUERY SELECT v_order.user_id, v_order.plan_id, v_order.access_level, v_order.applied_expires_at, true;
    RETURN;
  END IF;

  SELECT * INTO v_subscription
  FROM public.user_subscriptions
  WHERE user_subscriptions.user_id = v_order.user_id
  FOR UPDATE;

  v_base := now();
  IF FOUND
    AND v_subscription.plan_id = v_order.plan_id
    AND v_subscription.status IN ('active', 'trialing')
    AND v_subscription.expires_at IS NOT NULL
    AND v_subscription.expires_at > now() THEN
    v_base := v_subscription.expires_at;
  END IF;
  v_expires := v_base + make_interval(days => v_order.duration_days);

  INSERT INTO public.user_subscriptions (
    user_id, plan_id, status, started_at, expires_at,
    pending_plan_id, pending_requested_at, access_level_override, updated_at
  ) VALUES (
    v_order.user_id, v_order.plan_id, 'active', now(), v_expires,
    NULL, NULL, NULL, now()
  )
  ON CONFLICT ON CONSTRAINT user_subscriptions_pkey DO UPDATE SET
    plan_id = EXCLUDED.plan_id,
    status = 'active',
    started_at = CASE
      WHEN user_subscriptions.plan_id = EXCLUDED.plan_id
        AND user_subscriptions.status IN ('active', 'trialing')
        AND user_subscriptions.expires_at > now()
      THEN user_subscriptions.started_at
      ELSE EXCLUDED.started_at
    END,
    expires_at = EXCLUDED.expires_at,
    pending_plan_id = NULL,
    pending_requested_at = NULL,
    access_level_override = NULL,
    updated_at = now();

  UPDATE public.payment_orders
  SET status = 'paid',
    transaction_nsu = p_transaction_nsu,
    invoice_slug = p_invoice_slug,
    capture_method = p_capture_method,
    paid_amount_cents = p_paid_amount_cents,
    paid_at = now(),
    provider_checked_at = now(),
    applied_expires_at = v_expires,
    updated_at = now()
  WHERE id = v_order.id;

  RETURN QUERY SELECT v_order.user_id, v_order.plan_id, v_order.access_level, v_expires, false;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_infinitepay_payment(text, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_infinitepay_payment(text, text, text, integer, integer, text) TO service_role;
