-- PJ governance: configurable approval threshold, auditable membership actions,
-- and one-use invitation lifecycle controls.
ALTER TABLE public.business_workspaces
  ADD COLUMN IF NOT EXISTS approval_threshold_cents integer NOT NULL DEFAULT 0
  CHECK (approval_threshold_cents >= 0);

ALTER TABLE public.business_workspace_invitations
  ADD COLUMN IF NOT EXISTS resent_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE public.business_workspace_invitations DROP CONSTRAINT IF EXISTS business_workspace_invitations_status_check;
ALTER TABLE public.business_workspace_invitations ADD CONSTRAINT business_workspace_invitations_status_check
  CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked'));

CREATE TABLE IF NOT EXISTS public.business_workspace_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.business_workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text NOT NULL DEFAULT '',
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 80),
  target_user_id uuid,
  target_email text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS business_workspace_audit_workspace_idx
  ON public.business_workspace_audit_log (workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.business_workspace_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.business_workspaces(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_by_email text NOT NULL DEFAULT '',
  operation text NOT NULL DEFAULT 'financial_state_update',
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  payload jsonb NOT NULL,
  expected_updated_at timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS business_workspace_approvals_queue_idx
  ON public.business_workspace_approvals (workspace_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.auth_security_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('login_rate_limited','signup_rate_limited','login_failed')),
  email_hash text NOT NULL DEFAULT '',
  ip_hash text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_security_events_created_idx
  ON public.auth_security_events (created_at DESC);

ALTER TABLE public.business_workspace_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_workspace_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_workspace_audit_log, public.business_workspace_approvals, public.auth_security_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.business_workspace_audit_log, public.auth_security_events TO service_role;
GRANT ALL ON public.business_workspace_approvals TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.business_workspace_audit_log_id_seq, public.auth_security_events_id_seq TO service_role;

