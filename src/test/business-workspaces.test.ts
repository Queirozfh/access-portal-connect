import { beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/business-workspaces";

const fixture = vi.hoisted(() => ({
  auth: vi.fn(), entitlement: vi.fn(), isAdmin: vi.fn(), context: vi.fn(),
  rpc: vi.fn(), from: vi.fn(), row: vi.fn(), update: vi.fn(), filter: vi.fn(),
}));
vi.mock("@/lib/portal-auth.server", () => ({ portalAuth: fixture.auth }));
vi.mock("@/lib/business-workspaces.server", () => ({
  businessPlanForOwner: fixture.entitlement, businessWorkspaceContext: fixture.context, userIsAdmin: fixture.isAdmin,
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: fixture.from, rpc: fixture.rpc },
}));

const account = "10000000-0000-4000-8000-000000000001";
const workspace = "20000000-0000-4000-8000-000000000002";
const invitation = "30000000-0000-4000-8000-000000000003";
const other = "40000000-0000-4000-8000-000000000004";
const auth = { userId: account, user: { email: "member@example.test" } };
const origin = "https://hub.example.test";
const handlers = Route.options.server!.handlers as Record<"GET" | "POST", (context: { request: Request }) => Promise<Response>>;

function post(body: Record<string, unknown>, suppliedOrigin = origin) {
  return handlers.POST({ request: new Request(origin + "/api/public/business-workspaces", {
    method: "POST", headers: { origin: suppliedOrigin }, body: JSON.stringify(body),
  }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  fixture.auth.mockResolvedValue(auth);
  fixture.entitlement.mockResolvedValue({ active: true, accessLevel: 5, memberLimit: 5 });
  fixture.isAdmin.mockResolvedValue(false);
  fixture.rpc.mockResolvedValue({ data: workspace, error: null });
  const query = { select: () => query, eq: fixture.filter, update: fixture.update, maybeSingle: fixture.row };
  fixture.filter.mockReturnValue(query);
  fixture.update.mockReturnValue(query);
  fixture.from.mockReturnValue(query);
});

describe("Empresas compartilhadas — rota do servidor", () => {
  it("recusa operações de outra origem e operações sem sessão", async () => {
    expect((await post({ action: "create", name: "Empresa" }, "https://elsewhere.example.test")).status).toBe(403);
    fixture.auth.mockResolvedValue(null);
    expect((await post({ action: "create", name: "Empresa" })).status).toBe(403);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("exige nível 5 efetivo e copia somente os dados PJ ao criar um espaço", async () => {
    fixture.entitlement.mockResolvedValueOnce({ active: false, accessLevel: 4, memberLimit: 1 });
    expect((await post({ action: "create", name: "Empresa" })).status).toBe(403);
    expect(fixture.rpc).not.toHaveBeenCalled();

    const PJ = { items: [{ id: "company-only" }] };
    fixture.row.mockResolvedValue({ data: { json: JSON.stringify({
      v: 1, financeProfiles: { PF: { items: [{ id: "private-pf" }] }, PJ }, patrimonioApp: { rows: ["legacy-pf"] },
    }) }, error: null });
    const response = await post({ action: "create", name: " Empresa " });
    expect(response.status).toBe(200);
    expect(fixture.rpc).toHaveBeenCalledWith("create_business_workspace", {
      p_owner: account, p_name: "Empresa", p_member_limit: 5, p_initial_state: JSON.stringify({ v: 1, financeProfiles: { PJ }, patrimonioApp: {} }),
    });
  });

  it("normaliza o e-mail do convite, rejeita a função de titular e sinaliza o limite do plano", async () => {
    const payload = { action: "invite", workspace_id: workspace, email: " CONVIDADO@EXAMPLE.TEST " };
    expect((await post({ ...payload, role: "owner" })).status).toBe(400);
    expect(fixture.rpc).not.toHaveBeenCalled();
    fixture.rpc.mockResolvedValue({ data: null, error: { code: "23514", message: "seat_limit" } });

    const reachedLimit = await post({ ...payload, role: "accountant" });
    expect(reachedLimit.status).toBe(409);
    expect(fixture.rpc).toHaveBeenCalledWith("invite_business_workspace_member", {
      p_workspace_id: workspace, p_actor: account, p_email: "convidado@example.test", p_role: "accountant",
    });
  });

  it("aceita o convite com a identidade da sessão e ignora identidade enviada no corpo", async () => {
    const response = await post({ action: "accept-invitation", invitation_id: invitation, user_id: other, email: "other@example.test" });
    expect(await response.json()).toEqual({ ok: true, workspaceId: workspace });
    expect(fixture.rpc).toHaveBeenCalledWith("accept_business_workspace_invitation", {
      p_invitation_id: invitation, p_user_id: account, p_email: auth.user.email,
    });
  });

  it("returns a canceled invitation when current authorization is lost", async () => {
    fixture.rpc.mockResolvedValue({ data: null, error: null });
    const response = await post({ action: 'accept-invitation', invitation_id: invitation });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('cancelado') });
  });

  it("bloqueia mudança de função por colaborador e protege o titular contra alteração", async () => {
    const payload = { action: "change-role", workspace_id: workspace, user_id: other, role: "accountant" };
    fixture.row.mockResolvedValueOnce({ data: { role: "collaborator" }, error: null });
    expect((await post(payload)).status).toBe(403);
    fixture.row.mockResolvedValueOnce({ data: { role: "admin" }, error: null })
      .mockResolvedValueOnce({ data: { role: "owner" }, error: null });
    expect((await post(payload)).status).toBe(400);
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("recusa a leitura do histórico por quem não pertence ao espaço", async () => {
    fixture.context.mockResolvedValue(null);
    const response = await handlers.GET({ request: new Request(origin + "/api/public/business-workspaces?changes_for=" + workspace) });
    expect(response.status).toBe(403);
    expect(fixture.context).toHaveBeenCalledWith(workspace, account);
    expect(fixture.from).not.toHaveBeenCalled();
  });
});
