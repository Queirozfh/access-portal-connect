-- Phase 1 of the financial data migration: keep the existing JSON state as
-- the source of truth while maintaining queryable, per-entry projections.
-- No client roles can read or write these tables directly.

CREATE TABLE IF NOT EXISTS public.financial_entries (
  scope_type text NOT NULL CHECK (scope_type IN ('personal', 'business')),
  scope_id text NOT NULL,
  profile text NOT NULL CHECK (profile IN ('PF', 'PJ')),
  entry_id text NOT NULL,
  entry_kind text NOT NULL DEFAULT 'unknown',
  month_key text,
  category text,
  person text,
  amount numeric(14,2),
  paid_amount numeric(14,2),
  entry_data jsonb NOT NULL,
  projected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_type, scope_id, profile, entry_id),
  CHECK ((scope_type = 'personal' AND profile = 'PF') OR (scope_type = 'business' AND profile = 'PJ'))
);

CREATE INDEX IF NOT EXISTS financial_entries_period_idx
  ON public.financial_entries (scope_type, scope_id, profile, month_key);
CREATE INDEX IF NOT EXISTS financial_entries_category_idx
  ON public.financial_entries (scope_type, scope_id, profile, category, month_key);
CREATE INDEX IF NOT EXISTS financial_entries_person_idx
  ON public.financial_entries (scope_type, scope_id, profile, person, month_key);
CREATE INDEX IF NOT EXISTS financial_entries_kind_idx
  ON public.financial_entries (scope_type, scope_id, profile, entry_kind, month_key);

CREATE TABLE IF NOT EXISTS public.financial_payment_events (
  scope_type text NOT NULL CHECK (scope_type IN ('personal', 'business')),
  scope_id text NOT NULL,
  profile text NOT NULL CHECK (profile IN ('PF', 'PJ')),
  payment_id text NOT NULL,
  entry_id text,
  payment_kind text NOT NULL CHECK (payment_kind IN ('entry_payment', 'card_invoice_payment', 'reimbursement')),
  month_key text,
  amount numeric(14,2),
  happened_at timestamptz,
  payment_data jsonb NOT NULL,
  projected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_type, scope_id, profile, payment_id),
  CHECK ((scope_type = 'personal' AND profile = 'PF') OR (scope_type = 'business' AND profile = 'PJ'))
);

CREATE INDEX IF NOT EXISTS financial_payment_events_period_idx
  ON public.financial_payment_events (scope_type, scope_id, profile, month_key, payment_kind);
CREATE INDEX IF NOT EXISTS financial_payment_events_entry_idx
  ON public.financial_payment_events (scope_type, scope_id, profile, entry_id);

ALTER TABLE public.financial_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financial_entries, public.financial_payment_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.financial_entries, public.financial_payment_events TO service_role;

CREATE OR REPLACE FUNCTION public.project_financial_state(
  p_scope_type text,
  p_scope_id text,
  p_profile text,
  p_state jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_entry jsonb;
  v_payment jsonb;
  v_entry_id text;
  v_payment_id text;
  v_payment_ordinal bigint;
  v_entry_ids text[] := ARRAY[]::text[];
  v_payment_ids text[] := ARRAY[]::text[];
  v_items jsonb;
  v_profile_state jsonb;
  v_is_legacy boolean := false;
BEGIN
  IF p_scope_type NOT IN ('personal', 'business')
     OR (p_scope_type = 'personal' AND p_profile <> 'PF')
     OR (p_scope_type = 'business' AND p_profile <> 'PJ') THEN
    RAISE EXCEPTION 'financial_projection_scope_invalid' USING ERRCODE = '22023';
  END IF;

  IF p_scope_type = 'business' THEN
    v_profile_state := p_state -> 'financeProfiles' -> 'PJ';
  ELSE
    v_profile_state := p_state -> 'financeProfiles' -> 'PF';
    IF v_profile_state IS NULL THEN
      v_profile_state := p_state -> 'patrimonioApp';
      IF v_profile_state IS NULL THEN
        v_profile_state := p_state;
        v_is_legacy := true;
      END IF;
    END IF;
  END IF;

  -- Legacy records are retained in the JSON source but are not expanded into
  -- installment rows here. The next migration phase will normalize legacy data.
  v_items := CASE
    WHEN jsonb_typeof(v_profile_state -> 'items') = 'array' THEN v_profile_state -> 'items'
    WHEN v_is_legacy THEN '[]'::jsonb
    ELSE '[]'::jsonb
  END;

  -- Keep pre-conversion income/purchase rows queryable as one row per source
  -- record. Their installment-by-month expansion is deliberately deferred.
  IF v_is_legacy AND jsonb_typeof(v_profile_state -> 'items') IS DISTINCT FROM 'array' THEN
    FOR v_entry IN
      SELECT value || jsonb_build_object('kind', 'income') FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_profile_state -> 'incomes') = 'array' THEN v_profile_state -> 'incomes' ELSE '[]'::jsonb END
      )
      UNION ALL
      SELECT value || jsonb_build_object('kind', 'expense') FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(v_profile_state -> 'purchases') = 'array' THEN v_profile_state -> 'purchases' ELSE '[]'::jsonb END
      )
    LOOP
      v_entry_id := nullif(v_entry ->> 'id', '');
      IF v_entry_id IS NULL THEN CONTINUE; END IF;
      v_entry_id := coalesce(v_entry ->> 'kind', 'entry') || ':' || v_entry_id;
      v_entry_ids := array_append(v_entry_ids, v_entry_id);
      INSERT INTO public.financial_entries (
        scope_type, scope_id, profile, entry_id, entry_kind, month_key,
        category, person, amount, paid_amount, entry_data, projected_at
      ) VALUES (
        p_scope_type, p_scope_id, p_profile, v_entry_id, v_entry ->> 'kind',
        substring(coalesce(v_entry ->> 'start', v_profile_state ->> 'start') from 1 for 7),
        coalesce(nullif(v_entry ->> 'cat', ''), 'Outros'), nullif(v_entry ->> 'who', ''),
        CASE WHEN coalesce(v_entry ->> 'valor', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_entry ->> 'valor')::numeric ELSE NULL END,
        NULL, v_entry, now()
      )
      ON CONFLICT (scope_type, scope_id, profile, entry_id) DO UPDATE SET
        entry_kind = EXCLUDED.entry_kind, month_key = EXCLUDED.month_key,
        category = EXCLUDED.category, person = EXCLUDED.person,
        amount = EXCLUDED.amount, paid_amount = EXCLUDED.paid_amount,
        entry_data = EXCLUDED.entry_data, projected_at = EXCLUDED.projected_at
      WHERE public.financial_entries.entry_data IS DISTINCT FROM EXCLUDED.entry_data;
    END LOOP;
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_entry_id := nullif(v_entry ->> 'id', '');
    IF v_entry_id IS NULL THEN CONTINUE; END IF;
    v_entry_ids := array_append(v_entry_ids, v_entry_id);

    INSERT INTO public.financial_entries (
      scope_type, scope_id, profile, entry_id, entry_kind, month_key,
      category, person, amount, paid_amount, entry_data, projected_at
    ) VALUES (
      p_scope_type, p_scope_id, p_profile, v_entry_id,
      coalesce(nullif(v_entry ->> 'kind', ''), 'unknown'),
      nullif(v_entry ->> 'month', ''), nullif(v_entry ->> 'category', ''),
      nullif(v_entry ->> 'person', ''),
      CASE WHEN coalesce(v_entry ->> 'amount', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_entry ->> 'amount')::numeric ELSE NULL END,
      CASE WHEN coalesce(v_entry ->> 'paid', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_entry ->> 'paid')::numeric ELSE NULL END,
      v_entry, now()
    )
    ON CONFLICT (scope_type, scope_id, profile, entry_id) DO UPDATE SET
      entry_kind = EXCLUDED.entry_kind, month_key = EXCLUDED.month_key,
      category = EXCLUDED.category, person = EXCLUDED.person,
      amount = EXCLUDED.amount, paid_amount = EXCLUDED.paid_amount,
      entry_data = EXCLUDED.entry_data, projected_at = EXCLUDED.projected_at
    WHERE public.financial_entries.entry_data IS DISTINCT FROM EXCLUDED.entry_data;

    IF jsonb_typeof(v_entry -> 'payments') = 'array' THEN
      FOR v_payment, v_payment_ordinal IN SELECT value, ordinality FROM jsonb_array_elements(v_entry -> 'payments') WITH ORDINALITY
      LOOP
        v_payment_id := coalesce(nullif(v_payment ->> 'id', ''), v_entry_id || ':payment:' || v_payment_ordinal::text);
        v_payment_ids := array_append(v_payment_ids, v_payment_id);
        INSERT INTO public.financial_payment_events (
          scope_type, scope_id, profile, payment_id, entry_id, payment_kind,
          month_key, amount, happened_at, payment_data, projected_at
        ) VALUES (
          p_scope_type, p_scope_id, p_profile, v_payment_id, v_entry_id, 'entry_payment',
          coalesce(nullif(v_payment ->> 'month', ''), substring(v_payment ->> 'date' from 1 for 7)),
          CASE WHEN coalesce(v_payment ->> 'amount', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_payment ->> 'amount')::numeric ELSE NULL END,
          NULL,
          v_payment, now()
        )
        ON CONFLICT (scope_type, scope_id, profile, payment_id) DO UPDATE SET
          entry_id = EXCLUDED.entry_id, payment_kind = EXCLUDED.payment_kind,
          month_key = EXCLUDED.month_key, amount = EXCLUDED.amount,
          happened_at = EXCLUDED.happened_at, payment_data = EXCLUDED.payment_data,
          projected_at = EXCLUDED.projected_at
        WHERE public.financial_payment_events.payment_data IS DISTINCT FROM EXCLUDED.payment_data;
      END LOOP;
    END IF;
  END LOOP;

  IF jsonb_typeof(v_profile_state -> 'cardInvoicePayments') = 'array' THEN
    FOR v_payment, v_payment_ordinal IN SELECT value, ordinality FROM jsonb_array_elements(v_profile_state -> 'cardInvoicePayments') WITH ORDINALITY
    LOOP
      v_payment_id := coalesce(nullif(v_payment ->> 'id', ''), 'card:payment:' || v_payment_ordinal::text);
      v_payment_ids := array_append(v_payment_ids, v_payment_id);
      INSERT INTO public.financial_payment_events (
        scope_type, scope_id, profile, payment_id, entry_id, payment_kind,
        month_key, amount, happened_at, payment_data, projected_at
      ) VALUES (
        p_scope_type, p_scope_id, p_profile, v_payment_id, null, 'card_invoice_payment',
        nullif(v_payment ->> 'month', ''),
        CASE WHEN coalesce(v_payment ->> 'amount', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_payment ->> 'amount')::numeric ELSE NULL END,
        NULL,
        v_payment, now()
      )
      ON CONFLICT (scope_type, scope_id, profile, payment_id) DO UPDATE SET
        payment_kind = EXCLUDED.payment_kind, month_key = EXCLUDED.month_key,
        amount = EXCLUDED.amount, happened_at = EXCLUDED.happened_at,
        payment_data = EXCLUDED.payment_data, projected_at = EXCLUDED.projected_at
      WHERE public.financial_payment_events.payment_data IS DISTINCT FROM EXCLUDED.payment_data;
    END LOOP;
  END IF;

  IF jsonb_typeof(v_profile_state -> 'reimbursements') = 'array' THEN
    FOR v_payment, v_payment_ordinal IN SELECT value, ordinality FROM jsonb_array_elements(v_profile_state -> 'reimbursements') WITH ORDINALITY
    LOOP
      v_payment_id := coalesce(nullif(v_payment ->> 'id', ''), 'reimbursement:' || v_payment_ordinal::text);
      v_payment_ids := array_append(v_payment_ids, v_payment_id);
      INSERT INTO public.financial_payment_events (
        scope_type, scope_id, profile, payment_id, entry_id, payment_kind,
        month_key, amount, happened_at, payment_data, projected_at
      ) VALUES (
        p_scope_type, p_scope_id, p_profile, v_payment_id, null, 'reimbursement',
        nullif(v_payment ->> 'month', ''),
        CASE WHEN coalesce(v_payment ->> 'amount', '') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_payment ->> 'amount')::numeric ELSE NULL END,
        NULL, v_payment, now()
      )
      ON CONFLICT (scope_type, scope_id, profile, payment_id) DO UPDATE SET
        payment_kind = EXCLUDED.payment_kind, month_key = EXCLUDED.month_key,
        amount = EXCLUDED.amount, happened_at = EXCLUDED.happened_at,
        payment_data = EXCLUDED.payment_data, projected_at = EXCLUDED.projected_at
      WHERE public.financial_payment_events.payment_data IS DISTINCT FROM EXCLUDED.payment_data;
    END LOOP;
  END IF;

  DELETE FROM public.financial_entries
   WHERE scope_type = p_scope_type AND scope_id = p_scope_id AND profile = p_profile
     AND NOT (entry_id = ANY(v_entry_ids));
  DELETE FROM public.financial_payment_events
   WHERE scope_type = p_scope_type AND scope_id = p_scope_id AND profile = p_profile
     AND NOT (payment_id = ANY(v_payment_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.project_financial_state(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_financial_state(text, text, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.project_personal_app_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_state jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.financial_entries WHERE scope_type = 'personal' AND scope_id = OLD.id AND profile = 'PF';
    DELETE FROM public.financial_payment_events WHERE scope_type = 'personal' AND scope_id = OLD.id AND profile = 'PF';
    RETURN OLD;
  END IF;
  v_state := NEW.json::jsonb;
  PERFORM public.project_financial_state('personal', NEW.id, 'PF', v_state);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.project_business_workspace_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.financial_entries WHERE scope_type = 'business' AND scope_id = OLD.workspace_id::text AND profile = 'PJ';
    DELETE FROM public.financial_payment_events WHERE scope_type = 'business' AND scope_id = OLD.workspace_id::text AND profile = 'PJ';
    RETURN OLD;
  END IF;
  PERFORM public.project_financial_state('business', NEW.workspace_id::text, 'PJ', NEW.json::jsonb);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.project_personal_app_state() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.project_business_workspace_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.project_personal_app_state() TO service_role;
GRANT EXECUTE ON FUNCTION public.project_business_workspace_state() TO service_role;

DROP TRIGGER IF EXISTS app_state_financial_projection ON public.app_state;
CREATE TRIGGER app_state_financial_projection
  AFTER INSERT OR UPDATE OR DELETE ON public.app_state
  FOR EACH ROW EXECUTE FUNCTION public.project_personal_app_state();

DROP TRIGGER IF EXISTS business_workspace_financial_projection ON public.business_workspace_state;
CREATE TRIGGER business_workspace_financial_projection
  AFTER INSERT OR UPDATE OR DELETE ON public.business_workspace_state
  FOR EACH ROW EXECUTE FUNCTION public.project_business_workspace_state();

CREATE OR REPLACE FUNCTION public.backfill_financial_projection(
  p_scope_type text,
  p_after_id text DEFAULT '',
  p_batch_size integer DEFAULT 100
)
RETURNS TABLE(processed integer, next_cursor text, has_more boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_row record;
  v_processed integer := 0;
  v_cursor text := coalesce(p_after_id, '');
  v_has_more boolean := false;
  v_limit integer := greatest(1, least(coalesce(p_batch_size, 100), 200));
BEGIN
  IF p_scope_type NOT IN ('personal', 'business') THEN
    RAISE EXCEPTION 'financial_projection_scope_invalid' USING ERRCODE = '22023';
  END IF;

  IF p_scope_type = 'personal' THEN
    FOR v_row IN
      SELECT id, json FROM public.app_state
       WHERE id > v_cursor ORDER BY id LIMIT v_limit + 1 FOR UPDATE
    LOOP
      IF v_processed >= v_limit THEN
        v_has_more := true;
        EXIT;
      END IF;
      PERFORM public.project_financial_state('personal', v_row.id, 'PF', v_row.json::jsonb);
      v_processed := v_processed + 1;
      v_cursor := v_row.id;
    END LOOP;
  ELSE
    FOR v_row IN
      SELECT workspace_id::text AS id, json FROM public.business_workspace_state
       WHERE workspace_id::text > v_cursor ORDER BY workspace_id LIMIT v_limit + 1 FOR UPDATE
    LOOP
      IF v_processed >= v_limit THEN
        v_has_more := true;
        EXIT;
      END IF;
      PERFORM public.project_financial_state('business', v_row.id, 'PJ', v_row.json::jsonb);
      v_processed := v_processed + 1;
      v_cursor := v_row.id;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_processed, v_cursor, v_has_more;
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_financial_projection(text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_financial_projection(text, text, integer) TO service_role;

COMMENT ON TABLE public.financial_entries IS 'Service-only relational projection of current financial entries; JSON remains authoritative during phased migration.';
COMMENT ON TABLE public.financial_payment_events IS 'Service-only relational projection of entry and invoice payment events; JSON remains authoritative during phased migration.';
COMMENT ON FUNCTION public.backfill_financial_projection(text, text, integer) IS 'Projects a bounded batch of existing JSON states; repeat with next_cursor until has_more=false.';
