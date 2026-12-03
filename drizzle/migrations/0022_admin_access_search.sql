-- Server-side search and filters for the paginated administrator access list.
-- The endpoint still authenticates the admin; this function is service-only.
CREATE OR REPLACE FUNCTION public.search_admin_access_users(
  p_search text DEFAULT NULL,
  p_access_level integer DEFAULT NULL,
  p_access_status text DEFAULT NULL,
  p_plan_id uuid DEFAULT NULL,
  p_expires_from date DEFAULT NULL,
  p_expires_to date DEFAULT NULL,
  p_profile text DEFAULT NULL,
  p_page integer DEFAULT 1,
  p_per_page integer DEFAULT 50
)
RETURNS TABLE(user_data jsonb, total_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, pg_temp
AS $$
  WITH source AS (
    SELECT
      u.id,
      u.email,
      u.created_at,
      u.last_sign_in_at,
      u.banned_until,
      u.raw_user_meta_data,
      u.raw_app_meta_data,
      state.json::jsonb AS stored_state,
      subscription.plan_id,
      subscription.status AS subscription_status,
      subscription.expires_at AS subscription_expires_at,
      subscription.access_level_override,
      plan.name AS plan_name,
      plan.access_level AS plan_access_level,
      coalesce(
        nullif(state.json::jsonb #>> '{financeProfiles,PF,settings,ownerName}', ''),
        nullif(state.json::jsonb #>> '{patrimonioApp,settings,ownerName}', ''),
        nullif(state.json::jsonb #>> '{settings,ownerName}', ''),
        nullif(state.json::jsonb ->> 'titular', ''),
        nullif(u.raw_user_meta_data ->> 'name', ''),
        ''
      ) AS display_name,
      (
        coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(state.json::jsonb #> '{financeProfiles,PJ,items}') = 'array'
          THEN state.json::jsonb #> '{financeProfiles,PJ,items}' ELSE '[]'::jsonb END), 0) > 0
        OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(state.json::jsonb #> '{financeProfiles,PJ,assets}') = 'array'
          THEN state.json::jsonb #> '{financeProfiles,PJ,assets}' ELSE '[]'::jsonb END), 0) > 0
        OR nullif(state.json::jsonb #>> '{financeProfiles,PJ,company,legalName}', '') IS NOT NULL
        OR nullif(state.json::jsonb #>> '{financeProfiles,PJ,settings,company,legalName}', '') IS NOT NULL
        OR nullif(state.json::jsonb #>> '{company,legalName}', '') IS NOT NULL
        OR nullif(state.json::jsonb #>> '{settings,company,legalName}', '') IS NOT NULL
      ) AS has_pj
    FROM auth.users AS u
    LEFT JOIN public.app_state AS state ON state.id = u.id::text
    LEFT JOIN public.user_subscriptions AS subscription ON subscription.user_id = u.id
    LEFT JOIN public.subscription_plans AS plan ON plan.id = subscription.plan_id
  ), effective AS (
    SELECT source.*,
      CASE
        WHEN id = 'ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid THEN 5
        WHEN subscription_status IN ('active', 'trialing')
          AND (subscription_expires_at IS NULL OR subscription_expires_at > now())
          THEN coalesce(access_level_override, plan_access_level,
            CASE WHEN raw_app_meta_data ->> 'access_level' ~ '^[1-5]$' THEN (raw_app_meta_data ->> 'access_level')::integer END,
            CASE WHEN created_at >= '2026-11-24T00:00:00Z'::timestamptz THEN 1 ELSE 5 END)
        ELSE coalesce(CASE WHEN raw_app_meta_data ->> 'access_level' ~ '^[1-5]$' THEN (raw_app_meta_data ->> 'access_level')::integer END,
          CASE WHEN created_at >= '2026-11-24T00:00:00Z'::timestamptz THEN 1 ELSE 5 END)
      END AS effective_level,
      CASE
        WHEN subscription_status IN ('active', 'trialing')
          AND (subscription_expires_at IS NULL OR subscription_expires_at > now())
          THEN coalesce(subscription_expires_at, CASE WHEN raw_app_meta_data ->> 'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
            THEN (raw_app_meta_data ->> 'expires_at')::timestamptz END)
        WHEN coalesce(CASE WHEN raw_app_meta_data ->> 'access_level' ~ '^[1-5]$' THEN (raw_app_meta_data ->> 'access_level')::integer END, 0) >
             CASE WHEN created_at >= '2026-11-24T00:00:00Z'::timestamptz THEN 1 ELSE 5 END
          THEN CASE WHEN raw_app_meta_data ->> 'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
            THEN (raw_app_meta_data ->> 'expires_at')::timestamptz END
        ELSE coalesce(subscription_expires_at, CASE WHEN raw_app_meta_data ->> 'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
          THEN (raw_app_meta_data ->> 'expires_at')::timestamptz END)
      END AS effective_expires_at,
      CASE
        WHEN banned_until IS NOT NULL AND banned_until > now() THEN 'suspended'
        WHEN id = 'ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid THEN 'active'
        WHEN subscription_status IN ('active', 'trialing')
          AND (subscription_expires_at IS NULL OR subscription_expires_at > now()) THEN 'active'
        WHEN coalesce(CASE WHEN raw_app_meta_data ->> 'access_level' ~ '^[1-5]$' THEN (raw_app_meta_data ->> 'access_level')::integer END, 0) >
             CASE WHEN created_at >= '2026-11-24T00:00:00Z'::timestamptz THEN 1 ELSE 5 END
          AND (NOT coalesce(raw_app_meta_data ->> 'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T', false) OR
               (raw_app_meta_data ->> 'expires_at')::timestamptz > now()) THEN 'active'
        WHEN (subscription_status IS NOT NULL AND subscription_status NOT IN ('active', 'trialing'))
          OR subscription_expires_at <= now()
          OR (coalesce(raw_app_meta_data ->> 'expires_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T', false) AND
              (raw_app_meta_data ->> 'expires_at')::timestamptz <= now()) THEN 'expired'
        ELSE 'trial'
      END AS access_status
    FROM source
  ), filtered AS (
    SELECT * FROM effective
    WHERE id <> 'ad46a5e7-af23-4cff-b190-ea6b6140013d'::uuid
      AND (nullif(btrim(p_search), '') IS NULL OR
      position(lower(btrim(p_search)) in lower(coalesce(email, '') || ' ' || display_name)) > 0)
      AND (p_access_level IS NULL OR effective_level = p_access_level)
      AND (nullif(p_access_status, '') IS NULL OR (p_access_status = 'no_subscription' AND plan_id IS NULL) OR access_status = p_access_status)
      AND (p_plan_id IS NULL OR plan_id = p_plan_id)
      AND (p_expires_from IS NULL OR (effective_expires_at AT TIME ZONE 'America/Fortaleza')::date >= p_expires_from)
      AND (p_expires_to IS NULL OR (effective_expires_at AT TIME ZONE 'America/Fortaleza')::date <= p_expires_to)
      AND (nullif(p_profile, '') IS NULL OR
        (p_profile = 'PJ' AND has_pj) OR p_profile = 'PF')
  )
  SELECT
    jsonb_build_object(
      'id', id,
      'email', email,
      'created_at', created_at,
      'last_sign_in_at', last_sign_in_at,
      'banned_until', banned_until,
      'app_metadata', jsonb_build_object(
        'access_level', raw_app_meta_data -> 'access_level',
        'expires_at', raw_app_meta_data -> 'expires_at',
        'ai_monthly_limit', raw_app_meta_data -> 'ai_monthly_limit'
      ),
      'user_metadata', jsonb_build_object('name', raw_user_meta_data -> 'name')
    ),
    count(*) OVER ()
  FROM filtered
  ORDER BY created_at DESC, id
  LIMIT greatest(1, least(coalesce(p_per_page, 50), 100)) + 1
  OFFSET (greatest(1, coalesce(p_page, 1)) - 1) * greatest(1, least(coalesce(p_per_page, 50), 100));
$$;

REVOKE ALL ON FUNCTION public.search_admin_access_users(text, integer, text, uuid, date, date, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_admin_access_users(text, integer, text, uuid, date, date, text, integer, integer) TO service_role;
