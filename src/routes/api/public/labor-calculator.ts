import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import laborCalculatorHtml from '@/assets/legal/labor-calculator.html?raw';

export const Route = createFileRoute('/api/public/labor-calculator')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await portalAuth(request, { allowExpired: true });
        if (!auth) {
          return Response.json({ error: 'Entre novamente para abrir a calculadora trabalhista.' }, { status: 403 });
        }

        const grants = auth.user.app_metadata?.['manual_feature_grants'];
        if (!Array.isArray(grants) || !grants.includes('legal.calculators')) {
          const { data: isAdmin, error } = await auth.client.rpc('has_role', {
            _user_id: auth.userId,
            _role: 'admin',
          });
          if (error) {
            return Response.json({ error: 'Não foi possível confirmar a permissão da conta.' }, { status: 503 });
          }
          if (!isAdmin) {
            return Response.json({ error: 'Esta calculadora requer liberação individual do administrador.' }, { status: 403 });
          }
        }

        return new Response(laborCalculatorHtml, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      },
    },
  },
});
