import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { aiMonth, MONTHLY_AI_LIMIT } from "@/lib/ai-quota";
import {
  ACCESS_ADMIN_USER_ID,
  ACCESS_POLICY_VERSION,
  ACCESS_FEATURE_IDS,
  defaultAccessFeatures,
  defaultUserAccessLevel,
} from "@/lib/access-control";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function requireAdmin(request: Request) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (token.split(".").length !== 3) return null;
  const url = process.env["SUPABASE_URL"]!,
    key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  const sb = createClient<Database>(url, key, {
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.getClaims(token);
  if (error || !data?.claims?.sub) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(String(data.claims.sub));
  const bannedUntil = userData.user?.banned_until ? new Date(userData.user.banned_until).getTime() : 0;
  if (userError || !userData.user || bannedUntil > Date.now()) return null;
  const { data: ok } = await sb.rpc("has_role", { _user_id: data.claims.sub, _role: "admin" });
  return ok ? data.claims.sub : null;
}

export const Route = createFileRoute("/api/public/admin-users")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const adminId = await requireAdmin(request);
        if (!adminId) return json({ error: "Acesso negado." }, 403);
        let body: {
          action?: string;
          amount?: number;
          unit?: string;
          email?: string;
          password?: string;
          id?: string;
          notification_key?: string;
          name?: string;
          enabled?: boolean;
          access_level?: number;
          policies?: Array<{ level: number; features: string[] }>;
          limit?: number;
          page?: number;
          per_page?: number;
        };
        try {
          body = await request.json();
        } catch {
          return json({ error: "Pedido inválido." }, 400);
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const a = supabaseAdmin.auth.admin;
        const email = String(body.email || "")
          .trim()
          .toLowerCase();
        const password = String(body.password || "");
        const id = String(body.id || "");
        const name = String(body.name || "")
          .trim()
          .slice(0, 60);
        const blank = (titular: string) =>
          JSON.stringify({
            v: 1,
            titular: titular || "Eu",
            people: [],
            incomes: [],
            bills: [],
            purchases: [],
            received: [],
            hidden: [],
          });
        const readState = async (uid: string) => {
          const { data } = await supabaseAdmin.from("app_state").select("json").eq("id", uid).maybeSingle();
          try {
            return data ? JSON.parse(data.json) : null;
          } catch {
            return null;
          }
        };
        const writeState = (uid: string, j: string) =>
          supabaseAdmin.from("app_state").upsert({ id: uid, json: j, updated_at: new Date().toISOString() });
        switch (body.action) {
          case "dismiss-plan-notification": {
            const notificationKey = String(body.notification_key || "").trim();
            if (!notificationKey || notificationKey.length > 400 || /[\u0000-\u001f]/.test(notificationKey))
              return json({ error: "Notificação inválida." }, 400);
            const { data: adminUser, error: adminUserError } = await a.getUserById(adminId);
            if (adminUserError || !adminUser.user)
              return json({ error: "Não foi possível atualizar as notificações." }, 503);
            const metadata = { ...((adminUser.user.app_metadata || {}) as Record<string, unknown>) };
            const dismissed = Array.isArray(metadata["dismissed_plan_request_keys"])
              ? (metadata["dismissed_plan_request_keys"] as unknown[]).filter((key): key is string => typeof key === "string")
              : [];
            const updated = [...new Set([...dismissed, notificationKey])].slice(-500);
            const { error } = await a.updateUserById(adminId, {
              app_metadata: { ...metadata, dismissed_plan_request_keys: updated },
            });
            if (error) return json({ error: "Não foi possível dispensar esta notificação." }, 503);
            return json({ ok: true });
          }
          case "customer-management-list": {
            const [{ data: userPage, error: userError }, { data: subscriptions, error: subscriptionError },
              { data: plans, error: planError }, { data: orders, error: orderError }] = await Promise.all([
              a.listUsers({ perPage: 1000 }),
              supabaseAdmin.from("user_subscriptions").select("user_id, plan_id, status, started_at, expires_at, pending_plan_id, pending_requested_at"),
              supabaseAdmin.from("subscription_plans").select("id, name, access_level, duration_days, price_cents, is_free"),
              supabaseAdmin.from("payment_orders").select("user_id, plan_name, amount_cents, duration_days, status, paid_at, created_at, order_nsu, transaction_nsu, checkout_url")
                .order("created_at", { ascending: false }).limit(10000),
            ]);
            if (userError || subscriptionError || planError || orderError)
              return json({ error: "Não foi possível carregar clientes e assinaturas." }, 503);
            const planById = new Map((plans || []).map((plan) => [plan.id, plan]));
            const subscriptionByUser = new Map((subscriptions || []).map((sub) => [sub.user_id, sub]));
            const historyByUser = new Map<string, typeof orders>();
            for (const order of orders || []) {
              const current = historyByUser.get(order.user_id) || [];
              current.push(order);
              historyByUser.set(order.user_id, current);
            }
            const clients = userPage.users.filter((user) => user.id !== adminId).map((user) => {
              const sub = subscriptionByUser.get(user.id);
              const plan = sub?.plan_id ? planById.get(sub.plan_id) : null;
              const history = (historyByUser.get(user.id) || []).map((order) => ({
                order_nsu: order.order_nsu,
                plan_name: order.plan_name,
                amount_cents: order.amount_cents,
                status: order.status,
                paid_at: order.paid_at,
                created_at: order.created_at,
                transaction_nsu: order.transaction_nsu,
                checkout_url: order.checkout_url,
              }));
              const paidCount = history.filter((entry) => entry.status === "paid").length;
              const expiry = sub?.expires_at || null;
              const isActive = Boolean(sub && ["active", "trialing"].includes(sub.status) && (!expiry || Date.parse(expiry) > Date.now()));
              return {
                id: user.id,
                email: user.email || "",
                name: typeof user.user_metadata?.["name"] === "string" ? user.user_metadata["name"] : "",
                created_at: user.created_at,
                banned: Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now()),
                status: sub?.status || "sem_assinatura",
                active: isActive,
                plan: plan ? { id: plan.id, name: plan.name, access_level: plan.access_level, duration_days: plan.duration_days, price_cents: plan.price_cents } : null,
                pending_plan: sub?.pending_plan_id ? planById.get(sub.pending_plan_id) || null : null,
                pending_requested_at: sub?.pending_requested_at || null,
                expires_at: expiry,
                started_at: sub?.started_at || null,
                paid_subscription_count: paidCount,
                total_payment_orders: history.length,
                payment_history: history.slice(0, 30),
              };
            });
            return json({ clients, plans: plans || [] });
          }
          case "invite-customer": {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255)
              return json({ error: "Informe um e-mail válido." }, 400);
            if (!name) return json({ error: "Informe o nome do cliente." }, 400);
            const appUrl = process.env["PUBLIC_APP_URL"]?.trim();
            let redirectTo: string | undefined;
            if (appUrl) {
              try {
                const url = new URL(appUrl);
                if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
                  return json({ error: "A URL pública do aplicativo não está configurada corretamente." }, 503);
                redirectTo = `${url.toString().replace(/\/$/, "")}/meu-patrimonio/index.html`;
              } catch { return json({ error: "A URL pública do aplicativo não está configurada corretamente." }, 503); }
            }
            const { data, error } = await a.inviteUserByEmail(email, {
              data: { name },
              ...(redirectTo ? { redirectTo } : {}),
            });
            if (error || !data.user) return json({ error: /already|registered/i.test(error?.message || "") ? "Este e-mail já possui cadastro." : "Não foi possível enviar o convite. Confira a configuração de e-mail do Supabase." }, 400);
            const currentMetadata = (data.user.app_metadata || {}) as Record<string, unknown>;
            const [{ error: stateError }, { error: metadataError }] = await Promise.all([
              writeState(data.user.id, blank(name)),
              a.updateUserById(data.user.id, { app_metadata: { ...currentMetadata, access_level: 1 } }),
            ]);
            if (stateError || metadataError) {
              await a.deleteUser(data.user.id);
              await supabaseAdmin.from("app_state").delete().eq("id", data.user.id);
              return json({ error: "O convite foi iniciado, mas não foi possível preparar o perfil. Tente novamente." }, 503);
            }
            return json({ ok: true, email, name });
          }
          case "cancel-subscription": {
            if (!/^[0-9a-f-]{36}$/i.test(id) || id === adminId)
              return json({ error: "Cliente inválido." }, 400);
            const now = new Date().toISOString();
            const { data: sub, error: subError } = await supabaseAdmin.from("user_subscriptions")
              .select("user_id").eq("user_id", id).maybeSingle();
            if (subError) return json({ error: "Não foi possível consultar a assinatura." }, 503);
            if (!sub) return json({ error: "Este cliente não possui assinatura para cancelar." }, 404);
            const { error: orderError } = await supabaseAdmin.from("payment_orders")
              .update({ status: "canceled", capture_method: "admin_canceled", updated_at: now })
              .eq("user_id", id).eq("status", "pending");
            if (orderError) return json({ error: "Não foi possível encerrar os pedidos de pagamento pendentes." }, 503);
            const { error: cancelError } = await supabaseAdmin.from("user_subscriptions").update({
              status: "canceled", expires_at: now, pending_plan_id: null, pending_requested_at: null, updated_at: now,
            }).eq("user_id", id);
            if (cancelError) return json({ error: "Não foi possível cancelar a assinatura." }, 503);
            const { data: target } = await a.getUserById(id);
            if (target.user) {
              const metadata: Record<string, unknown> = { ...((target.user.app_metadata || {}) as Record<string, unknown>), expires_at: now };
              delete metadata["provisional_access_level"];
              delete metadata["provisional_access_expires_at"];
              delete metadata["provisional_payment_order_id"];
              const { error: metaError } = await a.updateUserById(id, { app_metadata: metadata });
              if (metaError) return json({ error: "Assinatura cancelada, mas a sincronização do acesso precisa ser repetida." }, 503);
            }
            return json({ ok: true, canceledAt: now });
          }
          case "list": {
            const page = Number.isSafeInteger(body.page) ? Math.max(1, Math.min(100000, Number(body.page))) : 1;
            const perPage = Number.isSafeInteger(body.per_page) ? Math.max(10, Math.min(100, Number(body.per_page))) : 50;
            const { data, error } = await a.listUsers({ perPage: perPage + 1, page });
            if (error) return json({ error: error.message }, 500);
            const pageUsers = data.users.slice(0, perPage);
            const hasMoreUsers = data.users.length > perPage;
            const [permissions, usage, accountSubscriptions, availablePlans] = await Promise.all([
              supabaseAdmin.from("ai_account_access").select("user_id, enabled"),
              supabaseAdmin.from("ai_monthly_usage").select("user_id, used").eq("month", aiMonth()),
              supabaseAdmin.from("user_subscriptions").select("user_id, plan_id, status, started_at, expires_at, access_level_override, pending_plan_id, pending_requested_at"),
              supabaseAdmin.from("subscription_plans").select("id, name, access_level, duration_days, price_cents, is_free"),
            ]);
            if (permissions.error || usage.error || accountSubscriptions.error || availablePlans.error)
              return json({ error: "Não foi possível consultar acessos, assinaturas e consumo de IA." }, 503);
            const aiPermissions = new Map((permissions.data || []).map((row) => [row.user_id, row.enabled]));
            const aiUsage = new Map((usage.data || []).map((row) => [row.user_id, row.used]));
            const subscriptionByUser = new Map((accountSubscriptions.data || []).map((row) => [row.user_id, row]));
            const accessPlanById = new Map((availablePlans.data || []).map((plan) => [plan.id, plan]));
            const stateIds = pageUsers.map((user) => user.id);
            if (pageUsers.some((user) => user.id === adminId)) stateIds.push("main");
            if (!stateIds.length) stateIds.push(adminId);
            const { data: rows, error: stateError } = await supabaseAdmin.from("app_state").select("id, json, updated_at").in("id", stateIds);
            if (stateError) return json({ error: "Não foi possível carregar os dados resumidos dos acessos." }, 503);
            const subscriptions = accountSubscriptions.data;
            const plans = availablePlans.data;
            const planLevels = new Map((plans || []).map((plan) => [plan.id, plan.access_level]));
            const subscribedLevels = new Map<string, number>();
            for (const subscription of subscriptions || []) {
              const valid =
                ["active", "trialing"].includes(subscription.status) &&
                (!subscription.expires_at || new Date(subscription.expires_at).getTime() > Date.now());
              const level = subscription.access_level_override ||
                (subscription.plan_id ? planLevels.get(subscription.plan_id) : null);
              if (valid && level) subscribedLevels.set(subscription.user_id, level);
            }
            const names: Record<string, string> = {};
            const stats: Record<string, { total: number; ativos: number; updated_at: string }> = {};
            const now = new Date(),
              ym = now.getFullYear() * 12 + now.getMonth();
            const toN = (m: string) => {
              const [y, mo] = String(m || "")
                .split("-")
                .map(Number);
              return (y ?? 0) * 12 + ((mo ?? 1) - 1);
            };
            for (const r of rows || []) {
              try {
                const st = JSON.parse(r.json);
                const current = st.patrimonioApp || st;
                names[r.id] = current.settings?.ownerName || st.titular || "";
                if (Array.isArray(current.items)) {
                  const month = new Date().toISOString().slice(0, 7);
                  stats[r.id] = {
                    total: current.items.length + (current.bills?.length || 0) + (current.reimbursements?.length || 0),
                    ativos: current.items.filter(
                      (item: { month?: string; due?: string; recurring?: boolean }) =>
                        item.month === month || item.due === month || (item.recurring && (item.month || "") <= month),
                    ).length,
                    updated_at: r.updated_at,
                  };
                  continue;
                }
                const ps: { start?: string; n?: number | null }[] = Array.isArray(st.purchases) ? st.purchases : [];
                const inc: { start?: string; n?: number | null }[] = Array.isArray(st.incomes) ? st.incomes : [];
                const on = (p: { start?: string; n?: number | null }) => {
                  const i = ym - toN(p.start || "");
                  return i >= 0 && (p.n == null || i < p.n);
                };
                const total = ps.length + inc.length + (st.bills?.length || 0) + (st.received?.length || 0);
                stats[r.id] = { total, ativos: ps.filter(on).length + inc.filter(on).length, updated_at: r.updated_at };
              } catch {
                /* ignore */
              }
            }
            const key = (id: string) => (id === adminId ? (stats[id] ? id : "main") : id);
            const users = pageUsers.map((u) => {
                const metadata = u.app_metadata as
                  { expires_at?: string; access_level?: number; ai_monthly_limit?: number } | undefined;
                const subscription = subscriptionByUser.get(u.id);
                const plan = subscription?.plan_id ? accessPlanById.get(subscription.plan_id) : null;
                const subscriptionActive = Boolean(subscription && ["active", "trialing"].includes(subscription.status) && (!subscription.expires_at || Date.parse(subscription.expires_at) > Date.now()));
                const effectiveLevel = u.id === adminId
                  ? 5
                  : subscriptionActive
                    ? subscription?.access_level_override || plan?.access_level || Number(metadata?.access_level) || defaultUserAccessLevel(u.created_at)
                    : Number(metadata?.access_level) || defaultUserAccessLevel(u.created_at);
                return {
                  id: u.id,
                  name: names[u.id] || names[key(u.id)] || "",
                  stats: stats[u.id] || stats[key(u.id)] || null,
                  expires_at: metadata?.expires_at || null,
                  email: u.email,
                  created_at: u.created_at,
                  last_sign_in_at: u.last_sign_in_at,
                  suspended: Boolean(
                    (u as { banned_until?: string }).banned_until &&
                    new Date(String((u as { banned_until?: string }).banned_until)).getTime() > Date.now(),
                  ),
                  admin: u.id === adminId,
                  access_level: effectiveLevel,
                  access_origin: u.id === adminId
                    ? "Administrador"
                    : subscriptionActive
                      ? "Assinatura ativa"
                      : subscription?.status
                        ? `Assinatura ${subscription.status}`
                        : Number(metadata?.access_level || 0) > defaultUserAccessLevel(u.created_at)
                          ? "Concessão administrativa"
                          : "Período de teste",
                  plan_name: plan?.name || null,
                  subscription_status: subscription?.status || null,
                  ai_enabled: aiPermissions.get(u.id) ?? true,
                  ai_used: aiUsage.get(u.id) ?? 0,
                  ai_limit:
                    u.id === adminId
                      ? null
                      : Number.isInteger(metadata?.ai_monthly_limit) &&
                          Number(metadata?.ai_monthly_limit) >= 0 &&
                          Number(metadata?.ai_monthly_limit) <= 10000
                        ? Number(metadata?.ai_monthly_limit)
                        : MONTHLY_AI_LIMIT,
                  access_levels_ready: true,
                };
              });
            const requestUserById = new Map<string, { id: string; name: string; email: string }>(users.map((user) => [user.id, { id: user.id, name: user.name, email: user.email || "" }]));
            const pendingPlanSubscriptions = (subscriptions || [])
              .filter((subscription) => Boolean(subscription.pending_plan_id))
              .sort((a, b) => String(b.pending_requested_at || "").localeCompare(String(a.pending_requested_at || "")))
              .slice(0, 100);
            const missingRequestUserIds = [...new Set(pendingPlanSubscriptions.map((subscription) => subscription.user_id))]
              .filter((userId) => !requestUserById.has(userId));
            const pendingUserResults: Array<Awaited<ReturnType<typeof a.getUserById>>> = [];
            for (let index = 0; index < missingRequestUserIds.length; index += 10) {
              pendingUserResults.push(...await Promise.all(missingRequestUserIds.slice(index, index + 10).map((userId) => a.getUserById(userId))));
            }
            for (const result of pendingUserResults) {
              const user = result.data.user;
              if (!user) continue;
              const email = user.email || "";
              const name = typeof user.user_metadata?.["name"] === "string" ? user.user_metadata["name"] : email || "Usuário";
              requestUserById.set(user.id, { id: user.id, name, email });
            }
            const planById = new Map((plans || []).map((plan) => [plan.id, plan]));
            const { data: adminUser, error: adminUserError } = await a.getUserById(adminId);
            if (adminUserError || !adminUser.user)
              return json({ error: "Não foi possível carregar as notificações administrativas." }, 503);
            const adminMetadata = (adminUser.user.app_metadata || {}) as Record<string, unknown>;
            const dismissedPlanRequestKeys = new Set(
              Array.isArray(adminMetadata["dismissed_plan_request_keys"])
                ? adminMetadata["dismissed_plan_request_keys"].filter((key): key is string => typeof key === "string")
                : [],
            );
            const planRequests = pendingPlanSubscriptions
              .map((subscription) => {
                const user = requestUserById.get(subscription.user_id);
                const plan = planById.get(subscription.pending_plan_id!);
                if (!user || !plan || plan.is_free) return null;
                return {
                  userId: user.id,
                  name: user.name || user.email || "Usuário",
                  email: user.email || "",
                  planId: plan.id,
                  planName: plan.name,
                  accessLevel: plan.access_level,
                  period: Number(plan.duration_days) >= 360 ? "Anual" : "Mensal",
                  durationDays: plan.duration_days,
                  priceCents: plan.price_cents,
                  requestedAt: subscription.pending_requested_at,
                  notificationKey: `${user.id}:${plan.id}:${subscription.pending_requested_at || ""}`,
                };
              })
              .filter((request): request is NonNullable<typeof request> => Boolean(request))
              .filter((request) => !dismissedPlanRequestKeys.has(request.notificationKey))
              .sort((a, b) => String(b.requestedAt || "").localeCompare(String(a.requestedAt || "")));
            return json({ users, planRequests, pagination: { page, perPage, hasMore: hasMoreUsers } });
          }
          case "access-policies": {
            const { data, error } = await a.getUserById(ACCESS_ADMIN_USER_ID);
            if (error || !data.user)
              return json({ error: "Não foi possível carregar a configuração do administrador." }, 503);
            const metadata = data.user.app_metadata as
              { access_policies?: Array<{ level: number; features: string[] }>; access_policy_version?: number } | undefined;
            const configured = Array.isArray(metadata?.access_policies) ? metadata.access_policies : [];
            const policies = [1, 2, 3, 4, 5].map((level) => {
              const saved = configured.find((policy) => Number(policy.level) === level);
              const features = new Set(
                (Array.isArray(saved?.features) ? saved.features : defaultAccessFeatures(level)).filter((feature) =>
                  (ACCESS_FEATURE_IDS as readonly string[]).includes(feature),
                ),
              );
              if ((Number(metadata?.access_policy_version) || 1) < ACCESS_POLICY_VERSION) {
                features.add("budgets.view");
                if (level >= 2) features.add("budgets.manage");
              }
              if (level === 5) for (const feature of ACCESS_FEATURE_IDS) features.add(feature);
              return { level, features: [...features] };
            });
            return json({ policies });
          }
          case "save-access-policies": {
            const policies = body.policies || [];
            if (policies.length !== 5 || new Set(policies.map((policy) => policy.level)).size !== 5)
              return json({ error: "Envie uma configuração para cada nível de 1 a 5." }, 400);
            const featuresByLevel = new Map<number, Set<string>>();
            for (const policy of policies) {
              if (
                !Number.isInteger(policy.level) ||
                policy.level < 1 ||
                policy.level > 5 ||
                !Array.isArray(policy.features)
              )
                return json({ error: "A configuração de nível é inválida." }, 400);
              if (policy.features.some((feature) => !(ACCESS_FEATURE_IDS as readonly string[]).includes(feature)))
                return json({ error: "A matriz contém uma funcionalidade desconhecida." }, 400);
              featuresByLevel.set(policy.level, new Set(policy.features));
            }
            if (ACCESS_FEATURE_IDS.some((feature) => !featuresByLevel.get(5)?.has(feature)))
              return json({ error: "O nível 5 deve manter acesso completo." }, 400);
            for (let level = 2; level <= 5; level++) {
              for (const feature of featuresByLevel.get(level - 1) || []) {
                if (!featuresByLevel.get(level)?.has(feature))
                  return json(
                    { error: "Os níveis superiores precisam preservar os acessos dos níveis inferiores." },
                    400,
                  );
              }
            }
            if ([1, 2, 3, 4].some((level) => featuresByLevel.get(level)?.has("profile.pj")))
              return json({ error: "O perfil PJ é exclusivo do nível 5." }, 400);
            const { data: adminData, error: adminError } = await a.getUserById(ACCESS_ADMIN_USER_ID);
            if (adminError || !adminData.user)
              return json(
                { error: "Não foi possível carregar o perfil administrador para salvar as permissões." },
                503,
              );
            const appMetadata = (adminData.user.app_metadata || {}) as Record<string, unknown>;
            const rows = policies.map((policy) => ({
              level: policy.level,
              features: [...new Set(policy.features)].sort(),
            }));
            const { error } = await a.updateUserById(ACCESS_ADMIN_USER_ID, {
              app_metadata: { ...appMetadata, access_policies: rows, access_policy_version: ACCESS_POLICY_VERSION },
            });
            if (error) return json({ error: "Não foi possível salvar a matriz de permissões." }, 500);
            return json({ ok: true });
          }
          case "access-level": {
            const level = Number(body.access_level);
            if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(level) || level < 1 || level > 5 || id === adminId)
              return json({ error: "Usuário ou nível inválido." }, 400);
            const { data: target, error: lookupError } = await a.getUserById(id);
            if (lookupError || !target.user) return json({ error: "Acesso não encontrado." }, 404);
            const metadata = (target.user.app_metadata || {}) as Record<string, unknown>;
            const { data: subscription } = await supabaseAdmin
              .from("user_subscriptions")
              .select("user_id")
              .eq("user_id", id)
              .maybeSingle();
            if (subscription) {
              const { error: subscriptionError } = await supabaseAdmin
                .from("user_subscriptions")
                .update({ access_level_override: level, updated_at: new Date().toISOString() })
                .eq("user_id", id);
              if (subscriptionError) return json({ error: "Não foi possível atualizar o nível da assinatura." }, 500);
            }
            const { error } = await a.updateUserById(id, { app_metadata: { ...metadata, access_level: level } });
            if (error) return json({ error: "Não foi possível atribuir o nível." }, 500);
            return json({ ok: true, level });
          }
          case "ai-permission": {
            if (!/^[0-9a-f-]{36}$/i.test(id) || typeof body.enabled !== "boolean" || id === adminId)
              return json({ error: "Acesso ou permissão inválida." }, 400);
            const { data: target, error: lookupError } = await a.getUserById(id);
            if (lookupError || !target.user) return json({ error: "Acesso não encontrado." }, 404);
            const { error } = await supabaseAdmin
              .from("ai_account_access")
              .upsert({ user_id: id, enabled: body.enabled });
            if (error) return json({ error: "Não foi possível alterar a permissão." }, 500);
            return json({ ok: true });
          }
          case "ai-limit": {
            const limit = Number(body.limit);
            if (
              !/^[0-9a-f-]{36}$/i.test(id) ||
              !Number.isInteger(limit) ||
              limit < 0 ||
              limit > 10000 ||
              id === adminId
            )
              return json({ error: "Limite de IA inválido. Use um número inteiro de 0 a 10000." }, 400);
            const { data: target, error: lookupError } = await a.getUserById(id);
            if (lookupError || !target.user) return json({ error: "Acesso não encontrado." }, 404);
            const metadata = (target.user.app_metadata || {}) as Record<string, unknown>;
            const { error } = await a.updateUserById(id, {
              app_metadata: { ...metadata, ai_monthly_limit: limit },
            });
            if (error) return json({ error: "Não foi possível salvar o limite de IA." }, 500);
            return json({ ok: true, limit });
          }
          case "create": {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255)
              return json({ error: "E-mail inválido." }, 400);
            if (password.length < 6 || password.length > 72)
              return json({ error: "A senha precisa ter de 6 a 72 caracteres." }, 400);
            const { data, error } = await a.createUser({ email, password, email_confirm: true });
            if (error)
              return json(
                { error: /already/i.test(error.message) ? "Esse e-mail já tem acesso." : error.message },
                400,
              );
            if (data.user?.id) {
              const requestedLevel = Number(body.access_level ?? 1);
              const level =
                Number.isInteger(requestedLevel) && requestedLevel >= 1 && requestedLevel <= 5 ? requestedLevel : 1;
              const { data: freshUser, error: freshUserError } = await a.getUserById(data.user.id);
              if (freshUserError || !freshUser.user) {
                await a.deleteUser(data.user.id);
                return json({ error: "A conta foi criada, mas não foi possível configurar o nível de acesso." }, 500);
              }
              const [{ error: stateError }, { error: levelError }] = await Promise.all([
                writeState(data.user.id, blank(name)),
                a.updateUserById(data.user.id, {
                  app_metadata: { ...(freshUser.user?.app_metadata || {}), access_level: level },
                }),
              ]);
              if (stateError || levelError) {
                await a.deleteUser(data.user.id);
                await supabaseAdmin.from("app_state").delete().eq("id", data.user.id);
                return json(
                  { error: "A conta foi criada, mas não foi possível preparar o acesso. Tente novamente." },
                  500,
                );
              }
            }
            return json({ id: data.user?.id });
          }
          case "password": {
            if (!id || password.length < 6 || password.length > 72)
              return json({ error: "A senha precisa ter de 6 a 72 caracteres." }, 400);
            const { error } = await a.updateUserById(id, { password });
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true });
          }
          case "rename": {
            if (!id || id === adminId || !name) return json({ error: "Informe um nome." }, 400);
            const st = (await readState(id)) || JSON.parse(blank(name));
            st.titular = name;
            const current = st.patrimonioApp || st;
            if (current.settings) {
              const previous = current.settings.ownerName;
              current.settings.ownerName = name;
              current.people = (current.people || []).map((person: string) => (person === previous ? name : person));
              current.peopleInBill = (current.peopleInBill || []).map((person: string) =>
                person === previous ? name : person,
              );
              for (const item of current.items || []) if (item.person === previous) item.person = name;
            }
            const { error } = await writeState(id, JSON.stringify(st));
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true });
          }
          case "wipe": {
            if (!id || id === adminId)
              return json({ error: "Não é possível apagar os dados do administrador por aqui." }, 400);
            const st = await readState(id);
            const { error } = await writeState(id, blank(st?.titular || "Eu"));
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true });
          }
          case "suspend":
          case "unsuspend": {
            if (!id || id === adminId) return json({ error: "Não é possível suspender o administrador." }, 400);
            const { error } = await a.updateUserById(id, {
              ban_duration: body.action === "suspend" ? "876000h" : "none",
            });
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true });
          }
          case "expiry": {
            if (!id || id === adminId) return json({ error: "Não é possível limitar o acesso do administrador." }, 400);
            const n = Math.floor(Number(body.amount));
            const units: Record<string, number> = { horas: 3600e3, dias: 86400e3 };
            let exp: string | null = null;
            if (body.unit !== "sem") {
              if (!(n >= 1 && n <= 1000)) return json({ error: "Informe uma duração entre 1 e 1000." }, 400);
              const d = new Date();
              const unitMs = units[body.unit || ""];
              if (unitMs) d.setTime(d.getTime() + n * unitMs);
              else if (body.unit === "meses") d.setMonth(d.getMonth() + n);
              else if (body.unit === "anos") d.setFullYear(d.getFullYear() + n);
              else return json({ error: "Unidade inválida." }, 400);
              exp = d.toISOString();
            }
            const { data: cu } = await a.getUserById(id);
            const { error } = await a.updateUserById(id, {
              app_metadata: { ...(cu?.user?.app_metadata || {}), expires_at: exp },
            });
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true, expires_at: exp });
          }
          case "delete": {
            if (!id || id === adminId) return json({ error: "Não é possível remover a conta do administrador." }, 400);
            const { error } = await a.deleteUser(id, false);
            if (error) return json({ error: error.message }, 400);
            await supabaseAdmin.from("app_state").delete().eq("id", id);
            return json({ ok: true });
          }
        }
        return json({ error: "Ação desconhecida." }, 400);
      },
    },
  },
});
