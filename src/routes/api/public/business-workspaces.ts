import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import { businessPlanForOwner, businessWorkspaceContext, userIsAdmin } from '@/lib/business-workspaces.server';
import { rejectCrossSiteRequest } from '@/lib/session-cookie.server';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const UUID = /^[0-9a-f-]{36}$/i;
const INVITABLE_ROLES = new Set(['admin', 'finance', 'collaborator', 'accountant']);
const MAX_INVITES_PER_HOUR = 20;

async function workspaceManager(workspaceId: string, userId: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.from('business_workspace_members').select('role')
    .eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data && ['owner', 'admin'].includes(data.role) ? data.role : null;
}

function dbError(error: { code?: string; message?: string } | null, fallback: string) {
  const code = error?.code || '';
  if (code === '42501') return { error: 'Você não tem permissão para administrar este espaço.', status: 403 };
  if (code === '23514' && /seat_limit/.test(error?.message || '')) return { error: 'O limite de usuários do plano foi atingido.', status: 409 };
  if (code === '23505') return { error: 'Este usuário já pertence ao espaço ou já tem um convite pendente.', status: 409 };
  if (code === 'P0002') return { error: 'O espaço empresarial não foi encontrado.', status: 404 };
  if (code === '22023') return { error: 'Revise o nome, o e-mail e a função escolhida.', status: 400 };
  if (code === 'PGRST202' || code === '42883') return { error: 'A migração dos espaços empresariais ainda não foi aplicada.', status: 503 };
  console.error('[business-workspaces] Database operation failed', { code });
  return { error: fallback, status: 503 };
}

async function auditWorkspace(workspaceId: string, actor: { userId: string; email?: string; user?: { email?: string } }, action: string, metadata: Record<string, unknown> = {}, targetEmail = '') {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  await (supabaseAdmin.from as any)('business_workspace_audit_log').insert({
    workspace_id: workspaceId, actor_user_id: actor.userId, actor_email: actor.email || actor.user?.email || '',
    action, target_email: targetEmail, metadata,
  });
}

export const Route = createFileRoute('/api/public/business-workspaces')({
  server: { handlers: {
    GET: async ({ request }) => {
      const auth = await portalAuth(request);
      if (!auth) return json({ error: 'Entre novamente para consultar os espaços.' }, 403);
      try {
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const changesFor = new URL(request.url).searchParams.get('changes_for');
        if (changesFor) {
          if (!UUID.test(changesFor)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          const context = await businessWorkspaceContext(changesFor, auth.userId);
          if (!context) return json({ error: 'Você não tem acesso a este espaço empresarial.' }, 403);
          const { data, error } = await (supabaseAdmin.from as any)('business_workspace_change_log')
            .select('id, actor_email, change_summary, changed_at')
            .eq('workspace_id', changesFor).order('changed_at', { ascending: false }).order('id', { ascending: false }).limit(100);
          if (error) throw error;
          await auditWorkspace(changesFor, auth, 'workspace.change_log_viewed');
          return json({ changes: data || [] });
        }
        const auditFor = new URL(request.url).searchParams.get('audit_for');
        if (auditFor) {
          if (!UUID.test(auditFor)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          const context = await businessWorkspaceContext(auditFor, auth.userId);
          if (!context) return json({ error: 'Você não tem acesso a este espaço empresarial.' }, 403);
          const { data, error } = await (supabaseAdmin.from as any)('business_workspace_audit_log')
            .select('id, actor_email, action, target_email, metadata, created_at')
            .eq('workspace_id', auditFor).order('created_at', { ascending: false }).limit(200);
          if (error) throw error;
          return json({ audit: data || [] });
        }
        const approvalsFor = new URL(request.url).searchParams.get('approvals_for');
        if (approvalsFor) {
          if (!UUID.test(approvalsFor)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          const manager = await workspaceManager(approvalsFor, auth.userId);
          if (!manager) return json({ error: 'Você não tem permissão para consultar aprovações.' }, 403);
          const { data, error } = await (supabaseAdmin.from as any)('business_workspace_approvals')
            .select('id, requested_by, requested_by_email, operation, amount_cents, status, created_at, reviewed_at')
            .eq('workspace_id', approvalsFor).order('created_at', { ascending: false }).limit(200);
          if (error) throw error;
          return json({ approvals: data || [] });
        }
        const [{ data: memberships, error: memberError }, { data: incomingInvites, error: inviteError }] = await Promise.all([
          supabaseAdmin.from('business_workspace_members').select('workspace_id, role, created_at').eq('user_id', auth.userId),
          supabaseAdmin.from('business_workspace_invitations').select('id, workspace_id, invited_email, role, created_at, expires_at').eq('invited_email', String(auth.user.email || '').toLowerCase()).eq('status', 'pending').gt('expires_at', new Date().toISOString()),
        ]);
        if (memberError || inviteError) throw memberError || inviteError;
        const memberWorkspaceIds = [...new Set((memberships || []).map(row => row.workspace_id))];
        const invitedWorkspaceIds = [...new Set((incomingInvites || []).map(row => row.workspace_id))];
        const { data: workspaces, error: workspaceError } = memberWorkspaceIds.length
          ? await (supabaseAdmin.from as any)('business_workspaces').select('id, owner_user_id, name, approval_threshold_cents, created_at, updated_at').in('id', memberWorkspaceIds)
          : { data: [], error: null };
        if (workspaceError) throw workspaceError;
        const { data: invitedWorkspaces, error: invitedWorkspaceError } = invitedWorkspaceIds.length
          ? await supabaseAdmin.from('business_workspaces').select('id, name').in('id', invitedWorkspaceIds)
          : { data: [], error: null };
        if (invitedWorkspaceError) throw invitedWorkspaceError;
        const canCreate = await businessPlanForOwner(auth.userId);
        const result = await Promise.all((workspaces || []).map(async (workspace: any) => {
          const membership = memberships?.find(row => row.workspace_id === workspace.id);
          const entitlement = await businessPlanForOwner(workspace.owner_user_id);
          const [{ data: members, error: listError }, { data: pending, error: pendingError }] = await Promise.all([
            supabaseAdmin.from('business_workspace_members').select('user_id, role, created_at').eq('workspace_id', workspace.id),
            ['owner', 'admin'].includes(membership?.role || '')
              ? supabaseAdmin.from('business_workspace_invitations').select('id, invited_email, role, status, created_at, expires_at').eq('workspace_id', workspace.id).eq('status', 'pending').gt('expires_at', new Date().toISOString())
              : Promise.resolve({ data: [], error: null }),
          ]);
          if (listError || pendingError) throw listError || pendingError;
          const memberDetails = await Promise.all((members || []).map(async member => {
            const { data } = await supabaseAdmin.auth.admin.getUserById(member.user_id);
            return { id: member.user_id, role: member.role, email: data.user?.email || '', name: data.user?.user_metadata?.['name'] || data.user?.email || 'Usuário', createdAt: member.created_at };
          }));
          const memberLimit = entitlement.memberLimit;
          return {
            ...workspace,
            role: membership?.role,
            memberLimit,
            memberCount: (members || []).length,
            billingActive: entitlement.active,
            members: memberDetails,
            invitations: pending || [],
          };
        }));
        return json({
          workspaces: result,
          invitations: (incomingInvites || []).map(row => {
            const workspace = invitedWorkspaces?.find(item => item.id === row.workspace_id);
            return { id: row.id, workspaceId: row.workspace_id, workspaceName: workspace?.name || 'Empresa', role: row.role, invitedBy: 'Administrador da empresa', createdAt: row.created_at, expiresAt: row.expires_at };
          }),
          canCreate: canCreate.active,
          defaultMemberLimit: canCreate.memberLimit,
        });
      } catch (error) {
        console.error('[business-workspaces] Could not load workspace catalog', error);
        const code = (error as { code?: string } | null)?.code || '';
        const setupMissing = ['42P01', 'PGRST202', 'PGRST205', '42883'].includes(code);
        return json({ error: setupMissing
          ? 'A migração dos espaços empresariais ainda não foi aplicada neste ambiente.'
          : 'Não foi possível carregar os espaços empresariais.' }, 503);
      }
    },
    POST: async ({ request }) => {
      if (rejectCrossSiteRequest(request)) return json({ error: 'Origem inválida.' }, 403);
      const auth = await portalAuth(request);
      if (!auth) return json({ error: 'Entre novamente para continuar.' }, 403);
      let body: Record<string, unknown>;
      try { body = await request.json(); } catch { return json({ error: 'Pedido inválido.' }, 400); }
      const action = String(body['action'] || '');
      try {
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        if (action === 'create') {
          const name = String(body['name'] || '').trim();
          if (name.length < 2 || name.length > 120) return json({ error: 'O nome da empresa deve ter entre 2 e 120 caracteres.' }, 400);
          const entitlement = await businessPlanForOwner(auth.userId);
          if (!entitlement.active) return json({ error: 'Criar um espaço empresarial compartilhado exige um plano ativo de nível 5.' }, 403);
          const accountId = await userIsAdmin(auth.userId) ? 'main' : auth.userId;
          const { data: source, error: sourceError } = await supabaseAdmin.from('app_state').select('json').eq('id', accountId).maybeSingle();
          if (sourceError) throw sourceError;
          const original = source?.json ? JSON.parse(source.json) as Record<string, any> : {};
          const existingPj = original['financeProfiles']?.['PJ'] || {};
          const initialState = { v: original['v'], financeProfiles: { PJ: existingPj }, patrimonioApp: {} };
          const { data: id, error } = await supabaseAdmin.rpc('create_business_workspace', {
            p_owner: auth.userId, p_name: name, p_member_limit: entitlement.memberLimit,
            p_initial_state: JSON.stringify(initialState),
          });
          if (error) { const failure = dbError(error, 'Não foi possível criar o espaço empresarial.'); return json({ error: failure.error }, failure.status); }
          return json({ ok: true, id, copiedExistingBusinessData: Object.keys(existingPj).length > 0 });
        }
        if (action === 'invite') {
          const workspaceId = String(body['workspace_id'] || ''), email = String(body['email'] || '').trim().toLowerCase(), role = String(body['role'] || '');
          if (!UUID.test(workspaceId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255 || !INVITABLE_ROLES.has(role))
            return json({ error: 'Informe um e-mail válido e uma função disponível.' }, 400);
          const since = new Date(Date.now() - 3600000).toISOString();
          const { count: recentInvites, error: countError } = await supabaseAdmin.from('business_workspace_invitations').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).eq('created_by', auth.userId).gte('created_at', since);
          if (countError) throw countError;
          if ((recentInvites || 0) >= MAX_INVITES_PER_HOUR) return json({ error: 'Limite de convites atingido. Aguarde antes de enviar novos convites.' }, 429);
          const { data: id, error } = await supabaseAdmin.rpc('invite_business_workspace_member', { p_workspace_id: workspaceId, p_actor: auth.userId, p_email: email, p_role: role });
          if (error) { const failure = dbError(error, 'Não foi possível criar o convite.'); return json({ error: failure.error }, failure.status); }
          await auditWorkspace(workspaceId, auth, 'invitation.created', { invitation_id: id, role }, email);
          return json({ ok: true, id, message: 'Convite criado. Ele aparecerá no aplicativo quando a pessoa entrar com este e-mail.' });
        }
        if (action === 'revoke-invitation' || action === 'resend-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          const workspaceId = String(body['workspace_id'] || '');
          if (!UUID.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          if (!await workspaceManager(workspaceId, auth.userId)) return json({ error: 'Você não tem permissão para administrar este espaço.' }, 403);
          if (!UUID.test(invitationId)) return json({ error: 'Convite inválido.' }, 400);
          const { data: invitation, error: invitationError } = await supabaseAdmin.from('business_workspace_invitations').select('id, workspace_id, invited_email, role, status').eq('id', invitationId).maybeSingle();
          if (invitationError || !invitation || invitation.workspace_id !== workspaceId) return json({ error: 'Convite não encontrado.' }, 404);
          if (action === 'revoke-invitation') {
            const { error } = await (supabaseAdmin.from as any)('business_workspace_invitations').update({ status: 'revoked', revoked_at: new Date().toISOString(), responded_at: new Date().toISOString() }).eq('id', invitationId).eq('status', 'pending');
            if (error) throw error;
            await auditWorkspace(workspaceId, auth, 'invitation.revoked', { invitation_id: invitationId }, invitation.invited_email);
            return json({ ok: true });
          }
          if (invitation.status !== 'pending') return json({ error: 'Somente convites pendentes podem ser reenviados.' }, 409);
          const { error: revokeError } = await (supabaseAdmin.from as any)('business_workspace_invitations').update({ status: 'revoked', revoked_at: new Date().toISOString(), responded_at: new Date().toISOString() }).eq('id', invitationId).eq('status', 'pending');
          if (revokeError) throw revokeError;
          const { data: id, error } = await supabaseAdmin.rpc('invite_business_workspace_member', { p_workspace_id: workspaceId, p_actor: auth.userId, p_email: invitation.invited_email, p_role: invitation.role });
          if (error) {
            // Mantém o convite anterior utilizável caso a criação do novo falhe.
            await (supabaseAdmin.from as any)('business_workspace_invitations').update({ status: 'pending', revoked_at: null, responded_at: null }).eq('id', invitationId);
            const failure = dbError(error, 'Não foi possível reenviar o convite.'); return json({ error: failure.error }, failure.status);
          }
          await (supabaseAdmin.from as any)('business_workspace_invitations').update({ resent_at: new Date().toISOString() }).eq('id', id);
          await auditWorkspace(workspaceId, auth, 'invitation.resent', { previous_invitation_id: invitationId, invitation_id: id }, invitation.invited_email);
          return json({ ok: true, id });
        }
        if (action === 'set-approval-threshold') {
          const workspaceId = String(body['workspace_id'] || '');
          if (!UUID.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          if (!await workspaceManager(workspaceId, auth.userId)) return json({ error: 'Você não tem permissão para configurar aprovações.' }, 403);
          const threshold = Math.floor(Number(body['threshold_cents']));
          if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 100_000_000) return json({ error: 'Informe um limite entre R$ 0 e R$ 1.000.000.' }, 400);
          const { error } = await (supabaseAdmin.from as any)('business_workspaces').update({ approval_threshold_cents: threshold, updated_at: new Date().toISOString() }).eq('id', workspaceId);
          if (error) throw error;
          await auditWorkspace(workspaceId, auth, 'workspace.approval_threshold_changed', { threshold_cents: threshold });
          return json({ ok: true, threshold_cents: threshold });
        }
        if (action === 'approve-change' || action === 'reject-change') {
          const approvalId = String(body['approval_id'] || '');
          if (!UUID.test(approvalId)) return json({ error: 'Aprovação inválida.' }, 400);
          const { data: approval, error: approvalError } = await (supabaseAdmin.from as any)('business_workspace_approvals')
            .select('id, workspace_id, requested_by, payload, expected_updated_at, status').eq('id', approvalId).maybeSingle();
          if (approvalError || !approval) return json({ error: 'Aprovação não encontrada.' }, 404);
          const manager = await workspaceManager(approval.workspace_id, auth.userId);
          if (!manager) return json({ error: 'Você não tem permissão para revisar esta alteração.' }, 403);
          if (approval.status !== 'pending') return json({ error: 'Esta alteração já foi revisada.' }, 409);
          if (action === 'reject-change') {
            const { error } = await (supabaseAdmin.from as any)('business_workspace_approvals').update({ status: 'rejected', reviewed_by: auth.userId, reviewed_at: new Date().toISOString() }).eq('id', approvalId).eq('status', 'pending');
            if (error) throw error;
            await auditWorkspace(approval.workspace_id, auth, 'approval.rejected', { approval_id: approvalId });
            return json({ ok: true, status: 'rejected' });
          }
          const { data: savedRows, error: saveError } = await (supabaseAdmin.rpc as any)('save_business_workspace_state_with_audit', {
            p_workspace_id: approval.workspace_id, p_expected_updated_at: approval.expected_updated_at,
            p_json: JSON.stringify(approval.payload), p_actor_user_id: auth.userId,
            p_actor_email: String(auth.user.email || ''), p_change_summary: 'Alteração aprovada por administrador',
          });
          if (saveError) throw saveError;
          const saved = Array.isArray(savedRows) ? savedRows[0] : savedRows;
          if (!saved?.saved) return json({ error: 'Os dados da empresa mudaram antes da aprovação. Atualize a tela e revise a alteração.', conflict: true }, 409);
          const { error } = await (supabaseAdmin.from as any)('business_workspace_approvals').update({ status: 'approved', reviewed_by: auth.userId, reviewed_at: new Date().toISOString() }).eq('id', approvalId).eq('status', 'pending');
          if (error) throw error;
          await auditWorkspace(approval.workspace_id, auth, 'approval.approved', { approval_id: approvalId });
          return json({ ok: true, status: 'approved', updated_at: saved.updated_at });
        }
        if (action === 'accept-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          if (!UUID.test(invitationId) || !auth.user.email) return json({ error: 'Convite inválido.' }, 400);
          const { data: workspaceId, error } = await supabaseAdmin.rpc('accept_business_workspace_invitation', { p_invitation_id: invitationId, p_user_id: auth.userId, p_email: auth.user.email });
          if (error) { const failure = dbError(error, 'Não foi possível aceitar o convite.'); return json({ error: failure.error }, failure.status); }
          await auditWorkspace(workspaceId, auth, 'invitation.accepted', { invitation_id: invitationId });
          return json({ ok: true, workspaceId });
        }
        if (action === 'decline-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          if (!UUID.test(invitationId) || !auth.user.email) return json({ error: 'Convite inválido.' }, 400);
          const { data, error } = await supabaseAdmin.from('business_workspace_invitations').update({ status: 'declined', responded_at: new Date().toISOString() })
            .eq('id', invitationId).eq('status', 'pending').eq('invited_email', auth.user.email.toLowerCase()).select('id').maybeSingle();
          if (error) throw error;
          if (!data) return json({ error: 'Convite não encontrado ou expirado.' }, 404);
          const invitationWorkspace = await supabaseAdmin.from('business_workspace_invitations').select('workspace_id').eq('id', invitationId).maybeSingle();
          if (invitationWorkspace.data?.workspace_id) await auditWorkspace(invitationWorkspace.data.workspace_id, auth, 'invitation.declined', { invitation_id: invitationId }, auth.user.email || '');
          return json({ ok: true });
        }
        const workspaceId = String(body['workspace_id'] || '');
        if (!UUID.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
        const managerRole = await workspaceManager(workspaceId, auth.userId);
        if (!managerRole) return json({ error: 'Você não tem permissão para administrar este espaço.' }, 403);
        if (action === 'rename') {
          const name = String(body['name'] || '').trim();
          if (name.length < 2 || name.length > 120) return json({ error: 'O nome deve ter entre 2 e 120 caracteres.' }, 400);
          const { error } = await supabaseAdmin.from('business_workspaces').update({ name, updated_at: new Date().toISOString() }).eq('id', workspaceId);
          if (error) throw error;
          await auditWorkspace(workspaceId, auth, 'workspace.renamed', { name });
          return json({ ok: true });
        }
        if (action === 'change-role') {
          const memberId = String(body['user_id'] || ''), role = String(body['role'] || '');
          if (!UUID.test(memberId) || !INVITABLE_ROLES.has(role)) return json({ error: 'Selecione uma função e uma pessoa válidas.' }, 400);
          const { data: target, error: targetError } = await supabaseAdmin.from('business_workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', memberId).maybeSingle();
          if (targetError) throw targetError;
          if (!target || target.role === 'owner' || memberId === auth.userId && managerRole === 'owner') return json({ error: 'A função do proprietário não pode ser alterada.' }, 400);
          const { error } = await supabaseAdmin.from('business_workspace_members').update({ role }).eq('workspace_id', workspaceId).eq('user_id', memberId);
          if (error) throw error;
          await auditWorkspace(workspaceId, auth, 'member.role_changed', { user_id: memberId, role });
          return json({ ok: true });
        }
        if (action === 'remove-member') {
          const memberId = String(body['user_id'] || '');
          if (!UUID.test(memberId)) return json({ error: 'Pessoa inválida.' }, 400);
          const { data: target, error: targetError } = await supabaseAdmin.from('business_workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', memberId).maybeSingle();
          if (targetError) throw targetError;
          if (!target) return json({ error: 'Membro não encontrado.' }, 404);
          if (target.role === 'owner') return json({ error: 'Transfira a propriedade antes de remover o titular.' }, 400);
          const { error } = await supabaseAdmin.from('business_workspace_members').delete().eq('workspace_id', workspaceId).eq('user_id', memberId);
          if (error) throw error;
          await auditWorkspace(workspaceId, auth, 'member.removed', { user_id: memberId });
          return json({ ok: true });
        }
        return json({ error: 'Ação desconhecida.' }, 400);
      } catch (error) {
        console.error('[business-workspaces] Workspace operation failed', error);
        return json({ error: 'Não foi possível concluir a operação agora.' }, 503);
      }
    },
  } },
});
