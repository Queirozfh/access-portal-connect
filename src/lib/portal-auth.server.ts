import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';

export async function portalAuth(request: Request, options: { allowExpired?: boolean } = {}) {
  const bearer = request.headers.get('authorization') || '';
  if (!bearer.startsWith('Bearer ')) return null;
  const token = bearer.slice(7), url = process.env['SUPABASE_URL'], key = process.env['SUPABASE_PUBLISHABLE_KEY'];
  if (!url || !key) throw new Error('A configuração de acesso está indisponível.');
  const client = createClient<Database>(url, key, {
    global: { headers: { Authorization: bearer }, fetch: (input, init) => {
      const headers = new Headers(init?.headers); headers.set('apikey', key);
      return fetch(input, { ...init, headers });
    } }, auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
  });
  const result = await client.auth.getUser(token).catch(() => null);
  if (!result || result.error || !result.data.user) return null;
  const { data } = result;
  if (data.user.banned_until && Date.parse(data.user.banned_until) > Date.now()) return null;
  const { readFinancialEntitlement } = await import('./financial-entitlement.server');
  const entitlement = await readFinancialEntitlement(data.user.id);
  const expired = entitlement.readOnly;
  if (expired && !options.allowExpired) return null;
  return {
    client,
    userId: data.user.id,
    user: data.user,
    expired,
    readOnly: expired,
  };
}
