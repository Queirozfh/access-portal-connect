import { z } from 'zod';
const contextSchema = z.object({ level: z.number().int().min(1).max(5), status: z.enum(['active', 'trialing', 'expired', 'suspended']), source: z.enum(['admin', 'administrative', 'subscription', 'none']), expires_at: z.string().nullable() });
export async function readFinancialEntitlement(userId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.rpc('financial_access_context', { p_user_id: userId });
  if (error) throw new Error('Não foi possível conferir a validade do acesso.');
  const context = contextSchema.parse(data);
  return { level: context.level, status: context.status, source: context.source, expiresAt: context.expires_at, readOnly: !['active', 'trialing'].includes(context.status) };
}
export async function saveAdministrativeGrant(userId: string, level: number, expiresAt: string | null, actorId: string, reason: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { error } = await supabaseAdmin.from('account_access_grants').upsert({ user_id: userId, access_level: level, expires_at: expiresAt, granted_by: actorId, source: 'administrative', reason: reason.slice(0, 500), updated_at: new Date().toISOString() });
  if (error) throw new Error('Não foi possível salvar a concessão administrativa.');
}
export async function readFinancialEntitlements(userIds: string[]) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.rpc('financial_access_context_many', { p_user_ids: userIds.slice(0, 1000) });
  if (error) throw new Error('Não foi possível conferir os acessos da lista.');
  const parsed = z.record(z.string(), contextSchema).parse(data);
  return new Map(Object.entries(parsed).map(([id, context]) => [id, {
    access_level: context.level, access_expires_at: context.expires_at, expires_at: context.expires_at,
    active: ['active', 'trialing'].includes(context.status), status: context.status,
    access_origin: context.source === 'admin' ? 'Administrador' : context.source === 'administrative' ? 'Concessão administrativa' : context.source === 'subscription' ? 'Assinatura ativa' : 'Acesso vencido',
  }]));
}
