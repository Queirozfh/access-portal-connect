import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import { businessPlanForOwner, businessWorkspaceContext, userIsAdmin } from '@/lib/business-workspaces.server';
import { rejectCrossSiteRequest } from '@/lib/session-cookie.server';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const UUID = /^[0-9a-f-]{36}$/i;
const INVITABLE_ROLES = new Set(['admin', 'finance', 'collaborator', 'accountant']);
const ROLE_LABELS: Record<string, string> = { admin: 'Administrador', finance: 'Financeiro', collaborator: 'Colaborador', accountant: 'Contador · somente leitura' };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] || character);
}

async function auditWorkspaceEvent(workspaceId: string, actor: { userId: string; email?: string }, event: string, targetEmail: string, beforeData?: unknown, afterData?: unknown, reason = '') {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { error } = await (supabaseAdmin.from as any)('business_workspace_admin_audit').insert({
    workspace_id: workspaceId, actor_user_id: actor.userId, actor_email: actor.email || '', event,
    target_email: targetEmail, before_data: beforeData ?? null, after_data: afterData ?? null, reason: reason.slice(0, 500),
  });
  if (error) throw error;
}

async function emailWorkspaceInvitation(email: string, workspaceName: string, role: string, invitationId: string) {
  const apiKey = process.env['RESEND_API_KEY']?.trim();
  const from = process.env['RESEND_FROM_EMAIL']?.trim();
  const appUrl = process.env['PUBLIC_APP_URL']?.trim();
  if (!apiKey || !from || !appUrl) return false;
  let inviteUrl: URL;
  try {
    const base = new URL(appUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return false;
    inviteUrl = new URL('/meu-patrimonio/index.html', base);
    inviteUrl.searchParams.set('business_invite', invitationId);
  } catch { return false; }

  const safeWorkspace = escapeHtml(workspaceName);
  const safeRole = escapeHtml(ROLE_LABELS[role] || role);
  const safeUrl = escapeHtml(inviteUrl.toString());
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [email], subject: `Convite para participar de ${workspaceName}`,
        text: `Você foi convidado para participar do espaço empresarial ${workspaceName} como ${ROLE_LABELS[role] || role}. Entre no aplicativo usando este mesmo e-mail para conferir e aceitar o convite: ${inviteUrl.toString()} O acesso fica restrito ao espaço PJ indicado.`,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#202536"><h2>Convite para equipe empresarial</h2><p>Você foi convidado para participar do espaço <strong>${safeWorkspace}</strong> como <strong>${safeRole}</strong>.</p><p>Entre no aplicativo com este mesmo endereço de e-mail para conferir e aceitar o convite.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;background:#c5a15e;color:#111;text-decoration:none;border-radius:8px">Ver convite</a></p><p>Por segurança, o convite é vinculado ao seu e-mail e libera somente os dados PJ deste espaço. Os dados pessoais do titular não são compartilhados.</p></div>`,
      }),
    });
    if (!response.ok) console.error('[business-workspaces] Invitation email provider rejected the message', { status: response.status });
    return response.ok;
  } catch (error) {
    console.error('[business-workspaces] Invitation email delivery failed', error);
    return false;
  }
}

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
          const query = new URL(request.url).searchParams;
          const person = (query.get('person') || '').trim().toLocaleLowerCase('pt-BR').slice(0, 120);
          const from = query.get('from') || '', to = query.get('to') || '', kind = query.get('kind') || 'all';
          const datePattern = /^\d{4}-\d{2}-\d{2}$/;
          const validDate = (value: string) => !value || datePattern.test(value) && !Number.isNaN(new Date(`${value}T12:00:00Z`).getTime()) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
          if (!validDate(from) || !validDate(to)) return json({ error: 'Informe um período válido.' }, 400);
          if (from && to && from > to) return json({ error: 'A data inicial deve ser anterior à final.' }, 400);
          if (!['all', 'financial', 'team', 'export', 'workspace', 'admin'].includes(kind)) return json({ error: 'Tipo de evento inválido.' }, 400);
          let endExclusive = '';
          if (to) {
            const followingDate = new Date(`${to}T00:00:00.000Z`);
            followingDate.setUTCDate(followingDate.getUTCDate() + 1);
            endExclusive = `${followingDate.toISOString().slice(0, 10)}T03:00:00.000Z`;
          }
          let data: any[] = [];
          if (kind === 'all' || kind === 'financial') {
            let stateQuery = (supabaseAdmin.from as any)('business_workspace_change_log')
              .select('id, actor_email, change_summary, changed_at').eq('workspace_id', changesFor);
            if (from) stateQuery = stateQuery.gte('changed_at', `${from}T03:00:00.000Z`);
            if (endExclusive) stateQuery = stateQuery.lt('changed_at', endExclusive);
            const result = await stateQuery.order('changed_at', { ascending: false }).order('id', { ascending: false }).limit(500);
            if (result.error) throw result.error;
            data = result.data || [];
          }
          let adminEvents: any[] = [];
          if (kind !== 'financial' && kind !== 'admin') {
            let auditQuery = (supabaseAdmin.from as any)('business_workspace_admin_audit')
              .select('id, actor_email, event, target_email, before_data, after_data, reason, occurred_at').eq('workspace_id', changesFor);
            if (from) auditQuery = auditQuery.gte('occurred_at', `${from}T03:00:00.000Z`);
            if (endExclusive) auditQuery = auditQuery.lt('occurred_at', endExclusive);
            if (kind === 'export') auditQuery = auditQuery.eq('event', 'data.exported');
            if (kind === 'workspace') auditQuery = auditQuery.in('event', ['workspace.created', 'workspace.renamed']);
            if (kind === 'team') auditQuery = auditQuery.in('event', ['invitation.created', 'invitation.resent', 'invitation.revoked', 'invitation.accepted', 'invitation.declined', 'member.role_changed', 'member.removed']);
            const result = await auditQuery.order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(500);
            if (result.error) throw result.error;
            adminEvents = result.data || [];
          }
          const auditChanges = (adminEvents || []).map((entry: any) => ({
            id: `team-${entry.id}`, actor_email: entry.actor_email, changed_at: entry.occurred_at,
            change_summary: [{ collection: entry.event === 'data.exported' ? 'Exportação' : entry.event.startsWith('workspace.') ? 'Espaço' : 'Equipe', action: entry.event, record: entry.target_email, before: entry.before_data, after: entry.after_data, reason: entry.reason }],
          }));
          let platformAdminChanges: any[] = [];
          if (kind === 'all' || kind === 'admin') {
            const { data: members, error: membersError } = await supabaseAdmin.from('business_workspace_members').select('user_id').eq('workspace_id', changesFor);
            if (membersError) throw membersError;
            const targetIds = [...new Set([context.workspace.owner_user_id, ...(members || []).map((member: any) => member.user_id)])];
            if (targetIds.length) {
              let adminQuery = (supabaseAdmin.from as any)('admin_audit_log')
                .select('id, actor_email, target_email, action, reason, before_data, after_data, created_at')
                .in('target_user_id', targetIds);
              if (from) adminQuery = adminQuery.gte('created_at', `${from}T03:00:00.000Z`);
              if (endExclusive) adminQuery = adminQuery.lt('created_at', endExclusive);
              const result = await adminQuery.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(500);
              if (result.error) throw result.error;
              platformAdminChanges = (result.data || []).map((entry: any) => ({
                id: `platform-${entry.id}`, actor_email: entry.actor_email, changed_at: entry.created_at,
                change_summary: [{ collection: 'Administração', action: `admin:${entry.action}`, record: entry.target_email, before: entry.before_data, after: entry.after_data, reason: entry.reason }],
              }));
            }
          }
          const filtered = [...data, ...auditChanges, ...platformAdminChanges]
            .filter((entry: any) => !person || `${entry.actor_email || ''} ${JSON.stringify(entry.change_summary || [])}`.toLocaleLowerCase('pt-BR').includes(person))
            .sort((a: any, b: any) => Date.parse(b.changed_at) - Date.parse(a.changed_at)).slice(0, 500);
          return json({ changes: filtered, limit: 500 });
        }
        const [{ data: memberships, error: memberError }, { data: incomingInvites, error: inviteError }] = await Promise.all([
          supabaseAdmin.from('business_workspace_members').select('workspace_id, role, created_at').eq('user_id', auth.userId),
          supabaseAdmin.from('business_workspace_invitations').select('id, workspace_id, invited_email, role, created_by, status, created_at, expires_at').eq('invited_email', String(auth.user.email || '').toLowerCase()).in('status', ['pending', 'expired']).order('created_at', { ascending: false }).limit(30),
        ]);
        if (memberError || inviteError) throw memberError || inviteError;
        const memberWorkspaceIds = [...new Set((memberships || []).map(row => row.workspace_id))];
        const invitedWorkspaceIds = [...new Set((incomingInvites || []).map(row => row.workspace_id))];
        const { data: workspaces, error: workspaceError } = memberWorkspaceIds.length
          ? await supabaseAdmin.from('business_workspaces').select('id, owner_user_id, name, created_at, updated_at').in('id', memberWorkspaceIds)
          : { data: [], error: null };
        if (workspaceError) throw workspaceError;
        const { data: invitedWorkspaces, error: invitedWorkspaceError } = invitedWorkspaceIds.length
          ? await supabaseAdmin.from('business_workspaces').select('id, name').in('id', invitedWorkspaceIds)
          : { data: [], error: null };
        if (invitedWorkspaceError) throw invitedWorkspaceError;
        const canCreate = await businessPlanForOwner(auth.userId);
        const result = await Promise.all((workspaces || []).map(async workspace => {
          const membership = memberships?.find(row => row.workspace_id === workspace.id);
          const entitlement = await businessPlanForOwner(workspace.owner_user_id);
          const [{ data: members, error: listError }, { data: pending, error: pendingError }] = await Promise.all([
            supabaseAdmin.from('business_workspace_members').select('user_id, role, created_at').eq('workspace_id', workspace.id),
            ['owner', 'admin'].includes(membership?.role || '')
              ? supabaseAdmin.from('business_workspace_invitations').select('id, invited_email, role, status, created_by, created_at, expires_at, responded_at').eq('workspace_id', workspace.id).in('status', ['pending', 'accepted', 'declined', 'expired', 'revoked']).order('created_at', { ascending: false }).limit(30)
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
            invitations: (pending || []).map((invite: any) => ({ ...invite, status: invite.status === 'pending' && Date.parse(invite.expires_at) <= Date.now() ? 'expired' : invite.status })),
          };
        }));
        return json({
          workspaces: result,
          invitations: await Promise.all((incomingInvites || []).map(async row => {
            const workspace = invitedWorkspaces?.find(item => item.id === row.workspace_id);
            const inviter = await supabaseAdmin.auth.admin.getUserById(row.created_by);
            return { id: row.id, workspaceId: row.workspace_id, workspaceName: workspace?.name || 'Empresa', role: row.role, status: row.status === 'pending' && Date.parse(row.expires_at) <= Date.now() ? 'expired' : row.status, invitedBy: inviter.data.user?.email || 'Administrador da empresa', createdAt: row.created_at, expiresAt: row.expires_at };
          })),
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
          await auditWorkspaceEvent(String(id), auth, 'workspace.created', 'Espaço empresarial', null, { name }, String(body['reason'] || ''));
          return json({ ok: true, id, copiedExistingBusinessData: Object.keys(existingPj).length > 0 });
        }
        if (action === 'invite') {
          const workspaceId = String(body['workspace_id'] || ''), email = String(body['email'] || '').trim().toLowerCase(), role = String(body['role'] || '');
          if (!UUID.test(workspaceId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255 || !INVITABLE_ROLES.has(role))
            return json({ error: 'Informe um e-mail válido e uma função disponível.' }, 400);
          const { data: id, error } = await supabaseAdmin.rpc('invite_business_workspace_member', { p_workspace_id: workspaceId, p_actor: auth.userId, p_email: email, p_role: role });
          if (error) { const failure = dbError(error, 'Não foi possível criar o convite.'); return json({ error: failure.error }, failure.status); }
          const { data: workspace, error: workspaceError } = await supabaseAdmin.from('business_workspaces').select('name').eq('id', workspaceId).maybeSingle();
          if (workspaceError) throw workspaceError;
          const emailSent = await emailWorkspaceInvitation(email, workspace?.name || 'Empresa', role, id);
          await auditWorkspaceEvent(workspaceId, auth, 'invitation.created', email, null, { role, status: 'pending', email_sent: emailSent }, String(body['reason'] || ''));
          return json({ ok: true, id, emailSent, message: emailSent ? 'Convite enviado por e-mail e registrado no aplicativo.' : 'Convite registrado no aplicativo. O envio por e-mail requer configuração de e-mail no servidor.' });
        }
        if (action === 'accept-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          if (!UUID.test(invitationId) || !auth.user.email) return json({ error: 'Convite inválido.' }, 400);
          const { data: workspaceId, error } = await supabaseAdmin.rpc('accept_business_workspace_invitation', { p_invitation_id: invitationId, p_user_id: auth.userId, p_email: auth.user.email });
          if (error) { const failure = dbError(error, 'Não foi possível aceitar o convite.'); return json({ error: failure.error }, failure.status); }
          await auditWorkspaceEvent(workspaceId, auth, 'invitation.accepted', auth.user.email, { status: 'pending' }, { status: 'accepted' });
          return json({ ok: true, workspaceId });
        }
        if (action === 'decline-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          if (!UUID.test(invitationId) || !auth.user.email) return json({ error: 'Convite inválido.' }, 400);
          const { data, error } = await supabaseAdmin.from('business_workspace_invitations').update({ status: 'declined', responded_at: new Date().toISOString() })
            .eq('id', invitationId).eq('status', 'pending').eq('invited_email', auth.user.email.toLowerCase()).select('id').maybeSingle();
          if (error) throw error;
          if (!data) return json({ error: 'Convite não encontrado ou expirado.' }, 404);
          const { data: invite } = await supabaseAdmin.from('business_workspace_invitations').select('workspace_id').eq('id', invitationId).maybeSingle();
          if (invite) await auditWorkspaceEvent(invite.workspace_id, auth, 'invitation.declined', auth.user.email, { status: 'pending' }, { status: 'declined' });
          return json({ ok: true });
        }
        const workspaceId = String(body['workspace_id'] || '');
        if (!UUID.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
        if (action === 'record-export') {
          const context = await businessWorkspaceContext(workspaceId, auth.userId);
          if (!context || context.unavailable) return json({ error: 'Você não tem acesso ativo a este espaço empresarial.' }, 403);
          if (!context.features.includes('reports.export') && !context.features.includes('account.export')) return json({ error: 'Sua função não pode exportar dados deste espaço.' }, 403);
          const format = ['csv', 'json', 'pdf'].includes(String(body['format'] || '')) ? String(body['format']) : '';
          if (!format) return json({ error: 'Formato de exportação inválido.' }, 400);
          await auditWorkspaceEvent(workspaceId, auth, 'data.exported', auth.user.email || '', null, { format });
          return json({ ok: true });
        }
        const managerRole = await workspaceManager(workspaceId, auth.userId);
        if (!managerRole) return json({ error: 'Você não tem permissão para administrar este espaço.' }, 403);
        if (action === 'resend-invitation' || action === 'revoke-invitation') {
          const invitationId = String(body['invitation_id'] || '');
          if (!UUID.test(invitationId)) return json({ error: 'Convite inválido.' }, 400);
          const { data: invite, error: inviteError } = await supabaseAdmin.from('business_workspace_invitations')
            .select('id, workspace_id, invited_email, role, status, expires_at').eq('id', invitationId).eq('workspace_id', workspaceId).maybeSingle();
          if (inviteError) throw inviteError;
          if (!invite || !['pending', 'expired'].includes(invite.status)) return json({ error: 'Este convite não está mais disponível para alteração.' }, 409);
          const effectiveStatus = invite.status === 'pending' && Date.parse(invite.expires_at) <= Date.now() ? 'expired' : invite.status;
          const before = { status: effectiveStatus, expires_at: invite.expires_at, role: invite.role };
          if (action === 'revoke-invitation') {
          const reason = String(body['reason'] || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'Informe o motivo para cancelar o convite.' }, 400);
            const { error } = await supabaseAdmin.from('business_workspace_invitations').update({ status: 'revoked', responded_at: new Date().toISOString() }).eq('id', invitationId).eq('workspace_id', workspaceId);
            if (error) throw error;
          await auditWorkspaceEvent(workspaceId, auth, 'invitation.revoked', invite.invited_email, before, { status: 'revoked' }, reason);
            return json({ ok: true, message: 'Convite revogado.' });
          }
          const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
          const { error } = await supabaseAdmin.from('business_workspace_invitations').update({ status: 'pending', expires_at: expiresAt, responded_at: null }).eq('id', invitationId).eq('workspace_id', workspaceId);
          if (error) throw error;
          const { data: workspace, error: workspaceError } = await supabaseAdmin.from('business_workspaces').select('name').eq('id', workspaceId).maybeSingle();
          if (workspaceError) throw workspaceError;
          const emailSent = await emailWorkspaceInvitation(invite.invited_email, workspace?.name || 'Empresa', invite.role, invitationId);
          await auditWorkspaceEvent(workspaceId, auth, 'invitation.resent', invite.invited_email, before, { status: 'pending', expires_at: expiresAt, email_sent: emailSent }, String(body['reason'] || ''));
          return json({ ok: true, emailSent, message: emailSent ? 'Convite renovado e reenviado por e-mail.' : 'Prazo do convite renovado. O envio por e-mail requer configuração no servidor.' });
        }
        if (action === 'rename') {
          const name = String(body['name'] || '').trim();
          if (name.length < 2 || name.length > 120) return json({ error: 'O nome deve ter entre 2 e 120 caracteres.' }, 400);
          const reason = String(body['reason'] || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'Informe o motivo para alterar o nome do espaço.' }, 400);
          const { data: previous, error: readError } = await supabaseAdmin.from('business_workspaces').select('name').eq('id', workspaceId).maybeSingle();
          if (readError) throw readError;
          const { error } = await supabaseAdmin.from('business_workspaces').update({ name, updated_at: new Date().toISOString() }).eq('id', workspaceId);
          if (error) throw error;
          await auditWorkspaceEvent(workspaceId, auth, 'workspace.renamed', 'Espaço empresarial', { name: previous?.name || '' }, { name }, reason);
          return json({ ok: true });
        }
        if (action === 'change-role') {
          const memberId = String(body['user_id'] || ''), role = String(body['role'] || '');
          if (!UUID.test(memberId) || !INVITABLE_ROLES.has(role)) return json({ error: 'Selecione uma função e uma pessoa válidas.' }, 400);
          const reason = String(body['reason'] || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'Informe o motivo para alterar a função.' }, 400);
          const { data: target, error: targetError } = await supabaseAdmin.from('business_workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', memberId).maybeSingle();
          if (targetError) throw targetError;
          if (!target || target.role === 'owner' || memberId === auth.userId && managerRole === 'owner') return json({ error: 'A função do proprietário não pode ser alterada.' }, 400);
          const { error } = await supabaseAdmin.from('business_workspace_members').update({ role }).eq('workspace_id', workspaceId).eq('user_id', memberId);
          if (error) throw error;
          const { data: userData } = await supabaseAdmin.auth.admin.getUserById(memberId);
          await auditWorkspaceEvent(workspaceId, auth, 'member.role_changed', userData.user?.email || memberId, { role: target.role }, { role }, reason);
          return json({ ok: true });
        }
        if (action === 'remove-member') {
          const memberId = String(body['user_id'] || '');
          if (!UUID.test(memberId)) return json({ error: 'Pessoa inválida.' }, 400);
          const reason = String(body['reason'] || '').trim().slice(0, 500);
          if (!reason) return json({ error: 'Informe o motivo para remover o membro.' }, 400);
          const { data: target, error: targetError } = await supabaseAdmin.from('business_workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', memberId).maybeSingle();
          if (targetError) throw targetError;
          if (!target) return json({ error: 'Membro não encontrado.' }, 404);
          if (target.role === 'owner') return json({ error: 'Transfira a propriedade antes de remover o titular.' }, 400);
          const { error } = await supabaseAdmin.from('business_workspace_members').delete().eq('workspace_id', workspaceId).eq('user_id', memberId);
          if (error) throw error;
          const { data: userData } = await supabaseAdmin.auth.admin.getUserById(memberId);
          await auditWorkspaceEvent(workspaceId, auth, 'member.removed', userData.user?.email || memberId, { role: target.role }, { removed: true }, reason);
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
