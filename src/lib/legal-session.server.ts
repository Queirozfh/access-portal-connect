import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isSuspended } from "./legal-grants.server";
import { legalAccountEntitlement } from "./legal-entitlement";

const LEGAL_COOKIE = "__Secure-hub_legal_refresh";
const LEGAL_PATH = "/api/public/legal";

export function legalSessionCookie(token = "") {
  const maxAge = token ? 60 * 60 * 24 : 0;
  return `${LEGAL_COOKIE}=${encodeURIComponent(token)}; Path=${LEGAL_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

export function readLegalRefresh(request: Request): string {
  const entry = (request.headers.get("cookie") || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(LEGAL_COOKIE + "="));
  if (!entry) return "";
  try {
    const token = decodeURIComponent(entry.slice(LEGAL_COOKIE.length + 1));
    return token.length <= 4_096 ? token : "";
  } catch {
    return "";
  }
}

export function legalAuthClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  return url && key ? createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) : null;
}

export async function checkLegalAccess(client: SupabaseClient<Database>, user: User) {
  if (isSuspended(user)) return { allowed: false, isAdmin: false };

  const { data, error } = await client.rpc("has_role", { _user_id: user.id, _role: "admin" });
  if (error) throw Error("Não foi possível confirmar a permissão da conta.");
  const isAdmin = data === true;
  const grant = legalAccountEntitlement(user.app_metadata);
  return { allowed: isAdmin || grant.enabled, isAdmin, expired: grant.status === "expired" };
}
