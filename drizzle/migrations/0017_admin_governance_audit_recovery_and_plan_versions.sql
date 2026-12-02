CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid,
  actor_email text NOT NULL DEFAULT '',
  target_user_id uuid,
  target_email text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 100),
  reason text NOT NULL DEFAULT '',
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx
  ON public.admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_log_target_idx
  ON public.admin_audit_log (target_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_recovery_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_user_id uuid NOT NULL,
  target_email text NOT NULL DEFAULT '',
  created_by uuid,
  action text NOT NULL CHECK (action IN ('wipe', 'delete')),
  reason text NOT NULL DEFAULT '',
  state_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  restored_at timestamptz
);

CREATE INDEX IF NOT EXISTS admin_recovery_snapshots_user_idx
  ON public.admin_recovery_snapshots (target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_recovery_snapshots_expiry_idx
  ON public.admin_recovery_snapshots (expires_at)
  WHERE restored_at IS NULL;

CREATE TABLE IF NOT EXISTS public.subscription_plan_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  change_type text NOT NULL CHECK (change_type IN ('created', 'updated')),
  changed_by uuid,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, version_number)
);

CREATE INDEX IF NOT EXISTS subscription_plan_versions_plan_idx
  ON public.subscription_plan_versions (plan_id, version_number DESC);

CREATE OR REPLACE FUNCTION public.capture_subscription_plan_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number integer;
  v_snapshot jsonb;
  v_actor uuid;
BEGIN
  IF TG_OP = 'UPDATE'
    AND (to_jsonb(NEW) - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_number
    FROM public.subscription_plan_versions
   WHERE plan_id = NEW.id;

  v_snapshot := to_jsonb(NEW);
  v_actor := NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
  INSERT INTO public.subscription_plan_versions
    (plan_id, version_number, change_type, changed_by, snapshot)
  VALUES
    (NEW.id, v_number, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END, v_actor, v_snapshot);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS subscription_plans_version_history ON public.subscription_plans;
CREATE TRIGGER subscription_plans_version_history
  AFTER INSERT OR UPDATE ON public.subscription_plans
  FOR EACH ROW EXECUTE FUNCTION public.capture_subscription_plan_version();

ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_recovery_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plan_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit_log, public.admin_recovery_snapshots, public.subscription_plan_versions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_audit_log, public.admin_recovery_snapshots, public.subscription_plan_versions TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.admin_audit_log_id_seq, public.subscription_plan_versions_id_seq TO service_role;
REVOKE ALL ON FUNCTION public.capture_subscription_plan_version() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_subscription_plan_version() TO service_role;
