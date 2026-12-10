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
          feature?: string;
          access_level?: number;
          policies?: Array<{ level: number; features: string[] }>;
          limit?: number;
          page?: number;
          per_page?: number;
          reason?: string;
          recovery_id?: string;
        };
        try {
          body = await request.json();
        } catch {
          return json({ error: "Pedido inválido." }, 400);
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const a = supabaseAdmin.auth.admin;
        const adminData = supabaseAdmin as any;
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
        const recordAdminEvent = async (
          action: string,
          targetUserId: string | null,
          beforeData: unknown,
          afterData: unknown,
          targetEmail = "",
        ) => {
          const { data: actor } = await a.getUserById(adminId);
          const target = targetUserId ? (await a.getUserById(targetUserId)).data.user : null;
          const { error } = await adminData.from("admin_audit_log").insert({
            actor_user_id: adminId,
            actor_email: actor.user?.email || "",
            target_user_id: targetUserId,
            target_email: targetEmail || target?.email || "",
            action,
            reason: String(body.reason || "Ação administrativa pelo painel").trim().slice(0, 500),
            before_data: beforeData ?? null,
            after_data: afterData ?? null,
          });
          return !error;
        };
        switch (body.action) {
          case "admin-recovery-list": {
            const { data: snapshots, error } = await adminData.from("admin_recovery_snapshots")
              .select("id, target_user_id, target_email, created_by, action, reason, created_at, expires_at, restored_at")
              .is("restored_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(200);
            if (error) return json({ error: "Não foi possível carregar as cópias recuperáveis. Confira se a migração foi aplicada." }, 503);
            return json({ snapshots: snapshots || [] });
          }
          case "restore-recovery-to-recreated-account": {
            const recoveryId = String(body.recovery_id || "");
            if (!/^[0-9a-f-]{36}$/i.test(recoveryId)) return json({ error: "Cópia de recuperação inválida." }, 400);
            const { data: snapshot, error: snapshotError } = await adminData.from("admin_recovery_snapshots")
              .select("id, target_user_id, target_email, state_snapshot, expires_at, restored_at")
              .eq("id", recoveryId).is("restored_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
            if (snapshotError || !snapshot) return json({ error: "Esta cópia já foi restaurada ou expirou." }, 404);
            const wantedEmail = String(snapshot.target_email || "").trim().toLowerCase();
            if (!wantedEmail) return json({ error: "A cópia não contém um e-mail de destino validável." }, 409);
            let matchingUser: { id: string; email?: string } | null = null;
            for (let page = 1; page <= 100; page++) {
              const { data: users, error } = await a.listUsers({ page, perPage: 1000 });
              if (error) return json({ error: "Não foi possível procurar a conta que foi recadastrada." }, 503);
              matchingUser = users.users.find((user) => user.email?.trim().toLowerCase() === wantedEmail) || null;
              if (matchingUser || users.users.length < 1000) break;
            }
            if (!matchingUser) return json({ error: "Não foi encontrada uma conta ativa com o mesmo e-mail. Peça à pessoa para recadastrar primeiro." }, 404);
            const { error: restoreError } = await writeState(matchingUser.id, JSON.stringify(snapshot.state_snapshot));
            if (restoreError) return json({ error: "Não foi possível restaurar os dados na conta recadastrada." }, 503);
            const { error: markError } = await adminData.from("admin_recovery_snapshots")
              .update({ target_user_id: matchingUser.id, restored_at: new Date().toISOString() }).eq("id", recoveryId).is("restored_at", null);
            if (markError) return json({ error: "Os dados foram restaurados; não foi possível finalizar o registro da recuperação." }, 503);
            await recordAdminEvent("customer.data_recovered_after_delete", matchingUser.id, { source_account_id: snapshot.target_user_id }, { snapshot_id: recoveryId }, matchingUser.email || wantedEmail);
            return json({ ok: true, email: matchingUser.email || wantedEmail });
          }
          case "admin-audit-list": {
            const { data: events, error } = await adminData.from("admin_audit_log")
              .select("id, actor_user_id, actor_email, target_user_id, target_email, action, reason, before_data, after_data, created_at")
              .order("created_at", { ascending: false }).limit(200);
            if (error) return json({ error: "Não foi possível carregar o histórico administrativo. Confira se a migração de auditoria foi aplicada." }, 503);
            return json({ events: events || [] });
          }
          case "restore-wipe": {
            if (!/^[0-9a-f-]{36}$/i.test(id) || id === adminId)
              return json({ error: "Conta inválida para restauração." }, 400);
            let snapshotQuery = adminData.from("admin_recovery_snapshots")
              .select("id, state_snapshot, expires_at")
              .eq("target_user_id", id).eq("action", "wipe").is("restored_at", null)
              .gt("expires_at", new Date().toISOString());
            if (body.recovery_id && /^[0-9a-f-]{36}$/i.test(body.recovery_id)) snapshotQuery = snapshotQuery.eq("id", body.recovery_id);
            const { data: snapshot, error: snapshotError } = await snapshotQuery.order("created_at", { ascending: false }).limit(1).maybeSingle();
            if (snapshotError || !snapshot) return json({ error: "Não há cópia recuperável nos últimos 30 dias." }, 404);
            const current = await readState(id);
            const { error: stateError } = await writeState(id, JSON.stringify(snapshot.state_snapshot));
            if (stateError) return json({ error: "Não foi possível restaurar os dados." }, 503);
            const { error: markError } = await adminData.from("admin_recovery_snapshots")
              .update({ restored_at: new Date().toISOString() }).eq("id", snapshot.id).is("restored_at", null);
            if (markError) return json({ error: "Os dados foram restaurados, mas o registro da recuperação precisa ser sincronizado." }, 503);
            await recordAdminEvent("user.data_restored", id, { restored: false }, { restored: true, expires_at: snapshot.expires_at });
            return json({ ok: true, previous_state_restored: Boolean(current) });
          }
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
              { data: plans, error: planError }, { data: orders, error: orderError }, { data: aiUsageRows, error: aiUsageError },
              { data: aiPermissionRows, error: aiPermissionError }] = await Promise.all([
              a.listUsers({ perPage: 1000 }),
              supabaseAdmin.from("user_subscriptions").select("user_id, plan_id, status, started_at, expires_at, access_level_override, pending_plan_id, pending_requested_at"),
              supabaseAdmin.from("subscription_plans").select("id, name, access_level, duration_days, price_cents, is_free"),
              supabaseAdmin.from("payment_orders").select("user_id, plan_name, amount_cents, duration_days, status, paid_at, created_at, order_nsu, transaction_nsu, checkout_url")
                .order("created_at", { ascending: false }).limit(10000),
              supabaseAdmin.from("ai_monthly_usage").select("user_id, used").eq("month", aiMonth()),
              supabaseAdmin.from("ai_account_access").select("user_id, enabled"),
            ]);
            if (userError || subscriptionError || planError || orderError || aiUsageError || aiPermissionError)
              return json({ error: "Não foi possível carregar clientes e assinaturas." }, 503);
            const planById = new Map((plans || []).map((plan) => [plan.id, plan]));
            const subscriptionByUser = new Map((subscriptions || []).map((sub) => [sub.user_id, sub]));
            const aiUsageByUser = new Map((aiUsageRows || []).map((row) => [row.user_id, row.used]));
            const aiPermissionByUser = new Map((aiPermissionRows || []).map((row) => [row.user_id, row.enabled]));
            const historyByUser = new Map<string, typeof orders>();
            for (const order of orders || []) {
              const current = historyByUser.get(order.user_id) || [];
              current.push(order);
              historyByUser.set(order.user_id, current);
            }
            const userIds = userPage.users.map((user) => user.id);
            const [{ data: adminEvents, error: adminEventsError }, { data: customerStates, error: customerStatesError },
              { data: recoveryRows, error: recoveryError }] = userIds.length
              ? await Promise.all([
                  adminData.from("admin_audit_log").select("target_user_id, action, reason, before_data, after_data, created_at")
                    .in("target_user_id", userIds).order("created_at", { ascending: false }).limit(5000),
                  supabaseAdmin.from("app_state").select("id, json, updated_at").in("id", userIds),
                  adminData.from("admin_recovery_snapshots").select("id, target_user_id, expires_at, created_at")
                    .in("target_user_id", userIds).eq("action", "wipe").is("restored_at", null)
                    .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
                ])
              : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
            if (adminEventsError) return json({ error: "Não foi possível carregar o histórico administrativo dos clientes. Confira a migração de auditoria." }, 503);
            if (customerStatesError) return json({ error: "Não foi possível consultar o perfil dos clientes." }, 503);
            if (recoveryError) return json({ error: "Não foi possível consultar cópias recuperáveis dos clientes." }, 503);
            const customerStateById = new Map((customerStates || []).map((row) => [row.id, row.json]));
            const customerStateUpdatedById = new Map((customerStates || []).map((row) => [row.id, row.updated_at]));
            const recoveryByUser = new Map<string, { id: string; expires_at: string }>();
            for (const snapshot of recoveryRows || []) {
              if (snapshot.target_user_id && !recoveryByUser.has(snapshot.target_user_id))
                recoveryByUser.set(snapshot.target_user_id, { id: snapshot.id, expires_at: snapshot.expires_at });
            }
            const adminHistoryByUser = new Map<string, typeof adminEvents>();
            for (const event of adminEvents || []) {
              if (!event.target_user_id) continue;
              const list = adminHistoryByUser.get(event.target_user_id) || [];
              list.push(event);
              adminHistoryByUser.set(event.target_user_id, list);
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
              const metadataLevel = Number(user.app_metadata?.["access_level"] || 0);
              const manualGrant = metadataLevel > defaultUserAccessLevel(user.created_at);
              const manualGrantExpiry = typeof user.app_metadata?.["expires_at"] === "string" ? user.app_metadata["expires_at"] : null;
              const manualGrantActive = manualGrant && (!manualGrantExpiry || Date.parse(manualGrantExpiry) > Date.now());
              const effectiveExpiry = isActive ? expiry || manualGrantExpiry : manualGrantActive ? manualGrantExpiry : expiry;
              const accessLevel = isActive
                ? Number(sub?.access_level_override || plan?.access_level || metadataLevel || defaultUserAccessLevel(user.created_at))
                : Number(metadataLevel || defaultUserAccessLevel(user.created_at));
              const aiLimit = Number(user.app_metadata?.["ai_monthly_limit"]);
              const manualFeatures: unknown = user.app_metadata?.["manual_feature_grants"];
              const recovery = recoveryByUser.get(user.id);
              let profileType = "PF";
              try {
                const savedJson = customerStateById.get(user.id);
                const saved = savedJson ? JSON.parse(savedJson) : {};
                const pj = saved.financeProfiles?.PJ;
                if ((pj?.items || []).length || (pj?.assets || []).length || pj?.company?.legalName || pj?.settings?.company?.legalName) profileType = "PF / PJ";
              } catch { /* if old or malformed state, present the safe default */ }
              return {
                id: user.id,
                email: user.email || "",
                name: typeof user.user_metadata?.["name"] === "string" ? user.user_metadata["name"] : "",
                created_at: user.created_at,
                last_sign_in_at: user.last_sign_in_at || null,
                banned: Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now()),
                suspended: Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now()),
                status: sub?.status || "sem_assinatura",
                active: isActive,
                access_level: accessLevel,
                access_expires_at: effectiveExpiry,
                legal_calculators_enabled: Array.isArray(manualFeatures) && manualFeatures.includes("legal.calculators"),
                ai_enabled: aiPermissionByUser.get(user.id) ?? true,
                ai_used: aiUsageByUser.get(user.id) || 0,
                ai_limit: Number.isInteger(aiLimit) && aiLimit >= 0 && aiLimit <= 10000 ? aiLimit : MONTHLY_AI_LIMIT,
                recovery_id: recovery?.id || null,
                recovery_expires_at: recovery?.expires_at || null,
                last_changed_at: customerStateUpdatedById.get(user.id) || user.created_at,
                profile_type: profileType,
                plan: plan ? { id: plan.id, name: plan.name, access_level: plan.access_level, duration_days: plan.duration_days, price_cents: plan.price_cents } : null,
                pending_plan: sub?.pending_plan_id ? planById.get(sub.pending_plan_id) || null : null,
                pending_requested_at: sub?.pending_requested_at || null,
                expires_at: effectiveExpiry,
                started_at: sub?.started_at || null,
                paid_subscription_count: paidCount,
                total_payment_orders: history.length,
                payment_history: history.slice(0, 30),
                admin_history: adminHistoryByUser.get(user.id) || [],
                access_origin: isActive ? "Assinatura ativa" : manualGrantActive ? "Concessão administrativa" : manualGrant ? "Concessão administrativa expirada" : "Teste / nível básico",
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
            if (!(await recordAdminEvent("customer.invited", data.user.id, null, { email, name, access_level: 1 }, email)))
              console.error("[admin] Failed to write customer invitation audit event");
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
            if (!(await recordAdminEvent("subscription.canceled", id, sub, { status: "canceled", expires_at: now })))
              console.error("[admin] Failed to write subscription cancellation audit event");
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
            const recoveryQuery = stateIds.filter((stateId) => stateId !== "main");
            const { data: recoveryRows } = recoveryQuery.length
              ? await adminData.from("admin_recovery_snapshots")
                  .select("id, target_user_id, expires_at, created_at")
                  .in("target_user_id", recoveryQuery).eq("action", "wipe").is("restored_at", null)
                  .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
              : { data: [] };
            const recoveryByUser = new Map<string, { id: string; expires_at: string }>();
            for (const snapshot of recoveryRows || []) {
              if (snapshot.target_user_id && !recoveryByUser.has(snapshot.target_user_id))
                recoveryByUser.set(snapshot.target_user_id, { id: snapshot.id, expires_at: snapshot.expires_at });
            }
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
                  { expires_at?: string; access_level?: number; ai_monthly_limit?: number; manual_feature_grants?: string[] } | undefined;
                const subscription = subscriptionByUser.get(u.id);
                const plan = subscription?.plan_id ? accessPlanById.get(subscription.plan_id) : null;
                const userStateRow = rows?.find((row) => row.id === u.id);
                let profileType = "PF";
                try {
                  const stored = userStateRow?.json ? JSON.parse(userStateRow.json) : {};
                  const pj = stored.financeProfiles?.PJ;
                  const hasPjData = Boolean(
                    (pj?.items || []).length || (pj?.assets || []).length ||
                    pj?.company?.legalName || pj?.settings?.company?.legalName ||
                    stored.company?.legalName || stored.settings?.company?.legalName,
                  );
                  profileType = hasPjData ? "PF / PJ" : "PF";
                } catch { /* malformed legacy state falls back to PF */ }
                const subscriptionActive = Boolean(subscription && ["active", "trialing"].includes(subscription.status) && (!subscription.expires_at || Date.parse(subscription.expires_at) > Date.now()));
              const metadataLevel = Number(metadata?.access_level || 0);
              const manualGrant = metadataLevel > defaultUserAccessLevel(u.created_at);
              const effectiveExpiry = subscriptionActive
                ? subscription?.expires_at || metadata?.expires_at || null
                : manualGrant ? metadata?.expires_at || null : subscription?.expires_at || metadata?.expires_at || null;
              const effectiveLevel = u.id === adminId
                  ? 5
                  : subscriptionActive
                    ? subscription?.access_level_override || plan?.access_level || Number(metadata?.access_level) || defaultUserAccessLevel(u.created_at)
                    : Number(metadata?.access_level) || defaultUserAccessLevel(u.created_at);
                return {
                  id: u.id,
                  name: names[u.id] || names[key(u.id)] || "",
                  stats: stats[u.id] || stats[key(u.id)] || null,
                  expires_at: effectiveExpiry,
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
                    : manualGrant && !subscriptionActive
                      ? "Concessão administrativa (prevalece sobre assinatura expirada)"
                    : subscriptionActive
                      ? "Assinatura ativa"
                      : subscription?.status
                        ? `Assinatura ${subscription.status}`
                        : Number(metadata?.access_level || 0) > defaultUserAccessLevel(u.created_at)
                          ? "Concessão administrativa"
                          : "Período de teste",
                  plan_name: plan?.name || null,
                  subscription_status: subscription?.status || null,
                  profile_type: profileType,
                  next_expiry_at: effectiveExpiry,
                  recovery_id: recoveryByUser.get(u.id)?.id || null,
                  recovery_expires_at: recoveryByUser.get(u.id)?.expires_at || null,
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
                  legal_calculators_enabled: Array.isArray(metadata?.manual_feature_grants) && metadata.manual_feature_grants.includes("legal.calculators"),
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
            if (!(await recordAdminEvent("permissions.matrix_changed", null, appMetadata["access_policies"] || null, rows, "Matriz global de permissões")))
              console.error("[admin] Failed to write permissions matrix audit event");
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
              .select("user_id, status, expires_at")
              .eq("user_id", id)
              .maybeSingle();
            if (subscription) {
              const { error: subscriptionError } = await supabaseAdmin
                .from("user_subscriptions")
                .update({ access_level_override: level, updated_at: new Date().toISOString() })
                .eq("user_id", id);
              if (subscriptionError) return json({ error: "Não foi possível atualizar o nível da assinatura." }, 500);
            }
            const nextMetadata: Record<string, unknown> = { ...metadata, access_level: level };
            if (subscription && !["active", "trialing"].includes(subscription.status) &&
              typeof nextMetadata["expires_at"] === "string" && Date.parse(nextMetadata["expires_at"]) <= Date.now()) {
              delete nextMetadata["expires_at"];
            }
            const { error } = await a.updateUserById(id, { app_metadata: nextMetadata });
            if (error) return json({ error: "Não foi possível atribuir o nível." }, 500);
            if (!(await recordAdminEvent("access.level_changed", id, { access_level: metadata["access_level"] ?? null, expires_at: metadata["expires_at"] ?? null }, { access_level: level, expires_at: nextMetadata["expires_at"] ?? null })))
              console.error("[admin] Failed to write access level audit event");
            return json({ ok: true, level });
          }
          case "manual-feature-grant": {
            if (!/^[0-9a-f-]{36}$/i.test(id) || id === adminId || body.feature !== "legal.calculators" || typeof body.enabled !== "boolean")
              return json({ error: "Usuário ou permissão manual inválida." }, 400);
            const { data: target, error: lookupError } = await a.getUserById(id);
            if (lookupError || !target.user) return json({ error: "Usuário não encontrado." }, 404);
            const metadata = (target.user.app_metadata || {}) as Record<string, unknown>;
            const previous = Array.isArray(metadata["manual_feature_grants"])
              ? (metadata["manual_feature_grants"] as unknown[]).filter((feature): feature is string => feature === "legal.calculators")
              : [];
            const next = body.enabled ? ["legal.calculators"] : [];
            const { error } = await a.updateUserById(id, { app_metadata: { ...metadata, manual_feature_grants: next } });
            if (error) return json({ error: "Não foi possível atualizar a liberação individual." }, 500);
            if (!(await recordAdminEvent("access.manual_feature_changed", id, { features: previous }, { features: next }, target.user.email || "")))
              console.error("[admin] Failed to write manual feature audit event");
            return json({ ok: true, enabled: body.enabled });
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
            if (!(await recordAdminEvent("access.ai_permission_changed", id, null, { enabled: body.enabled })))
              console.error("[admin] Failed to write AI permission audit event");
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
            if (!(await recordAdminEvent("access.ai_limit_changed", id, { limit: metadata["ai_monthly_limit"] ?? MONTHLY_AI_LIMIT }, { limit })))
              console.error("[admin] Failed to write AI quota audit event");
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
              if (!(await recordAdminEvent("customer.created", data.user.id, null, { email, name, access_level: level }, email)))
                console.error("[admin] Failed to write customer creation audit event");
            }
            return json({ id: data.user?.id });
          }
          case "password": {
            if (!id || password.length < 6 || password.length > 72)
              return json({ error: "A senha precisa ter de 6 a 72 caracteres." }, 400);
            const { error } = await a.updateUserById(id, { password });
            if (error) return json({ error: error.message }, 400);
            if (!(await recordAdminEvent("access.password_reset", id, null, { password_changed: true })))
              console.error("[admin] Failed to write password reset audit event");
            return json({ ok: true });
          }
          case "rename": {
            if (!id || id === adminId || !name) return json({ error: "Informe um nome." }, 400);
            const st = (await readState(id)) || JSON.parse(blank(name));
            const current = st.patrimonioApp || st;
            const previousName = current.settings?.ownerName || st.titular || "";
            st.titular = name;
            if (current.settings) {
              current.settings.ownerName = name;
              current.people = (current.people || []).map((person: string) => (person === previousName ? name : person));
              current.peopleInBill = (current.peopleInBill || []).map((person: string) =>
                person === previousName ? name : person,
              );
              for (const item of current.items || []) if (item.person === previousName) item.person = name;
            }
            const { error } = await writeState(id, JSON.stringify(st));
            if (error) return json({ error: error.message }, 400);
            if (!(await recordAdminEvent("customer.renamed", id, { name: previousName }, { name })))
              console.error("[admin] Failed to write customer rename audit event");
            return json({ ok: true });
          }
          case "wipe": {
            if (!id || id === adminId)
              return json({ error: "Não é possível apagar os dados do administrador por aqui." }, 400);
            const st = await readState(id);
            const { data: target } = await a.getUserById(id);
            const snapshotState = st || JSON.parse(blank(target.user?.user_metadata?.["name"] || "Eu"));
            const { error: recoveryError } = await adminData.from("admin_recovery_snapshots").insert({
              target_user_id: id,
              target_email: target.user?.email || "",
              created_by: adminId,
              action: "wipe",
              reason: String(body.reason || "Cópia de segurança anterior à limpeza de dados").trim().slice(0, 500),
              state_snapshot: snapshotState,
              expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
            });
            if (recoveryError) return json({ error: "Os dados não foram apagados porque não foi possível criar a cópia recuperável de 30 dias. Confira se a migração de recuperação foi aplicada." }, 503);
            if (!(await recordAdminEvent("customer.data_wiped", id, { saved_copy: true }, { cleared: true, recovery_days: 30 })))
              console.error("[admin] Failed to write data wipe audit event");
            const { error } = await writeState(id, blank(st?.titular || "Eu"));
            if (error) return json({ error: error.message }, 400);
            return json({ ok: true, recoveryDays: 30 });
          }
          case "suspend":
          case "unsuspend": {
            if (!id || id === adminId) return json({ error: "Não é possível suspender o administrador." }, 400);
            const { error } = await a.updateUserById(id, {
              ban_duration: body.action === "suspend" ? "876000h" : "none",
            });
            if (error) return json({ error: error.message }, 400);
            if (!(await recordAdminEvent(body.action === "suspend" ? "access.suspended" : "access.reactivated", id, null, { suspended: body.action === "suspend" })))
              console.error("[admin] Failed to write suspension audit event");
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
            if (!(await recordAdminEvent("access.expiry_changed", id, { expires_at: cu?.user?.app_metadata?.["expires_at"] || null }, { expires_at: exp })))
              console.error("[admin] Failed to write expiry audit event");
            return json({ ok: true, expires_at: exp });
          }
          case "delete": {
            if (!id || id === adminId) return json({ error: "Não é possível remover a conta do administrador." }, 400);
            const { data: deletedUser } = await a.getUserById(id);
            const deletedState = await readState(id);
            if (deletedState) {
              const { error: recoveryError } = await adminData.from("admin_recovery_snapshots").insert({
                target_user_id: id,
                target_email: deletedUser.user?.email || "",
                created_by: adminId,
                action: "delete",
                reason: String(body.reason || "Cópia de segurança anterior à remoção do acesso").trim().slice(0, 500),
                state_snapshot: deletedState,
                expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
              });
              if (recoveryError) return json({ error: "A conta não foi removida porque não foi possível criar a cópia recuperável de 30 dias." }, 503);
            }
            const { error } = await a.deleteUser(id, false);
            if (error) return json({ error: error.message }, 400);
            await supabaseAdmin.from("app_state").delete().eq("id", id);
            if (!(await recordAdminEvent("customer.access_deleted", id, { email: deletedUser.user?.email || "", data_backup: Boolean(deletedState) }, { deleted: true, recovery_days: deletedState ? 30 : 0 }, deletedUser.user?.email || "")))
              console.error("[admin] Failed to write account deletion audit event");
            return json({ ok: true });
          }
        }
        return json({ error: "Ação desconhecida." }, 400);
      },
    },
  },
});
