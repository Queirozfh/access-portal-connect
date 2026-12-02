CREATE TABLE IF NOT EXISTS public.business_workspace_change_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.business_workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text NOT NULL DEFAULT '',
  action text NOT NULL DEFAULT 'state_updated' CHECK (action IN ('state_updated')),
  change_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS business_workspace_change_log_recent_idx
  ON public.business_workspace_change_log (workspace_id, changed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS business_workspace_state_history_version_idx
  ON public.business_workspace_state_history (workspace_id, saved_at DESC);

ALTER TABLE public.business_workspace_change_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_workspace_change_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.business_workspace_change_log TO authenticated;
GRANT ALL ON public.business_workspace_change_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.business_workspace_change_log_id_seq TO service_role;

DROP POLICY IF EXISTS "workspace members can read change log" ON public.business_workspace_change_log;
CREATE POLICY "workspace members can read change log"
  ON public.business_workspace_change_log FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.business_workspace_members member
    WHERE member.workspace_id = business_workspace_change_log.workspace_id
      AND member.user_id = auth.uid()
  ));

CREATE OR REPLACE FUNCTION public.save_business_workspace_state_with_audit(
  p_workspace_id uuid,
  p_expected_updated_at timestamptz,
  p_json text,
  p_actor_user_id uuid,
  p_actor_email text,
  p_change_summary jsonb
)
RETURNS TABLE(saved boolean, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current public.business_workspace_state%ROWTYPE;
  v_updated_at timestamptz;
BEGIN
  SELECT * INTO v_current
    FROM public.business_workspace_state
   WHERE workspace_id = p_workspace_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_current.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN QUERY SELECT false, v_current.updated_at;
    RETURN;
  END IF;

  v_updated_at := clock_timestamp();
  UPDATE public.business_workspace_state
     SET json = p_json, updated_at = v_updated_at
   WHERE workspace_id = p_workspace_id;

  INSERT INTO public.business_workspace_change_log
    (workspace_id, actor_user_id, actor_email, change_summary, changed_at)
  VALUES
    (p_workspace_id, p_actor_user_id, left(coalesce(p_actor_email, ''), 255), coalesce(p_change_summary, '[]'::jsonb), v_updated_at);

  RETURN QUERY SELECT true, v_updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.save_business_workspace_state_with_audit(uuid, timestamptz, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_business_workspace_state_with_audit(uuid, timestamptz, text, uuid, text, jsonb) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'business_workspace_change_log'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.business_workspace_change_log;
  END IF;
END;
$$;
