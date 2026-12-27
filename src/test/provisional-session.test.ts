import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ metadata: {} as Record<string, unknown> }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {
  getUser: async () => ({ data: { user: { id: 'customer', app_metadata: mocks.metadata } }, error: null }),
} }) }));
vi.mock('@/lib/financial-entitlement.server', () => ({ readFinancialEntitlement: async () => ({ readOnly: true, status: 'expired', level: 1 }) }));
import { portalAuth } from '@/lib/portal-auth.server';

afterEach(() => vi.unstubAllEnvs());
describe('session expiry does not accept unpaid provisional access', () => {
  it('rejects expired access despite a future provisional expiry and allows only read-only renewal consultation', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.test');
    vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'public-test-key');
    mocks.metadata = { expires_at: '2000-01-01T00:00:00Z', provisional_access_expires_at: '2099-01-01T00:00:00Z' };
    const request = new Request('https://app.example', { headers: { Authorization: 'Bearer test-token' } });
    expect(await portalAuth(request)).toBeNull();
    expect(await portalAuth(request, { allowExpired: true })).toMatchObject({ expired: true, readOnly: true });
  });
});