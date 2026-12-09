import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type InfinitePayPaymentReference = {
  orderNsu: string;
  transactionNsu: string;
  invoiceSlug: string;
};

export function isInfinitePayConfigured() {
  return (
    Boolean(process.env["INFINITEPAY_HANDLE"]?.trim()) &&
    Boolean(process.env["INFINITEPAY_API_KEY"]?.trim())
  );
}

export function isInfinitePayReady() {
  return (
    process.env["INFINITEPAY_ENABLED"] === "true" &&
    isInfinitePayConfigured() &&
    Boolean(process.env["PUBLIC_APP_URL"]?.trim())
  );
}

// InfinitePay does not sign webhook requests. Authenticate each callback URL
// with an order-scoped HMAC derived from the server-only API key instead.
export async function createInfinitePayWebhookToken(orderNsu: string) {
  const apiKey = process.env["INFINITEPAY_API_KEY"]?.trim();
  if (!apiKey) throw new Error("InfinitePay server credentials are not configured");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(orderNsu));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function isInfinitePayWebhookTokenValid(orderNsu: string, token: string) {
  if (!/^[0-9a-f]{64}$/i.test(token) || !process.env["INFINITEPAY_API_KEY"]?.trim()) return false;
  return token.toLowerCase() === await createInfinitePayWebhookToken(orderNsu);
}

/**
 * InfinitePay webhooks are unsigned. This function treats their fields only as
 * lookup hints, checks payment_check server-to-server, and activates access
 * through a service-only database function after the provider confirms it.
 */
export async function verifyAndActivateInfinitePayOrder(input: InfinitePayPaymentReference) {
  const handle = process.env["INFINITEPAY_HANDLE"]?.trim();
  const apiKey = process.env["INFINITEPAY_API_KEY"]?.trim();
  if (!isInfinitePayConfigured() || !handle || !apiKey)
    throw new Error("InfinitePay server credentials are not configured");
  const { data: order, error: orderError } = await supabaseAdmin
    .from("payment_orders")
    .select(
      "id, order_nsu, user_id, plan_id, amount_cents, duration_days, access_level, status, transaction_nsu, invoice_slug",
    )
    .eq("order_nsu", input.orderNsu)
    .maybeSingle();
  if (orderError || !order) throw new Error("Pedido de pagamento não encontrado.");
  if (order.status === "refunded") throw new Error("Este pagamento foi estornado.");
  if (order.status === "canceled") throw new Error("Este pedido foi cancelado e não pode liberar acesso.");
  if (
    order.status === "paid" &&
    (order.transaction_nsu !== input.transactionNsu || order.invoice_slug !== input.invoiceSlug)
  )
    throw new Error("Os dados do pagamento não correspondem ao pedido.");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let check: Record<string, unknown>;
  try {
    const response = await fetch("https://api.checkout.infinitepay.io/payment_check", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": apiKey },
      body: JSON.stringify({
        handle,
        order_nsu: input.orderNsu,
        transaction_nsu: input.transactionNsu,
        slug: input.invoiceSlug,
      }),
      signal: controller.signal,
    });
    check = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      console.error("[infinitepay] Payment verification failed", { status: response.status });
      throw new Error("Não foi possível confirmar o pagamento na InfinitePay agora.");
    }
  } finally {
    clearTimeout(timeout);
  }

  const amount = Number(check["amount"]);
  const paidAmount = Number(check["paid_amount"]);
  if (check["success"] !== true || check["paid"] !== true) {
    const checkedAt = new Date().toISOString();
    await supabaseAdmin
      .from("payment_orders")
      .update({ provider_checked_at: checkedAt, updated_at: checkedAt })
      .eq("id", order.id);
    return { paid: false as const };
  }
  if (
    !Number.isInteger(amount) ||
    amount !== order.amount_cents ||
    !Number.isInteger(paidAmount) ||
    paidAmount < order.amount_cents
  )
    throw new Error("O valor confirmado pela InfinitePay não corresponde ao pedido.");
  const { data: activated, error: activationError } = await supabaseAdmin.rpc(
    "confirm_infinitepay_payment",
    {
      p_order_nsu: input.orderNsu,
      p_transaction_nsu: input.transactionNsu,
      p_invoice_slug: input.invoiceSlug,
      p_amount_cents: amount,
      p_paid_amount_cents: paidAmount,
      p_capture_method:
        typeof check["capture_method"] === "string" ? check["capture_method"] : "unknown",
    },
  );
  if (activationError || !activated?.length) {
    console.error("[infinitepay] Could not activate paid plan", {
      code: activationError?.code || "unknown",
    });
    throw new Error(
      "Pagamento confirmado, mas não foi possível atualizar o plano. A confirmação será repetida automaticamente.",
    );
  }

  const applied = activated[0];
  if (!applied) throw new Error("Pagamento confirmado; a sincronização do acesso será repetida.");
  const { data: isAdmin, error: adminCheckError } = await supabaseAdmin.rpc("has_role", {
    _user_id: order.user_id,
    _role: "admin",
  });
  if (adminCheckError)
    throw new Error("Pagamento confirmado; a sincronização do acesso será repetida.");
  if (!isAdmin) {
    const { data: account, error: accountError } = await supabaseAdmin.auth.admin.getUserById(
      order.user_id,
    );
    if (accountError || !account.user)
      throw new Error("Pagamento confirmado; a sincronização do acesso será repetida.");
    const metadata = (account.user.app_metadata || {}) as Record<string, unknown>;
    const { error: metadataError } = await supabaseAdmin.auth.admin.updateUserById(order.user_id, {
      app_metadata: {
        ...metadata,
        access_level: applied.access_level,
        expires_at: applied.expires_at,
      },
    });
    if (metadataError)
      throw new Error("Pagamento confirmado; a sincronização do acesso será repetida.");
  }
  const syncedAt = new Date().toISOString();
  const { error: syncError } = await supabaseAdmin
    .from("payment_orders")
    .update({ auth_synced_at: syncedAt, updated_at: syncedAt })
    .eq("id", order.id);
  if (syncError) throw new Error("Pagamento confirmado; a sincronização do acesso será repetida.");
  return {
    paid: true as const,
    alreadyApplied: Boolean(applied.already_paid),
    expiresAt: applied.expires_at,
  };
}
