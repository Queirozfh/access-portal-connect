import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isSuspended } from "./legal-grants.server";
import { legalEntitlement } from "./legal-entitlement";
import { brasiliaDate } from "./hub-settings";

const grantKey = "legal_agenda_grant";

export function agendaGrant(metadata: Record<string, unknown>) {
  const details = metadata[grantKey];
  const granted = details != null && typeof details === "object" && "enabled" in details && details.enabled === true;
  return legalEntitlement(granted, details);
}

export async function agendaAdminRole(id: string) {
  const { data, error } = await supabaseAdmin.from("user_roles")
    .select("user_id").eq("user_id", id).eq("role", "admin").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}


export async function updateAgendaGrant(
  actor: User, target: User, { enabled, reason, validUntil }: { enabled: boolean; reason: string; validUntil: string | null },
) {
  const targetAdmin = await agendaAdminRole(target.id);
  const suspended = isSuspended(target);
  const current = agendaGrant(target.app_metadata);
  if (targetAdmin) return { status: 409, error: "Esta conta já tem acesso pela função de administrador." } as const;
  if (enabled && suspended) return { status: 409, error: "Esta conta está suspensa." } as const;
  if (enabled && validUntil && validUntil < brasiliaDate()) return { status: 400, error: "Informe uma data de hoje em diante." } as const;

  const details = { enabled, revoked: !enabled, valid_until: enabled ? validUntil : null,
    reason, changed_at: new Date().toISOString() };
  const metadata = { [grantKey]: details };
  const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(target.id, { app_metadata: metadata });
  if (updateError) throw updateError;

  const { error: auditError } = await supabaseAdmin.from("admin_audit_log").insert({
    actor_user_id: actor.id, actor_email: actor.email || "",
    target_user_id: target.id, target_email: target.email || "",
    action: "access.agenda_grant_changed", reason,
    before_data: { enabled: current.enabled, valid_until: current.validUntil }, after_data: details,
  });
  if (auditError) console.error("[agenda] Failed to record access change");
  return { status: 200, data: { email: target.email, isAdmin: false, suspended, grant: agendaGrant(metadata) } } as const;
}
