CREATE TABLE IF NOT EXISTS public.hub_settings_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  previous_version bigint NOT NULL UNIQUE CHECK (previous_version >= 0),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 16384),
  uad_effective_on date,
  created_by uuid NOT NULL,
  actor_email text NOT NULL,
  restored_from bigint REFERENCES public.hub_settings_versions(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hub_index_health (
  index_id text PRIMARY KEY CHECK (index_id ~ '^[a-z0-9-]{1,30}$'),
  checked_at timestamptz NOT NULL,
  ok boolean NOT NULL,
  last_success_at timestamptz,
  last_competence text CHECK (last_competence ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  last_channel text CHECK (char_length(last_channel) <= 40)
);

ALTER TABLE public.hub_settings_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hub_index_health ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_settings_versions, public.hub_index_health FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.hub_settings_versions TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.hub_index_health TO service_role;
GRANT USAGE ON SEQUENCE public.hub_settings_versions_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.record_hub_index_check(
  p_index_id text, p_checked_at timestamptz, p_competence text, p_channel text
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  INSERT INTO public.hub_index_health AS health
    (index_id, checked_at, ok, last_success_at, last_competence, last_channel)
  VALUES (p_index_id, p_checked_at, p_competence IS NOT NULL,
    CASE WHEN p_competence IS NOT NULL THEN p_checked_at END, p_competence, p_channel)
  ON CONFLICT (index_id) DO UPDATE SET
    checked_at = GREATEST(health.checked_at, EXCLUDED.checked_at),
    ok = CASE WHEN EXCLUDED.checked_at >= health.checked_at THEN EXCLUDED.ok ELSE health.ok END,
    last_success_at = GREATEST(health.last_success_at, EXCLUDED.last_success_at),
    last_competence = CASE WHEN EXCLUDED.last_success_at >= COALESCE(health.last_success_at, '-infinity'::timestamptz)
      THEN EXCLUDED.last_competence ELSE health.last_competence END,
    last_channel = CASE WHEN EXCLUDED.last_success_at >= COALESCE(health.last_success_at, '-infinity'::timestamptz)
      THEN EXCLUDED.last_channel ELSE health.last_channel END;
$$;

-- O papel de serviço usa esta projeção sem precisar de SELECT em auth.users.
CREATE OR REPLACE FUNCTION public.search_legal_admin_accounts(p_query text, p_offset integer)
RETURNS TABLE (
  id uuid, email text, name text, banned_until timestamptz, has_grant boolean, grant_details jsonb
)
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.id, COALESCE(u.email, ''), COALESCE(u.raw_user_meta_data->>'name', ''), u.banned_until,
    COALESCE(u.raw_app_meta_data->'manual_feature_grants' @> '["legal.calculators"]'::jsonb, false),
    u.raw_app_meta_data->'legal_calculator_grant'
  FROM auth.users u
  WHERE strpos(lower(COALESCE(u.email, '')), lower(left(btrim(p_query), 120))) > 0
    OR strpos(lower(COALESCE(u.raw_user_meta_data->>'name', '')), lower(left(btrim(p_query), 120))) > 0
  ORDER BY lower(COALESCE(u.email, '')), u.id
  LIMIT 31 OFFSET greatest(0, least(300000, p_offset));
$$;

REVOKE ALL ON FUNCTION public.record_hub_index_check(text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_legal_admin_accounts(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_hub_index_check(text, timestamptz, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.search_legal_admin_accounts(text, integer) TO service_role;
NOTIFY pgrst, 'reload schema';
