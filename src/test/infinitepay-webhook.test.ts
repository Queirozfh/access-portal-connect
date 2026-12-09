import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ verify: vi.fn() }));

vi.mock('@tanstack/react-router', () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: {} }));
vi.mock('@/lib/infinitepay.server', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/infinitepay.server')>();
  return { ...actual, verifyAndActivateInfinitePayOrder: mocks.verify };
});

import { createInfinitePayWebhookToken } from '@/lib/infinitepay.server';
import { Route } from '@/routes/api/public/infinitepay-webhook';

const handler = (Route as unknown as { server: { handlers: {
  POST: (input: { request: Request }) => Promise<Response>;
} } }).server.handlers.POST;
const orderNsu = '00000000-0000-4000-8000-000000000001';
const payload = JSON.stringify({
  order_nsu: orderNsu,
  transaction_nsu: 'transaction-reference',
  invoice_slug: 'invoice-reference',
});

function request(token?: string, order = orderNsu) {
  const url = new URL('https://app.example/api/public/infinitepay-webhook');
  if (token) url.searchParams.set('token', token);
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...JSON.parse(payload), order_nsu: order }),
  });
}

beforeEach(() => {
  vi.stubEnv('INFINITEPAY_API_KEY', 'webhook-test-key');
  mocks.verify.mockResolvedValue({ paid: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('InfinitePay webhook authentication', () => {
  it('rejects an anonymous callback before looking up the order', async () => {
    const response = await handler({ request: request() });
    expect(response.status).toBe(401);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('rejects a token issued for a different order', async () => {
    const token = await createInfinitePayWebhookToken('00000000-0000-4000-8000-000000000002');
    const response = await handler({ request: request(token) });
    expect(response.status).toBe(401);
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('accepts only the token bound to the submitted order', async () => {
    const token = await createInfinitePayWebhookToken(orderNsu);
    const response = await handler({ request: request(token) });
    expect(response.status).toBe(200);
    expect(mocks.verify).toHaveBeenCalledWith({
      orderNsu,
      transactionNsu: 'transaction-reference',
      invoiceSlug: 'invoice-reference',
    });
  });
});
