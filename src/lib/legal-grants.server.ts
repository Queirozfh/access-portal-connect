import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const LEGAL_FEATURE = "legal.calculators";

export function isSuspended(user: User) {
  return Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now());
}

export function manualFeatures(user: User): string[] {
  const grants: unknown = user.app_metadata?.["manual_feature_grants"];
  return Array.isArray(grants) ? grants.filter((feature): feature is string => typeof feature === "string") : [];
}

export async function updateLegalGrant(actor: { id: string; email?: string }, id: string, enabled: boolean, reason: string) {
  const admin = supabaseAdmin.auth.admin;
  const { data, error } = await admin.getUserById(id);
  if (error || !data.user) {
    return error?.status && error.status !== 404
      ? { status: 503, error: "Não foi possível consultar o usuário." }
      : { status: 404, error: "Usuário não encontrado." };
  }

  const { data: targetRole, error: roleError } = await supabaseAdmin.from("user_roles")
    .select("user_id").eq("user_id", id).eq("role", "admin").maybeSingle();
  if (roleError) return { status: 503, error: "Não foi possível conferir a função do usuário." };
  if (targetRole) return { status: 409, error: "Esta conta recebe acesso pela função de administrador." };
  if (enabled && isSuspended(data.user)) {
    return { status: 409, error: "Esta conta está suspensa. Reative a conta antes de liberar o acesso jurídico." };
  }

  const previous = manualFeatures(data.user);
  if (previous.includes(LEGAL_FEATURE) === enabled) return { enabled };
  const next = enabled ? [...previous, LEGAL_FEATURE] : previous.filter((feature) => feature !== LEGAL_FEATURE);
  // Preserve access level, expiry, plan markers and any other administrative
  // metadata when toggling the legal calculator grant.
  const { error: updateError } = await admin.updateUserById(id, {
    app_metadata: { ...((data.user.app_metadata || {}) as Record<string, unknown>), manual_feature_grants: next },
  });
  if (updateError) return { status: 503, error: "Não foi possível atualizar a liberação individual." };

  const { error: auditError } = await supabaseAdmin.from("admin_audit_log").insert({
    actor_user_id: actor.id,
    actor_email: actor.email || "",
    target_user_id: id,
    target_email: data.user.email || "",
    action: "access.manual_feature_changed",
    reason,
    before_data: { features: previous },
    after_data: { features: next },
  });
  if (auditError) console.error("[admin] Failed to write manual feature audit event");
  return { enabled };
}
