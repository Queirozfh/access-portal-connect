import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publicSession, refreshCookie, rejectCrossSiteRequest } from "@/lib/session-cookie.server";
import { checkLegalAccess, legalSessionCookie } from "@/lib/legal-session.server";
import { FREE_TRIAL_DAYS } from "@/lib/subscription-plans";

type AuthRpc = (
  name: "consume_auth_attempt" | "reset_auth_attempt",
  args: { p_kind: "login" | "signup"; p_ip_hash: string },
) => Promise<{ data: any; error: { code?: string; message?: string } | null }>;
type SupabaseAdminClient = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

const json = (body: unknown, status = 200, extraHeaders?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "Cache-Control": "no-store", ...Object.fromEntries(new Headers(extraHeaders)) } });
async function hashClientIp(ip: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function hashEmail(email: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
const localAuthAttempts = new Map<string, { startedAt: number; count: number }>();
function reserveLocalAuthAttempt(kind: "login" | "signup", ipHash: string) {
  const key = `${kind}:${ipHash}`;
  const now = Date.now();
  let entry = localAuthAttempts.get(key);
  if (!entry || entry.startedAt <= now - 15 * 60 * 1000) entry = { startedAt: now, count: 0 };
  entry.count += 1;
  localAuthAttempts.set(key, entry);
  return entry.count <= 5;
}
function resetLocalAuthAttempts(kind: "login" | "signup", ipHash: string) {
  localAuthAttempts.delete(`${kind}:${ipHash}`);
}
async function resetPersistentAuthAttempt(admin: SupabaseAdminClient, kind: "login" | "signup", ipHash: string) {
  try {
    const { error } = await (admin.rpc as unknown as AuthRpc)("reset_auth_attempt", {
      p_kind: kind,
      p_ip_hash: ipHash,
    });
    if (error) console.warn("[auth-rate-limit] Could not reset the persistent attempt counter", { code: error.code || "unknown" });
  } catch (error) {
    console.warn("[auth-rate-limit] Could not reset the persistent attempt counter", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}
function signupErrorMessage(error: { code?: string | undefined; message?: string | undefined; status?: number | undefined }): string {
  const code = String(error.code || "").toLowerCase(),
    message = String(error.message || "").toLowerCase();
  if (code === "signup_disabled" || /signups? (are )?disabled|signups? not allowed/.test(message))
    return "O cadastro público está desativado nas configurações de autenticação do projeto.";
  if (code === "email_address_not_authorized" || /email address not authorized/.test(message))
    return "O serviço de e-mail atual não está autorizado a enviar para este endereço. Configure um servidor SMTP próprio no Supabase.";
  if (code === "over_email_send_rate_limit" || /email rate limit exceeded/.test(message))
    return "O limite de envio de e-mails foi atingido. Aguarde antes de tentar novamente ou configure um SMTP próprio.";
  if (code === "weak_password" || /password.*(weak|characters|strength)/.test(message))
    return "A senha deve ter pelo menos 8 caracteres, incluindo letras e números.";
  if (code === "user_already_exists" || /user already registered|already been registered/.test(message))
    return "Não foi possível usar este e-mail. Se você já tem uma conta, escolha “Já tenho uma conta · Entrar”.";
  if (error.status === 429) return "Muitas tentativas. Aguarde alguns minutos e tente novamente.";
  if (/sending.*(confirmation|email)|smtp|email.*provider/.test(message))
    return "O serviço de confirmação por e-mail falhou. Revise o SMTP nas configurações de autenticação do Supabase.";
  return "Não foi possível concluir o cadastro. Verifique o e-mail e os requisitos da senha.";
}
function validEmail(email: string) {
  return email.length <= 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function validSignupPassword(password: string) {
  return password.length >= 8 && password.length <= 72 && /\p{L}/u.test(password) && /\p{N}/u.test(password);
}

export const Route = createFileRoute("/api/public/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (rejectCrossSiteRequest(request)) return json({ error: "Origem inválida." }, 403);
        const ip = request.headers.get("cf-connecting-ip") || "unknown";
        let body: { action?: unknown; email?: unknown; password?: unknown; audience?: unknown };
        try {
          body = await request.json();
        } catch {
          return json({ error: "Dados inválidos." }, 400);
        }
        const isLogin = body.action === "login",
          email = String(body.email || "")
            .trim()
            .toLowerCase(),
          password = String(body.password || "");
        const isLegalLogin = isLogin && body.audience === "legal";
        if (!validEmail(email)) return json({ error: "Informe um e-mail válido." }, 400);
        if (isLogin) {
          if (!password || password.length > 72) return json({ error: "Informe seu e-mail e senha." }, 400);
        } else if (!validSignupPassword(password))
          return json(
            { error: "A senha deve ter entre 8 e 72 caracteres, incluindo pelo menos uma letra e um número." },
            400,
          );
        const url = process.env["SUPABASE_URL"],
          key = process.env["SUPABASE_PUBLISHABLE_KEY"];
        if (!url || !key)
          return json(
            {
              error: isLogin
                ? "O login está temporariamente indisponível."
                : "O cadastro está temporariamente indisponível.",
            },
            503,
          );
        const ipHash = await hashClientIp(ip);
        const emailHash = await hashEmail(email);
        const authKind = isLogin ? "login" : "signup";
        let supabaseAdmin: SupabaseAdminClient | undefined;
        let attemptAllowed: boolean;
        try {
          supabaseAdmin = (await import("@/integrations/supabase/client.server")).supabaseAdmin;
          const { data, error } = await (supabaseAdmin.rpc as unknown as AuthRpc)("consume_auth_attempt", {
            p_kind: authKind,
            p_ip_hash: ipHash,
          });
          if (error || typeof data !== "boolean") {
            const code = String(error?.code || "invalid_limiter_response");
            console.error("[auth-rate-limit] Persistent limiter failed; using process-local fallback", { code });
            attemptAllowed = reserveLocalAuthAttempt(authKind, ipHash);
          } else {
            attemptAllowed = data;
            if (attemptAllowed) {
              const emailAttempt = await (supabaseAdmin.rpc as unknown as AuthRpc)("consume_auth_attempt", { p_kind: authKind, p_ip_hash: emailHash });
              attemptAllowed = emailAttempt.error ? reserveLocalAuthAttempt(authKind, emailHash) : emailAttempt.data === true;
            }
          }
        } catch (error) {
          console.error("[auth-rate-limit] Persistent limiter unavailable; using process-local fallback", {
            error: error instanceof Error ? error.name : "unknown",
          });
          attemptAllowed = reserveLocalAuthAttempt(authKind, ipHash);
        }
        if (!attemptAllowed) {
          try { await (supabaseAdmin?.from as any)("auth_security_events").insert({ kind: authKind === "login" ? "login_rate_limited" : "signup_rate_limited", email_hash: emailHash, ip_hash: ipHash }); } catch { /* auditoria não pode bloquear o login */ }
          return json(
            {
              error: isLogin
                ? "Muitas tentativas de login. Aguarde 15 minutos e tente novamente."
                : "Muitas tentativas de cadastro. Aguarde 15 minutos e tente novamente.",
            },
            429,
          );
        }
        if (!isLogin) {
          try {
            if (!supabaseAdmin) throw new Error("Admin client unavailable");
            void supabaseAdmin.auth;
          } catch {
            return json({ error: "O cadastro está temporariamente indisponível." }, 503);
          }
        }
        const authClient = createClient<Database>(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        if (isLogin) {
          const { data, error } = await authClient.auth.signInWithPassword({ email, password });
          if (error) {
            console.error("[login] Supabase sign-in failed", {
              code: error.code || "unknown",
              status: error.status || 0,
            });
            if (supabaseAdmin) {
              try { await (supabaseAdmin.from as any)("auth_security_events").insert({ kind: "login_failed", email_hash: emailHash, ip_hash: ipHash }); } catch { /* auditoria não pode alterar a resposta */ }
            }
            return json(
              {
                error:
                  error.status === 429
                    ? "Muitas tentativas. Aguarde antes de tentar novamente."
                    : "E-mail ou senha incorretos.",
              },
              error.status === 429 ? 429 : 401,
            );
          }
          if (!data.session)
            return json({ error: "Não foi possível iniciar a sessão. Confirme seu e-mail e tente novamente." }, 401);
          resetLocalAuthAttempts("login", ipHash);
          resetLocalAuthAttempts("login", emailHash);
          if (supabaseAdmin) await resetPersistentAuthAttempt(supabaseAdmin, "login", ipHash);
          if (supabaseAdmin) await resetPersistentAuthAttempt(supabaseAdmin, "login", emailHash);
          if (isLegalLogin) {
            if (!data.user) return json({ error: "Não foi possível iniciar a sessão jurídica." }, 401);
            let access;
            try {
              access = await checkLegalAccess(authClient, data.user);
            } catch {
              await authClient.auth.signOut({ scope: "local" });
              return json({ error: "Não foi possível conferir a liberação desta conta." }, 503);
            }
            if (!access.allowed) {
              await authClient.auth.signOut({ scope: "local" });
              return json({ error: "Esta conta precisa de liberação individual do administrador." }, 403);
            }
            return json({ ok: true, userId: data.user.id, isAdmin: access.isAdmin }, 200, {
              "Set-Cookie": legalSessionCookie(data.session.refresh_token),
            });
          }
          return json({ ok: true, session: publicSession(data.session) }, 200, { "Set-Cookie": refreshCookie(data.session.refresh_token) });
        }
        if (!supabaseAdmin) return json({ error: "O cadastro está temporariamente indisponível." }, 503);
        const { data, error } = await authClient.auth.signUp({ email, password });
        if (error) {
          console.error("[register] Supabase signup failed", {
            code: error.code || "unknown",
            status: error.status || 0,
          });
          return json({ error: signupErrorMessage(error) }, error.status === 429 ? 429 : 400);
        }
        const user = data.user;
        if (!user) return json({ error: "Não foi possível concluir o cadastro. Tente novamente." }, 400);
        if (Array.isArray(user.identities) && user.identities.length === 0) {
          resetLocalAuthAttempts("signup", ipHash);
          await resetPersistentAuthAttempt(supabaseAdmin, "signup", ipHash);
          return json({ ok: true, confirmationRequired: true });
        }
        try {
          const { data: fresh, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(user.id);
          if (lookupError || !fresh.user) throw new Error("Cadastro indisponível.");
          const { data: freePlan, error: freePlanError } = await supabaseAdmin
            .from("subscription_plans")
            .select("id, duration_days, access_level")
            .eq("is_free", true)
            .eq("is_active", true)
            .maybeSingle();
          if (freePlanError || !freePlan) throw new Error("Plano Free indisponível.");
          const metadata = (fresh.user.app_metadata || {}) as Record<string, unknown>;
          const startedAt = new Date();
          const expiresAt = new Date(startedAt.getTime() + FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
          const [{ error: levelError }, { error: stateError }, { error: subscriptionError }] = await Promise.all([
            supabaseAdmin.auth.admin.updateUserById(user.id, {
              app_metadata: { ...metadata, access_level: freePlan.access_level, expires_at: expiresAt },
            }),
            supabaseAdmin.from("app_state").upsert({
              id: user.id,
              json: JSON.stringify({
                v: 1,
                titular: "Eu",
                people: [],
                incomes: [],
                bills: [],
                purchases: [],
                received: [],
                hidden: [],
              }),
              updated_at: new Date().toISOString(),
            }),
            supabaseAdmin.from("user_subscriptions").insert({
              user_id: user.id,
              plan_id: freePlan.id,
              status: "trialing",
              started_at: startedAt.toISOString(),
              expires_at: expiresAt,
            }),
          ]);
          if (levelError || stateError || subscriptionError) throw new Error("Cadastro indisponível.");
        } catch {
          await supabaseAdmin.auth.admin.deleteUser(user.id).catch(() => {});
          await supabaseAdmin.from("app_state").delete().eq("id", user.id);
          await supabaseAdmin.from("user_subscriptions").delete().eq("user_id", user.id);
          return json({ error: "Não foi possível preparar a conta. Tente novamente mais tarde." }, 503);
        }
        resetLocalAuthAttempts("signup", ipHash);
        resetLocalAuthAttempts("signup", emailHash);
        await resetPersistentAuthAttempt(supabaseAdmin, "signup", ipHash);
        await resetPersistentAuthAttempt(supabaseAdmin, "signup", emailHash);
        if (body.audience === "legal") {
          return json({ ok: true, confirmationRequired: !data.session, accessPending: true });
        }
        return json({ ok: true, confirmationRequired: !data.session, session: data.session ? publicSession(data.session) : null }, 200, data.session ? { "Set-Cookie": refreshCookie(data.session.refresh_token) } : undefined);
      },
    },
  },
});
