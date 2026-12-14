import { createFileRoute } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isSuspended, LEGAL_FEATURE, manualFeatures, updateLegalGrant } from "@/lib/legal-grants.server";
import { checkLegalAccess, legalAuthClient, legalSessionCookie, readLegalRefresh } from "@/lib/legal-session.server";
import { legalIndexCatalog, loadLegalIndex, validLegalIndexIds } from "@/lib/legal-indices.server";
import { rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import laborCalculatorHtml from "@/assets/legal/labor-calculator.html?raw";
import legalDebtEngine from "@/assets/legal/debt-engine.js?raw";
import legalDebtCalculator from "@/assets/legal/debt-calculator.js?raw";
import legalDeadlineCalendarData from "@/assets/legal/deadline-calendars.js?raw";
import legalDeadlineEngine from "@/assets/legal/deadline-engine.js?raw";
import legalInssEngine from "@/assets/legal/inss-engine.js?raw";
import legalWorkbenchScript from "@/assets/legal/workbench.js?raw";

const calculatorBundle = `(() => {\nconst legalIndices = ${JSON.stringify(legalIndexCatalog)};\n${legalDebtEngine}\n${legalDebtCalculator}\n${legalDeadlineCalendarData}\n${legalDeadlineEngine}\n${legalInssEngine}\n${legalWorkbenchScript}\n})();`;

function privateHeaders(cookie: string) {
  return { "Cache-Control": "private, no-store, max-age=0", "Set-Cookie": cookie };
}

function privateJson(body: unknown, status: number, cookie?: string) {
  const headers = { "Cache-Control": "private, no-store, max-age=0", ...(cookie ? { "Set-Cookie": cookie } : {}) };
  return Response.json(body, { status, headers });
}

async function withLegalSession(
  request: Request,
  adminOnly: boolean,
  handle: (user: User, isAdmin: boolean, cookie: string) => Response | Promise<Response>,
) {
  if (rejectCrossSiteRequest(request)) return privateJson({ error: "Origem inválida." }, 403);
  const refreshToken = readLegalRefresh(request);
  if (!refreshToken) return privateJson({ error: "Entre para acessar as Calculadoras Jurídicas." }, 401);
  const client = legalAuthClient();
  if (!client) return privateJson({ error: "O acesso jurídico está temporariamente indisponível." }, 503);

  const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session || !data.user) {
    return privateJson({ error: "Sua sessão jurídica expirou. Entre novamente." }, 401, legalSessionCookie());
  }

  const cookie = legalSessionCookie(data.session.refresh_token);
  try {
    const access = await checkLegalAccess(client, data.user);
    if (!access.allowed) {
      return privateJson({ error: "Esta conta precisa de liberação individual do administrador." }, 403, legalSessionCookie());
    }
    if (adminOnly && !access.isAdmin) return privateJson({ error: "Acesso restrito a administradores." }, 403, cookie);
    return await handle(data.user, access.isAdmin, cookie);
  } catch (cause) {
    console.error("[legal] Could not process authenticated request", cause instanceof Error ? cause.name : "Unknown");
    return privateJson({ error: "Não foi possível concluir a operação no Jurídico. Tente novamente." }, 503, cookie);
  }
}

async function listLegalUsers(url: URL, cookie: string) {
  const perPage = 30;
  const page = Number(url.searchParams.get("page") || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000) {
    return privateJson({ error: "Página inválida." }, 400, cookie);
  }
  const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
  if (error) return privateJson({ error: "Não foi possível carregar as contas." }, 503, cookie);
  const users = data.users;
  const { data: roles, error: roleError } = users.length
    ? await supabaseAdmin.from("user_roles").select("user_id").eq("role", "admin").in("user_id", users.map(({ id }) => id))
    : { data: [], error: null };
  if (roleError) return privateJson({ error: "Não foi possível conferir as funções das contas." }, 503, cookie);
  const admins = new Set(roles.map(({ user_id }) => user_id));
  return privateJson({
    page,
    nextPage: users.length === perPage && (!data.total || page * perPage < data.total) ? page + 1 : null,
    users: users.map((user) => ({
      id: user.id,
      email: user.email || "",
      name: typeof user.user_metadata?.["name"] === "string" ? user.user_metadata["name"] : "",
      enabled: manualFeatures(user).includes(LEGAL_FEATURE),
      isAdmin: admins.has(user.id),
      suspended: isSuspended(user),
    })),
  }, 200, cookie);
}

export const Route = createFileRoute("/api/public/legal")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const url = new URL(request.url);
        const resource = url.searchParams.get("resource");
        return withLegalSession(request, resource === "admin", async (user, isAdmin, cookie) => {
          switch (resource) {
            case "admin":
              return listLegalUsers(url, cookie);
            case "indices": {
              const ids = url.searchParams.getAll("index");
              if (!validLegalIndexIds(ids)) return privateJson({ error: "Selecione um índice oficial válido." }, 400, cookie);
              const results = await Promise.allSettled(ids.map(loadLegalIndex));
              const failed = ids.filter((_, index) => results[index]?.status === "rejected");
              if (failed.length) {
                console.warn("[legal] Official indices unavailable", failed);
                const names = legalIndexCatalog.filter(index => failed.includes(index.id)).map(index => index.label);
                return privateJson({
                  error: `A consulta oficial de ${names.join(" e ")} está temporariamente indisponível. Tente calcular novamente em instantes.`,
                }, 503, cookie);
              }
              const series = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
              return privateJson({ series }, 200, cookie);
            }
            case "tools":
              return new Response(calculatorBundle, {
                headers: { ...privateHeaders(cookie), "Content-Type": "text/javascript; charset=utf-8" },
              });
            case "labor":
              if (url.searchParams.get("embed") !== "1") {
                return new Response(null, { status: 302, headers: { ...privateHeaders(cookie), Location: "/calculadoras-juridicas/index.html" } });
              }
              return new Response(laborCalculatorHtml
                .replace("__LEGAL_USER_ID__", user.id)
                .replace("__LEGAL_THEME__", url.searchParams.get("theme") === "light" ? "light" : "dark"), {
                headers: { ...privateHeaders(cookie), "Content-Type": "text/html; charset=utf-8" },
              });
            default:
              return privateJson({ userId: user.id, isAdmin }, 200, cookie);
          }
        });
      },
      PATCH: ({ request }) => withLegalSession(request, true, async (actor, _isAdmin, cookie) => {
        const body = await request.json().catch(() => null);
        if (typeof body?.id !== "string" ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id) ||
          body.id.toLowerCase() === actor.id.toLowerCase() || typeof body.enabled !== "boolean") {
          return privateJson({ error: "Usuário ou permissão manual inválida." }, 400, cookie);
        }
        const result = await updateLegalGrant(actor, body.id, body.enabled, "Alteração pelo Admin das Calculadoras Jurídicas");
        return result.error
          ? privateJson({ error: result.error }, result.status ?? 503, cookie)
          : privateJson({ enabled: result.enabled }, 200, cookie);
      }),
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
