-- Keep one rolling week of daily financial copies per account.
-- The primary key (account_id, backup_date) makes the current day's copy
-- idempotent; the cleanup below removes the oldest rows as new days arrive.
CREATE OR REPLACE FUNCTION public.create_daily_financial_backup_for_account(p_account_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
  IF p_account_id IS NULL OR btrim(p_account_id) = '' THEN
    RAISE EXCEPTION 'Invalid account';
  END IF;

  INSERT INTO public.app_state_daily_backup(account_id, backup_date, json, created_at)
  SELECT id, today, json, clock_timestamp()
  FROM public.app_state
  WHERE id = p_account_id
  ON CONFLICT (account_id, backup_date) DO NOTHING;

  DELETE FROM public.app_state_daily_backup AS b
  WHERE b.account_id = p_account_id
    AND b.backup_date NOT IN (
      SELECT keep.backup_date
      FROM public.app_state_daily_backup AS keep
      WHERE keep.account_id = p_account_id
      ORDER BY keep.backup_date DESC
      LIMIT 7
    );
END;
$$;
REVOKE ALL ON FUNCTION public.create_daily_financial_backup_for_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_daily_financial_backup_for_account(text) TO service_role;

CREATE OR REPLACE FUNCTION public.create_daily_financial_backup()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
  INSERT INTO public.app_state_daily_backup(account_id, backup_date, json, created_at)
  SELECT id, today, json, clock_timestamp() FROM public.app_state
  ON CONFLICT (account_id, backup_date) DO NOTHING;

  DELETE FROM public.app_state_daily_backup AS b
  WHERE b.backup_date NOT IN (
    SELECT keep.backup_date
    FROM public.app_state_daily_backup AS keep
    WHERE keep.account_id = b.account_id
    ORDER BY keep.backup_date DESC
    LIMIT 7
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_daily_financial_backup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_daily_financial_backup() TO service_role;

-- Normalize any existing accounts immediately when this migration is applied.
DELETE FROM public.app_state_daily_backup AS b
WHERE b.backup_date NOT IN (
  SELECT keep.backup_date
  FROM public.app_state_daily_backup AS keep
  WHERE keep.account_id = b.account_id
  ORDER BY keep.backup_date DESC
  LIMIT 7
);
