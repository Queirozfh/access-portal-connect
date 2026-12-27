import { beforeEach, describe, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { rpc: fixture.rpc } }));
import { readFinancialEntitlement } from '@/lib/financial-entitlement.server';
beforeEach(() => vi.resetAllMocks());
describe('shared financial authorization context', () => {
  it.each([
    { level: 5, status: 'active', source: 'administrative', readOnly: false },
    { level: 4, status: 'active', source: 'subscription', readOnly: false },
    { level: 1, status: 'trialing', source: 'subscription', readOnly: false },
    { level: 1, status: 'expired', source: 'none', readOnly: true },
    { level: 1, status: 'suspended', source: 'none', readOnly: true },
  ])('uses the verified $source context with $status status', async ({ readOnly, ...context }) => {
    fixture.rpc.mockResolvedValue({ data: { ...context, expires_at: null }, error: null });
    expect(await readFinancialEntitlement('account')).toEqual({ ...context, expiresAt: null, readOnly });
    expect(fixture.rpc).toHaveBeenCalledWith('financial_access_context', { p_user_id: 'account' });
  });
  it('fails closed when the shared authorization context cannot be read', async () => {
    fixture.rpc.mockResolvedValue({ error: { code: 'unavailable' } });
    await expect(readFinancialEntitlement('account')).rejects.toThrow();
  });
});
