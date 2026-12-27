import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { adminIdentity, adminSessionUnlocked, adminUnlockCookie, ADMIN_UNLOCK_SECONDS, hashAdminPassword, reserveAdminPasswordAttempt, validAdminPassword, verifyAdminPassword } from '@/lib/admin-gate.server';
import { refreshCookie, rejectCrossSiteRequest } from '@/lib/session-cookie.server';
import { recordSecurityEvent, securityHash } from '@/lib/security-events.server';

const inputSchema = z.object({ action: z.enum(['setup', 'unlock', 'recover']), password: z.string().max(128), recoveryCode: z.string().max(128).optional() });
const reply = (body: unknown, status = 200, cookie?: string) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
async function handle(request: Request) {
  if (rejectCrossSiteRequest(request)) return reply({ error: 'Origem inválida.' }, 403);
  try {
    const identity = await adminIdentity(request);
    if (!identity) { await recordSecurityEvent(request, 'admin.identity_denied'); return reply({ error: 'Acesso restrito a uma conta administrativa ativa.' }, 403); }
    const respond = (body: unknown, status = 200, cookie?: string) => {
      const response = reply(body, status, cookie);
      if (identity.refreshedToken) response.headers.append('Set-Cookie', refreshCookie(identity.refreshedToken));
      return response;
    };
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data: credential, error } = await supabaseAdmin.from('admin_password_credentials').select('password_hash, recovery_hash, session_version').eq('user_id', identity.userId).maybeSingle();
    if (error) throw error;
    if (request.method === 'GET') return respond({ configured: Boolean(credential), unlocked: Boolean(credential && await adminSessionUnlocked(request, identity.userId, identity.authSessionHash)) });
    if (request.method === 'DELETE') {
      const { error: removeError } = await supabaseAdmin.from('admin_unlock_sessions').delete().eq('user_id', identity.userId).eq('auth_session_hash', identity.authSessionHash);
      if (removeError) throw removeError;
      return respond({ ok: true }, 200, adminUnlockCookie());
    }
    if (Number(request.headers.get('content-length') || 0) > 2048) return respond({ error: 'Solicitação muito grande.' }, 413);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 2048) return respond({ error: 'Solicitação muito grande.' }, 413);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return respond({ error: "Solicitação inválida." }, 400); }
    const parsed = inputSchema.safeParse(body);
    if (!parsed.success) return respond({ error: 'Confira os dados da proteção do Admin.' }, 400);
    const input = parsed.data;
    if (!validAdminPassword(input.password)) return respond({ error: 'Use uma senha de 12 a 128 caracteres.' }, 400);
    const keys = await reserveAdminPasswordAttempt(request, identity.userId);
    if (!keys) { await recordSecurityEvent(request, 'admin.password_attempt_limit', identity.userId); return respond({ error: 'Muitas tentativas. Aguarde antes de tentar novamente.' }, 429); }
    let recoveryCode: string | undefined;
    let version = credential?.session_version || 1;
    if (input.action === 'setup') {
      if (credential) return respond({ error: 'A segunda senha já está definida. Use a recuperação com confirmação adicional.' }, 409);
      recoveryCode = randomBytes(24).toString('hex');
      const { error: saveError } = await supabaseAdmin.from('admin_password_credentials').insert({ user_id: identity.userId, password_hash: await hashAdminPassword(input.password), recovery_hash: await securityHash(recoveryCode), session_version: version });
      if (saveError) return respond({ error: 'A senha já foi definida ou não foi possível salvar. Recarregue a página.' }, 409);
    } else if (input.action === 'recover') {
      const code = (input.recoveryCode || '').trim();
      if (!credential?.recovery_hash || !/^[a-f0-9]{48}$/.test(code) || await securityHash(code) !== credential.recovery_hash) {
        await recordSecurityEvent(request, 'admin.recovery_denied', identity.userId); return respond({ error: 'Código de recuperação inválido.' }, 403);
      }
      recoveryCode = randomBytes(24).toString('hex');
      version = credential.session_version + 1;
      const { data: updated, error: updateError } = await supabaseAdmin.from('admin_password_credentials').update({ password_hash: await hashAdminPassword(input.password), recovery_hash: await securityHash(recoveryCode), session_version: version }).eq('user_id', identity.userId).eq('session_version', credential.session_version).select('user_id').maybeSingle();
      if (updateError || !updated) return respond({ error: 'A recuperação já foi usada. Recarregue a página.' }, 409);
      const { error: invalidateError } = await supabaseAdmin.from('admin_unlock_sessions').delete().eq('user_id', identity.userId);
      if (invalidateError) throw invalidateError;
    } else if (!credential || !await verifyAdminPassword(input.password, credential.password_hash)) {
      await recordSecurityEvent(request, 'admin.password_denied', identity.userId); return respond({ error: 'Segunda senha incorreta.' }, 403);
    }
    await recordSecurityEvent(request, `admin.${input.action}_success`, identity.userId);
    const { error: oldSessionError } = await supabaseAdmin.from('admin_unlock_sessions').delete().eq('user_id', identity.userId).eq('auth_session_hash', identity.authSessionHash);
    if (oldSessionError) throw oldSessionError;
    const token = randomBytes(32).toString('hex');
    const { error: sessionError } = await supabaseAdmin.from('admin_unlock_sessions').insert({ token_hash: await securityHash(token), user_id: identity.userId, auth_session_hash: identity.authSessionHash, session_version: version, expires_at: new Date(Date.now() + ADMIN_UNLOCK_SECONDS * 1000).toISOString() });
    if (sessionError) throw sessionError;
    const { error: resetError } = await supabaseAdmin.from('admin_gate_attempts').delete().in('attempt_key', keys);
    if (resetError) throw resetError;
    return respond({ ok: true, ...(recoveryCode ? { recoveryCode } : {}), expiresIn: ADMIN_UNLOCK_SECONDS }, 200, adminUnlockCookie(token));
  } catch {
    return reply({ error: 'Não foi possível concluir a verificação do Admin.' }, 503);
  }
}
export const Route = createFileRoute('/api/public/admin-gate')({ server: { handlers: {
  GET: ({ request }) => handle(request), POST: ({ request }) => handle(request), DELETE: ({ request }) => handle(request),
} } });
