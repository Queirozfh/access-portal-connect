CREATE TABLE IF NOT EXISTS public.hub_ibge_requests (
  index_id text PRIMARY KEY CHECK (index_id IN ('ipca', 'inpc')),
  request_id bigint NOT NULL,
  requested_at timestamptz NOT NULL
);
ALTER TABLE public.hub_ibge_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hub_ibge_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.read_official_ibge(p_index text, p_force boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  job public.hub_ibge_requests%ROWTYPE;
  reply net._http_response%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  endpoint text;
BEGIN
  endpoint := CASE p_index
    WHEN 'ipca' THEN 'https://servicodados.ibge.gov.br/api/v3/agregados/1737/periodos/all/variaveis/63?localidades=N1%5B1%5D'
    WHEN 'inpc' THEN 'https://servicodados.ibge.gov.br/api/v3/agregados/1736/periodos/all/variaveis/44?localidades=N1%5B1%5D'
  END;
  IF endpoint IS NULL THEN
    RAISE EXCEPTION 'Série IBGE inválida' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(46470, CASE WHEN p_index = 'ipca' THEN 1737 ELSE 1736 END);
  SELECT * INTO job FROM public.hub_ibge_requests WHERE index_id = p_index;
  IF FOUND THEN
    SELECT * INTO reply FROM net._http_response WHERE id = job.request_id;
    IF job.requested_at > now_at - interval '1 minute'
       OR (NOT p_force AND reply.status_code = 200 AND job.requested_at > now_at - interval '15 minutes') THEN
      IF reply.status_code = 200 AND length(reply.content) BETWEEN 1 AND 200000 THEN
        RETURN jsonb_build_object('state', 'ready', 'payload', reply.content::jsonb);
      ELSIF reply.id IS NULL AND job.requested_at > now_at - interval '10 seconds' THEN
        RETURN jsonb_build_object('state', 'pending');
      END IF;
      RETURN jsonb_build_object('state', 'failed');
    END IF;
  END IF;

  INSERT INTO public.hub_ibge_requests(index_id, request_id, requested_at)
  VALUES (p_index, net.http_get(
    url := endpoint, headers := '{"Accept":"application/json"}'::jsonb, timeout_milliseconds := 7000
  ), now_at)
  ON CONFLICT (index_id) DO UPDATE SET request_id = EXCLUDED.request_id, requested_at = EXCLUDED.requested_at;
  RETURN jsonb_build_object('state', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.read_official_ibge(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_official_ibge(text, boolean) TO service_role;
