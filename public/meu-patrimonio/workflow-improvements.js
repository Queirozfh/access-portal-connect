/* Context and recovery controls for the financial workspace. */
(() => {
  const context = document.createElement('div');
  context.className = 'financial-context';
  context.setAttribute('aria-live', 'polite');
  document.querySelector('.topbar')?.append(context);

  const breadcrumb = document.createElement('nav');
  breadcrumb.className = 'financial-breadcrumb';
  breadcrumb.setAttribute('aria-label', 'Caminho da página');
  document.querySelector('.main')?.insertBefore(breadcrumb, document.querySelector('#accessNotice'));

  const details = document.createElement('details');
  details.className = 'financial-sync-details';
  details.innerHTML = '<summary>Estado da sincronização</summary><div class="financial-sync-body" role="status"></div>';
  document.querySelector('.sidebar .side-bottom')?.append(details);

  function refreshWorkflowContext() {
    const user = typeof authUser !== 'undefined' ? authUser : null;
    if (!user) {
      context.textContent = '';
      breadcrumb.textContent = '';
      return;
    }
    context.textContent = `${user.email || user.name || 'Conta'} · ${typeof activeFinanceProfile !== 'undefined' && activeFinanceProfile === 'PJ' ? 'Empresa' : 'Pessoal'}`;
    const current = document.querySelector(`#nav [data-page="${page}"]`);
    const group = current?.closest('.nav-group');
    const groupLabel = group?.querySelector('.nav-group-toggle span')?.textContent?.trim() || 'Meu Patrimônio';
    const pageLabel = current?.querySelector('.nav-label')?.textContent?.trim() || document.querySelector('#pageTitle')?.textContent || '';
    breadcrumb.replaceChildren();
    const parent = document.createElement('button');
    parent.type = 'button';
    parent.textContent = groupLabel;
    parent.addEventListener('click', () => group?.querySelector('.nav-group-toggle')?.click());
    breadcrumb.append(parent, document.createTextNode(' › '), document.createTextNode(pageLabel));
    const pending = typeof accountRow !== 'undefined' && accountRow ? localStorage.getItem('cdm-pending-state-' + accountRow) : null;
    const status = document.querySelector('#saveStatus')?.textContent?.trim() || 'Conectando…';
    details.querySelector('.financial-sync-body').textContent = `${status}. ${pending ? 'Há uma alteração local pendente nesta conta.' : 'Não há alteração local pendente nesta conta.'} ${navigator.onLine ? 'Dispositivo online.' : 'Dispositivo offline.'}`;
  }

  if (typeof render === 'function') {
    const originalRender = render;
    render = function (...args) {
      const result = originalRender.apply(this, args);
      refreshWorkflowContext();
      return result;
    };
  }
  window.addEventListener('online', refreshWorkflowContext);
  window.addEventListener('offline', refreshWorkflowContext);
  details.addEventListener('toggle', refreshWorkflowContext);

  function financialWarnings() {
    if (typeof db === 'undefined' || !db) return [];
    const warnings = [];
    for (const item of db.items || []) {
      if (item.kind === 'expense' && !String(item.category || '').trim()) warnings.push(`${item.name || 'Despesa'}: categoria não informada.`);
      if (!Number.isFinite(Number(item.amount)) || Number(item.amount) < 0) warnings.push(`${item.name || 'Lançamento'}: valor inválido.`);
      if (item.installments && Number(item.installments) < 1) warnings.push(`${item.name || 'Compra'}: número de parcelas inválido.`);
    }
    for (const asset of db.assets || []) if (!String(asset.bank || '').trim()) warnings.push('Movimentação patrimonial sem instituição.');
    const month = typeof selected === 'function' ? selected() : '';
    if (month && db.settings?.closedMonths?.includes(month) && typeof typeItems === 'function' && typeof remaining === 'function') {
      const pending = [...typeItems('expense', month), ...typeItems('income', month)].filter(item => remaining(item, month) > 0.005);
      if (pending.length) warnings.push(`${month}: mês fechado com ${pending.length} lançamento(s) pendente(s).`);
    }
    return warnings;
  }

  function renderFinancialDiagnostics() {
    if (typeof page === 'undefined' || page !== 'ajustes') return;
    const root = document.querySelector('#content');
    if (!root) return;
    const warnings = financialWarnings();
    const section = document.createElement('section');
    section.className = 'card financial-diagnostics';
    const title = document.createElement('h2');
    title.textContent = `Conferência dos dados · ${warnings.length} aviso(s)`;
    section.append(title);
    if (warnings.length) {
      const list = document.createElement('ul');
      for (const warning of warnings.slice(0, 50)) {
        const row = document.createElement('li');
        row.textContent = warning;
        list.append(row);
      }
      section.append(list);
    } else {
      const message = document.createElement('p');
      message.textContent = 'Nenhuma inconsistência básica encontrada neste perfil.';
      section.append(message);
    }
    root.append(section);
  }

  if (typeof render === 'function') {
    const contextRender = render;
    render = function (...args) {
      const result = contextRender.apply(this, args);
      renderFinancialDiagnostics();
      return result;
    };
  }
})();
