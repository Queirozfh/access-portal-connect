import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route as RegisterRoute } from "@/routes/api/public/register";
import { Route as SessionRoute } from "@/routes/api/public/session";

const fixture = vi.hoisted(() => ({
  login: vi.fn(), signup: vi.fn(), refresh: vi.fn(), signOut: vi.fn(), legalAccess: vi.fn(),
  rpc: vi.fn(), findUser: vi.fn(), updateUser: vi.fn(), deleteUser: vi.fn(),
  plan: vi.fn(), saveState: vi.fn(), saveSubscription: vi.fn(), deleteRecord: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: {
    signInWithPassword: fixture.login, signUp: fixture.signup,
    refreshSession: fixture.refresh, signOut: fixture.signOut,
  } }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: fixture.rpc,
    auth: { admin: { getUserById: fixture.findUser, updateUserById: fixture.updateUser, deleteUser: fixture.deleteUser } },
    from: (table: string) => {
      const select = { eq: () => select, maybeSingle: fixture.plan };
      return {
        select: () => select, upsert: fixture.saveState, insert: fixture.saveSubscription,
        delete: () => ({ eq: (key: string, value: string) => fixture.deleteRecord(table, key, value) }),
      };
    },
  },
}));
vi.mock("@/lib/legal-session.server", () => ({
  checkLegalAccess: fixture.legalAccess,
  legalSessionCookie: (token = "") => `__Secure-hub_legal_refresh=${token}; HttpOnly; Secure; SameSite=Lax`,
}));

type PostHandler = { POST: (context: { request: Request }) => Promise<Response> };
const register = (RegisterRoute.options.server!.handlers as PostHandler).POST;
const session = (SessionRoute.options.server!.handlers as PostHandler).POST;
const origin = "https://hub.example.test";
const user = { id: "test-account", identities: [{ id: "test-identity" }], app_metadata: {} };
const tokens = { access_token: "access-fixture", refresh_token: "refresh-fixture", expires_in: 3600 };
const credentials = { email: "  TEST@EXAMPLE.COM  ", password: "Pass#2026" };

function send(flow: typeof register, payload: Record<string, unknown>, headers?: Record<string, string>) {
  return flow({ request: new Request(origin + "/api/public/auth-test", {
    method: "POST", headers: { origin, "cf-connecting-ip": "192.0.2.10", ...headers },
    body: JSON.stringify(payload),
  }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "mock-key");
  fixture.rpc.mockResolvedValue({ data: true, error: null });
  fixture.login.mockResolvedValue({ data: { user, session: tokens }, error: null });
  fixture.signup.mockResolvedValue({ data: { user, session: null }, error: null });
  fixture.findUser.mockResolvedValue({ data: { user }, error: null });
  fixture.plan.mockResolvedValue({ data: { id: "trial", access_level: 1 }, error: null });
  for (const operation of [fixture.updateUser, fixture.saveState, fixture.saveSubscription, fixture.deleteUser, fixture.deleteRecord])
    operation.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Cadastro, login e sessão", () => {
  it.each([
    { email: "identificador-sem-email", password: "Pass#2026" },
    { email: "teste@example.com", password: "12345678" },
    { email: "teste@example.com", password: "abcdefgh" },
    { email: "teste@example.com", password: "Ab1" },
  ])("rejeita credenciais de cadastro inválidas sem consultar serviços externos", async body => {
    expect((await send(register, body)).status).toBe(400);
    expect(fixture.rpc).not.toHaveBeenCalled();
    expect(fixture.signup).not.toHaveBeenCalled();
  });

  it("bloqueia outra origem e aplica o limite antes de chamar o provedor", async () => {
    expect((await send(register, credentials, { origin: "https://elsewhere.example.test" })).status).toBe(403);
    fixture.rpc.mockResolvedValue({ data: false, error: null });
    expect((await send(register, { ...credentials, action: "login" })).status).toBe(429);
    expect(fixture.login).not.toHaveBeenCalled();
  });

  it("inicia 30 dias no nível 1 para cadastro jurídico sem conceder a ferramenta", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T15:00:00Z"));
    const response = await send(register, { ...credentials, audience: "legal" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, confirmationRequired: true, accessPending: true });
    expect(fixture.signup).toHaveBeenCalledWith({ email: "test@example.com", password: credentials.password });
    expect(fixture.updateUser).toHaveBeenCalledWith(user.id, { app_metadata: {
      access_level: 1, expires_at: "2027-01-14T15:00:00.000Z",
    } });
    expect(fixture.saveSubscription).toHaveBeenCalledWith(expect.objectContaining({ status: "trialing", plan_id: "trial" }));
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("limpa a conta e os registros da tentativa quando a preparação do cadastro falha", async () => {
    fixture.saveSubscription.mockResolvedValue({ error: { code: "test-error" } });
    expect((await send(register, credentials)).status).toBe(503);
    expect(fixture.deleteUser).toHaveBeenCalledWith(user.id);
    expect(fixture.deleteRecord).toHaveBeenCalledWith("app_state", "id", user.id);
    expect(fixture.deleteRecord).toHaveBeenCalledWith("user_subscriptions", "user_id", user.id);
  });

  it("inicia uma sessão compartilhada após conferir a liberação jurídica", async () => {
    fixture.legalAccess.mockResolvedValueOnce({ allowed: false, expired: false }).mockResolvedValueOnce({ allowed: true, isAdmin: false });
    const body = { ...credentials, action: "login", audience: "legal" };
    const denied = await send(register, body);
    expect(denied.status).toBe(403);
    expect(denied.headers.get("set-cookie")).toBeNull();
    expect(fixture.signOut).toHaveBeenCalledWith({ scope: "local" });

    const allowed = await send(register, body);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("set-cookie")).toMatch(/^__Host-access_portal_refresh=refresh-fixture/);
    expect(await allowed.json()).toEqual({ ok: true, userId: user.id, isAdmin: false });
  });

  it("renova a sessão financeira pelo cookie e mantém o token de renovação fora do JSON", async () => {
    fixture.refresh.mockResolvedValue({ data: { session: tokens }, error: null });
    const response = await send(session, { refresh_token: "legacy" }, { cookie: "__Host-access_portal_refresh=previous" });
    expect(fixture.refresh).toHaveBeenCalledWith({ refresh_token: "previous" });
    expect(await response.json()).toEqual({ access_token: tokens.access_token, expires_in: 3600, token_type: "bearer" });
    expect(response.headers.get("set-cookie")).toMatch(/__Host-access_portal_refresh=refresh-fixture.*HttpOnly; Secure; SameSite=Lax/);
  });

  it("limpa sessão inválida e rejeita corpo excessivo antes de acessar autenticação", async () => {
    const denied = await send(session, {});
    expect(denied.status).toBe(401);
    expect(denied.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await send(session, { refresh_token: "a".repeat(2048) })).status).toBe(400);
    expect(fixture.refresh).not.toHaveBeenCalled();
  });
});
