import { createFileRoute } from '@tanstack/react-router';
import { adminUnlockCookie } from '@/lib/admin-gate.server';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { legalSessionCookie } from '@/lib/legal-session.server';
import { clearRefreshCookie, readRefreshCookie, rejectCrossSiteRequest } from '@/lib/session-cookie.server';

export const Route = createFileRoute('/api/public/logout')({
  server: { handlers: { POST: async ({ request }) => {
    const headers = new Headers({ 'Cache-Control': 'no-store' });
    if (rejectCrossSiteRequest(request)) return Response.json({ error: 'Origem inválida.' }, { status: 403, headers });
    headers.append('Set-Cookie', clearRefreshCookie());
    headers.append('Set-Cookie', adminUnlockCookie());
    headers.append('Set-Cookie', legalSessionCookie());
    const refreshToken = readRefreshCookie(request);
    const url = process.env['SUPABASE_URL'], key = process.env['SUPABASE_PUBLISHABLE_KEY'];
    if (refreshToken && url && key) {
      const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const refreshed = await client.auth.refreshSession({ refresh_token: refreshToken }).catch(() => null);
      if (refreshed?.data.session) await client.auth.signOut({ scope: 'local' }).catch(() => null);
    }
    return new Response(null, { status: 204, headers });
  } } },
});
