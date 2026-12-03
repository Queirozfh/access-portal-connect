ALTER TABLE public.business_workspace_admin_audit
  DROP CONSTRAINT IF EXISTS business_workspace_admin_audit_event_check;

ALTER TABLE public.business_workspace_admin_audit
  ADD CONSTRAINT business_workspace_admin_audit_event_check
  CHECK (event IN (
    'invitation.created', 'invitation.resent', 'invitation.revoked',
    'invitation.accepted', 'invitation.declined', 'member.role_changed', 'member.removed',
    'workspace.created', 'workspace.renamed', 'data.exported'
  ));

ALTER TABLE public.business_workspace_admin_audit
  ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '';
