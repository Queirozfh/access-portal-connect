vi.mock('@/lib/security-events.server', () => ({ recordSecurityEvent: async () => {} }));
vi.mock('@/lib/admin-gate.server', () => ({ requireAdminAccess: async () => ({ userId: 'actor' }) }));
import { beforeEach, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  auth: vi.fn(),
  role: vi.fn(),
  search: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
}));

vi.mock("@/lib/portal-auth.server", () => ({ portalAuth: fixtures.auth }));
vi.mock("@/lib/hub-operations.server", () => ({ searchLegalAccounts: fixtures.search }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { admin: { getUserById: fixtures.find, updateUserById: fixtures.update } },
    from: () => ({ insert: fixtures.insert, select: () => ({
      eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    }) }),
  },
}));

import { Route } from "@/routes/api/public/agenda-access";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = Route.options.server!.handlers as Record<"GET" | "PATCH", Handler>;
const email = "conta@example.test";

function send(method: "GET" | "PATCH", query = "", body?: object) {
  return handlers[method]({ request: new Request("https://hub.example.test/api/public/agenda-access" + query, {
    method, ...(body ? { body: JSON.stringify(body) } : {}),
  }) });
}

function signIn(metadata = {}, admin = false) {
  fixtures.auth.mockResolvedValue({
    userId: "actor", user: { app_metadata: metadata }, client: { rpc: fixtures.role },
  });
  fixtures.role.mockResolvedValue({ data: admin, error: null });
}

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.search.mockResolvedValue({ data: [{ id: "target", email }], error: null });
  fixtures.find.mockResolvedValue({ data: { user: { id: "target", email, app_metadata: {} } }, error: null });
  fixtures.update.mockResolvedValue({ error: null });
  fixtures.insert.mockResolvedValue({ error: null });
});

it("requires a verified session and keeps calculator access separate", async () => {
  expect((await send("GET")).status).toBe(401);
  signIn({ manual_feature_grants: ["legal.calculators"] });
  expect(await (await send("GET")).json()).toMatchObject({ allowed: false });
  signIn({ legal_agenda_grant: { enabled: true, valid_until: "2000-01-01" } });
  expect(await (await send("GET")).json()).toMatchObject({ allowed: false });
  signIn({ legal_agenda_grant: { enabled: true } });
  expect(await (await send("GET")).json()).toMatchObject({ allowed: true });
});

it("blocks account lookup and permission updates for non-admins", async () => {
  signIn();
  expect((await send("GET", "?email=" + email)).status).toBe(403);
  expect((await send("PATCH", "", { email, enabled: true, reason: "", validUntil: null })).status).toBe(403);
  expect(fixtures.search).not.toHaveBeenCalled();
  expect(fixtures.update).not.toHaveBeenCalled();
});

it("lets admins locate an exact email, grant access, and revoke it", async () => {
  signIn({}, true);
  expect((await send("GET", "?email=outra@example.test")).status).toBe(404);
  expect(await (await send("GET", "?email=" + email)).json()).toMatchObject({ email, grant: { enabled: false } });
  for (const enabled of [true, false]) {
    const response = await send("PATCH", "", { email, enabled, reason: "Acesso de teste", validUntil: null });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ grant: { enabled } });
    expect(fixtures.update).toHaveBeenLastCalledWith("target", {
      app_metadata: { legal_agenda_grant: expect.objectContaining({ enabled, revoked: !enabled }) },
    });
  }
  expect(fixtures.insert).toHaveBeenCalledTimes(2);
});
