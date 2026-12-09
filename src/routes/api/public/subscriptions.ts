import { createFileRoute } from "@tanstack/react-router";
import { portalAuth } from "@/lib/portal-auth.server";
import { ACCESS_FEATURES, ACCESS_FEATURE_GROUPS, configuredAccessFeatures } from "@/lib/access-control";
import { rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import { FREE_TRIAL_DAYS, FREE_TRIAL_DESCRIPTION } from "@/lib/subscription-plans";
import { createInfinitePayWebhookToken, isInfinitePayReady, verifyAndActivateInfinitePayOrder } from "@/lib/infinitepay.server";
import { infinitePayStoreProduct } from "@/lib/infinitepay-store";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type PlanRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  price_cents: number;
  duration_days: number;
  access_level: number;
  member_limit: number;
  is_free: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

function planSlug(name: string) {
  return `${name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "plano"}-${crypto.randomUUID().slice(0, 8)}`;
}

function planWriteErrorMessage(error: { code?: string } | null, action: "criar" | "atualizar") {
  const code = error?.code || "desconhecido";
  console.error(`[subscriptions] Could not ${action} plan`, { code });
  if (code === "23505") return "Já existe um plano com estes dados. Atualize o nome e tente novamente.";
  if (code === "42501") return "O servidor não tem permissão para salvar planos. Verifique a configuração administrativa do banco.";
  if (code === "42P01" || code === "PGRST205") return "A tabela de planos não está disponível no banco. A migração de planos precisa ser aplicada.";
  return `Não foi possível ${action} o plano (código ${code}). Tente novamente; se persistir, informe este código ao administrador.`;
}

function publicAppBaseUrl() {
  const value = process.env["PUBLIC_APP_URL"]?.trim();
  if (!value) throw new Error("PUBLIC_APP_URL is not configured");
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw new Error("PUBLIC_APP_URL must be a clean HTTPS origin or base path");
  return url.toString().replace(/\/$/, "");
}

async function createInfinitePayLink(input: {
  orderNsu: string;
  description: string;
  amountCents: number;
  createdAt: string;
  email?: string;
  name?: string;
}) {
  const handle = process.env["INFINITEPAY_HANDLE"]?.trim();
  const apiKey = process.env["INFINITEPAY_API_KEY"]?.trim();
  if (!handle || !apiKey || !isInfinitePayReady()) throw new Error("InfinitePay checkout is not enabled");
  const base = publicAppBaseUrl();
  const webhookUrl = new URL(`${base}/api/public/infinitepay-webhook`);
  webhookUrl.searchParams.set("token", await createInfinitePayWebhookToken(input.orderNsu));
  const validUntil = new Date(new Date(input.createdAt).getTime() + 72 * 60 * 60 * 1000).toISOString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch("https://api.checkout.infinitepay.io/links", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": apiKey },
      body: JSON.stringify({
        handle,
        items: [{ description: input.description.slice(0, 120), price: input.amountCents, quantity: 1 }],
        order_nsu: input.orderNsu,
        redirect_url: `${base}/meu-patrimonio/index.html?infinitepay=return`,
        webhook: {
          url: webhookUrl.toString(),
          events: ["paid", "refunded", "canceled"],
        },
        ...(input.email ? { customer: { email: input.email, ...(input.name ? { name: input.name } : {}) } } : {}),
        options: { single_payment: true, valid_until: validUntil },
      }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      console.error("[infinitepay] Link creation failed", { status: response.status });
      throw new Error("A InfinitePay não conseguiu criar o link agora. Confira a configuração da conta e tente novamente.");
    }
    const rawUrl = typeof result["url"] === "string" ? result["url"] : typeof result["checkout_url"] === "string" ? result["checkout_url"] : "";
    let checkoutUrl: URL;
    try {
      checkoutUrl = new URL(rawUrl);
    } catch {
      throw new Error("A InfinitePay retornou um link inválido. Tente novamente.");
    }
    if (checkoutUrl.protocol !== "https:" || !/(^|\.)infinitepay\.io$/i.test(checkoutUrl.hostname))
      throw new Error("A InfinitePay retornou um domínio de checkout inesperado.");
    return checkoutUrl.toString();
  } finally {
    clearTimeout(timeout);
  }
}

async function withFeatures<T extends Pick<PlanRow, "access_level"> & Partial<Pick<PlanRow, "is_free" | "duration_days" | "description">>>(plan: T) {
  const enabled = new Set(await configuredAccessFeatures(plan.access_level));
  const category = new Map<string, string>();
  for (const group of ACCESS_FEATURE_GROUPS) {
    for (const feature of group.features) category.set(feature.id, group.label);
  }
  return {
    ...plan,
    ...(plan.is_free ? { duration_days: FREE_TRIAL_DAYS, description: FREE_TRIAL_DESCRIPTION } : {}),
    features: ACCESS_FEATURES.filter((feature) => enabled.has(feature.id)).map((feature) => ({
      id: feature.id,
      label: feature.label,
      category: category.get(feature.id) || "Recursos",
    })),
  };
}

export const Route = createFileRoute("/api/public/subscriptions")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          if (new URL(request.url).searchParams.get("catalog") === "public") {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const { data, error } = await supabaseAdmin
              .from("subscription_plans")
              .select("id, slug, name, description, price_cents, duration_days, access_level, member_limit, is_free, is_active")
              .eq("is_active", true)
              .order("access_level")
              .order("duration_days");
            if (error) {
              console.error("[subscriptions] Could not load public plan catalog", { code: error.code || "unknown" });
              return json({ error: "Não foi possível carregar os planos agora." }, 503);
            }
            const publicRows = (data || []) as Pick<PlanRow, "id" | "slug" | "name" | "description" | "price_cents" | "duration_days" | "access_level" | "member_limit" | "is_free" | "is_active">[];
            const plans = await Promise.all(publicRows.map(withFeatures));
            return json({ plans, public: true });
          }
          const auth = await portalAuth(request, { allowExpired: true });
          if (!auth) return json({ error: "Entre novamente para consultar os planos." }, 403);
          const { data: isAdmin, error: roleError } = await auth.client.rpc("has_role", {
            _user_id: auth.userId,
            _role: "admin",
          });
          if (roleError) return json({ error: "Não foi possível confirmar o perfil da conta." }, 503);
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          let plansQuery = supabaseAdmin.from("subscription_plans").select("*").order("price_cents");
          if (!isAdmin) plansQuery = plansQuery.eq("is_active", true);
          const [{ data: plans, error: plansError }, { data: subscription, error: subscriptionError }] =
            await Promise.all([
              plansQuery,
              supabaseAdmin.from("user_subscriptions").select("*").eq("user_id", auth.userId).maybeSingle(),
            ]);
          if (plansError || subscriptionError) {
            console.error("[subscriptions] Could not load subscription catalog", {
              plans: plansError?.code || null,
              subscription: subscriptionError?.code || null,
            });
            return json({ error: "A configuração dos planos ainda não está disponível." }, 503);
          }
          const planRows = (plans || []) as PlanRow[];
          const currentIds = [subscription?.plan_id, subscription?.pending_plan_id].filter(
            (id): id is string => typeof id === "string",
          );
          let related: PlanRow[] = [];
          if (currentIds.length) {
            const { data, error } = await supabaseAdmin.from("subscription_plans").select("*").in("id", currentIds);
            if (error) return json({ error: "Não foi possível consultar o plano atual." }, 503);
            related = (data || []) as PlanRow[];
          }
          const allRows = new Map([...planRows, ...related].map((plan) => [plan.id, plan]));
          const metadata = (auth.user.app_metadata || {}) as Record<string, unknown>;
          const legacyExpiry = typeof metadata['expires_at'] === "string" ? metadata['expires_at'] : null;
          const fallbackLevel = Math.max(1, Math.min(5, Number(metadata['access_level']) || 1));
          const expiresAt = subscription?.expires_at || legacyExpiry;
          const status = subscription
            ? expiresAt && new Date(expiresAt).getTime() <= Date.now()
              ? "expired"
              : subscription.status
            : expiresAt
              ? new Date(expiresAt).getTime() <= Date.now()
                ? "expired"
                : "trialing"
              : "active";
          const currentPlanRow = subscription?.plan_id ? allRows.get(subscription.plan_id) : null;
          const pendingPlanRow = subscription?.pending_plan_id ? allRows.get(subscription.pending_plan_id) : null;
          const [decoratedPlans, currentPlan, pendingPlan] = await Promise.all([
            Promise.all(planRows.map(withFeatures)),
            currentPlanRow ? withFeatures(currentPlanRow) : null,
            pendingPlanRow ? withFeatures(pendingPlanRow) : null,
          ]);
          const { data: paymentRequest, error: paymentRequestError } = await supabaseAdmin
            .from("payment_orders")
            .select("id, order_nsu, plan_id, plan_name, amount_cents, duration_days, access_level, checkout_url, created_at")
            .eq("user_id", auth.userId)
            .like("checkout_url", "https://loja.infinitepay.io/%")
            .eq("status", "pending")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (paymentRequestError) {
            console.error("[subscriptions] Could not load pending store purchase", { code: paymentRequestError.code || "unknown" });
            return json({ error: "Não foi possível consultar sua solicitação de pagamento." }, 503);
          }
          return json({
            plans: decoratedPlans,
            subscription: {
              status: isAdmin ? "admin" : status,
              currentPlan,
              pendingPlan,
              pendingRequestedAt: subscription?.pending_requested_at || null,
              expiresAt,
              currentAccessLevel: isAdmin
                ? 5
                : subscription?.access_level_override || currentPlan?.access_level || fallbackLevel,
              paymentRequest,
              legacy: !subscription,
            },
            admin: Boolean(isAdmin),
            expired: Boolean(auth.expired),
            paymentProvider: { name: "InfinitePay", available: true, mode: "store_manual", recurring: false },
          });
        } catch (error) {
          console.error("[subscriptions] Catalog request failed", error);
          return json({ error: "Não foi possível carregar os planos agora." }, 503);
        }
      },
      POST: async ({ request }) => {
        if (rejectCrossSiteRequest(request)) return json({ error: "Origem inválida." }, 403);
        try {
          const auth = await portalAuth(request, { allowExpired: true });
          if (!auth) return json({ error: "Entre novamente para continuar." }, 403);
          let body: Record<string, unknown> & {
            action?: unknown;
            plan_id?: unknown;
            id?: unknown;
            name?: unknown;
            description?: unknown;
            price_cents?: unknown;
            duration_days?: unknown;
            access_level?: unknown;
            is_active?: unknown;
          };
          try {
            body = await request.json();
          } catch {
            return json({ error: "Pedido inválido." }, 400);
          }
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data: isAdmin, error: roleError } = await auth.client.rpc("has_role", {
            _user_id: auth.userId,
            _role: "admin",
          });
          if (roleError) return json({ error: "Não foi possível confirmar o perfil da conta." }, 503);

          if (body.action === "request-plan") {
            const planId = String(body.plan_id || "");
            if (!/^[0-9a-f-]{36}$/i.test(planId)) return json({ error: "Selecione um plano válido." }, 400);
            const { data: plan, error: planError } = await supabaseAdmin
              .from("subscription_plans")
              .select("id, is_free, is_active")
              .eq("id", planId)
              .maybeSingle();
            if (planError || !plan) return json({ error: "Esse plano não está disponível." }, 404);
            if (!plan.is_active || plan.is_free) return json({ error: "Selecione um plano pago ativo." }, 400);
            const { data: current, error: currentError } = await supabaseAdmin
              .from("user_subscriptions")
              .select("user_id, plan_id, status, expires_at")
              .eq("user_id", auth.userId)
              .maybeSingle();
            if (currentError) return json({ error: "Não foi possível consultar sua assinatura." }, 503);
            if (
              current?.plan_id === planId &&
              ["active", "trialing"].includes(current.status) &&
              (!current.expires_at || new Date(current.expires_at).getTime() > Date.now())
            )
              return json({ error: "Sua conta já está neste plano." }, 409);
            const now = new Date().toISOString();
            let writeError: string | null = null;
            if (current) {
              const { error } = await supabaseAdmin
                .from("user_subscriptions")
                .update({ pending_plan_id: planId, pending_requested_at: now, updated_at: now })
                .eq("user_id", auth.userId);
              writeError = error?.message || null;
            } else {
              const { error } = await supabaseAdmin.from("user_subscriptions").insert({
                  user_id: auth.userId,
                  plan_id: null,
                  status: "expired",
                  pending_plan_id: planId,
                  pending_requested_at: now,
                  updated_at: now,
                });
              writeError = error?.message || null;
            }
            if (writeError) return json({ error: "Não foi possível registrar a solicitação do plano." }, 500);
            return json({ ok: true, status: "pending_payment" });
          }

          if (body.action === "create-store-payment-request") {
            if (isAdmin) return json({ error: "Contas administradoras não precisam solicitar um plano." }, 403);
            const planId = String(body.plan_id || "");
            if (!/^[0-9a-f-]{36}$/i.test(planId)) return json({ error: "Selecione um plano válido." }, 400);
            const { data: plan, error: planError } = await supabaseAdmin
              .from("subscription_plans")
              .select("id, name, price_cents, duration_days, access_level, is_free, is_active")
              .eq("id", planId)
              .maybeSingle();
            if (planError || !plan) return json({ error: "Esse plano não está disponível." }, 404);
            const product = infinitePayStoreProduct(plan);
            if (!plan.is_active || plan.is_free || !product)
              return json({ error: "O plano ou o preço não corresponde a um produto ativo da Loja InfinitePay." }, 400);
            if (!auth.user.email) return json({ error: "Sua conta precisa ter um e-mail para relacionar a compra." }, 400);

            const metadata = (auth.user.app_metadata || {}) as Record<string, unknown>;
            if (!metadata["expires_at"] && Number(metadata["access_level"]) > 1)
              return json({ error: "Sua conta possui acesso permanente concedido pelo administrador. Fale com ele antes de solicitar outro plano." }, 409);
            const { data: current, error: currentError } = await supabaseAdmin
              .from("user_subscriptions")
              .select("plan_id, status, expires_at, pending_plan_id")
              .eq("user_id", auth.userId)
              .maybeSingle();
            if (currentError) return json({ error: "Não foi possível consultar sua assinatura." }, 503);
            if (current?.pending_plan_id)
              return json({ error: "Você já tem uma solicitação de plano em análise. Aguarde a conferência administrativa." }, 409);
            if (
              current?.plan_id === plan.id &&
              ["active", "trialing"].includes(current.status) &&
              (!current.expires_at || Date.parse(current.expires_at) > Date.now())
            ) return json({ error: "Sua conta já está neste plano." }, 409);

            const { data: existingRequest, error: existingError } = await supabaseAdmin
              .from("payment_orders")
              .select("id")
              .eq("user_id", auth.userId)
              .like("checkout_url", "https://loja.infinitepay.io/%")
              .eq("status", "pending")
              .maybeSingle();
            if (existingError) return json({ error: "Não foi possível verificar uma solicitação em aberto." }, 503);
            if (existingRequest) return json({ error: "Você já tem uma compra aguardando conferência. Não faça outro pedido antes da resposta do administrador." }, 409);

            const now = new Date();
            const orderNsu = crypto.randomUUID();
            const { data: order, error: insertError } = await supabaseAdmin.from("payment_orders").insert({
              order_nsu: orderNsu,
              user_id: auth.userId,
              plan_id: plan.id,
              plan_name: plan.name,
              amount_cents: plan.price_cents,
              duration_days: plan.duration_days,
              access_level: plan.access_level,
              status: "pending",
              checkout_url: product.url,
              created_at: now.toISOString(),
              updated_at: now.toISOString(),
            }).select("id").single();
            if (insertError || !order) {
              console.error("[subscriptions] Could not create store purchase request", { code: insertError?.code || "unknown" });
              return json({ error: "Não foi possível registrar o pedido de pagamento." }, 503);
            }

            const pendingWrite = current
              ? await supabaseAdmin.from("user_subscriptions").update({ pending_plan_id: plan.id, pending_requested_at: now.toISOString(), updated_at: now.toISOString() }).eq("user_id", auth.userId)
              : await supabaseAdmin.from("user_subscriptions").insert({ user_id: auth.userId, plan_id: null, status: "expired", pending_plan_id: plan.id, pending_requested_at: now.toISOString(), updated_at: now.toISOString() });
            if (pendingWrite.error) {
              await supabaseAdmin.from("payment_orders").delete().eq("id", order.id);
              return json({ error: "Não foi possível registrar a análise administrativa." }, 503);
            }

            return json({
              ok: true,
              checkoutUrl: product.url,
              email: auth.user.email,
              status: "pending_payment",
              accessLevel: plan.access_level,
              period: product.period,
            });
          }

          if (body.action === "create-checkout") {
            if (!isInfinitePayReady()) return json({ error: "O checkout InfinitePay ainda está desligado ou incompleto. Nenhuma cobrança foi criada." }, 503);
            const planId = String(body.plan_id || "");
            if (!/^[0-9a-f-]{36}$/i.test(planId)) return json({ error: "Selecione um plano válido." }, 400);
            const { data: plan, error: planError } = await supabaseAdmin
              .from("subscription_plans")
              .select("id, name, price_cents, duration_days, access_level, is_free, is_active")
              .eq("id", planId)
              .maybeSingle();
            if (planError || !plan) return json({ error: "Esse plano não está disponível." }, 404);
            if (!plan.is_active || plan.is_free || plan.price_cents < 100)
              return json({ error: "Selecione um plano pago ativo, de no mínimo R$ 1,00." }, 400);
            const { data: current, error: currentError } = await supabaseAdmin
              .from("user_subscriptions")
              .select("plan_id, status, expires_at")
              .eq("user_id", auth.userId)
              .maybeSingle();
            if (currentError) return json({ error: "Não foi possível consultar sua assinatura." }, 503);
            if (current?.plan_id === plan.id && ["active", "trialing"].includes(current.status) && current.expires_at && new Date(current.expires_at).getTime() > Date.now())
              return json({ error: "Sua conta já está neste plano." }, 409);

            const now = new Date();
            const cutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString();
            const { data: openOrder, error: openOrderError } = await supabaseAdmin
              .from("payment_orders")
              .select("order_nsu, checkout_url, created_at")
              .eq("user_id", auth.userId)
              .eq("plan_id", plan.id)
              .eq("status", "pending")
              .not("checkout_url", "is", null)
              .gte("created_at", cutoff)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            if (openOrderError) return json({ error: "Não foi possível verificar pedidos de pagamento em aberto." }, 503);
            if (openOrder?.checkout_url) return json({ ok: true, checkoutUrl: openOrder.checkout_url, reused: true });

            const orderNsu = crypto.randomUUID();
            const createdAt = now.toISOString();
            const { data: order, error: insertError } = await supabaseAdmin.from("payment_orders").insert({
              order_nsu: orderNsu,
              user_id: auth.userId,
              plan_id: plan.id,
              plan_name: plan.name,
              amount_cents: plan.price_cents,
              duration_days: plan.duration_days,
              access_level: plan.access_level,
              status: "pending",
              created_at: createdAt,
              updated_at: createdAt,
            }).select("id").single();
            if (insertError || !order) {
              console.error("[infinitepay] Could not record checkout order", { code: insertError?.code || "unknown" });
              return json({ error: "Não foi possível preparar o pedido de pagamento." }, 503);
            }
            try {
              const checkoutUrl = await createInfinitePayLink({
                orderNsu,
                description: `Meu Patrimônio · ${plan.name} · ${plan.duration_days} dias`,
                amountCents: plan.price_cents,
                createdAt,
                ...(auth.user.email ? { email: auth.user.email } : {}),
                ...(typeof auth.user.user_metadata?.["name"] === "string" ? { name: auth.user.user_metadata["name"] } : {}),
              });
              const { error: saveLinkError } = await supabaseAdmin.from("payment_orders")
                .update({ checkout_url: checkoutUrl, updated_at: new Date().toISOString() })
                .eq("id", order.id);
              if (saveLinkError) {
                console.error("[infinitepay] Could not save checkout link", { code: saveLinkError.code || "unknown" });
                return json({ error: "O link foi criado, mas não pôde ser registrado no pedido. Não faça um novo pagamento; contate o suporte." }, 503);
              }
              return json({ ok: true, checkoutUrl, reused: false });
            } catch (error) {
              await supabaseAdmin.from("payment_orders").update({ status: "checkout_failed", updated_at: new Date().toISOString() }).eq("id", order.id);
              console.error("[infinitepay] Checkout creation failed", { message: error instanceof Error ? error.message : "unknown" });
              return json({ error: error instanceof Error ? error.message : "Não foi possível criar o checkout." }, 502);
            }
          }

          if (body.action === "verify-infinitepay-payment") {
            const orderNsu = String(body["order_nsu"] || "");
            const transactionNsu = String(body["transaction_nsu"] || "");
            const invoiceSlug = String(body["slug"] || "");
            if (![orderNsu, transactionNsu, invoiceSlug].every((value) => value.length > 0 && value.length <= 200))
              return json({ error: "Os dados de retorno do pagamento estão incompletos." }, 400);
            const { data: order, error: orderError } = await supabaseAdmin.from("payment_orders")
              .select("user_id")
              .eq("order_nsu", orderNsu)
              .maybeSingle();
            if (orderError || !order || order.user_id !== auth.userId) return json({ error: "Pedido de pagamento não encontrado para esta conta." }, 404);
            const result = await verifyAndActivateInfinitePayOrder({ orderNsu, transactionNsu, invoiceSlug });
            return json(result, result.paid ? 200 : 202);
          }

          if (!isAdmin) return json({ error: "Acesso negado." }, 403);
          const adminData = supabaseAdmin as any;
          const recordPlanAdminEvent = async (action: string, beforeData: unknown, afterData: unknown, targetUserId: string | null = null) => {
            const { data: actor } = await supabaseAdmin.auth.admin.getUserById(auth.userId);
            const { data: target } = targetUserId
              ? await supabaseAdmin.auth.admin.getUserById(targetUserId)
              : { data: { user: null } };
            const { error } = await adminData.from("admin_audit_log").insert({
              actor_user_id: auth.userId,
              actor_email: actor.user?.email || "",
              target_user_id: targetUserId,
              target_email: target.user?.email || "",
              action,
              reason: String(body["reason"] || "Alteração no catálogo de planos pelo Admin").trim().slice(0, 500),
              before_data: beforeData ?? null,
              after_data: afterData ?? null,
            });
            if (error) console.error("[admin] Could not write plan audit event", { code: error.code || "unknown" });
            return !error;
          };
          if (body.action === "admin-plan-versions") {
            const planId = String(body.id || "");
            if (!/^[0-9a-f-]{36}$/i.test(planId)) return json({ error: "Plano inválido." }, 400);
            const { data: versions, error } = await adminData.from("subscription_plan_versions")
              .select("id, plan_id, version_number, change_type, changed_by, snapshot, created_at")
              .eq("plan_id", planId).order("version_number", { ascending: false }).limit(100);
            if (error) return json({ error: "Não foi possível carregar as versões do plano. Confira se a migração de histórico foi aplicada." }, 503);
            return json({ versions: versions || [] });
          }
          if (body.action === "admin-list-payment-orders") {
            const { data: orders, error } = await supabaseAdmin
              .from("payment_orders")
              .select("id, order_nsu, user_id, plan_id, plan_name, amount_cents, duration_days, access_level, status, checkout_url, transaction_nsu, invoice_slug, paid_at, created_at, provider_checked_at, capture_method, paid_amount_cents, auth_synced_at")
              .order("created_at", { ascending: false })
              .limit(500);
            if (error) return json({ error: "Não foi possível consultar os pedidos de pagamento." }, 503);
            if (!orders?.length) return json({ orders: [] });
            const userIds = [...new Set((orders || []).map((order) => order.user_id))];
            const [users, { data: accessRows, error: accessError }] = await Promise.all([Promise.all(userIds.map(async (userId) => {
              const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
              return [userId, data.user?.email || "E-mail indisponível"] as const;
            })), supabaseAdmin.from("user_subscriptions").select("user_id, plan_id, status, expires_at, access_level_override").in("user_id", userIds)]);
            if (accessError) return json({ error: "Não foi possível consultar o estado de acesso dos clientes." }, 503);
            const emailByUser = new Map(users);
            const accessByUser = new Map((accessRows || []).map((row) => [row.user_id, row]));
            const { data: plans } = await supabaseAdmin.from("subscription_plans").select("id, name, access_level");
            const planById = new Map((plans || []).map((plan) => [plan.id, plan]));
            return json({ orders: (orders || []).map((order) => {
              const access = accessByUser.get(order.user_id);
              const active = Boolean(access && ["active", "trialing"].includes(access.status) && (!access.expires_at || Date.parse(access.expires_at) > Date.now()));
              const plan = access?.plan_id ? planById.get(access.plan_id) : null;
              const staticCheckout = order.checkout_url?.startsWith("https://loja.infinitepay.io/");
              const reconciliationStatus = order.status === "paid" && !order.auth_synced_at ? "access_sync_pending" : order.status === "pending" && (staticCheckout || !order.transaction_nsu) ? "manual_match_required" : "matched";
              return { ...order, email: emailByUser.get(order.user_id) || "E-mail indisponível", reconciliation_status: reconciliationStatus,
                access_status: active ? "Ativo" : access?.status === "canceled" ? "Cancelado" : access?.status === "expired" ? "Expirado" : "Sem acesso ativo",
                access_plan: plan?.name || null, access_level: access?.access_level_override || plan?.access_level || null, access_expires_at: access?.expires_at || null };
            }) });
          }
          if (body.action === "admin-check-payment-order") {
            const orderId = String(body.id || "");
            const transactionNsu = String(body["transaction_nsu"] || "").trim();
            const slug = String(body["slug"] || "").trim();
            if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Pedido inválido." }, 400);
            if (!transactionNsu || transactionNsu.length > 200 || !slug || slug.length > 200)
              return json({ error: "Informe o transaction_nsu e o slug do comprovante ou retorno da InfinitePay." }, 400);
            const { data: order, error } = await supabaseAdmin.from("payment_orders")
              .select("id, order_nsu, user_id, checkout_url, status")
              .eq("id", orderId)
              .maybeSingle();
            if (error || !order) return json({ error: "Pedido não encontrado." }, 404);
            if (!order.checkout_url || order.checkout_url.startsWith("https://loja.infinitepay.io/"))
              return json({ error: "Este pedido usa um link de produto da Loja, sem correlação de order_nsu no checkout. Confira a compra pelo e-mail da loja e use a aprovação manual." }, 409);
            try {
              const result = await verifyAndActivateInfinitePayOrder({
                orderNsu: order.order_nsu,
                transactionNsu,
                invoiceSlug: slug,
              });
              if (result.paid) await recordPlanAdminEvent("payment.reconciled", { status: order.status }, { status: "paid", transaction_nsu: transactionNsu, invoice_slug: slug }, order.user_id);
              return json({ ...result, orderNsu: order.order_nsu }, result.paid ? 200 : 202);
            } catch (error) {
              return json({ error: error instanceof Error ? error.message : "Não foi possível verificar o pagamento." }, 503);
            }
          }
          if (body.action === "list-store-payment-requests") {
            const { data: orders, error } = await supabaseAdmin
              .from("payment_orders")
              .select("id, order_nsu, user_id, plan_id, plan_name, amount_cents, duration_days, access_level, status, checkout_url, created_at, applied_expires_at, auth_synced_at, capture_method")
              .like("checkout_url", "https://loja.infinitepay.io/%")
              .or("status.eq.pending,and(status.eq.paid,capture_method.eq.manual_admin,auth_synced_at.is.null)")
              .order("created_at", { ascending: false })
              .limit(100);
            if (error) return json({ error: "Não foi possível carregar as compras aguardando aprovação." }, 503);
            const requests = await Promise.all((orders || []).map(async (order) => {
              const { data } = await supabaseAdmin.auth.admin.getUserById(order.user_id);
              return {
                ...order,
                email: data.user?.email || "E-mail indisponível",
                userName: typeof data.user?.user_metadata?.["name"] === "string" ? data.user.user_metadata["name"] : "Usuário",
              };
            }));
            return json({ requests });
          }
          if (body.action === "approve-store-payment") {
            const orderId = String(body.id || "");
            if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Solicitação inválida." }, 400);
            const { data: requestedOrder, error: requestedOrderError } = await supabaseAdmin
              .from("payment_orders")
              .select("id, order_nsu, user_id, plan_id, amount_cents, status, checkout_url, applied_expires_at, capture_method")
              .eq("id", orderId)
              .maybeSingle();
            if (requestedOrderError || !requestedOrder || !requestedOrder.checkout_url?.startsWith("https://loja.infinitepay.io/"))
              return json({ error: "Solicitação de pagamento não encontrada." }, 404);
            if (requestedOrder.status !== "pending" && !(requestedOrder.status === "paid" && requestedOrder.capture_method === "manual_admin"))
              return json({ error: "Somente solicitações pendentes podem ser aprovadas." }, 409);
            const { data: approved, error: approveError } = await supabaseAdmin.rpc("confirm_infinitepay_payment", {
              p_order_nsu: requestedOrder.order_nsu,
              p_transaction_nsu: `manual-store-${requestedOrder.order_nsu}`,
              p_invoice_slug: `manual-review-${requestedOrder.order_nsu}`,
              p_amount_cents: requestedOrder.amount_cents,
              p_paid_amount_cents: requestedOrder.amount_cents,
              p_capture_method: "manual_admin",
            });
            const approval = approved?.[0];
            if (approveError || !approval) {
              const code = approveError?.code || "EMPTY_RESULT";
              const details = [approveError?.message, approveError?.details, approveError?.hint]
                .filter((value): value is string => typeof value === "string" && value.length > 0)
                .join(" | ")
                .slice(0, 800);
              console.error("[subscriptions] Could not approve store payment", { code, details });

              const error = code === "PGRST202" || code === "42883"
                ? "A função de ativação do plano não está sincronizada com o banco. Atualize o esquema do Supabase e tente novamente."
                : code === "42501"
                  ? "O servidor não tem permissão para ativar o plano. Confira as permissões da função no banco."
                  : code === "P0002"
                    ? "O pedido deixou de estar disponível para aprovação. Atualize a lista."
                    : `Não foi possível ativar o plano no banco (código ${code}). A solicitação continua disponível para nova tentativa.`;
              return json({ error }, 503);
            }
            const { data: account, error: accountError } = await supabaseAdmin.auth.admin.getUserById(approval.user_id);
            if (accountError || !account.user) return json({ error: "A compra foi aprovada, mas a sincronização do acesso precisa ser repetida pelo administrador." }, 503);
            const accountMetadata = { ...((account.user.app_metadata || {}) as Record<string, unknown>) };
            if (accountMetadata["provisional_payment_order_id"] === requestedOrder.order_nsu) {
              delete accountMetadata["provisional_access_level"];
              delete accountMetadata["provisional_access_expires_at"];
              delete accountMetadata["provisional_payment_order_id"];
            }
            const { error: metadataError } = await supabaseAdmin.auth.admin.updateUserById(approval.user_id, {
              app_metadata: { ...accountMetadata, access_level: approval.access_level, expires_at: approval.expires_at },
            });
            if (metadataError) return json({ error: "A compra foi aprovada, mas a sincronização do acesso precisa ser repetida pelo administrador." }, 503);
            const { error: syncError } = await supabaseAdmin.from("payment_orders")
              .update({ auth_synced_at: new Date().toISOString(), updated_at: new Date().toISOString() })
              .eq("id", orderId);
            if (syncError) return json({ error: "O acesso foi liberado; a conferência será concluída na próxima atualização." }, 503);
            if (!(await recordPlanAdminEvent("payment.manually_approved", { status: requestedOrder.status }, { status: "paid", access_level: approval.access_level, expires_at: approval.expires_at, order_nsu: requestedOrder.order_nsu }, approval.user_id)))
              console.error("[admin] Could not write payment approval audit event");
            return json({ ok: true, expiresAt: approval.expires_at, accessLevel: approval.access_level, alreadyApproved: approval.already_paid });
          }
          if (body.action === "reject-store-payment") {
            const orderId = String(body.id || "");
            if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ error: "Solicitação inválida." }, 400);
            const { data: order, error: readError } = await supabaseAdmin.from("payment_orders")
              .select("id, order_nsu, user_id, plan_id, checkout_url, status, capture_method")
              .eq("id", orderId)
              .maybeSingle();
            if (readError || !order || !order.checkout_url?.startsWith("https://loja.infinitepay.io/")) return json({ error: "Solicitação não encontrada." }, 404);
            if (order.status !== "pending") return json({ error: "Somente compras pendentes podem ser rejeitadas." }, 409);
            const now = new Date().toISOString();
            const { data: account } = await supabaseAdmin.auth.admin.getUserById(order.user_id);
            if (account.user) {
              const metadata = { ...((account.user.app_metadata || {}) as Record<string, unknown>) };
              if (metadata["provisional_payment_order_id"] === order.order_nsu) {
                delete metadata["provisional_access_level"];
                delete metadata["provisional_access_expires_at"];
                delete metadata["provisional_payment_order_id"];
                const { error: metadataError } = await supabaseAdmin.auth.admin.updateUserById(order.user_id, { app_metadata: metadata });
                if (metadataError) return json({ error: "O pedido foi recusado, mas o acesso provisório precisa ser sincronizado." }, 503);
              }
            }
            const { data: subscription } = await supabaseAdmin.from("user_subscriptions")
              .select("pending_plan_id")
              .eq("user_id", order.user_id)
              .maybeSingle();
            if (subscription?.pending_plan_id === order.plan_id) {
              const { error: pendingError } = await supabaseAdmin.from("user_subscriptions")
                .update({ pending_plan_id: null, pending_requested_at: null, updated_at: now })
                .eq("user_id", order.user_id);
              if (pendingError) return json({ error: "O pedido foi recusado, mas a solicitação do plano precisa ser sincronizada." }, 503);
            }
            const { error: rejectError } = await supabaseAdmin.from("payment_orders")
              .update({ status: "canceled", capture_method: "manual_rejected", provider_checked_at: now, updated_at: now })
              .eq("id", orderId)
              .eq("status", "pending");
            if (rejectError) return json({ error: "A decisão não foi concluída. A solicitação continua visível para nova tentativa." }, 503);
            if (!(await recordPlanAdminEvent("payment.request_rejected", { status: order.status }, { status: "canceled", reason: "Rejeitado pelo administrador" }, order.user_id)))
              console.error("[admin] Could not write payment rejection audit event");
            return json({ ok: true });
          }
          if (body.action === "sync-commercial-plans") {
            const renamedPlans: Array<[string, string]> = [
              ["Cópia de Free", "Essencial"],
              ["Cópia de Cópia de Free", "Intermediário"],
              ["Cópia de Cópia de Cópia de Free", "Avançado"],
              ["Cópia de Cópia de Cópia de Cópia de Free", "Completo e PJ"],
            ];
            const now = new Date().toISOString();
            const updatedIds = new Set<string>();
            for (const [oldName, newName] of renamedPlans) {
              const { data, error } = await supabaseAdmin
                .from("subscription_plans")
                .update({ name: newName, slug: planSlug(newName), updated_at: now })
                .eq("name", oldName)
                .select("id");
              if (error) {
                console.error("[subscriptions] Could not rename legacy duplicated plan", { code: error.code || "unknown" });
                return json({ error: "Não foi possível atualizar os nomes dos planos. Tente novamente." }, 500);
              }
              for (const row of data || []) updatedIds.add(row.id);
            }

            const standardPlans = [
              { name: "Free", accessLevel: 1, priceCents: 0, durationDays: FREE_TRIAL_DAYS, description: FREE_TRIAL_DESCRIPTION, isFree: true, memberLimit: 1 },
              { name: "Essencial", accessLevel: 2, priceCents: 1990, durationDays: 30, description: "Acesso aos recursos do nível 2 por 30 dias.", isFree: false, memberLimit: 1 },
              { name: "Intermediário", accessLevel: 3, priceCents: 3290, durationDays: 30, description: "Acesso aos recursos do nível 3 por 30 dias.", isFree: false, memberLimit: 1 },
              { name: "Avançado", accessLevel: 4, priceCents: 4290, durationDays: 30, description: "Acesso aos recursos do nível 4 por 30 dias.", isFree: false, memberLimit: 1 },
              { name: "Completo e PJ", accessLevel: 5, priceCents: 4990, durationDays: 30, description: "Acesso aos recursos do nível 5, Conta PJ e espaço empresarial compartilhado por 30 dias.", isFree: false, memberLimit: 5 },
            ];
            for (const plan of standardPlans) {
              const { data: rows, error: readError } = await supabaseAdmin
                .from("subscription_plans")
                .select("id, access_level, price_cents, duration_days, description, is_free, is_active, member_limit")
                .eq("name", plan.name);
              if (readError) {
                console.error("[subscriptions] Could not read commercial plan", { code: readError.code || "unknown" });
                return json({ error: "Não foi possível conferir a configuração dos planos. Tente novamente." }, 500);
              }
              for (const row of rows || []) {
                const needsUpdate =
                  row.access_level !== plan.accessLevel ||
                  row.price_cents !== plan.priceCents ||
                  row.duration_days !== plan.durationDays ||
                  row.description !== plan.description ||
                  row.is_free !== plan.isFree ||
                  (plan.isFree && !row.is_active) ||
                  row.member_limit !== plan.memberLimit;
                if (!needsUpdate) continue;
                const planUpdate = {
                  access_level: plan.accessLevel,
                  price_cents: plan.priceCents,
                  duration_days: plan.durationDays,
                  description: plan.description,
                  is_free: plan.isFree,
                  is_active: plan.isFree ? true : row.is_active,
                  member_limit: plan.memberLimit,
                  updated_at: now,
                };
                const { error: updateError } = await supabaseAdmin
                  .from("subscription_plans")
                  .update(planUpdate)
                  .eq("id", row.id);
                if (updateError) {
                  console.error("[subscriptions] Could not configure commercial plan", { code: updateError.code || "unknown" });
                  return json({ error: "Não foi possível salvar os níveis e preços dos planos. Tente novamente." }, 500);
                }
                updatedIds.add(row.id);
              }
            }
            const annualPlans = [
              { monthlyName: "Essencial", name: "Essencial Anual", slug: "essencial-anual", accessLevel: 2, priceCents: 19990, description: "Plano anual com acesso aos recursos do nível 2.", memberLimit: 1 },
              { monthlyName: "Intermediário", name: "Intermediário Anual", slug: "intermediario-anual", accessLevel: 3, priceCents: 29990, description: "Plano anual com acesso aos recursos do nível 3.", memberLimit: 1 },
              { monthlyName: "Avançado", name: "Avançado Anual", slug: "avancado-anual", accessLevel: 4, priceCents: 36990, description: "Plano anual com acesso aos recursos do nível 4.", memberLimit: 1 },
              { monthlyName: "Completo e PJ", name: "Completo e PJ Anual", slug: "completo-pj-anual", accessLevel: 5, priceCents: 39990, description: "Plano anual com acesso completo ao nível 5, Conta PJ e espaço empresarial compartilhado.", memberLimit: 5 },
            ];
            for (const annualPlan of annualPlans) {
              const { data: monthlyPlan, error: monthlyError } = await supabaseAdmin
                .from("subscription_plans")
                .select("id, is_active")
                .eq("name", annualPlan.monthlyName)
                .eq("duration_days", 30)
                .eq("is_free", false)
                .maybeSingle();
              if (monthlyError || !monthlyPlan) {
                console.error("[subscriptions] Could not find monthly plan for annual offer", {
                  plan: annualPlan.monthlyName,
                  code: monthlyError?.code || "not_found",
                });
                return json({ error: "Não foi possível preparar as opções anuais. Confira os planos mensais no Admin." }, 500);
              }

              const { data: existingAnnual, error: annualReadError } = await supabaseAdmin
                .from("subscription_plans")
                .select("id, name, access_level, price_cents, duration_days, description, is_free, member_limit")
                .eq("slug", annualPlan.slug)
                .maybeSingle();
              if (annualReadError) {
                console.error("[subscriptions] Could not read annual offer", { code: annualReadError.code || "unknown" });
                return json({ error: "Não foi possível consultar as opções anuais." }, 500);
              }
              if (!existingAnnual) {
                const { data: createdAnnual, error: createAnnualError } = await supabaseAdmin
                  .from("subscription_plans")
                  .insert({
                    slug: annualPlan.slug,
                    name: annualPlan.name,
                    description: annualPlan.description,
                    price_cents: annualPlan.priceCents,
                    duration_days: 365,
                    access_level: annualPlan.accessLevel,
                    is_free: false,
                    is_active: monthlyPlan.is_active,
                    member_limit: annualPlan.memberLimit,
                  })
                  .select("id")
                  .single();
                if (createAnnualError || !createdAnnual) {
                  console.error("[subscriptions] Could not create annual offer", { code: createAnnualError?.code || "unknown" });
                  return json({ error: "Não foi possível criar as opções anuais." }, 500);
                }
                updatedIds.add(createdAnnual.id);
                continue;
              }

              const annualNeedsUpdate =
                existingAnnual.name !== annualPlan.name ||
                existingAnnual.access_level !== annualPlan.accessLevel ||
                existingAnnual.price_cents !== annualPlan.priceCents ||
                existingAnnual.duration_days !== 365 ||
                existingAnnual.description !== annualPlan.description ||
                existingAnnual.is_free ||
                existingAnnual.member_limit !== annualPlan.memberLimit;
              if (!annualNeedsUpdate) continue;
              const { error: updateAnnualError } = await supabaseAdmin
                .from("subscription_plans")
                .update({
                  name: annualPlan.name,
                  access_level: annualPlan.accessLevel,
                  price_cents: annualPlan.priceCents,
                  duration_days: 365,
                  description: annualPlan.description,
                  is_free: false,
                  member_limit: annualPlan.memberLimit,
                  updated_at: now,
                })
                .eq("id", existingAnnual.id);
              if (updateAnnualError) {
                console.error("[subscriptions] Could not update annual offer", { code: updateAnnualError.code || "unknown" });
                return json({ error: "Não foi possível atualizar as opções anuais." }, 500);
              }
              updatedIds.add(existingAnnual.id);
            }
            return json({ ok: true, updated: updatedIds.size });
          }
          if (body.action === "save-plan") {
            const id = String(body.id || "");
            const name = String(body.name || "").trim();
            const description = String(body.description || "").trim();
            const priceCents = Number(body.price_cents);
            const durationDays = Number(body.duration_days);
            const accessLevel = Number(body.access_level);
            const requestedMemberLimit = Number(body['member_limit'] ?? (accessLevel === 5 ? 5 : 1));
            const memberLimit = accessLevel === 5 ? requestedMemberLimit : 1;
            const isActive = body.is_active !== false;
            if (
              name.length < 1 || name.length > 80 || description.length > 500 ||
              !Number.isInteger(priceCents) || priceCents < 1 || priceCents > 99999999 ||
              !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650 ||
              !Number.isInteger(accessLevel) || accessLevel < 1 || accessLevel > 5 ||
              !Number.isInteger(memberLimit) || memberLimit < 1 || memberLimit > 500
            )
              return json({ error: "Revise nome, preço, prazo e nível do plano." }, 400);
            const now = new Date().toISOString();
            if (id) {
              if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Plano inválido." }, 400);
              const { data: existing, error: existingError } = await supabaseAdmin
                .from("subscription_plans")
                .select("id, slug, name, description, price_cents, duration_days, access_level, member_limit, is_free, is_active")
                .eq("id", id)
                .maybeSingle();
              if (existingError || !existing) return json({ error: "Plano não encontrado." }, 404);
              const { error } = await supabaseAdmin
                .from("subscription_plans")
                .update({
                  name,
                  description,
                  price_cents: existing.is_free ? 0 : priceCents,
                  duration_days: durationDays,
                  access_level: accessLevel,
                  member_limit: existing.is_free ? 1 : memberLimit,
                  is_active: existing.is_free ? true : isActive,
                  updated_at: now,
                })
                .eq("id", id);
              if (error) return json({ error: planWriteErrorMessage(error, "atualizar") }, 500);
              await recordPlanAdminEvent("plan.updated", existing, {
                ...existing,
                name,
                description,
                price_cents: existing.is_free ? 0 : priceCents,
                duration_days: durationDays,
                access_level: accessLevel,
                member_limit: existing.is_free ? 1 : memberLimit,
                is_active: existing.is_free ? true : isActive,
              });
              return json({ ok: true });
            }
            const { data: created, error } = await supabaseAdmin.from("subscription_plans").insert({
              slug: planSlug(name),
              name,
              description,
              price_cents: priceCents,
              duration_days: durationDays,
              access_level: accessLevel,
              member_limit: memberLimit,
              is_active: isActive,
            }).select("id").single();
            if (error) return json({ error: planWriteErrorMessage(error, "criar") }, 500);
            await recordPlanAdminEvent("plan.created", null, { id: created.id, name, description, price_cents: priceCents, duration_days: durationDays, access_level: accessLevel, member_limit: memberLimit, is_active: isActive });
            return json({ ok: true, id: created.id });
          }
          if (body.action === "archive-plan") {
            const id = String(body.id || "");
            if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Plano inválido." }, 400);
            const { data: plan, error: planError } = await supabaseAdmin
              .from("subscription_plans")
              .select("id, is_free, is_active")
              .eq("id", id)
              .maybeSingle();
            if (planError || !plan) return json({ error: "Plano não encontrado." }, 404);
            if (plan.is_free) return json({ error: "O plano Free é necessário para novos cadastros." }, 400);
            const { error } = await supabaseAdmin
              .from("subscription_plans")
              .update({ is_active: !plan.is_active, updated_at: new Date().toISOString() })
              .eq("id", id);
            if (error) return json({ error: "Não foi possível atualizar a disponibilidade do plano." }, 500);
            await recordPlanAdminEvent("plan.visibility_changed", plan, { ...plan, is_active: !plan.is_active });
            return json({ ok: true });
          }
          return json({ error: "Ação desconhecida." }, 400);
        } catch (error) {
          console.error("[subscriptions] Plan operation failed", error);
          return json({ error: "Não foi possível concluir a operação agora." }, 503);
        }
      },
    },
  },
});
