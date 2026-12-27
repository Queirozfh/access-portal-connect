CREATE OR REPLACE FUNCTION public.financial_access_context(p_user_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,auth AS $$
DECLARE u auth.users%ROWTYPE; g public.account_access_grants%ROWTYPE; s public.user_subscriptions%ROWTYPE; lvl integer; grant_active boolean:=false; subscription_active boolean:=false; exp timestamptz; raw_expiry text;
BEGIN
 SELECT * INTO u FROM auth.users WHERE id=p_user_id; IF NOT FOUND THEN RETURN jsonb_build_object('level',1,'status','expired','source','none','expires_at',null); END IF;
 IF u.banned_until>now() THEN RETURN jsonb_build_object('level',1,'status','suspended','source','none','expires_at',u.banned_until); END IF;
 IF EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=p_user_id AND r.role='admin') THEN
  raw_expiry:=NULLIF(u.raw_app_meta_data->>'expires_at','');
  IF raw_expiry IS NOT NULL THEN
   BEGIN exp:=raw_expiry::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('level',1,'status','expired','source','admin','expires_at',null); END;
   IF exp<=now() THEN RETURN jsonb_build_object('level',1,'status','expired','source','admin','expires_at',exp); END IF;
  END IF;
  RETURN jsonb_build_object('level',5,'status','active','source','admin','expires_at',exp);
 END IF;
 SELECT * INTO g FROM public.account_access_grants WHERE user_id=p_user_id;
 grant_active:=FOUND AND g.access_level BETWEEN 1 AND 5 AND (g.expires_at IS NULL OR g.expires_at>now());
 SELECT * INTO s FROM public.user_subscriptions WHERE user_id=p_user_id;
 subscription_active:=FOUND AND s.status IN ('active','trialing') AND (s.expires_at IS NULL OR s.expires_at>now());
 IF subscription_active THEN
  SELECT COALESCE(s.access_level_override,p.access_level,1) INTO lvl FROM public.subscription_plans p WHERE p.id=s.plan_id;
  lvl:=greatest(1,least(COALESCE(lvl,s.access_level_override,1),5));
 END IF;
 IF grant_active AND (NOT subscription_active OR g.access_level>lvl) THEN RETURN jsonb_build_object('level',g.access_level,'status','active','source','administrative','expires_at',g.expires_at); END IF;
 IF subscription_active THEN RETURN jsonb_build_object('level',lvl,'status',CASE WHEN s.status='trialing' THEN 'trialing' ELSE 'active' END,'source','subscription','expires_at',s.expires_at); END IF;
 RETURN jsonb_build_object('level',1,'status','expired','source','none','expires_at',COALESCE(g.expires_at,s.expires_at));
END; $$;
REVOKE ALL ON FUNCTION public.financial_access_context(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.financial_access_context(uuid) TO service_role;