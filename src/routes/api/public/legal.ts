import { createFileRoute } from "@tanstack/react-router";
import { checkLegalAccess, legalAuthClient, legalSessionCookie, readLegalRefresh } from "@/lib/legal-session.server";
import { rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import laborCalculatorHtml from "@/assets/legal/labor-calculator.html?raw";
import legalWorkbenchScript from "@/assets/legal/workbench.js?raw";

function privateHeaders(cookie: string) {
  return { "Cache-Control": "private, no-store, max-age=0", "Set-Cookie": cookie };
}

export const Route = createFileRoute("/api/public/legal")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (rejectCrossSiteRequest(request)) {
          return Response.json({ error: "Origem inválida." }, { status: 403 });
        }
        const refreshToken = readLegalRefresh(request);
        if (!refreshToken) {
          return Response.json({ error: "Entre para acessar as Calculadoras Jurídicas." }, { status: 401 });
        }

        const client = legalAuthClient();
        if (!client) {
          return Response.json({ error: "O acesso jurídico está temporariamente indisponível." }, { status: 503 });
        }
        const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
        if (error || !data.session || !data.user) {
          return Response.json({ error: "Sua sessão jurídica expirou. Entre novamente." }, {
            status: 401, headers: privateHeaders(legalSessionCookie()),
          });
        }

        const headers = privateHeaders(legalSessionCookie(data.session.refresh_token));
        try {
          if (!(await checkLegalAccess(client, data.user))) {
            return Response.json({ error: "Esta conta precisa de liberação individual do administrador." }, {
              status: 403, headers: privateHeaders(legalSessionCookie()),
            });
          }
        } catch {
          return Response.json({ error: "Não foi possível conferir a liberação desta conta." }, { status: 503, headers });
        }

        switch (new URL(request.url).searchParams.get("resource")) {
          case "tools":
            return new Response(legalWorkbenchScript, {
              headers: { ...headers, "Content-Type": "text/javascript; charset=utf-8" },
            });
          case "labor":
            return new Response(laborCalculatorHtml, {
              headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
            });
          default:
            return Response.json({ userId: data.user.id }, { headers });
        }
      },
      POST: async ({ request }) => {
        if (rejectCrossSiteRequest(request)) {
          return Response.json({ error: "Origem inválida." }, { status: 403 });
        }
        const refreshToken = readLegalRefresh(request);
        const client = refreshToken ? legalAuthClient() : null;
        if (client && refreshToken) {
          const { data } = await client.auth.refreshSession({ refresh_token: refreshToken });
          if (data.session) await client.auth.signOut({ scope: "local" });
        }
        return new Response(null, { status: 204, headers: privateHeaders(legalSessionCookie()) });
      },
    },
  },
});
