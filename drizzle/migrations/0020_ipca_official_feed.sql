CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
REVOKE USAGE ON SCHEMA net FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.hub_ipca_request (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  request_id bigint,
  requested_at timestamptz
);
ALTER TABLE public.hub_ipca_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hub_ipca_request FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.hub_ipca_request (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.read_official_ipca(p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  job public.hub_ipca_request%ROWTYPE;
  reply net._http_response%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO STRICT job FROM public.hub_ipca_request WHERE singleton FOR UPDATE;
  IF job.request_id IS NOT NULL THEN
    SELECT * INTO reply FROM net._http_response WHERE id = job.request_id;
    IF job.requested_at > now_at - interval '1 minute'
       OR (NOT p_force AND reply.status_code = 200 AND job.requested_at > now_at - interval '15 minutes') THEN
      IF reply.status_code = 200 AND length(reply.content) BETWEEN 1 AND 200000 THEN
        RETURN jsonb_build_object('state', 'ready', 'payload', reply.content::jsonb, 'fetchedAt', reply.created);
      ELSIF reply.id IS NOT NULL THEN
        RETURN jsonb_build_object('state', 'failed');
      END IF;
      IF job.requested_at > now_at - interval '10 seconds' THEN
        RETURN jsonb_build_object('state', 'pending');
      END IF;
      RETURN jsonb_build_object('state', 'failed');
    END IF;
  END IF;

  UPDATE public.hub_ipca_request
  SET request_id = net.http_get(
    url := 'https://servicodados.ibge.gov.br/api/v3/agregados/1737/periodos/all/variaveis/63?localidades=N1%5B1%5D',
    headers := '{"Accept":"application/json"}'::jsonb,
    timeout_milliseconds := 7000
  ), requested_at = now_at
  WHERE singleton;
  RETURN jsonb_build_object('state', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.read_official_ipca(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_official_ipca(boolean) TO service_role;
