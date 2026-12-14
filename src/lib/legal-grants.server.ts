import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { LEGAL_FEATURE, legalAccountEntitlement } from "./legal-entitlement";

export function isSuspended(user: User) {
  return Boolean(user.banned_until && Date.parse(user.banned_until) > Date.now());
}

export function manualFeatures(user: User): string[] {
  const grants: unknown = user.app_metadata?.["manual_feature_grants"];
  return Array.isArray(grants) ? grants.filter((feature): feature is string => typeof feature === "string") : [];
}

export async function updateLegalGrant(
  actor: { id: string; email?: string }, id: string, enabled: boolean, reason: string, validUntil: string | null = null,
) {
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
  const previousGrant = legalAccountEntitlement(data.user.app_metadata);
  if (previous.includes(LEGAL_FEATURE) === enabled && previousGrant.validUntil === validUntil &&
      (!enabled || (previousGrant.enabled && previousGrant.reason === reason))) {
    return { enabled, grant: previousGrant };
  }
  const next = previous.filter((feature) => feature !== LEGAL_FEATURE);
  if (enabled) next.push(LEGAL_FEATURE);
  const details = { valid_until: enabled ? validUntil : null, reason, revoked: !enabled, changed_at: new Date().toISOString() };
  const metadata = { manual_feature_grants: next, legal_calculator_grant: details };
  const { error: updateError } = await admin.updateUserById(id, { app_metadata: metadata });
  if (updateError) return { status: 503, error: "Não foi possível atualizar a liberação individual." };

  const { error: auditError } = await supabaseAdmin.from("admin_audit_log").insert({
    actor_user_id: actor.id,
    actor_email: actor.email || "",
    target_user_id: id,
    target_email: data.user.email || "",
    action: "access.manual_feature_changed",
    reason,
    before_data: { features: previous, valid_until: previousGrant.validUntil },
    after_data: { features: next, valid_until: details.valid_until },
  });
  if (auditError) console.error("[admin] Failed to write manual feature audit event");
  return { enabled, grant: legalAccountEntitlement(metadata) };
}
