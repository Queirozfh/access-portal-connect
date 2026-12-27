vi.mock('@/lib/admin-gate.server', () => ({ adminIsUnlocked: async () => true }));
vi.mock('@/lib/security-events.server', () => ({ recordSecurityEvent: async () => {} }));

import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  const adminId = "21c09206-5d19-433a-9acf-7a3a759957cf";
  const memberId = "211a0d8c-37ac-4cb0-840e-06ef7184f816";
  const admin = { id: adminId, email: "admin@example.test", app_metadata: {} };
  const member = {
    id: memberId,
    email: "member@example.test",
    user_metadata: { name: "Usuária de teste" },
    app_metadata: { access_level: 2, manual_feature_grants: ["another.feature"], legal_calculator_grant: {} as Record<string, unknown> },
  };
  return { admin, member, listUsers: vi.fn(), update: vi.fn(), audit: vi.fn(), refresh: vi.fn(), search: vi.fn(),
    settings: vi.fn(), adminSettings: vi.fn(), saveSettings: vi.fn(), health: vi.fn(), observation: vi.fn() };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { refreshSession: fixture.refresh },
    rpc: async (_name: string, { _user_id }: { _user_id: string }) => ({ data: _user_id === fixture.admin.id, error: null }),
  }),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { admin: {
      listUsers: fixture.listUsers,
      updateUserById: fixture.update,
      getUserById: async (id: string) => ({ data: { user: id === fixture.admin.id ? fixture.admin : fixture.member }, error: null }),
    } },
    from: (table: string) => table === "admin_audit_log"
      ? { insert: fixture.audit }
      : { select: () => ({
        eq: (_column: string, id: string) => ({
          // Return only the administrator role requested by the route.
          eq: () => ({ maybeSingle: async () => ({ data: id === fixture.admin.id ? { user_id: id } : null, error: null }) }),
          in: async () => ({ data: [{ user_id: fixture.admin.id }], error: null }),
        }),
      }) },
  },
}));

vi.mock("@/lib/hub-operations.server", () => ({
  searchLegalAccounts: fixture.search,
  readHubSettings: fixture.settings,
  readAdminHubSettings: fixture.adminSettings,
  saveHubSettings: fixture.saveSettings,
  listIndexHealth: fixture.health,
  recordIndexObservation: fixture.observation,
}));

import { Route } from "@/routes/api/public/legal";
import { hubDefaults } from "@/lib/hub-settings";

const handlers = Route.options.server!.handlers as Record<"GET" | "PATCH" | "POST", (context: { request: Request }) => Promise<Response>>;

function request(method: "GET" | "PATCH" | "POST", token: string, resource: string, change?: boolean | Record<string, unknown>, origin = "https://hub.example.test") {
  return handlers[method]({
    request: new Request(`https://hub.example.test/api/public/legal${resource}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: token === "finance" ? "__Host-access_portal_refresh=admin" : `__Secure-hub_legal_refresh=${token}`,
      },
      ...(method === "PATCH" ? { body: JSON.stringify(typeof change === "boolean" ? { id: fixture.member.id, enabled: change } : change) } : {}),
    }),
  });
}

describe("Legal access administration", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-only");
    fixture.member.app_metadata.manual_feature_grants = ["another.feature"];
    fixture.member.app_metadata.legal_calculator_grant = {};
    Reflect.deleteProperty(fixture.member.app_metadata, "legal_agenda_grant");
    fixture.settings.mockReset().mockResolvedValue(hubDefaults);
    fixture.adminSettings.mockReset().mockResolvedValue({ version: 0, settings: hubDefaults, history: [] });
    fixture.saveSettings.mockReset();
    fixture.health.mockReset().mockResolvedValue([]);
    fixture.observation.mockReset().mockResolvedValue(undefined);
    fixture.search.mockReset();
    fixture.listUsers.mockReset().mockResolvedValue({ data: { users: [fixture.admin, fixture.member], total: 2 }, error: null });
    fixture.audit.mockReset().mockResolvedValue({ error: null });
    fixture.update.mockReset().mockImplementation(async (_id, { app_metadata }) => {
      Object.assign(fixture.member.app_metadata, app_metadata);
      return { error: null };
    });
    fixture.refresh.mockReset().mockImplementation(async ({ refresh_token }) => ({
      data: { user: refresh_token === "admin" ? fixture.admin : fixture.member, session: { refresh_token } },
      error: null,
    }));
  });

  it("adopts a legacy legal session and keeps a shared session when legal access is denied", async () => {
    const migrated = await request("GET", "admin", "");
    expect(migrated.status).toBe(200);
    expect(migrated.headers.get("Set-Cookie")).toContain("__Host-access_portal_refresh=admin");
    expect(migrated.headers.get("Set-Cookie")).toContain("__Secure-hub_legal_refresh=;");

    fixture.refresh.mockResolvedValueOnce({
      data: { user: fixture.member, session: { refresh_token: "refreshed" } }, error: null,
    });
    const denied = await request("GET", "finance", "");
    expect(denied.status).toBe(403);
    expect(denied.headers.get("Set-Cookie")).toContain("__Host-access_portal_refresh=refreshed");
  });

  it("uses the same administration flow with independent Agenda grants", async () => {
    const resource = "?resource=agenda-admin";
    expect((await request("GET", "member", resource)).status).toBe(403);
    expect((await request("GET", "finance", "?resource=agenda-admin-session")).status).toBe(200);
    const listed = await request("GET", "finance", resource);
    expect(await listed.json()).toMatchObject({
      users: expect.arrayContaining([expect.objectContaining({ id: fixture.member.id, grant: expect.objectContaining({ enabled: false }) })]),
    });
    const granted = await request("PATCH", "finance", resource, true);
    expect(granted.status).toBe(200);
    expect(await granted.json()).toMatchObject({ grant: { enabled: true } });
    expect(fixture.update).toHaveBeenCalledWith(fixture.member.id, {
      app_metadata: { legal_agenda_grant: expect.objectContaining({ enabled: true }) },
    });
    expect(fixture.member.app_metadata.manual_feature_grants).toEqual(["another.feature"]);
  });

  it("requires a legal administrator session to list or change grants", async () => {
    fixture.member.app_metadata.manual_feature_grants.push("legal.calculators");
    expect((await request("GET", "finance", "?resource=admin")).status).toBe(200);
    fixture.listUsers.mockClear();
    expect((await request("GET", "member", "?resource=admin")).status).toBe(403);
    expect((await request("PATCH", "member", "?resource=admin", true)).status).toBe(403);
    expect((await request("PATCH", "admin", "?resource=admin", true, "https://other.example.test")).status).toBe(403);
    expect(fixture.listUsers).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("serves only allowlisted index series under a legal session", async () => {
    const fetchStub = vi.fn().mockResolvedValue(Response.json({
      "@odata.count": 2, value: [{ CodigoSerie: 189, Data: "1994-07-01", Valor: 4.33 },
        { CodigoSerie: 189, Data: "2024-11-01", Valor: 0.35 }],
    }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const resource = "?resource=indices&index=igpm";
      expect((await request("GET", "finance", "?resource=indices&index=outside")).status).toBe(400);
      expect((await request("GET", "member", resource)).status).toBe(403);
      expect((await request("GET", "admin", "?resource=indices&index=other")).status).toBe(400);
      expect(fetchStub).not.toHaveBeenCalled();
      fixture.member.app_metadata.manual_feature_grants.push("legal.calculators");
      const response = await request("GET", "member", resource);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const official = (await response.json()).series[0];
      expect(official).toMatchObject({ id: "igpm", last: "2024-11", values: [["1994-07", 4.33], ["2024-11", 0.35]] });
      expect(official).not.toHaveProperty("reference");
      const monthly = await request("GET", "member", resource + "&monthlyReference=igpm");
      expect(await monthly.json()).toMatchObject({ series: [{ ...official, reference: { "1994-07": 40 } }] });
      expect(fetchStub).toHaveBeenCalledTimes(1);
      expect(fetchStub.mock.calls[0]?.[0]).toContain("odata/Valores?%24filter=CodigoSerie%20eq%20189");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("grants and revokes legal access, preserving other permissions and recording the operator", async () => {
    const list = await request("GET", "admin", "?resource=admin");
    expect(list.status).toBe(200);
    expect(list.headers.get("cache-control")).toContain("no-store");
    expect(await list.json()).toMatchObject({ users: [
      { id: fixture.admin.id, isAdmin: true },
      { id: fixture.member.id, grant: expect.objectContaining({ enabled: false }), isAdmin: false },
    ] });
    expect((await request("GET", "member", "")).status).toBe(403);
    expect(await (await request("PATCH", "admin", "?resource=admin", true)).json()).toMatchObject({ enabled: true });
    expect(await (await request("GET", "member", "")).json()).toMatchObject({ userId: fixture.member.id, isAdmin: false });
    expect(await (await request("PATCH", "admin", "?resource=admin", false)).json()).toMatchObject({ enabled: false, grant: { status: "revoked" } });
    expect((await request("GET", "member", "?resource=tools")).status).toBe(403);
    expect(fixture.member.app_metadata).toMatchObject({ access_level: 2, manual_feature_grants: ["another.feature"] });
    expect(fixture.audit).toHaveBeenCalledTimes(2);
    expect(fixture.audit).toHaveBeenLastCalledWith(expect.objectContaining({
      actor_user_id: fixture.admin.id,
      target_user_id: fixture.member.id,
      before_data: { features: ["another.feature", "legal.calculators"], valid_until: null },
      after_data: { features: ["another.feature"], valid_until: null },
    }));
  });

  it("pesquisa o diretório paginado e encerra o acesso jurídico ao fim da data de Brasília", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
    try {
      const result = await request("PATCH", "admin", "?resource=admin", {
        id: fixture.member.id, enabled: true, validUntil: "2026-12-14", reason: "Teste jurídico",
      });
      expect(await result.json()).toMatchObject({ grant: { enabled: true, validUntil: "2026-12-14", reason: "Teste jurídico" } });
      expect(fixture.member.app_metadata.access_level).toBe(2);
      vi.setSystemTime(new Date("2026-12-15T02:59:59Z"));
      expect((await request("GET", "member", "?resource=tools")).status).toBe(200);
      vi.setSystemTime(new Date("2026-12-15T03:00:00Z"));
      expect((await request("GET", "member", "?resource=tools")).status).toBe(403);

      fixture.search.mockResolvedValue({ data: [{
        id: fixture.member.id, email: fixture.member.email, name: fixture.member.user_metadata.name, banned_until: null,
        has_grant: true, grant_details: fixture.member.app_metadata.legal_calculator_grant,
      }], error: null });
      const page = await request("GET", "admin", "?resource=admin&page=2&q=Teste");
      expect(fixture.search).toHaveBeenCalledWith("Teste", 30);
      expect(await page.json()).toMatchObject({
        page: 2, users: [{ id: fixture.member.id, grant: { enabled: false, status: "expired" } }],
      });
    } finally { vi.useRealTimers(); }
  });

  it("protege configurações, testes de integração e calculadoras em piloto ou manutenção", async () => {
    fixture.member.app_metadata.manual_feature_grants.push("legal.calculators");
    fixture.settings.mockResolvedValue({
      ...hubDefaults, tools: { ...hubDefaults.tools, labor: "maintenance", debt: "pilot" },
    });
    expect((await request("GET", "member", "?resource=hub-settings")).status).toBe(403);
    expect((await request("GET", "member", "?resource=integrations")).status).toBe(403);
    expect((await request("POST", "member", "?resource=integrations&index=selic")).status).toBe(403);
    expect((await request("GET", "member", "?resource=labor&embed=1")).status).toBe(403);
    expect((await request("GET", "admin", "?resource=labor&embed=1")).status).toBe(403);
    expect((await request("GET", "member", "?resource=indices&index=igpm")).status).toBe(403);
    expect((await request("GET", "admin", "?resource=hub-settings")).status).toBe(200);
    expect((await request("PATCH", "admin", "?resource=hub-settings", {
      version: 0, settings: { ...hubDefaults, supportUrl: "javascript:alert(1)" },
    })).status).toBe(400);
    expect(fixture.saveSettings).not.toHaveBeenCalled();

    fixture.saveSettings.mockResolvedValue({ status: 409, error: "As configurações mudaram." });
    expect((await request("PATCH", "admin", "?resource=hub-settings", { version: 2, restoreId: 1 })).status).toBe(409);
    expect(fixture.saveSettings).toHaveBeenCalledWith(fixture.admin, 2, null, 1);
  });
});
