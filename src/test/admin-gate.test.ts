import { beforeEach, describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({
  verified: true, admin: true, suspended: false, attemptsAllowed: true,
  credential: null as null | { user_id: string; password_hash: string; recovery_hash: string; session_version: number },
  sessions: [] as Array<Record<string, unknown>>, events: [] as string[],
}));
vi.mock('@/lib/portal-auth.server', () => ({ portalAuth: async () => fixture.verified ? {
  userId: 'admin-account', user: { id: 'admin-account', app_metadata: {}, ...(fixture.suspended ? { banned_until: '2099-01-01T00:00:00Z' } : {}) },
  client: { rpc: async () => ({ data: fixture.admin, error: null }) }, expired: false, readOnly: false,
} : null }));
vi.mock('@/lib/security-events.server', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/security-events.server')>(),
  recordSecurityEvent: async (_request: Request, event: string) => { fixture.events.push(event); },
}));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: {
  rpc: async () => ({ data: fixture.attemptsAllowed, error: null }),
  from: (table: string) => {
    let action = 'select'; let value: Record<string, unknown> = {}; const filters: Record<string, unknown> = {};
    function result() {
      if (table === 'admin_password_credentials') {
        if (action === 'insert') fixture.credential = value as typeof fixture.credential;
        if (action === 'update') {
          if (!fixture.credential || fixture.credential.session_version !== filters['session_version']) return { data: null, error: null };
          fixture.credential = { ...fixture.credential, ...value };
        }
        return { data: fixture.credential, error: null };
      }
      if (table === 'admin_unlock_sessions') {
        if (action === 'insert') fixture.sessions.push(value);
        if (action === 'delete') fixture.sessions = [];
        return { data: fixture.sessions.find(session => Object.entries(filters).every(([key, expected]) => session[key] === expected)) || null, error: null };
      }
      return { data: null, error: null };
    }
    const chain = {
      select: () => chain, eq: (key: string, val: unknown) => { filters[key] = val; return chain; }, in: () => chain,
      insert: (val: Record<string, unknown>) => { action = 'insert'; value = val; return chain; },
      update: (val: Record<string, unknown>) => { action = 'update'; value = val; return chain; },
      delete: () => { action = 'delete'; return chain; }, maybeSingle: async () => result(),
      then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return chain;
  },
} }));
import { Route } from '@/routes/api/public/admin-gate';
import { adminIsUnlocked, requireAdminAccess, validAdminPassword, verifyAdminPassword } from '@/lib/admin-gate.server';
const handlers = Route.options.server!.handlers as Record<'GET' | 'POST', (context: { request: Request }) => Promise<Response>>;
const password = 'Test-admin-password-2026';
const token = (session = 'session-1') => `header.${Buffer.from(JSON.stringify({ session_id: session })).toString('base64url')}.signature`;
function request(method: 'GET' | 'POST', body?: unknown, cookie = '', session = 'session-1') {
  return new Request('https://hub.example.test/api/public/admin-gate', { method,
    headers: { Origin: 'https://hub.example.test', Authorization: 'Bearer ' + token(session), Cookie: cookie },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function setup() {
  const response = await handlers.POST({ request: request('POST', { action: 'setup', password }) });
  expect(response.status).toBe(200);
  const data = await response.json();
  return { cookie: response.headers.get('set-cookie')!.split(';')[0]!, data };
}
beforeEach(() => { fixture.verified = true; fixture.admin = true; fixture.suspended = false; fixture.attemptsAllowed = true; fixture.credential = null; fixture.sessions = []; fixture.events = []; });
describe('Admin second password', () => {
  it('requires a verified, active administrator before setup or unlocking', async () => {
    for (const mode of ['unverified', 'member', 'suspended']) {
      fixture.verified = mode !== 'unverified'; fixture.admin = mode !== 'member'; fixture.suspended = mode === 'suspended';
      expect((await handlers.POST({ request: request('POST', { action: 'setup', password }) })).status).toBe(403);
      expect(fixture.credential).toBeNull();
    }
    expect(fixture.events).toContain('admin.identity_denied');
  });
  it('enforces twelve characters and stores a salted hash, never the password', async () => {
    expect(validAdminPassword('elevenchars')).toBe(false);
    expect((await handlers.POST({ request: request('POST', { action: 'setup', password: 'short' }) })).status).toBe(400);
    await setup();
    expect(fixture.credential!.password_hash).not.toContain(password);
    expect(await verifyAdminPassword(password, fixture.credential!.password_hash)).toBe(true);
    expect(await verifyAdminPassword('wrong-password-123', fixture.credential!.password_hash)).toBe(false);
  });
  it('does not let an administrator call protected operations without the second password', async () => {
    await setup();
    expect(await requireAdminAccess(request('GET'))).toBeNull();
    expect(fixture.events).toContain('admin.password_required');
  });
  it('binds the unlock to the authenticated session and expires it', async () => {
    const { cookie } = await setup();
    const user = { id: 'admin-account' } as Parameters<typeof adminIsUnlocked>[1];
    expect(await adminIsUnlocked(request('GET', undefined, cookie), user, token())).toBe(true);
    expect(await adminIsUnlocked(request('GET', undefined, cookie, 'other-session'), user, token('other-session'))).toBe(false);
    fixture.sessions[0]!['expires_at'] = '2000-01-01T00:00:00Z';
    expect(await adminIsUnlocked(request('GET', undefined, cookie), user, token())).toBe(false);
  });
  it('logs wrong passwords and refuses checks when the atomic attempt limit is reached', async () => {
    await setup();
    expect((await handlers.POST({ request: request('POST', { action: 'unlock', password: 'incorrect-password' }) })).status).toBe(403);
    expect(fixture.events).toContain('admin.password_denied');
    fixture.attemptsAllowed = false;
    expect((await handlers.POST({ request: request('POST', { action: 'unlock', password }) })).status).toBe(429);
    expect(fixture.events).toContain('admin.password_attempt_limit');
  });
  it('requires the separate recovery code and invalidates all previous unlocks on recovery', async () => {
    const { cookie, data } = await setup();
    expect((await handlers.POST({ request: request('POST', { action: 'recover', password: 'new-admin-password', recoveryCode: 'invalid' }) })).status).toBe(403);
    expect(fixture.credential!.session_version).toBe(1);
    const recovery = await handlers.POST({ request: request('POST', { action: 'recover', password: 'new-admin-password', recoveryCode: data.recoveryCode }) });
    expect(recovery.status).toBe(200);
    expect(fixture.credential!.session_version).toBe(2);
    expect(await requireAdminAccess(request('GET', undefined, cookie))).toBeNull();
    expect((await handlers.POST({ request: request('POST', { action: 'recover', password, recoveryCode: data.recoveryCode }) })).status).toBe(403);
  });
  it('cannot reuse an unlock after it is replaced in the same login session', async () => {
    const first = await setup();
    const response = await handlers.POST({ request: request('POST', { action: 'unlock', password }) });
    expect(response.status).toBe(200);
    expect(await requireAdminAccess(request('GET', undefined, first.cookie))).toBeNull();
  });
  it('does not replace an existing second password through setup', async () => {
    await setup();
    expect((await handlers.POST({ request: request('POST', { action: 'setup', password: 'another-admin-password' }) })).status).toBe(409);
  });
});
