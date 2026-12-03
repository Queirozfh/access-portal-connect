ALTER TABLE public.business_workspace_invitations
  DROP CONSTRAINT IF EXISTS business_workspace_invitations_status_check;

ALTER TABLE public.business_workspace_invitations
  ADD CONSTRAINT business_workspace_invitations_status_check
  CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked'));

CREATE TABLE IF NOT EXISTS public.business_workspace_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.business_workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text NOT NULL DEFAULT '',
  event text NOT NULL CHECK (event IN (
    'invitation.created', 'invitation.resent', 'invitation.revoked',
    'invitation.accepted', 'invitation.declined', 'member.role_changed', 'member.removed',
    'workspace.created', 'workspace.renamed', 'data.exported'
  )),
  target_email text NOT NULL DEFAULT '',
  before_data jsonb,
  after_data jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS business_workspace_admin_audit_recent_idx
  ON public.business_workspace_admin_audit (workspace_id, occurred_at DESC, id DESC);

ALTER TABLE public.business_workspace_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_workspace_admin_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.business_workspace_admin_audit TO authenticated;
GRANT ALL ON public.business_workspace_admin_audit TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.business_workspace_admin_audit_id_seq TO service_role;

DROP POLICY IF EXISTS "workspace members can read administration audit" ON public.business_workspace_admin_audit;
CREATE POLICY "workspace members can read administration audit"
  ON public.business_workspace_admin_audit FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.business_workspace_members member
    WHERE member.workspace_id = business_workspace_admin_audit.workspace_id
      AND member.user_id = auth.uid()
  ));
