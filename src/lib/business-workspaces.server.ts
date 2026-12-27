import { ACCESS_FEATURE_IDS } from '@/lib/access-control';

export type BusinessWorkspaceRole = 'owner' | 'admin' | 'finance' | 'collaborator' | 'accountant';

const accountantFeatures = [
  'home.view', 'budgets.view', 'receivable.view', 'billing.view', 'receivable.ledger',
  'expenses.view', 'subscriptions.view', 'invoices.view', 'installments.view', 'timeline.view',
  'assets.view', 'planning.view', 'reports.view', 'reports.export', 'privacy.toggle', 'profile.pj',
];
const collaboratorFeatures = [
  'home.view', 'budgets.view', 'receivable.view', 'receivable.add', 'expenses.view', 'expenses.add',
  'expenses.quick', 'invoices.view', 'installments.view', 'timeline.view', 'privacy.toggle', 'profile.pj',
];

export function featuresForWorkspaceRole(role: BusinessWorkspaceRole) {
  if (role === 'owner' || role === 'admin') return [...ACCESS_FEATURE_IDS];
  if (role === 'finance') return ACCESS_FEATURE_IDS.filter(id => !['settings.security', 'account.export'].includes(id));
  if (role === 'accountant') return accountantFeatures;
  return collaboratorFeatures;
}

export async function userIsAdmin(userId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.from('user_roles').select('role')
    .eq('user_id', userId).eq('role', 'admin').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function businessPlanForOwner(ownerUserId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { readFinancialEntitlement } = await import('./financial-entitlement.server');
  const access = await readFinancialEntitlement(ownerUserId);
  let memberLimit = access.source === 'subscription' ? 1 : 5;
  if (access.source === 'subscription') {
    const { data: subscription, error } = await supabaseAdmin.from('user_subscriptions').select('plan_id').eq('user_id', ownerUserId).maybeSingle();
    if (error) throw error;
    if (subscription?.plan_id) {
      const { data: plan, error: planError } = await supabaseAdmin.from('subscription_plans').select('member_limit').eq('id', subscription.plan_id).maybeSingle();
      if (planError) throw planError;
      memberLimit = Math.min(500, Math.max(1, plan?.member_limit || 1));
    }
  }
  return { active: !access.readOnly && access.level === 5, accessLevel: access.level, memberLimit, admin: access.source === 'admin' };
}

export async function businessWorkspaceContext(workspaceId: string, userId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data: membership, error: memberError } = await supabaseAdmin.from('business_workspace_members')
    .select('role').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  if (memberError) throw memberError;
  if (!membership) return null;
  const { data: workspace, error: workspaceError } = await supabaseAdmin.from('business_workspaces')
    .select('id, owner_user_id, name').eq('id', workspaceId).maybeSingle();
  if (workspaceError) throw workspaceError;
  if (!workspace) return null;
  const entitlement = await businessPlanForOwner(workspace.owner_user_id);
  if (!entitlement.active) return { workspace, role: membership.role as BusinessWorkspaceRole, features: [], entitlement, unavailable: true };
  return {
    workspace,
    role: membership.role as BusinessWorkspaceRole,
    features: featuresForWorkspaceRole(membership.role as BusinessWorkspaceRole),
    entitlement,
    unavailable: false,
  };
}
