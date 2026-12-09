import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  metadata: {} as Record<string, unknown>,
  subscription: null as Record<string, unknown> | null,
  role: false,
  writes: [] as Array<{ table: string; value: unknown }>,
  updateUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock('@/lib/session-cookie.server', () => ({ rejectCrossSiteRequest: () => false }));
vi.mock('@/lib/infinitepay.server', () => ({ isInfinitePayReady: () => false, verifyAndActivateInfinitePayOrder: vi.fn() }));
vi.mock('@/lib/portal-auth.server', () => ({
  portalAuth: async () => ({
    userId: 'customer', expired: false,
    user: { email: 'customer@example.test', app_metadata: mocks.metadata },
    client: { rpc: async () => ({ data: mocks.role, error: null }) },
  }),
}));
vi.mock('@/integrations/supabase/client.server', () => ({
  supabaseAdmin: {
    rpc: mocks.rpc,
    auth: { admin: {
      updateUserById: mocks.updateUser,
      getUserById: async (id: string) => ({ data: { user: {
        created_at: '2026-12-01T00:00:00Z',
        app_metadata: id === 'customer' ? mocks.metadata : {},
      } }, error: null }),
    } },
    from: (table: string) => {
      let write = false;
      const result = () => ({ data: write ? { id: 'new-order' } : table === 'user_subscriptions'
        ? mocks.subscription : table === 'subscription_plans'
          ? { id: '00000000-0000-4000-8000-000000000001', name: 'Completo e PJ', access_level: 5,
              price_cents: 4990, duration_days: 30, is_free: false, is_active: true }
          : null, error: null });
      const chain = {
        select: () => chain, eq: () => chain, like: () => chain,
        maybeSingle: async () => result(), single: async () => result(),
        insert: (value: unknown) => { write = true; mocks.writes.push({ table, value }); return chain; },
        update: (value: unknown) => { write = true; mocks.writes.push({ table, value }); return chain; },
        then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
  },
}));

import { accessPolicyForUser } from '@/lib/access-control';
import { Route } from '@/routes/api/public/subscriptions';

const handler = (Route as unknown as { server: { handlers: {
  POST: (input: { request: Request }) => Promise<Response>;
} } }).server.handlers.POST;

beforeEach(() => {
  mocks.metadata = { access_level: 1 };
  mocks.subscription = null;
  mocks.role = false;
  mocks.writes.length = 0;
  vi.clearAllMocks();
});

describe('paid entitlement boundaries', () => {
  it('records a level-five purchase request without granting access or modifying auth', async () => {
    const response = await handler({ request: new Request('https://app.example/api/public/subscriptions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create-store-payment-request', plan_id: '00000000-0000-4000-8000-000000000001' }),
    }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'pending_payment' });
    expect(mocks.writes).toContainEqual({ table: 'payment_orders', value: expect.objectContaining({ status: 'pending', amount_cents: 4990 }) });
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await accessPolicyForUser('customer')).level).toBe(1);
  });

  it('ignores previously granted provisional level five even before its expiry', async () => {
    mocks.metadata = { access_level: 1, provisional_access_level: 5, provisional_access_expires_at: '2099-01-01T00:00:00Z' };
    const policy = await accessPolicyForUser('customer');
    expect(policy.level).toBe(1);
    expect(policy.features).not.toContain('profile.pj');
  });

  it('preserves active confirmed subscriptions', async () => {
    mocks.subscription = { status: 'active', expires_at: '2099-01-01T00:00:00Z', access_level_override: 4 };
    expect((await accessPolicyForUser('customer')).level).toBe(4);
  });

  it('preserves explicit administrator access grants', async () => {
    mocks.metadata = { access_level: 5 };
    expect((await accessPolicyForUser('customer')).features).toContain('profile.pj');
  });

  it('removes paid features when the administrator-granted access has expired', async () => {
    mocks.metadata = { access_level: 5, expires_at: '2000-01-01T00:00:00Z' };
    const policy = await accessPolicyForUser('customer');
    expect(policy.level).toBe(1);
    expect(policy.features).not.toContain('profile.pj');
    expect(policy.features).not.toContain('assets.view');
  });
});