import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  metadata: {} as Record<string, unknown>,
  bannedUntil: undefined as string | undefined,
  from: vi.fn(),
  policy: vi.fn(),
  role: vi.fn(),
}));
vi.mock('@/lib/portal-auth.server', () => ({ portalAuth: async () => ({
  userId: 'account', expired: true, readOnly: true,
  user: { id: 'account', app_metadata: fixture.metadata, banned_until: fixture.bannedUntil },
  client: { rpc: fixture.role },
}) }));
vi.mock('@/lib/access-control', async original => ({
  ...await original<typeof import('@/lib/access-control')>(), accessPolicyForUser: fixture.policy,
}));
vi.mock('@/lib/security-events.server', async original => ({
  ...await original<typeof import('@/lib/security-events.server')>(), recordSecurityEvent: async () => {},
}));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { from: fixture.from } }));

import { Route as FinancialRoute } from '@/routes/api/public/financial-state';
import { Route as SubscriptionsRoute } from '@/routes/api/public/subscriptions';
type Handler = (input: { request: Request }) => Promise<Response>;
const financial = FinancialRoute.options.server!.handlers as Record<'GET' | 'POST', Handler>;
const subscriptions = SubscriptionsRoute.options.server!.handlers as Record<'POST', Handler>;
const origin = 'https://hub.example.test';
function request(path: string, method: 'GET' | 'POST', body?: unknown) {
  return new Request(origin + path, {
    method, headers: { Origin: origin, Authorization: 'Bearer test-session' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  fixture.bannedUntil = undefined;
  fixture.metadata = { access_level: 5 };
  fixture.role.mockResolvedValue({ data: true, error: null });
  fixture.policy.mockResolvedValue({ level: 1, status: 'expired', source: 'none', readOnly: true,
    features: ['home.view', 'expenses.view'], expiresAt: '2000-01-01T00:00:00Z' });
  const state = { patrimonioApp: { items: [{ id: 'expense', kind: 'expense', amount: 10 }],
    assets: [{ id: 'restricted-asset', amount: 100 }], cards: [{ id: 'restricted-card' }] },
    financeProfiles: { PJ: { items: [{ id: 'restricted-company' }] } } };
  const chain = {
    select: () => chain, eq: () => chain, delete: () => chain,
    lt: async () => ({ error: null }),
    maybeSingle: async () => ({ data: { json: JSON.stringify(state), updated_at: '2026-12-01' }, error: null }),
  };
  fixture.from.mockReturnValue(chain);
});
describe('Selected security findings — route regressions', () => {
  it('filters expired financial reads despite a stale level five in metadata', async () => {
    const response = await financial.GET({ request: request('/api/public/financial-state', 'GET') });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ read_only: true, access_source: 'none' });
    expect(payload.state.patrimonioApp.assets).toEqual([]);
    expect(payload.state.patrimonioApp.cards).toEqual([]);
    expect(payload.state.financeProfiles).not.toHaveProperty('PJ');
    expect(fixture.policy).toHaveBeenCalledWith('account');
  });
  it('rejects financial changes before reading or writing state when access expires', async () => {
    const response = await financial.POST({ request: request('/api/public/financial-state', 'POST', {
      json: JSON.stringify({ patrimonioApp: { assets: [{ id: 'new-asset' }] } }),
    }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ read_only: true });
    expect(fixture.from).not.toHaveBeenCalled();
  });
  it.each(['suspended', 'expired'])('rejects plan changes by a %s administrator before any write', async mode => {
    if (mode === 'suspended') fixture.bannedUntil = '2099-01-01T00:00:00Z';
    else fixture.metadata['expires_at'] = '2000-01-01T00:00:00Z';
    const response = await subscriptions.POST({ request: request('/api/public/subscriptions', 'POST', {
      action: 'save-plan', name: 'Unexpected edit', price_cents: 1,
    }) });
    expect(response.status).toBe(403);
    expect(fixture.from).not.toHaveBeenCalled();
  });
});