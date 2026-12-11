import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  const adminId = "21c09206-5d19-433a-9acf-7a3a759957cf";
  const memberId = "211a0d8c-37ac-4cb0-840e-06ef7184f816";
  const admin = { id: adminId, email: "admin@example.test", app_metadata: {} };
  const member = {
    id: memberId,
    email: "member@example.test",
    user_metadata: { name: "Usuária de teste" },
    app_metadata: { access_level: 2, manual_feature_grants: ["another.feature"] },
  };
  return { admin, member, listUsers: vi.fn(), update: vi.fn(), audit: vi.fn(), refresh: vi.fn() };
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

import { Route } from "@/routes/api/public/legal";

const handlers = Route.options.server!.handlers as Record<"GET" | "PATCH", (context: { request: Request }) => Promise<Response>>;

function request(method: "GET" | "PATCH", token: string, resource: string, enabled?: boolean, origin = "https://hub.example.test") {
  return handlers[method]({
    request: new Request(`https://hub.example.test/api/public/legal${resource}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: token === "finance" ? "__Host-access_portal_refresh=admin" : `__Secure-hub_legal_refresh=${token}`,
      },
      ...(method === "PATCH" ? { body: JSON.stringify({ id: fixture.member.id, enabled }) } : {}),
    }),
  });
}

describe("Legal access administration", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-only");
    fixture.member.app_metadata.manual_feature_grants = ["another.feature"];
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

  it("requires a legal administrator session to list or change grants", async () => {
    fixture.member.app_metadata.manual_feature_grants.push("legal.calculators");
    expect((await request("GET", "finance", "?resource=admin")).status).toBe(401);
    expect((await request("GET", "member", "?resource=admin")).status).toBe(403);
    expect((await request("PATCH", "member", "?resource=admin", true)).status).toBe(403);
    expect((await request("PATCH", "admin", "?resource=admin", true, "https://other.example.test")).status).toBe(403);
    expect(fixture.listUsers).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("serves only allowlisted index series under a legal session", async () => {
    const fetchStub = vi.fn().mockResolvedValue(Response.json([
      { data: "01/11/2024", valor: "0.35" },
    ]));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const resource = "?resource=indices&index=igpm";
      expect((await request("GET", "finance", resource)).status).toBe(401);
      expect((await request("GET", "member", resource)).status).toBe(403);
      expect((await request("GET", "admin", "?resource=indices&index=other")).status).toBe(400);
      expect(fetchStub).not.toHaveBeenCalled();
      fixture.member.app_metadata.manual_feature_grants.push("legal.calculators");
      const response = await request("GET", "member", resource);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toMatchObject({ series: [{ id: "igpm", last: "2024-11", values: [["2024-11", 0.35]] }] });
      expect(fetchStub.mock.calls[0]?.[0]).toContain("https://api.bcb.gov.br/dados/serie/bcdata.sgs.189/");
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
      { id: fixture.member.id, enabled: false, isAdmin: false },
    ] });
    expect((await request("GET", "member", "")).status).toBe(403);
    expect(await (await request("PATCH", "admin", "?resource=admin", true)).json()).toEqual({ enabled: true });
    expect(await (await request("GET", "member", "")).json()).toEqual({ userId: fixture.member.id, isAdmin: false });
    expect(await (await request("PATCH", "admin", "?resource=admin", false)).json()).toEqual({ enabled: false });
    expect((await request("GET", "member", "?resource=tools")).status).toBe(403);
    expect(fixture.member.app_metadata).toEqual({ access_level: 2, manual_feature_grants: ["another.feature"] });
    expect(fixture.audit).toHaveBeenCalledTimes(2);
    expect(fixture.audit).toHaveBeenLastCalledWith(expect.objectContaining({
      actor_user_id: fixture.admin.id,
      target_user_id: fixture.member.id,
      before_data: { features: ["another.feature", "legal.calculators"] },
      after_data: { features: ["another.feature"] },
    }));
  });
});
