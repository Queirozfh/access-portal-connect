import { adminIsUnlocked } from '@/lib/admin-gate.server';
import { recordSecurityEvent } from '@/lib/security-events.server';
import { createFileRoute } from "@tanstack/react-router";
import type { User } from "@supabase/supabase-js";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { agendaGrant, updateAgendaGrant } from "@/lib/agenda-grants.server";
import { isSuspended, updateLegalGrant } from "@/lib/legal-grants.server";
import { legalAccountEntitlement, legalEntitlement } from "@/lib/legal-entitlement";
import { brasiliaDate, dateField, hubSettingsSchema, mayOpenTool } from "@/lib/hub-settings";
import { listIndexHealth, readAdminHubSettings, readHubSettings, readIbgeThroughDatabase, readSgsThroughDatabase, recordIndexObservation, saveHubSettings, searchLegalAccounts } from "@/lib/hub-operations.server";
import { checkLegalAccess, legalAuthClient, legalSessionCookie, readLegalRefresh } from "@/lib/legal-session.server";
import { indexFailureDetails, legalIndexCatalog, loadLegalIndex, validLegalIndexIds, withMonthlyReference } from "@/lib/legal-indices.server";
import { clearRefreshCookie, readRefreshCookie, refreshCookie, rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import laborCalculatorHtml from "@/assets/legal/labor-calculator.html?raw";
import legalDebtEngine from "@/assets/legal/debt-engine.js?raw";
import legalDebtCalculator from "@/assets/legal/debt-calculator.js?raw";
import legalDeadlineCalendarData from "@/assets/legal/deadline-calendars.js?raw";
import legalDeadlineEngine from "@/assets/legal/deadline-engine.js?raw";
import legalInssEngine from "@/assets/legal/inss-engine.js?raw";
import legalWorkbenchScript from "@/assets/legal/workbench.js?raw";

const calculatorBundle = `(() => {\nconst legalIndices = ${JSON.stringify(legalIndexCatalog)};\n${legalDebtEngine}\n${legalDebtCalculator}\n${legalDeadlineCalendarData}\n${legalDeadlineEngine}\n${legalInssEngine}\n${legalWorkbenchScript}\n})();`;

function privateHeaders(cookie?: string) {
  const headers = new Headers({ "Cache-Control": "private, no-store, max-age=0" });
  if (cookie) {
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", legalSessionCookie());
  }
  return headers;
}

function privateJson(body: unknown, status: number, cookie?: string) {
  return Response.json(body, { status, headers: privateHeaders(cookie) });
}

function privateContentHeaders(cookie: string, name: string, value: string) {
  const headers = privateHeaders(cookie);
  headers.set(name, value);
  return headers;
}
async function withLegalSession(
  request: Request,
  adminOnly: boolean,
  handle: (user: User, isAdmin: boolean, cookie: string) => Response | Promise<Response>,
) {
  if (rejectCrossSiteRequest(request)) return privateJson({ error: "Origem inválida." }, 403);
  const refreshToken = readRefreshCookie(request) || readLegalRefresh(request);
  if (!refreshToken) return privateJson({ error: "Entre para acessar as Calculadoras Jurídicas." }, 401);
  const client = legalAuthClient();
  if (!client) return privateJson({ error: "O acesso jurídico está temporariamente indisponível." }, 503);

  const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session || !data.user) {
    return privateJson({ error: "Sua sessão jurídica expirou. Entre novamente." }, 401, clearRefreshCookie());
  }

  const cookie = refreshCookie(data.session.refresh_token);
  try {
    const access = await checkLegalAccess(client, data.user);
    if (!access.allowed) {
      if (adminOnly) await recordSecurityEvent(request, "admin.identity_denied", data.user.id);
      return privateJson({
        error: access.expired ? "Seu acesso às Calculadoras Jurídicas venceu. Solicite a renovação ao administrador."
          : "Esta conta precisa de liberação individual do administrador.",
      }, 403, cookie);
    }
    if (adminOnly) {
      const expiry = data.user.app_metadata?.['expires_at'];
      const expired = typeof expiry === 'string' && (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= Date.now());
      if (!access.isAdmin || expired) {
        await recordSecurityEvent(request, 'admin.identity_denied', data.user.id);
        return privateJson({ error: "Acesso restrito a administradores ativos." }, 403, cookie);
      }
      const sessionCheck = new URL(request.url).searchParams.get('resource') === 'agenda-admin-session';
      if (!sessionCheck && !await adminIsUnlocked(request, data.user, data.session.access_token)) {
        await recordSecurityEvent(request, 'admin.password_required', data.user.id);
        return privateJson({ error: 'Desbloqueie o Admin com sua segunda senha.', code: 'ADMIN_LOCKED' }, 403, cookie);
      }
    }
    return await handle(data.user, access.isAdmin, cookie);
  } catch (cause) {
    console.error("[legal] Could not process authenticated request", cause instanceof Error ? cause.name : "Unknown");
    return privateJson({ error: "Não foi possível concluir a operação no Jurídico. Tente novamente." }, 503, cookie);
  }
}

async function legalAdminIds(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const { data, error } = await supabaseAdmin.from("user_roles")
    .select("user_id").eq("role", "admin").in("user_id", ids);
  if (error) throw new Error("Não foi possível conferir a função das contas.");
  return new Set(data.map(({ user_id }) => user_id));
}

async function listLegalUsers(url: URL, cookie: string, agenda = false) {
  const perPage = 30;
  const page = Number(url.searchParams.get("page") || 1);
  const query = (url.searchParams.get("q") || "").trim();
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000 || query.length > 120) {
    return privateJson({ error: "Página inválida." }, 400, cookie);
  }
  const today = brasiliaDate();
  if (query) {
    const { data, error } = await searchLegalAccounts(query, (page - 1) * perPage);
    if (error) return privateJson({ error: "Não foi possível buscar os usuários." }, 503, cookie);
    const users = data.slice(0, perPage);
    const admins = await legalAdminIds(users.map(row => row.id));
    const agendaGrants = agenda ? await Promise.all(users.map(async ({ id }) => {
      const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
      if (error && error.status !== 404) throw error;
      return agendaGrant(data?.user?.app_metadata ?? {});
    })) : [];
    return privateJson({
      page, nextPage: data.length > perPage ? page + 1 : null,
      users: users.map((row, index) => ({
        id: row.id, email: row.email, name: row.name, isAdmin: admins.has(row.id),
        suspended: Boolean(row.banned_until && Date.parse(row.banned_until) > Date.now()),
        grant: agendaGrants[index] ?? legalEntitlement(row.has_grant, row.grant_details, today),
      })),
    }, 200, cookie);
  }
  const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
  if (error) return privateJson({ error: "Não foi possível carregar as contas." }, 503, cookie);
  const users = data.users;
  const admins = await legalAdminIds(users.map(user => user.id));
  return privateJson({
    page,
    nextPage: users.length === perPage && (!data.total || page * perPage < data.total) ? page + 1 : null,
    users: users.map((user) => ({
      id: user.id,
      email: user.email || "",
      name: typeof user.user_metadata?.["name"] === "string" ? user.user_metadata["name"] : "",
      grant: agenda ? agendaGrant(user.app_metadata) : legalAccountEntitlement(user.app_metadata, today),
      isAdmin: admins.has(user.id),
      suspended: isSuspended(user),
    })),
  }, 200, cookie);
}

const settingsChange = z.union([
  z.object({ version: z.number().int().nonnegative(), settings: hubSettingsSchema }).strict(),
  z.object({ version: z.number().int().nonnegative(), restoreId: z.number().int().positive() }).strict(),
]);

const grantChange = z.object({
  id: z.string().uuid(), enabled: z.boolean(),
  validUntil: dateField.nullable().optional(), reason: z.string().trim().min(1).max(400).optional(),
});

const adminResources = new Set(["admin", "agenda-admin", "agenda-admin-session", "hub-settings", "integrations"]);

export const Route = createFileRoute("/api/public/legal")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const url = new URL(request.url);
        const resource = url.searchParams.get("resource");
        return withLegalSession(request, adminResources.has(resource ?? ""), async (user, isAdmin, cookie) => {
          switch (resource) {
            case "admin":
              return listLegalUsers(url, cookie);
            case "agenda-admin":
              return listLegalUsers(url, cookie, true);
            case "agenda-admin-session":
              return privateJson({ isAdmin: true }, 200, cookie);
            case "hub-settings":
              return privateJson(await readAdminHubSettings(), 200, cookie);
            case "integrations":
              return privateJson({ indices: await listIndexHealth() }, 200, cookie);
            case "indices": {
              const ids = url.searchParams.getAll("index");
              if (!validLegalIndexIds(ids)) return privateJson({ error: "Selecione um índice oficial válido." }, 400, cookie);
              if (!mayOpenTool((await readHubSettings()).tools.debt, isAdmin)) {
                return privateJson({ error: "A calculadora de débitos está indisponível para esta conta." }, 403, cookie);
              }
              const results = await Promise.allSettled(ids.map(id => loadLegalIndex(id, {
                observe: recordIndexObservation, readIbgeFallback: index => readIbgeThroughDatabase(index),
                readSgsThroughDatabase: (series, channel) => readSgsThroughDatabase(series, channel),
              })));
              const failed = ids.filter((_, index) => results[index]?.status === "rejected");
              if (failed.length) {
                console.warn("[legal] Official indices unavailable", failed);
                const names = legalIndexCatalog.filter(index => failed.includes(index.id)).map(index => index.label);
                return privateJson({
                  error: `A consulta oficial de ${names.join(" e ")} está temporariamente indisponível. Tente calcular novamente em instantes.`,
                }, 503, cookie);
              }
              const series = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
              const reference = url.searchParams.get("monthlyReference");
              return privateJson({ series: await Promise.all(series.map(feed =>
                feed.id === reference ? withMonthlyReference(feed) : feed)) }, 200, cookie);
            }
            case "tools":
              return new Response(calculatorBundle, {
                headers: privateContentHeaders(cookie, "Content-Type", "text/javascript; charset=utf-8"),
              });
            case "labor":
              if (url.searchParams.get("embed") !== "1") {
                return new Response(null, { status: 302, headers: privateContentHeaders(cookie, "Location", "/calculadoras-juridicas/index.html") });
              }
              if (!mayOpenTool((await readHubSettings()).tools.labor, isAdmin)) {
                return privateJson({ error: "A calculadora trabalhista está indisponível para esta conta." }, 403, cookie);
              }
              return new Response(laborCalculatorHtml
                .replace("__LEGAL_USER_ID__", user.id)
                .replace("__LEGAL_THEME__", url.searchParams.get("theme") === "light" ? "light" : "dark"), {
                headers: privateContentHeaders(cookie, "Content-Type", "text/html; charset=utf-8"),
              });
            default: {
              const { tools, fees } = await readHubSettings();
              return privateJson({ userId: user.id, isAdmin, workbench: { tools, fees, isAdmin } }, 200, cookie);
            }
          }
        });
      },
      PATCH: ({ request }) => withLegalSession(request, true, async (actor, _isAdmin, cookie) => {
        const body = await request.json().catch(() => null);
        const resource = new URL(request.url).searchParams.get("resource");
        if (resource === "hub-settings") {
          const input = settingsChange.safeParse(body);
          if (!input.success) return privateJson({ error: "Confira os textos, os links HTTPS e a referência da UAD." }, 400, cookie);
          const { version } = input.data;
          const result = await saveHubSettings(actor, version,
            "settings" in input.data ? input.data.settings : null,
            "restoreId" in input.data ? input.data.restoreId : null);
          return privateJson(result.status === 200 ? result.data : { error: result.error }, result.status, cookie);
        }
        const input = grantChange.safeParse(body);
        if (!input.success || input.data.id.toLowerCase() === actor.id.toLowerCase()) {
          return privateJson({ error: "Usuário ou permissão manual inválida." }, 400, cookie);
        }
        const { id, enabled, validUntil, reason } = input.data;
        if (enabled && validUntil && validUntil < brasiliaDate()) {
          return privateJson({ error: "O prazo deve ser hoje ou uma data futura." }, 400, cookie);
        }
        if (resource === "agenda-admin") {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
          if (error && error.status !== 404) throw error;
          if (!data?.user) return privateJson({ error: "Usuário não encontrado." }, 404, cookie);
          const result = await updateAgendaGrant(actor, data.user, {
            enabled, validUntil: validUntil ?? null, reason: reason || "Alteração pelo Admin da Agenda Jurídica",
          });
          return result.status === 200
            ? privateJson(result.data, 200, cookie)
            : privateJson({ error: result.error }, result.status, cookie);
        }
        const result = await updateLegalGrant(actor, id, enabled, reason || "Alteração pelo Admin das Calculadoras Jurídicas", validUntil);
        return result.error
          ? privateJson({ error: result.error }, result.status ?? 503, cookie)
          : privateJson({ enabled: result.enabled, grant: result.grant }, 200, cookie);
      }),
      POST: async ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("resource") === "integrations") {
          return withLegalSession(request, true, async (_actor, _isAdmin, cookie) => {
            const ids = url.searchParams.getAll("index");
            if (ids.length !== 1 || !validLegalIndexIds(ids)) return privateJson({ error: "Selecione uma série oficial." }, 400, cookie);
            try {
              const result = await loadLegalIndex(ids[0]!, {
                force: true, observe: recordIndexObservation, readIbgeFallback: index => readIbgeThroughDatabase(index, true),
                readSgsThroughDatabase: (series, channel) => readSgsThroughDatabase(series, channel, true),
              });
              return privateJson({
                ok: true, lastCompetence: result.last, lastRate: result.values.at(-1)?.[1],
                indices: await listIndexHealth(),
              }, 200, cookie);
            } catch (error) {
              return privateJson({ ok: false, details: indexFailureDetails(error), indices: await listIndexHealth() }, 200, cookie);
            }
          });
        }
        if (rejectCrossSiteRequest(request)) {
          return Response.json({ error: "Origem inválida." }, { status: 403 });
        }
        const refreshToken = readRefreshCookie(request) || readLegalRefresh(request);
        const client = refreshToken ? legalAuthClient() : null;
        if (client && refreshToken) {
          const { data } = await client.auth.refreshSession({ refresh_token: refreshToken });
          if (data.session) await client.auth.signOut({ scope: "local" });
        }
        return new Response(null, { status: 204, headers: privateHeaders(clearRefreshCookie()) });
      },
    },
  },
});
