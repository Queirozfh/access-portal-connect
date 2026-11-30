import { createFileRoute } from '@tanstack/react-router';
import { portalAuth } from '@/lib/portal-auth.server';
import { estimatePurchase, plannedPurchaseSchema } from '@/lib/financial-analysis';
import { analysisState } from '@/lib/patrimonio-state';
import { accessPolicyForUser } from '@/lib/access-control';

const json = (body: unknown, status = 200) => Response.json(body, { status });
export const Route = createFileRoute('/api/public/planned-purchase')({
  server: { handlers: { POST: async ({ request }) => {
    const auth = await portalAuth(request);
    if (!auth) return json({ error: 'Acesso suspenso ou sessão expirada. Entre novamente.' }, 403);
    const { data: isAdmin, error: roleError } = await auth.client.rpc('has_role', { _user_id: auth.userId, _role: 'admin' });
    if (roleError) return json({ error: 'Não foi possível conferir suas permissões.' }, 503);
    let accessFeatures = new Set<string>();
    if (!isAdmin) {
      try {
        accessFeatures = new Set((await accessPolicyForUser(auth.userId)).features);
        if (!accessFeatures.has('planning.analyze')) return json({ error: 'Seu nível de acesso não permite analisar compras.' }, 403);
      }
      catch { return json({ error: 'Não foi possível consultar seu nível de acesso.' }, 503); }
    }
    const parsed = plannedPurchaseSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: 'Informe descrição, pessoa, valor total, mês e de 1 a 120 parcelas.' }, 400);
    const id = auth.userId === 'ad46a5e7-af23-4cff-b190-ea6b6140013d' ? 'main' : auth.userId;
    const profileType = parsed.data.profileType || 'PF';
    if (profileType === 'PJ' && !isAdmin && !accessFeatures.has('profile.pj'))
      return json({ error: 'Seu nível de acesso não permite consultar o ambiente PJ.' }, 403);
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { data, error } = await supabaseAdmin.from('app_state').select('json').eq('id', id).maybeSingle();
    if (error || !data) return json({ error: 'Salve seus lançamentos online antes de analisar.' }, 400);
    let state;
    try {
      const raw = JSON.parse(data.json);
      const profile = raw.financeProfiles?.[profileType] || (profileType === 'PF' ? raw.patrimonioApp || raw : null);
      if (!profile) return json({ error: 'Este ambiente ainda não possui dados salvos.' }, 400);
      state = analysisState(profile);
    }
    catch { return json({ error: 'Não foi possível ler os lançamentos dessa conta.' }, 400); }
    if (![state.titular, ...state.people.map(p => p.name)].includes(parsed.data.person)) return json({ error: 'Pessoa não cadastrada nesta conta.' }, 400);
    const estimate = estimatePurchase(state, parsed.data);
    const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    const measurable = estimate.months.filter(month => month.income > 0 && month.percent != null);
    const averagePercent = measurable.length
      ? measurable.reduce((sum, month) => sum + Number(month.percent || 0), 0) / measurable.length
      : null;
    const deficitMonths = measurable.filter(month => month.remaining < 0).map(month => month.month);
    let summary = `Compra de ${currency.format(estimate.total)} em ${parsed.data.installments} parcela(s) aproximadas de ${currency.format(estimate.payment)}, a partir de ${parsed.data.start}. O cálculo pressupõe parcelamento sem juros ou taxas não informadas.`;
    if (averagePercent == null) {
      summary += ' Não há entradas cadastradas nos meses analisados; cadastre-as para estimar o comprometimento da renda.';
    } else {
      summary += ` A média da renda comprometida após a compra é ${averagePercent.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% nos meses com entradas registradas.`;
      summary += deficitMonths.length
        ? ` O saldo projetado fica negativo em ${deficitMonths.join(', ')}.`
        : ' Nos meses com entradas cadastradas, o saldo projetado permanece positivo.';
    }
    const body = [{ estimate }, { text: summary }].map(value => JSON.stringify(value)).join('\n') + '\n';
    return new Response(body, {
      headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform' },
    });
  } } },
});
