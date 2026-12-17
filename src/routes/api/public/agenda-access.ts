import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { portalAuth } from "@/lib/portal-auth.server";
import { rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import { isSuspended } from "@/lib/legal-grants.server";
import { legalEntitlement } from "@/lib/legal-entitlement";
import { searchLegalAccounts } from "@/lib/hub-operations.server";
import { brasiliaDate, dateField } from "@/lib/hub-settings";

const grantKey = "legal_agenda_grant";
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

function agendaGrant(metadata: Record<string, unknown>) {
  const details = metadata[grantKey];
  const granted = details != null && typeof details === "object" && "enabled" in details && details.enabled === true;
  return legalEntitlement(granted, details);
}

async function roleFor(id: string) {
  const { data, error } = await supabaseAdmin.from("user_roles")
    .select("user_id").eq("user_id", id).eq("role", "admin").maybeSingle();
  if (error) throw error;
  return Boolean(data);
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
    if (!isAdmin) return reply({ error: "Acesso restrito a administradores." }, 403);

    const change = request.method === "PATCH" ? changeField.safeParse(await request.json().catch(() => null)) : null;
    const targetEmail = emailField.safeParse(change ? change.data?.email : email);
    if (!targetEmail.success || (change && !change.success)) return reply({ error: "Confira o e-mail e os dados da liberação." }, 400);
    const target = await findUser(targetEmail.data);
    if (!target) return reply({ error: "Nenhuma conta encontrada com esse e-mail." }, 404);
    const targetAdmin = await roleFor(target.id);
    const suspended = isSuspended(target);
    const current = agendaGrant(target.app_metadata);
    if (!change?.success) return reply({ email: target.email, isAdmin: targetAdmin, suspended, grant: current });

    if (targetAdmin) return reply({ error: "Esta conta já tem acesso pela função de administrador." }, 409);
    const { enabled, reason, validUntil } = change.data;
    if (enabled && suspended) return reply({ error: "Esta conta está suspensa." }, 409);
    if (enabled && validUntil && validUntil < brasiliaDate()) return reply({ error: "Informe uma data de hoje em diante." }, 400);

    const details = { enabled, revoked: !enabled, valid_until: enabled ? validUntil : null,
      reason, changed_at: new Date().toISOString() };
    const metadata = { [grantKey]: details };
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(target.id, { app_metadata: metadata });
    if (updateError) throw updateError;

    const { error: auditError } = await supabaseAdmin.from("admin_audit_log").insert({
      actor_user_id: auth.userId, actor_email: auth.user.email || "",
      target_user_id: target.id, target_email: target.email || "",
      action: "access.agenda_grant_changed", reason,
      before_data: { enabled: current.enabled, valid_until: current.validUntil }, after_data: details,
    });
    if (auditError) console.error("[agenda] Failed to record access change");
    return reply({ email: target.email, isAdmin: false, suspended, grant: agendaGrant(metadata) });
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
