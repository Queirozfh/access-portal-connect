import { recordSecurityEvent } from '@/lib/security-events.server';
import { requireAdminAccess } from '@/lib/admin-gate.server';
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { portalAuth } from "@/lib/portal-auth.server";
import { rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import { isSuspended } from "@/lib/legal-grants.server";
import { agendaAdminRole, agendaGrant, updateAgendaGrant } from "@/lib/agenda-grants.server";
import { searchLegalAccounts } from "@/lib/hub-operations.server";
import { dateField } from "@/lib/hub-settings";

const emailField = z.string().trim().toLowerCase().max(255).email();
const changeField = z.object({
  email: emailField,
  enabled: z.boolean(),
  validUntil: dateField.nullable(),
  reason: z.string().trim().max(300),
});

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function findUser(email: string) {
  for (let offset = 0; offset <= 300_000; offset += 31) {
    const { data, error } = await searchLegalAccounts(email.slice(0, 120), offset);
    if (error) throw error;
    const match = data.find(row => row.email.toLowerCase() === email);
    if (match) {
      const { data: result, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(match.id);
      if (lookupError && lookupError.status !== 404) throw lookupError;
      return result?.user?.email?.toLowerCase() === email ? result.user : null;
    }
    if (data.length < 31) break;
  }
  return null;
}

async function handle(request: Request) {
  if (rejectCrossSiteRequest(request)) return reply({ error: "Origem inválida." }, 403);

  try {
    const auth = await portalAuth(request, { allowExpired: true });
    if (!auth) return reply({ error: "Entre novamente para acessar a Agenda Jurídica." }, 401);
    if (isSuspended(auth.user)) return reply({ error: "Esta conta está suspensa." }, 403);
    const { data: isAdmin, error: roleError } = await auth.client.rpc("has_role", {
      _user_id: auth.userId, _role: "admin",
    });
    if (roleError) throw roleError;

    const email = new URL(request.url).searchParams.get("email");
    if (request.method === "GET" && email === null) {
      const grant = agendaGrant(auth.user.app_metadata);
      return reply({ userId: auth.userId, isAdmin: isAdmin === true, allowed: isAdmin === true || grant.enabled });
    }
    if (!isAdmin) {
      await recordSecurityEvent(request, "admin.identity_denied", auth.userId);
      return reply({ error: "Acesso restrito a administradores." }, 403);
    }
    if (!await requireAdminAccess(request)) return reply({ error: "Desbloqueie o Admin com sua segunda senha.", code: "ADMIN_LOCKED" }, 403);

    const change = request.method === "PATCH" ? changeField.safeParse(await request.json().catch(() => null)) : null;
    const targetEmail = emailField.safeParse(change ? change.data?.email : email);
    if (!targetEmail.success || (change && !change.success)) return reply({ error: "Confira o e-mail e os dados da liberação." }, 400);
    const target = await findUser(targetEmail.data);
    if (!target) return reply({ error: "Nenhuma conta encontrada com esse e-mail." }, 404);
    const targetAdmin = await agendaAdminRole(target.id);
    const suspended = isSuspended(target);
    const current = agendaGrant(target.app_metadata);
    if (!change?.success) return reply({ email: target.email, isAdmin: targetAdmin, suspended, grant: current });

    const result = await updateAgendaGrant(auth.user, target, change.data);
    return result.status === 200 ? reply(result.data) : reply({ error: result.error }, result.status);
  } catch {
    return reply({ error: "Não foi possível consultar ou atualizar o acesso à Agenda Jurídica." }, 503);
  }
}

export const Route = createFileRoute("/api/public/agenda-access")({
  server: { handlers: {
    GET: ({ request }) => handle(request),
    PATCH: ({ request }) => handle(request),
  } },
});
