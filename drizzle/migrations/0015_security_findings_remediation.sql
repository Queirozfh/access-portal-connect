-- Prevent clients from probing role assignments for arbitrary account IDs.
-- SECURITY INVOKER preserves the caller's RLS context; privileged server-side
-- SECURITY DEFINER functions retain their internal role checks.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN _user_id = auth.uid() OR current_user IN ('postgres', 'service_role')
      THEN EXISTS (
        SELECT 1
        FROM public.user_roles
        WHERE user_id = _user_id AND role = _role
      )
    ELSE false
  END
$$;

REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
