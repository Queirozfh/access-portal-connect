-- Seven calendar dates, including today, in Fortaleza for every account.
CREATE OR REPLACE FUNCTION public.purge_expired_daily_backups()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  first_kept_date date := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date - 6;
BEGIN
  DELETE FROM public.app_state_daily_backup WHERE backup_date < first_kept_date;
  DELETE FROM public.business_workspace_daily_backups WHERE backup_date < first_kept_date;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_daily_backups() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_daily_backups() TO service_role;

CREATE OR REPLACE FUNCTION public.create_daily_financial_backup_for_account(p_account_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
BEGIN
  IF p_account_id IS NULL OR btrim(p_account_id) = '' THEN RAISE EXCEPTION 'Invalid account'; END IF;
  INSERT INTO public.app_state_daily_backup(account_id, backup_date, json, created_at)
  SELECT id, today, json, clock_timestamp() FROM public.app_state WHERE id = p_account_id
  ON CONFLICT (account_id, backup_date) DO NOTHING;
  PERFORM public.purge_expired_daily_backups();
END;
$$;
REVOKE ALL ON FUNCTION public.create_daily_financial_backup_for_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_daily_financial_backup_for_account(text) TO service_role;

CREATE OR REPLACE FUNCTION public.create_daily_business_workspace_backup(p_workspace_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'America/Fortaleza')::date;
  inserted boolean;
BEGIN
  INSERT INTO public.business_workspace_daily_backups(workspace_id, backup_date, json)
  SELECT p_workspace_id, today, json FROM public.business_workspace_state WHERE workspace_id = p_workspace_id
  ON CONFLICT (workspace_id, backup_date) DO NOTHING;
  inserted := FOUND;
  PERFORM public.purge_expired_daily_backups();
  RETURN inserted;
END;
$$;
REVOKE ALL ON FUNCTION public.create_daily_business_workspace_backup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_daily_business_workspace_backup(uuid) TO service_role;

-- Remove existing older copies immediately, including accounts that never log in again.
SELECT public.purge_expired_daily_backups();

-- Keep retention running when the app is idle. Replace a prior job with the same name.
DO $$
DECLARE
  old_job record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    FOR old_job IN SELECT jobid FROM cron.job WHERE jobname = 'purge-expired-financial-backups' LOOP
      PERFORM cron.unschedule(old_job.jobid);
    END LOOP;
    PERFORM cron.schedule('purge-expired-financial-backups', '15 3 * * *', 'SELECT public.purge_expired_daily_backups();');
  END IF;
END;
$$;
