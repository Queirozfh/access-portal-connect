(() => {
  const dialog = document.querySelector('#navSearchDialog');
  const input = document.querySelector('#navSearchInput');
  const results = document.querySelector('#navSearchResults');
  const groupStorageKey = 'meu-patrimonio-nav-groups-v1';
  const aliases = {
    inicio: 'painel resumo saldo visão geral',
    orcamento: 'limites de orçamento planejamento por categoria teto gastos gastos planejados',
    plano: 'assinatura meu plano nível acesso cobrança renovar pagamento',
    empresas: 'equipe empresa compartilhada membros convite pj financeiro colaborador',
    receber: 'recebimentos receitas entrada dinheiro cobrar registrar recebimento',
    cobrancas: 'cobrança pessoa extrato transferência reembolso whatsapp',
    despesas: 'gasto compra pagamentos pagar registrar pagamento pendentes fatura',
    assinaturas: 'recorrência serviços mensal anual renovação',
    faturas: 'cartão crédito pagamentos parciais pagar fatura reembolsos',
    compras: 'parcelas prestações compras futuras',
    timeline: 'linha do tempo parcelas calendário',
    patrimonio: 'ativos reserva metas saldo investimentos carteira',
    calculadoras: 'simulador juros veículo financiamento planejamento',
    relatorios: 'análises dre exportar pdf csv',
    tutorial: 'ajuda guia instruções como usar',
    ajustes: 'configurações conta pessoas categorias',
    admin: 'administrar usuários níveis permissões acessos',
  };
  const actionAliases = {
    'quick-expense': 'novo gasto despesa compra lançar rapidamente',
    'add-expense': 'nova despesa gasto cadastrar compra',
    'add-income': 'nova receita entrada cadastrar recebimento',
    'privacy-toggle': 'ocultar valores privacidade olho',
    'month-lock': 'fechar mês reabrir mês cadeado',
    'export-data': 'baixar backup cópia json',
    'export-csv': 'baixar planilha csv excel',
  };
  let currentResults = [];
  let activeIndex = 0;

  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }

  function readGroupState() {
    try { return JSON.parse(localStorage.getItem(groupStorageKey) || '{}') || {}; }
    catch { return {}; }
  }

  function writeGroupState() {
    const state = {};
    document.querySelectorAll('[data-nav-group]').forEach((group) => {
      state[group.dataset.navGroup] = !group.classList.contains('collapsed');
    });
    try { localStorage.setItem(groupStorageKey, JSON.stringify(state)); } catch { /* Navigation still works without saved preferences. */ }
  }

  function setGroupExpanded(group, expanded, persist = true) {
    const toggle = group?.querySelector('.nav-group-toggle');
    if (!group || !toggle) return;
    group.classList.toggle('collapsed', !expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    if (persist) writeGroupState();
  }

  function installGroups() {
    const saved = readGroupState();
    document.querySelectorAll('[data-nav-group]').forEach((group) => {
      const toggle = group.querySelector('.nav-group-toggle');
      if (!toggle) return;
      setGroupExpanded(group, saved[group.dataset.navGroup] !== false, false);
      toggle.addEventListener('click', () => setGroupExpanded(group, group.classList.contains('collapsed')));
    });
    document.querySelector('#nav')?.addEventListener('click', (event) => {
      const navItem = event.target.closest('[data-page]');
      const group = navItem?.closest('[data-nav-group]');
      if (group) setGroupExpanded(group, true);
    }, true);
  }

  function countPending(kind, month) {
    if (typeof typeItems !== 'function' || typeof remaining !== 'function') return 0;
    return typeItems(kind, month).filter((item) => remaining(item, month) > 0.005).length;
  }

  function pendingCounts() {
    if (typeof db === 'undefined' || typeof selected !== 'function') return {};
    const month = selected();
    let billing = 0;
    if (typeof monthStats === 'function') {
      const groups = monthStats(month).groups || {};
      billing = Object.entries(groups).filter(([person, group]) => person !== ownerName() && Number(group.open) > 0.005).length;
    }
    return {
      receber: countPending('income', month),
      cobrancas: billing,
      despesas: countPending('expense', month),
      faturas: (db.bills || []).filter((bill) => bill.month === month && !bill.paid).length,
    };
  }

  function refreshPendingBadges() {
    const counts = pendingCounts();
    Object.entries(counts).forEach(([page, count]) => {
      const item = document.querySelector(`#nav [data-page="${page}"]`);
      if (!item) return;
      const label = item.dataset.navLabel || item.querySelector('.nav-label')?.textContent?.trim() || item.textContent.trim();
      item.dataset.navLabel = label;
      item.setAttribute('aria-label', count ? `${label}: ${count} pendência(s)` : label);
      item.classList.toggle('has-pending', count > 0);
      let badge = item.querySelector('.nav-pending-badge');
      if (count <= 0) { badge?.remove(); return; }
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'nav-pending-badge';
        badge.setAttribute('aria-hidden', 'true');
        item.append(badge);
      }
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.title = `${count} pendência(s) neste período`;
    });
  }

  function pageEntries() {
    return [...document.querySelectorAll('#nav [data-page], .side-bottom [data-page]')].filter((item) => !item.hidden && getComputedStyle(item).display !== 'none').map((item) => {
      const id = item.dataset.page;
      const label = item.dataset.navLabel || item.querySelector('.nav-label')?.textContent?.trim() || item.textContent.trim();
      item.dataset.navLabel = label;
      const group = item.closest('[data-nav-group]')?.querySelector('.nav-group-toggle span')?.textContent?.trim() || 'Menu';
      return { kind: 'page', id, label, detail: group, icon: item.querySelector('i')?.textContent?.trim() || '›', search: `${label} ${group} ${aliases[id] || ''}`, element: item };
    });
  }

  function actionEntries() {
    const seen = new Set();
    const searchable = new Set(['quick-expense', 'add-expense', 'add-income', 'privacy-toggle', 'month-lock', 'export-data', 'export-csv', 'print']);
    return [...document.querySelectorAll('[data-action]:not([hidden])')].filter((button) => !button.disabled && searchable.has(button.dataset.action)).flatMap((button) => {
      const action = button.dataset.action;
      if (!action) return [];
      const label = button.getAttribute('aria-label') || button.title || button.textContent.trim().replace(/\s+/g, ' ');
      const identity = `${action}:${label}`;
      if (!label || seen.has(identity)) return [];
      seen.add(identity);
      const current = document.querySelector('#pageTitle')?.textContent?.trim() || 'Ação';
      return [{ kind: 'action', action, label, detail: current, icon: '↗', search: `${label} ${current} ${actionAliases[action] || action}`, element: button }];
    });
  }

  function getEntries(query) {
    const entries = [...pageEntries(), ...actionEntries()];
    const needle = normalize(query);
    const matched = needle ? entries.filter((entry) => normalize(entry.search).includes(needle)) : entries;
    return matched.slice(0, 32);
  }

  function drawResults(query = '') {
    if (!results) return;
    currentResults = getEntries(query);
    activeIndex = 0;
    if (!currentResults.length) {
      results.innerHTML = '<div class="nav-search-empty">Nenhuma aba ou ação encontrada. Tente outra palavra.</div>';
      return;
    }
    results.innerHTML = currentResults.map((item, index) => `<button type="button" class="nav-search-result" role="option" aria-selected="${index === activeIndex}" data-result-index="${index}"><span class="nav-search-result-icon" aria-hidden="true">${esc(item.icon)}</span><span class="nav-search-result-copy"><strong>${esc(item.label)}</strong><small>${esc(item.detail)}</small></span><span class="nav-search-result-type">${item.kind === 'page' ? 'Aba' : 'Ação'}</span></button>`).join('');
  }

  function revealPageGroup(page) {
    const item = [...document.querySelectorAll('[data-page]')].find((node) => node.dataset.page === page);
    const group = item?.closest('[data-nav-group]');
    if (group) setGroupExpanded(group, true);
  }

  function selectResult(index) {
    const item = currentResults[index];
    if (!item) return;
    dialog?.close();
    if (item.kind === 'page') {
      revealPageGroup(item.id);
      setPage(item.id);
      return;
    }
    const liveButton = [...document.querySelectorAll('[data-action]')].find((button) => button.dataset.action === item.action && (button.getAttribute('aria-label') || button.title || button.textContent.trim().replace(/\s+/g, ' ')) === item.label && !button.hidden);
    liveButton?.click();
  }

  function openSearch() {
    const authScreen = document.querySelector('#authScreen');
    if (!dialog || !authScreen?.hidden || dialog.open) return;
    dialog.showModal();
    input.value = '';
    drawResults('');
    requestAnimationFrame(() => input.focus());
  }

  document.querySelector('#navSearchTrigger')?.addEventListener('click', openSearch);
  document.querySelector('#navSearchCompact')?.addEventListener('click', openSearch);
  document.querySelector('.nav-search-close')?.addEventListener('click', () => dialog?.close());
  input?.addEventListener('input', () => drawResults(input.value));
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!currentResults.length) return;
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      activeIndex = (activeIndex + direction + currentResults.length) % currentResults.length;
      results.querySelectorAll('.nav-search-result').forEach((button, index) => button.setAttribute('aria-selected', String(index === activeIndex)));
      results.querySelector(`[data-result-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && currentResults.length) {
      event.preventDefault();
      selectResult(activeIndex);
    }
  });
  results?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-result-index]');
    if (button) selectResult(Number(button.dataset.resultIndex));
  });
  dialog?.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    }
  });

  installGroups();
  if (typeof setPage === 'function') {
    const originalSetPage = setPage;
    setPage = function (target, ...args) {
      revealPageGroup(target === 'planejar' ? 'calculadoras' : target);
      return originalSetPage.call(this, target, ...args);
    };
  }
  if (typeof render === 'function') {
    const renderWithPendingBadges = render;
    render = function (...args) {
      const value = renderWithPendingBadges.apply(this, args);
      refreshPendingBadges();
      return value;
    };
  }
  refreshPendingBadges();
})();

