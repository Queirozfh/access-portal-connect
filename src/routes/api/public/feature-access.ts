import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import { ACCESS_FEATURE_IDS, accessPolicyForUser } from '@/lib/access-control';
import laborCalculatorHtml from '@/assets/legal/labor-calculator.html?raw';

export const Route = createFileRoute('/api/public/feature-access')({
  server: { handlers: { GET: async ({ request }) => {
    const auth = await portalAuth(request, { allowExpired: true });
    if (!auth) return Response.json({ error: 'Entre novamente para consultar suas permissões.' }, { status: 403 });
    const { data: isAdmin, error: roleError } = await auth.client.rpc('has_role', { _user_id: auth.userId, _role: 'admin' });
    if (roleError) return Response.json({ error: 'Não foi possível conferir o perfil da conta.' }, { status: 503 });
    if (new URL(request.url).searchParams.get('resource') === 'labor-calculator') {
      if (!isAdmin) {
        try {
          const access = await accessPolicyForUser(auth.userId);
          if (!access.features.includes('legal.calculators')) {
            return Response.json({ error: 'Esta calculadora requer liberação individual do administrador.' }, { status: 403 });
          }
        } catch {
          return Response.json({ error: 'Não foi possível confirmar a liberação da calculadora.' }, { status: 503 });
        }
      }
      return new Response(laborCalculatorHtml, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:; img-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'",
        },
      });
    }
    if (isAdmin) return Response.json({ level: 5, features: [...ACCESS_FEATURE_IDS, 'legal.calculators'], admin: true, readOnly: Boolean(auth.readOnly) });
    try {
      const access = await accessPolicyForUser(auth.userId);
      return Response.json({ ...access, admin: false, readOnly: Boolean(auth.readOnly) });
    } catch {
      return Response.json({ error: 'Não foi possível consultar o nível de acesso.' }, { status: 503 });
    }
  } } },
});
