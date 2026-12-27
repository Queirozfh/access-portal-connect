CREATE TABLE public.admin_password_credentials (user_id uuid PRIMARY KEY, password_hash text NOT NULL, session_version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.admin_unlock_sessions (token_hash text PRIMARY KEY, user_id uuid NOT NULL, auth_session_hash text NOT NULL, session_version integer NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX admin_unlock_sessions_user_idx ON public.admin_unlock_sessions(user_id, expires_at);
CREATE TABLE public.admin_gate_attempts (attempt_key text PRIMARY KEY, attempts integer NOT NULL DEFAULT 0, window_started timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.security_access_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid, event text NOT NULL, request_path text NOT NULL, ip_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX security_access_events_created_idx ON public.security_access_events(created_at DESC);
CREATE INDEX security_access_events_user_idx ON public.security_access_events(user_id, created_at DESC);
CREATE TABLE public.account_access_grants (user_id uuid PRIMARY KEY, access_level integer NOT NULL, expires_at timestamptz, granted_by uuid, source text NOT NULL DEFAULT 'administrative', reason text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT, INSERT ON public.admin_password_credentials TO service_role;
GRANT ALL ON public.admin_unlock_sessions, public.admin_gate_attempts, public.security_access_events, public.account_access_grants TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.security_access_events_id_seq TO service_role;
REVOKE ALL ON public.admin_password_credentials, public.admin_unlock_sessions, public.admin_gate_attempts, public.security_access_events, public.account_access_grants FROM PUBLIC, anon, authenticated;
ALTER TABLE public.admin_password_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_unlock_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_gate_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_access_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_access_grants ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.consume_admin_gate_attempt(p_key text, p_limit integer, p_window_seconds integer) RETURNS boolean LANGUAGE sql SET search_path = '' AS $$
INSERT INTO public.admin_gate_attempts AS a(attempt_key, attempts, window_started) VALUES(p_key,1,clock_timestamp()) ON CONFLICT(attempt_key) DO UPDATE SET attempts=CASE WHEN a.window_started<=clock_timestamp()-make_interval(secs=>p_window_seconds) THEN 1 ELSE a.attempts+1 END, window_started=CASE WHEN a.window_started<=clock_timestamp()-make_interval(secs=>p_window_seconds) THEN clock_timestamp() ELSE a.window_started END RETURNING attempts<=p_limit;
$$;
REVOKE ALL ON FUNCTION public.consume_admin_gate_attempt(text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.consume_admin_gate_attempt(text,integer,integer) TO service_role;
INSERT INTO public.account_access_grants(user_id,access_level,expires_at,source,reason)
SELECT u.id, CASE WHEN u.raw_app_meta_data->>'access_level' ~ '^[1-5]$' THEN (u.raw_app_meta_data->>'access_level')::integer ELSE 5 END,
CASE WHEN u.raw_app_meta_data->>'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN (u.raw_app_meta_data->>'expires_at')::timestamptz END,
'legacy_migration','Liberação anterior preservada explicitamente na migração'
FROM auth.users u WHERE NOT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=u.id AND r.role='admin')
AND ((NOT EXISTS(SELECT 1 FROM public.user_subscriptions s WHERE s.user_id=u.id) AND (u.raw_app_meta_data->>'access_level' ~ '^[1-5]$' OR u.created_at<'2026-11-24T00:00:00Z'::timestamptz))
OR EXISTS(SELECT 1 FROM public.admin_audit_log a WHERE a.target_user_id=u.id AND a.action IN ('access.level_changed','access.expiry_changed','customer.created') AND a.created_at>COALESCE((SELECT max(o.auth_synced_at) FROM public.payment_orders o WHERE o.user_id=u.id AND o.status='paid'),'-infinity'::timestamptz))) ON CONFLICT(user_id) DO NOTHING;
CREATE OR REPLACE FUNCTION public.financial_access_context(p_user_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE u auth.users%ROWTYPE; g public.account_access_grants%ROWTYPE; s public.user_subscriptions%ROWTYPE; lvl integer; exp timestamptz;
BEGIN
 SELECT * INTO u FROM auth.users WHERE id=p_user_id; IF NOT FOUND THEN RETURN jsonb_build_object('level',1,'status','expired','source','none','expires_at',null); END IF;
 IF u.banned_until>now() THEN RETURN jsonb_build_object('level',1,'status','suspended','source','none','expires_at',u.banned_until); END IF;
 IF EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=p_user_id AND r.role='admin') THEN
  IF u.raw_app_meta_data->>'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' AND (u.raw_app_meta_data->>'expires_at')::timestamptz<=now() THEN RETURN jsonb_build_object('level',1,'status','expired','source','admin','expires_at',u.raw_app_meta_data->>'expires_at'); END IF;
  RETURN jsonb_build_object('level',5,'status','active','source','admin','expires_at',null);
 END IF;
 SELECT * INTO g FROM public.account_access_grants WHERE user_id=p_user_id;
 IF FOUND AND g.access_level BETWEEN 1 AND 5 AND (g.expires_at IS NULL OR g.expires_at>now()) THEN RETURN jsonb_build_object('level',g.access_level,'status','active','source','administrative','expires_at',g.expires_at); END IF;
 SELECT * INTO s FROM public.user_subscriptions WHERE user_id=p_user_id;
 IF FOUND AND s.status IN ('active','trialing') AND (s.expires_at IS NULL OR s.expires_at>now()) THEN
  SELECT COALESCE(s.access_level_override,p.access_level,1) INTO lvl FROM public.subscription_plans p WHERE p.id=s.plan_id;
  RETURN jsonb_build_object('level',greatest(1,least(COALESCE(lvl,s.access_level_override,1),5)),'status',CASE WHEN s.status='trialing' THEN 'trialing' ELSE 'active' END,'source','subscription','expires_at',s.expires_at);
 END IF;
 exp:=COALESCE(g.expires_at,s.expires_at);
 RETURN jsonb_build_object('level',1,'status','expired','source','none','expires_at',exp);
END; $$;
REVOKE ALL ON FUNCTION public.financial_access_context(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.financial_access_context(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.can_export_financial_state(p_user_id uuid) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE ctx jsonb; policies jsonb; lvl integer;
BEGIN
 IF p_user_id IS NULL OR p_user_id<>auth.uid() THEN RETURN false; END IF;
 ctx:=public.financial_access_context(p_user_id); IF ctx->>'status' NOT IN ('active','trialing') THEN RETURN false; END IF;
 IF ctx->>'source'='admin' THEN RETURN true; END IF;
 lvl:=(ctx->>'level')::integer; IF lvl=5 THEN RETURN true; END IF;
 SELECT raw_app_meta_data->'access_policies' INTO policies FROM auth.users WHERE id='ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid;
 RETURN EXISTS(SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(policies)='array' THEN policies ELSE '[]'::jsonb END) item WHERE item->>'level'=lvl::text AND COALESCE(item->'features','[]'::jsonb) ? 'account.export');
END; $$;
REVOKE ALL ON FUNCTION public.can_export_financial_state(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_export_financial_state(uuid) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.restore_financial_state(p_history_id bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE target text; snapshot text;
BEGIN
 IF NOT public.can_export_financial_state(auth.uid()) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 target:=CASE WHEN auth.uid()='ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid THEN 'main' ELSE auth.uid()::text END;
 PERFORM 1 FROM public.app_state WHERE id=target FOR UPDATE;
 SELECT json INTO snapshot FROM public.app_state_history WHERE id=p_history_id AND account_id=target;
 IF snapshot IS NULL THEN RETURN false; END IF;
 UPDATE public.app_state SET json=snapshot,updated_at=now() WHERE id=target; RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION public.restore_daily_financial_backup(p_backup_date date) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE target text; snapshot text;
BEGIN
 IF NOT public.can_export_financial_state(auth.uid()) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 target:=CASE WHEN auth.uid()='ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid THEN 'main' ELSE auth.uid()::text END;
 PERFORM 1 FROM public.app_state WHERE id=target FOR UPDATE;
 SELECT json INTO snapshot FROM public.app_state_daily_backup WHERE account_id=target AND backup_date=p_backup_date;
 IF snapshot IS NULL THEN RETURN false; END IF;
 UPDATE public.app_state SET json=snapshot,updated_at=now() WHERE id=target; RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION public.list_daily_financial_backups() RETURNS TABLE(backup_date date,created_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE target text;
BEGIN
 IF NOT public.can_export_financial_state(auth.uid()) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 target:=CASE WHEN auth.uid()='ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid THEN 'main' ELSE auth.uid()::text END;
 RETURN QUERY SELECT b.backup_date,b.created_at FROM public.app_state_daily_backup b WHERE b.account_id=target ORDER BY b.backup_date DESC LIMIT 30;
END; $$;
CREATE OR REPLACE FUNCTION public.accept_business_workspace_invitation(p_invitation_id uuid,p_user_id uuid,p_email text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE v_invite public.business_workspace_invitations%ROWTYPE; v_workspace public.business_workspaces%ROWTYPE; v_limit integer; issuer_role text;
BEGIN
 SELECT * INTO v_invite FROM public.business_workspace_invitations WHERE id=p_invitation_id FOR UPDATE;
 IF NOT FOUND OR v_invite.status<>'pending' OR lower(v_invite.invited_email)<>lower(btrim(p_email)) THEN RAISE EXCEPTION 'invitation_unavailable' USING ERRCODE='42501'; END IF;
 SELECT role INTO issuer_role FROM public.business_workspace_members WHERE workspace_id=v_invite.workspace_id AND user_id=v_invite.created_by FOR SHARE;
 IF issuer_role IS NULL OR issuer_role NOT IN ('owner','admin') OR v_invite.expires_at<=now() OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=v_invite.created_by AND COALESCE(u.banned_until,'-infinity'::timestamptz)<=now()) THEN
  UPDATE public.business_workspace_invitations SET status='canceled',responded_at=now() WHERE id=v_invite.id; RETURN NULL;
 END IF;
 SELECT * INTO v_workspace FROM public.business_workspaces WHERE id=v_invite.workspace_id FOR UPDATE;
 IF NOT FOUND THEN UPDATE public.business_workspace_invitations SET status='canceled',responded_at=now() WHERE id=v_invite.id; RETURN NULL; END IF;
 IF (public.financial_access_context(v_workspace.owner_user_id)->>'level')::integer<>5 OR public.financial_access_context(v_workspace.owner_user_id)->>'status'<>'active' THEN
  UPDATE public.business_workspace_invitations SET status='canceled',responded_at=now() WHERE id=v_invite.id; RETURN NULL;
 END IF;
 SELECT p.member_limit INTO v_limit FROM public.user_subscriptions s LEFT JOIN public.subscription_plans p ON p.id=s.plan_id WHERE s.user_id=v_workspace.owner_user_id;
 IF public.financial_access_context(v_workspace.owner_user_id)->>'source' IN ('admin','administrative') THEN v_limit:=greatest(5,COALESCE(v_limit,5)); END IF;
 v_limit:=COALESCE(v_limit,5);
 IF NOT EXISTS(SELECT 1 FROM public.business_workspace_members WHERE workspace_id=v_workspace.id AND user_id=p_user_id) AND (SELECT count(*) FROM public.business_workspace_members WHERE workspace_id=v_workspace.id)>=v_limit THEN RAISE EXCEPTION 'workspace_seat_limit' USING ERRCODE='23514'; END IF;
 INSERT INTO public.business_workspace_members(workspace_id,user_id,role) VALUES(v_workspace.id,p_user_id,v_invite.role) ON CONFLICT(workspace_id,user_id) DO NOTHING;
 UPDATE public.business_workspace_invitations SET status='accepted',responded_at=now() WHERE id=v_invite.id; RETURN v_workspace.id;
END; $$;
REVOKE ALL ON FUNCTION public.accept_business_workspace_invitation(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.accept_business_workspace_invitation(uuid,uuid,text) TO service_role;