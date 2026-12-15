CREATE TABLE IF NOT EXISTS public.hub_sgs_requests (
  series_code integer NOT NULL,
  channel text NOT NULL CHECK (channel IN ('odata', 'bcdata')),
  request_id bigint NOT NULL,
  requested_at timestamptz NOT NULL,
  PRIMARY KEY (series_code, channel)
);
ALTER TABLE public.hub_sgs_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hub_sgs_requests FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.read_official_sgs(p_series integer, p_channel text, p_force boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  job public.hub_sgs_requests%ROWTYPE;
  reply net._http_response%ROWTYPE;
  now_at timestamptz := clock_timestamp();
  endpoint text;
BEGIN
  IF p_series IS NULL OR p_series NOT IN (7478, 189, 190, 191, 192, 225, 193, 7811, 4390, 4391, 29543)
     OR p_channel IS NULL OR p_channel NOT IN ('odata', 'bcdata') THEN
    RAISE EXCEPTION 'Série ou canal SGS inválido' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(46468 + CASE WHEN p_channel = 'odata' THEN 0 ELSE 1 END, p_series);
  SELECT * INTO job FROM public.hub_sgs_requests WHERE series_code = p_series AND channel = p_channel;
  IF FOUND THEN
    SELECT * INTO reply FROM net._http_response WHERE id = job.request_id;
    IF job.requested_at > now_at - interval '1 minute'
       OR (NOT p_force AND reply.status_code = 200 AND job.requested_at > now_at - interval '15 minutes') THEN
      IF reply.status_code = 200 AND length(reply.content) BETWEEN 1 AND 300000 THEN
        RETURN jsonb_build_object('state', 'ready', 'payload', reply.content::jsonb);
      ELSIF reply.id IS NULL AND job.requested_at > now_at - interval '10 seconds' THEN
        RETURN jsonb_build_object('state', 'pending');
      END IF;
      RETURN jsonb_build_object('state', 'failed');
    END IF;
  END IF;

  IF p_channel = 'odata' THEN
    endpoint := 'https://www3.bcb.gov.br/sgspub/rest/odata/Valores?%24filter=CodigoSerie%20eq%20' || p_series
      || '%20and%20Data%20ge%201994-07-01%20and%20Data%20le%20' || to_char(now_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD')
      || '&%24orderby=Data%20asc&%24top=2000&%24count=true';
  ELSE
    endpoint := 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.' || p_series || '/dados?formato=json&dataInicial=01/07/1994';
  END IF;

  INSERT INTO public.hub_sgs_requests(series_code, channel, request_id, requested_at)
  VALUES (p_series, p_channel, net.http_get(
    url := endpoint, headers := '{"Accept":"application/json"}'::jsonb, timeout_milliseconds := 7000
  ), now_at)
  ON CONFLICT (series_code, channel) DO UPDATE SET request_id = EXCLUDED.request_id, requested_at = EXCLUDED.requested_at;
  RETURN jsonb_build_object('state', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.read_official_sgs(integer, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_official_sgs(integer, text, boolean) TO service_role;
