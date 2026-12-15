import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyAndActivateInfinitePayOrder } from "@/lib/infinitepay.server";
import { infinitePayStoreProduct } from "@/lib/infinitepay-store";

const database = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { ...database, auth: { admin: database } },
}));

const reference = { orderNsu: "order-123", transactionNsu: "transaction-123", invoiceSlug: "invoice-123" };
const expiry = "2027-01-14T15:00:00Z";
const pendingOrder = {
  id: "order-id", user_id: "account-id", amount_cents: 1990, status: "pending",
  transaction_nsu: null, invoice_slug: null,
};
const lookup = vi.fn();
const update = vi.fn();
const updateWhere = vi.fn();
const fetchPayment = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("INFINITEPAY_HANDLE", "test-store");
  vi.stubEnv("INFINITEPAY_API_KEY", "test-key");
  vi.stubGlobal("fetch", fetchPayment);
  lookup.mockResolvedValue({ data: pendingOrder, error: null });
  updateWhere.mockResolvedValue({ error: null });
  update.mockReturnValue({ eq: updateWhere });
  database.from.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: lookup }) }),
    update,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Verificação do pagamento InfinitePay", () => {
  it("registra a consulta sem liberar acesso quando o pagamento segue pendente", async () => {
    fetchPayment.mockResolvedValue(Response.json({ success: true, paid: false }));

    expect(await verifyAndActivateInfinitePayOrder(reference)).toEqual({ paid: false });
    expect(updateWhere).toHaveBeenCalledWith("id", pendingOrder.id);
    expect(database.rpc).not.toHaveBeenCalled();
    expect(database.updateUserById).not.toHaveBeenCalled();
  });

  it.each([{ amount: 3290, paid_amount: 3290 }, { amount: 1990, paid_amount: 1000 }])(
    "não libera acesso quando o total confirmado diverge do pedido (%j)",
    async amounts => {
      fetchPayment.mockResolvedValue(Response.json({ success: true, paid: true, ...amounts }));

      await expect(verifyAndActivateInfinitePayOrder(reference)).rejects.toThrow("não corresponde ao pedido");
      expect(database.rpc).not.toHaveBeenCalled();
      expect(database.updateUserById).not.toHaveBeenCalled();
    },
  );

  it("rejeita referências incompatíveis com um pedido já quitado", async () => {
    lookup.mockResolvedValue({ data: { ...pendingOrder, status: "paid", transaction_nsu: "original", invoice_slug: reference.invoiceSlug }, error: null });

    await expect(verifyAndActivateInfinitePayOrder(reference)).rejects.toThrow("não correspondem ao pedido");
    expect(fetchPayment).not.toHaveBeenCalled();
    expect(database.rpc).not.toHaveBeenCalled();
  });

  it("só sincroniza o nível após confirmação do provedor e preserva as outras permissões", async () => {
    fetchPayment.mockResolvedValue(Response.json({ success: true, paid: true, amount: 1990, paid_amount: 1990, capture_method: "pix" }));
    database.rpc
      .mockResolvedValueOnce({ data: [{ access_level: 2, expires_at: expiry, already_paid: false }], error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    database.getUserById.mockResolvedValue({ data: { user: { app_metadata: { manual_feature_grants: ["legal.calculators"] } } }, error: null });
    database.updateUserById.mockResolvedValue({ error: null });

    expect(await verifyAndActivateInfinitePayOrder(reference)).toEqual({ paid: true, alreadyApplied: false, expiresAt: expiry });
    expect(database.rpc).toHaveBeenNthCalledWith(1, "confirm_infinitepay_payment", {
      p_order_nsu: reference.orderNsu, p_transaction_nsu: reference.transactionNsu, p_invoice_slug: reference.invoiceSlug,
      p_amount_cents: 1990, p_paid_amount_cents: 1990, p_capture_method: "pix",
    });
    expect(database.updateUserById).toHaveBeenCalledWith(pendingOrder.user_id, {
      app_metadata: { manual_feature_grants: ["legal.calculators"], access_level: 2, expires_at: expiry },
    });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ auth_synced_at: expect.any(String) }));
  });
});

describe("Catálogo de checkout InfinitePay", () => {
  it.each([
    [2, 30, 1990, "monthly", "essencial---mensal"],
    [3, 30, 3290, "monthly", "intermediario---mensal"],
    [4, 30, 4290, "monthly", "avancado---mensal"],
    [5, 30, 4990, "monthly", "completo-e-pj---mensal"],
    [2, 365, 19990, "annual", "essencial---anual"],
    [3, 365, 29990, "annual", "intermediario---anual"],
    [4, 365, 36990, "annual", "avancado---anual"],
    [5, 365, 39990, "annual", "completo-e-pj---anual"],
  ] as const)("vincula o nível %i de %i dias ao preço de %i centavos", (access_level, duration_days, price_cents, period, slug) => {
    const product = infinitePayStoreProduct({ access_level, duration_days, price_cents });
    expect(product).toEqual({ priceCents: price_cents, period, url: expect.stringMatching(new RegExp(slug + "$")) });
    expect(new URL(product!.url).hostname).toBe("loja.infinitepay.io");
  });

  it("omite checkout do plano Free e de planos cujo preço difere do produto da loja", () => {
    expect(infinitePayStoreProduct({ access_level: 1, duration_days: 30, price_cents: 0 })).toBeNull();
    expect(infinitePayStoreProduct({ access_level: 2, duration_days: 30, price_cents: 199000 })).toBeNull();
  });
});
