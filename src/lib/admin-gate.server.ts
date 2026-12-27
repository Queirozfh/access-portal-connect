import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { portalAuth } from './portal-auth.server';
import { legalAuthClient, readLegalRefresh } from './legal-session.server';
import { readRefreshCookie } from './session-cookie.server';
import { recordSecurityEvent, securityHash } from './security-events.server';
import type { User } from '@supabase/supabase-js';

export const ADMIN_UNLOCK_SECONDS = 15 * 60;
const COOKIE = '__Host-hub_admin_unlock';
export function adminUnlockCookie(token = '') {
  return `${COOKIE}=${token}; Path=/; Max-Age=${token ? ADMIN_UNLOCK_SECONDS : 0}; HttpOnly; Secure; SameSite=None; Partitioned`;
}
function readUnlockCookie(request: Request) {
  return (request.headers.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
}
export function authSessionIdentifier(token: string) {
  try {
    const part = token.split('.')[1];
    if (!part) return token;
    const claims: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (claims && typeof claims === 'object' && 'session_id' in claims && typeof claims.session_id === 'string') return claims.session_id;
  } catch { /* The caller has already been verified by Auth. Never trust an unverified token. */ }
  return token;
}
export function validAdminPassword(password: string) {
  return password.length >= 12 && password.length <= 128;
}
async function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}
export async function hashAdminPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyAdminPassword(password: string, stored: string) {
  const [algorithm, salt, expected] = stored.split(':');
  if (algorithm !== 'scrypt' || !salt || !expected || !/^[0-9a-f]{64}$/.test(expected)) return false;
  const computed = await derive(password, salt);
  return timingSafeEqual(computed, Buffer.from(expected, 'hex'));
}
export async function adminIdentity(request: Request) {
  let auth = await portalAuth(request, { allowExpired: true });
  let refreshedToken: string | undefined;
  let token = request.headers.get('authorization')?.slice(7) || '';
  if (!auth && !request.headers.has('authorization')) {
    const refresh = readRefreshCookie(request) || readLegalRefresh(request);
    const client = legalAuthClient();
    if (refresh && client) {
      const result = await client.auth.refreshSession({ refresh_token: refresh }).catch(() => null);
      if (result?.data.user && result.data.session) {
        token = result.data.session.access_token;
        refreshedToken = result.data.session.refresh_token;
        const user = result.data.user;
        auth = { user, userId: user.id, client, expired: false, readOnly: false };
      }
    }
  }
  if (!auth) return null;
  const expires = auth.user.app_metadata?.['expires_at'];
  if ((auth.user.banned_until && Date.parse(auth.user.banned_until) > Date.now()) ||
      (typeof expires === 'string' && (!Number.isFinite(Date.parse(expires)) || Date.parse(expires) <= Date.now()))) return null;
  const role = await auth.client.rpc('has_role', { _user_id: auth.userId, _role: 'admin' });
  if (role.error || role.data !== true) return null;
  return { user: auth.user, userId: auth.userId, authSessionHash: await securityHash(authSessionIdentifier(token)), refreshedToken };
}
export async function adminSessionUnlocked(request: Request, userId: string, authSessionHash: string) {
  const unlock = readUnlockCookie(request);
  if (!/^[a-f0-9]{64}$/.test(unlock)) return false;
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const [{ data: session, error }, { data: credential, error: credentialError }] = await Promise.all([
    supabaseAdmin.from('admin_unlock_sessions').select('user_id, auth_session_hash, session_version, expires_at').eq('token_hash', await securityHash(unlock)).maybeSingle(),
    supabaseAdmin.from('admin_password_credentials').select('session_version').eq('user_id', userId).maybeSingle(),
  ]);
  if (error || credentialError) throw new Error('Não foi possível conferir a proteção do Admin.');
  return Boolean(session && credential && session.user_id === userId && session.session_version === credential.session_version &&
    session.auth_session_hash === authSessionHash && Date.parse(session.expires_at) > Date.now());
}
export async function adminIsUnlocked(request: Request, user: User, token: string) {
  return adminSessionUnlocked(request, user.id, await securityHash(authSessionIdentifier(token)));
}
export async function requireAdminAccess(request: Request) {
  try {
    const identity = await adminIdentity(request);
    if (!identity) { await recordSecurityEvent(request, 'admin.identity_denied'); return null; }
    const token = request.headers.get('authorization')?.slice(7) || '';
    if (!await adminIsUnlocked(request, identity.user, token)) {
      await recordSecurityEvent(request, 'admin.password_required', identity.userId); return null;
    }
    return identity;
  } catch {
    return null;
  }
}
export async function reserveAdminPasswordAttempt(request: Request, userId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const address = await securityHash(request.headers.get('cf-connecting-ip') || 'unknown');
  const firstKey = `person:${userId}:${address}`;
  const secondKey = `person:${userId}`;
  const first = await supabaseAdmin.rpc('consume_admin_gate_attempt', { p_key: firstKey, p_limit: 5, p_window_seconds: 900 });
  if (first.error || first.data !== true) return null;
  const second = await supabaseAdmin.rpc('consume_admin_gate_attempt', { p_key: secondKey, p_limit: 50, p_window_seconds: 3600 });
  if (second.error || second.data !== true) return null;
  return [firstKey, secondKey];
}
