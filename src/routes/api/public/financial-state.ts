import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import { accessPolicyForUser } from '@/lib/access-control';
import { mergeFinancialState, requiredStateFeatures, sanitizeFinancialState, validateFinancialState } from '@/lib/financial-state-access.server';
import { mergeFinancialStates, summarizeFinancialChanges } from '@/lib/financial-state-merge';
import { businessWorkspaceContext } from '@/lib/business-workspaces.server';
import { rejectCrossSiteRequest } from '@/lib/session-cookie.server';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const ADMIN_ID = 'ad46a5e7-af23-4cff-b190-ea6b6140013d';
type BackupRpc = (
  name: 'create_daily_financial_backup_for_account',
  args: { p_account_id: string },
) => Promise<{ data: any; error: { code?: string; message?: string } | null }>;

// Personal finance is always scoped to the verified session. A workspace
// membership never changes this identifier or grants access to its owner's row.
function personalStateIdForUser(userId: string) {
  return userId === ADMIN_ID ? 'main' : userId;
}

async function latestConflictChange(workspaceId: string | null, expectedAt: unknown, updatedAt: string) {
  const fallback = {
    changed_by: workspaceId ? 'Outro membro da equipe' : 'Outra sessão desta conta',
    changed_at: updatedAt,
    changed_records: [],
  };
  if (!workspaceId || typeof expectedAt !== 'string' || !Number.isFinite(Date.parse(expectedAt))) return fallback;
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data } = await (supabaseAdmin.from as any)('business_workspace_change_log')
      .select('actor_email, change_summary, changed_at')
      .eq('workspace_id', workspaceId).gt('changed_at', expectedAt).lte('changed_at', updatedAt)
      .order('changed_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
    if (!data) return fallback;
    const summary = Array.isArray(data.change_summary) ? data.change_summary : [];
    return {
      changed_by: data.actor_email || fallback.changed_by,
      changed_at: data.changed_at || updatedAt,
      changed_records: summary.slice(0, 5).map((change: any) => ({
        collection: String(change.collection || 'Registro').slice(0, 80),
        record: String(change.record || '').slice(0, 120),
        action: String(change.action || 'alterado').slice(0, 40),
      })),
    };
  } catch {
    return fallback;
  }
}

export const Route = createFileRoute('/api/public/financial-state')({
  server: { handlers: {
    GET: async ({ request }) => {
      const auth = await portalAuth(request, { allowExpired: true });
      if (!auth) return json({ error: 'Acesso suspenso ou sessão expirada. Entre novamente.' }, 403);
      const metadataOnly = new URL(request.url).searchParams.get('metadata') === '1';
      try {
        const workspaceId = request.headers.get('x-business-workspace-id');
        if (workspaceId) {
          if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          const context = await businessWorkspaceContext(workspaceId, auth.userId);
          if (!context) return json({ error: 'Você não tem acesso a este espaço empresarial.' }, 403);
          if (context.unavailable) return json({ error: 'O plano do titular não está ativo para este espaço.' }, 403);
          const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
          if (!auth.readOnly && !metadataOnly) {
            const { error: backupError } = await supabaseAdmin.rpc('create_daily_business_workspace_backup', { p_workspace_id: workspaceId });
            if (backupError) console.error('[Business workspace backup] Snapshot could not be created.', { code: backupError.code });
          }
          if (metadataOnly) {
            const { data, error } = await supabaseAdmin.from('business_workspace_state').select('updated_at').eq('workspace_id', workspaceId).maybeSingle();
            if (error) return json({ error: 'Não foi possível consultar a versão dos dados da empresa.' }, 503);
            if (!data) return json({ error: 'Os dados financeiros da empresa ainda não foram inicializados.' }, 404);
            return json({ updated_at: data.updated_at });
          }
          const { data, error } = await supabaseAdmin.from('business_workspace_state').select('json, updated_at').eq('workspace_id', workspaceId).maybeSingle();
          if (error) return json({ error: 'Não foi possível carregar os dados da empresa.' }, 503);
          if (!data) return json({ error: 'Os dados financeiros da empresa ainda não foram inicializados.' }, 404);
          const stored = JSON.parse(data.json);
          // Only the PJ branch is ever returned from a shared workspace. Do not
          // fall back to patrimonioApp or the raw row: older aliases may contain
          // a personal profile if a previous writer serialized the wrong scope.
          const company = stored?.financeProfiles?.PJ;
          if (!company || typeof company !== 'object' || Array.isArray(company))
            return json({ error: 'O espaço não possui um perfil PJ isolado; os dados foram bloqueados.' }, 503);
          const isolatedState = { v: stored?.v, financeProfiles: { PJ: company }, patrimonioApp: {} };
          return json({ state: sanitizeFinancialState(isolatedState, new Set(context.features)), updated_at: data.updated_at, read_only: Boolean(auth.readOnly), workspace: { id: context.workspace.id, name: context.workspace.name, role: context.role } });
        }
        const isAdmin = auth.userId === ADMIN_ID || (await auth.client.rpc('has_role', { _user_id: auth.userId, _role: 'admin' })).data === true;
        const features = new Set(isAdmin ? ['admin.all', 'profile.pj'] : (await accessPolicyForUser(auth.userId)).features);
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const id = personalStateIdForUser(auth.userId);
        if (!auth.readOnly && !metadataOnly) {
          const { error: backupError } = await (supabaseAdmin.rpc as unknown as BackupRpc)('create_daily_financial_backup_for_account', { p_account_id: id });
          if (backupError) console.error('[Daily backup] Could not create the account snapshot.', backupError);
        }
        if (metadataOnly) {
          const { data, error } = await supabaseAdmin.from('app_state').select('updated_at').eq('id', id).maybeSingle();
          if (error) return json({ error: 'Não foi possível consultar a versão dos dados.' }, 503);
          return json({ updated_at: data?.updated_at ?? null });
        }
        const { data, error } = await supabaseAdmin.from('app_state').select('json, updated_at').eq('id', id).maybeSingle();
        if (error) return json({ error: 'Não foi possível carregar os dados online.' }, 503);
        const state = data ? JSON.parse(data.json) : {};
        return json({ state: isAdmin ? state : sanitizeFinancialState(state, features), updated_at: data?.updated_at ?? null, read_only: Boolean(auth.readOnly) });
      } catch {
        return json({ error: 'Não foi possível validar suas permissões.' }, 503);
      }
    },
    POST: async ({ request }) => {
      if (rejectCrossSiteRequest(request)) return json({ error: 'Origem inválida.' }, 403);
      const auth = await portalAuth(request, { allowExpired: true });
      if (!auth) return json({ error: 'Acesso suspenso ou sessão expirada. Entre novamente.' }, 403);
      if (auth.readOnly) return json({ error: 'Seu período de acesso terminou. O modo somente para consulta não permite salvar alterações.', read_only: true }, 403);
      const workspaceId = request.headers.get('x-business-workspace-id');
      let body: { json?: unknown; expected_updated_at?: unknown; resolve_conflicts?: unknown };
      try { body = await request.json(); } catch { return json({ error: 'Dados financeiros inválidos.' }, 400); }
      if (typeof body.json !== 'string' || body.json.length > 5_000_000)
        return json({ error: 'A cópia financeira está inválida ou ultrapassa o limite permitido.' }, 413);
      const conflictResolution = body.resolve_conflicts === 'local' ? 'local' : 'manual';
      let incoming: Record<string, any>;
      try { incoming = JSON.parse(body.json); } catch { return json({ error: 'Dados financeiros inválidos.' }, 400); }
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return json({ error: 'Dados financeiros inválidos.' }, 400);
      const incomingProfiles = incoming['financeProfiles'] as Record<string, any> | undefined;
      if (incomingProfiles !== undefined && (!incomingProfiles || typeof incomingProfiles !== 'object' || Array.isArray(incomingProfiles)))
        return json({ error: 'Perfis financeiros inválidos.' }, 400);
      for (const profile of Object.values(incomingProfiles || {}) as Record<string, any>[]) {
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return json({ error: 'Perfil financeiro inválido.' }, 400);
        for (const key of ['items', 'assets', 'bills', 'cards', 'reimbursements', 'people', 'peopleInBill', 'categories'])
          if (profile[key] !== undefined && !Array.isArray(profile[key])) return json({ error: 'Lista de dados financeiros inválida.' }, 400);
        if (profile['settings'] !== undefined && (!profile['settings'] || typeof profile['settings'] !== 'object' || Array.isArray(profile['settings'])))
          return json({ error: 'Configurações financeiras inválidas.' }, 400);
      }

      try {
        if (workspaceId) {
          if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return json({ error: 'Espaço empresarial inválido.' }, 400);
          if (!incomingProfiles?.['PJ'])
            return json({ error: 'O espaço empresarial aceita somente dados do perfil PJ.' }, 400);
          if (incomingProfiles['PF'] !== undefined)
            return json({ error: 'O espaço empresarial não pode receber dados do perfil pessoal.' }, 400);
          const context = await businessWorkspaceContext(workspaceId, auth.userId);
          if (!context) return json({ error: 'Você não tem acesso a este espaço empresarial.' }, 403);
          if (context.unavailable) return json({ error: 'O plano do titular não está ativo para este espaço.' }, 403);
          const features = new Set(context.features);
          const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
          const { data: current, error: readError } = await supabaseAdmin.from('business_workspace_state')
            .select('json, updated_at').eq('workspace_id', workspaceId).maybeSingle();
          if (readError) return json({ error: 'Não foi possível ler a versão atual dos dados da empresa.' }, 503);
          if (!current) return json({ error: 'Os dados financeiros da empresa ainda não foram inicializados.' }, 404);
          const stored = JSON.parse(current.json) as Record<string, any>;
          const storedProfiles = stored['financeProfiles'] as Record<string, any> | undefined;
          const companyBefore = storedProfiles?.['PJ'];
          if (!companyBefore || typeof companyBefore !== 'object' || Array.isArray(companyBefore))
            return json({ error: 'O espaço não possui um perfil PJ isolado; os dados foram bloqueados.' }, 503);
          const oldState = { v: stored['v'], financeProfiles: { PJ: companyBefore }, patrimonioApp: {} };
          const companyIncoming = incomingProfiles['PJ'];
          const isolatedIncoming = { v: incoming['v'], financeProfiles: { PJ: companyIncoming }, patrimonioApp: {} };
          let baseState = oldState;
          if (typeof body.expected_updated_at !== 'string')
            return json({ error: 'A versão local dos dados não foi informada. Recarregue e tente novamente.', conflict: true, updated_at: current.updated_at }, 409);
          if (body.expected_updated_at !== current.updated_at) {
            const { data: snapshot, error: historyError } = await supabaseAdmin.from('business_workspace_state_history')
              .select('json').eq('workspace_id', workspaceId).eq('saved_at', body.expected_updated_at).order('id', { ascending: false }).limit(1).maybeSingle();
            if (historyError) return json({ error: 'Não foi possível recuperar a versão usada para combinar as alterações.', conflict: true, updated_at: current.updated_at }, 409);
            if (!snapshot) return json({ error: 'A versão local é antiga demais para combinar com segurança. Seus dados foram preservados; atualize a tela e reaplique a alteração.', conflict: true, reapply_available: false, updated_at: current.updated_at }, 409);
            const historical = JSON.parse(snapshot.json) as Record<string, any>;
            const historicalCompany = historical?.['financeProfiles']?.['PJ'];
            if (!historicalCompany || typeof historicalCompany !== 'object' || Array.isArray(historicalCompany))
              return json({ error: 'A versão anterior não possui dados PJ isolados; a alteração foi bloqueada.', conflict: true, reapply_available: false }, 409);
            baseState = { v: historical['v'], financeProfiles: { PJ: historicalCompany }, patrimonioApp: {} };
          }
          const threeWay = mergeFinancialStates(baseState, isolatedIncoming, oldState, conflictResolution);
          if (threeWay.conflicts.length && conflictResolution !== 'local')
            return json({ error: 'Outra pessoa alterou o mesmo dado. As alterações foram preservadas; confira quem alterou e escolha como resolver.', conflict: true, reapply_available: true, conflicts: threeWay.conflicts.slice(0, 20), updated_at: current.updated_at, latest_change: await latestConflictChange(workspaceId, body.expected_updated_at, current.updated_at) }, 409);
          const merged = mergeFinancialState(oldState, threeWay.state, features);
          const mergedProfiles = merged['financeProfiles'] as Record<string, any> | undefined;
          const nextCompany = mergedProfiles?.['PJ'] || companyBefore;
          const nextState = { v: merged['v'], financeProfiles: { PJ: nextCompany }, patrimonioApp: {} };
          const validationError = validateFinancialState(oldState, nextState);
          if (validationError) return json({ error: validationError }, 400);
          const missing = requiredStateFeatures(oldState, nextState).filter(feature => !features.has(feature));
          if (missing.length) return json({ error: 'Sua função neste espaço não permite uma ou mais alterações.', denied_features: missing }, 403);
          const changeSummary = summarizeFinancialChanges(companyBefore, nextCompany);
          const { data: savedRows, error: writeError } = await (supabaseAdmin.rpc as any)('save_business_workspace_state_with_audit', {
            p_workspace_id: workspaceId,
            p_expected_updated_at: current.updated_at,
            p_json: JSON.stringify(nextState),
            p_actor_user_id: auth.userId,
            p_actor_email: String(auth.user.email || ''),
            p_change_summary: changeSummary,
          });
          if (writeError) return json({ error: 'Não foi possível sincronizar e registrar as alterações da empresa.' }, 503);
          const saved = Array.isArray(savedRows) ? savedRows[0] : savedRows;
          if (!saved?.saved) {
            const { data: latest, error: latestError } = await supabaseAdmin.from('business_workspace_state')
              .select('json, updated_at').eq('workspace_id', workspaceId).maybeSingle();
            if (latestError || !latest) return json({ error: 'Os dados mudaram novamente durante a gravação. Atualize a tela e tente salvar outra vez.', conflict: true, updated_at: saved?.updated_at || current.updated_at }, 409);
            const latestStored = JSON.parse(latest.json) as Record<string, any>;
            const latestCompany = latestStored['financeProfiles']?.['PJ'];
            if (!latestCompany || typeof latestCompany !== 'object' || Array.isArray(latestCompany))
              return json({ error: 'A versão mais recente não possui dados PJ isolados; a gravação foi bloqueada.', conflict: true, updated_at: latest.updated_at }, 409);
            const latestState = { v: latestStored['v'], financeProfiles: { PJ: latestCompany }, patrimonioApp: {} };
            const retryMerge = mergeFinancialStates(baseState, isolatedIncoming, latestState, conflictResolution);
            if (retryMerge.conflicts.length && conflictResolution !== 'local')
              return json({ error: 'Outra pessoa alterou o mesmo dado ao mesmo tempo. As alterações foram preservadas; confira quem alterou e escolha como resolver.', conflict: true, reapply_available: true, conflicts: retryMerge.conflicts.slice(0, 20), updated_at: latest.updated_at, latest_change: await latestConflictChange(workspaceId, body.expected_updated_at, latest.updated_at) }, 409);
            const retryMerged = mergeFinancialState(latestState, retryMerge.state, features);
            const retryCompany = (retryMerged['financeProfiles'] as Record<string, any> | undefined)?.['PJ'] || latestCompany;
            const retryState = { v: retryMerged['v'], financeProfiles: { PJ: retryCompany }, patrimonioApp: {} };
            const retryValidation = validateFinancialState(latestState, retryState);
            if (retryValidation) return json({ error: retryValidation, conflict: true, updated_at: latest.updated_at }, 409);
            const retryMissing = requiredStateFeatures(latestState, retryState).filter(feature => !features.has(feature));
            if (retryMissing.length) return json({ error: 'Sua função neste espaço não permite uma ou mais alterações.', denied_features: retryMissing }, 403);
            const { data: retriedRows, error: retryError } = await (supabaseAdmin.rpc as any)('save_business_workspace_state_with_audit', {
              p_workspace_id: workspaceId, p_expected_updated_at: latest.updated_at, p_json: JSON.stringify(retryState),
              p_actor_user_id: auth.userId, p_actor_email: String(auth.user.email || ''),
              p_change_summary: summarizeFinancialChanges(latestCompany, retryCompany),
            });
            if (retryError) return json({ error: 'Não foi possível sincronizar e registrar as alterações da empresa.', conflict: true }, 409);
            const retried = Array.isArray(retriedRows) ? retriedRows[0] : retriedRows;
            if (!retried?.saved) return json({ error: 'A empresa recebeu outra alteração simultânea. Seus dados foram preservados; atualize e tente novamente.', conflict: true, updated_at: retried?.updated_at || latest.updated_at }, 409);
            return json({ ok: true, merged: true, updated_at: retried.updated_at, resolved_conflicts: conflictResolution === 'local' ? retryMerge.conflicts.slice(0, 20) : [] });
          }
          return json({ ok: true, merged: body.expected_updated_at !== current.updated_at, updated_at: saved.updated_at, resolved_conflicts: conflictResolution === 'local' ? threeWay.conflicts.slice(0, 20) : [] });
        }
        const role = await auth.client.rpc('has_role', { _user_id: auth.userId, _role: 'admin' });
        if (role.error) return json({ error: 'Não foi possível conferir suas permissões.' }, 503);
        const isAdmin = auth.userId === ADMIN_ID || role.data === true;
        const features = new Set(isAdmin ? ['admin.all', 'profile.pj'] : (await accessPolicyForUser(auth.userId)).features);
        const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
        const id = personalStateIdForUser(auth.userId);
        const { data: current, error: readError } = await supabaseAdmin.from('app_state').select('json, updated_at').eq('id', id).maybeSingle();
        if (readError) return json({ error: 'Não foi possível ler a versão atual dos dados.' }, 503);
        if (!current) return json({ error: 'A conta ainda não possui um estado financeiro inicial.' }, 409);
        const oldState = JSON.parse(current.json) as Record<string, any>;
        let baseState = oldState;
        if (typeof body.expected_updated_at !== 'string')
          return json({ error: 'A versão local dos dados não foi informada. Recarregue e tente novamente.', conflict: true, updated_at: current.updated_at }, 409);
        if (body.expected_updated_at !== current.updated_at) {
          const { data: snapshot, error: historyError } = await supabaseAdmin.from('app_state_history')
            .select('json').eq('account_id', id).eq('saved_at', body.expected_updated_at).order('id', { ascending: false }).limit(1).maybeSingle();
          if (historyError) return json({ error: 'Não foi possível recuperar a versão usada para combinar as alterações.', conflict: true, updated_at: current.updated_at }, 409);
          if (!snapshot) return json({ error: 'A versão local é antiga demais para combinar com segurança. Seus dados foram preservados; atualize a tela e reaplique a alteração.', conflict: true, reapply_available: false, updated_at: current.updated_at }, 409);
          baseState = JSON.parse(snapshot.json) as Record<string, any>;
        }
        const threeWay = mergeFinancialStates(baseState, incoming, oldState, conflictResolution);
        if (threeWay.conflicts.length && conflictResolution !== 'local')
          return json({ error: 'Outra aba ou aparelho alterou o mesmo dado. Suas alterações foram preservadas; confira quem alterou e escolha como resolver.', conflict: true, reapply_available: true, conflicts: threeWay.conflicts.slice(0, 20), updated_at: current.updated_at, latest_change: await latestConflictChange(null, body.expected_updated_at, current.updated_at) }, 409);
        const nextState = isAdmin ? threeWay.state : mergeFinancialState(oldState, threeWay.state, features);
        const validationError = validateFinancialState(oldState, nextState);
        if (validationError) return json({ error: validationError }, 400);
        if (!isAdmin) {
          const missing = requiredStateFeatures(oldState, nextState).filter(feature => !features.has(feature));
          if (missing.length) return json({ error: 'Seu nível de acesso não permite realizar uma ou mais alterações.', denied_features: missing }, 403);
        }
        const updatedAt = new Date().toISOString();
        const { data: saved, error: writeError } = await supabaseAdmin.from('app_state').update({ json: JSON.stringify(nextState), updated_at: updatedAt }).eq('id', id).eq('updated_at', current.updated_at).select('updated_at').maybeSingle();
        if (writeError) return json({ error: 'Não foi possível sincronizar as alterações.' }, 503);
        if (!saved) {
          const { data: latest } = await supabaseAdmin.from('app_state').select('json, updated_at').eq('id', id).maybeSingle();
          if (!latest) return json({ error: 'Outra aba salvou dados ao mesmo tempo. Sua cópia local foi preservada.', conflict: true }, 409);
          const latestState = JSON.parse(latest.json) as Record<string, any>;
          const retryMerge = mergeFinancialStates(baseState, incoming, latestState, conflictResolution);
          if (retryMerge.conflicts.length && conflictResolution !== 'local')
            return json({ error: 'Outra aba ou aparelho alterou o mesmo dado ao mesmo tempo. Suas alterações foram preservadas; confira quem alterou e escolha como resolver.', conflict: true, reapply_available: true, conflicts: retryMerge.conflicts.slice(0, 20), updated_at: latest.updated_at, latest_change: await latestConflictChange(null, body.expected_updated_at, latest.updated_at) }, 409);
          const retryState = isAdmin ? retryMerge.state : mergeFinancialState(latestState, retryMerge.state, features);
          const retryValidation = validateFinancialState(latestState, retryState);
          if (retryValidation) return json({ error: retryValidation, conflict: true, updated_at: latest.updated_at }, 409);
          if (!isAdmin) {
            const retryMissing = requiredStateFeatures(latestState, retryState).filter(feature => !features.has(feature));
            if (retryMissing.length) return json({ error: 'Seu nível de acesso não permite realizar uma ou mais alterações.', denied_features: retryMissing }, 403);
          }
          const { data: retried, error: retryError } = await supabaseAdmin.from('app_state')
            .update({ json: JSON.stringify(retryState), updated_at: new Date().toISOString() })
            .eq('id', id).eq('updated_at', latest.updated_at).select('updated_at').maybeSingle();
          if (retryError) return json({ error: 'Não foi possível sincronizar as alterações.' }, 503);
          if (!retried) return json({ error: 'Outra alteração chegou durante a nova tentativa. Seus dados foram preservados; atualize e tente novamente.', conflict: true, updated_at: latest.updated_at }, 409);
          return json({ ok: true, merged: true, updated_at: retried.updated_at, resolved_conflicts: conflictResolution === 'local' ? retryMerge.conflicts.slice(0, 20) : [] });
        }
        return json({ ok: true, merged: body.expected_updated_at !== current.updated_at, updated_at: saved.updated_at, resolved_conflicts: conflictResolution === 'local' ? threeWay.conflicts.slice(0, 20) : [] });
      } catch {
        return json({ error: 'Não foi possível validar suas permissões para salvar.' }, 503);
      }
    },
  } },
});
