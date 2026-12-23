(() => {
  const dialog = document.querySelector('#navSearchDialog');
  const input = document.querySelector('#navSearchInput');
  const results = document.querySelector('#navSearchResults');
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
    calculadoras: 'simulador juros veículo financiamento planejamento calculadoras financeiras',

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

  const primary = [...document.querySelectorAll('#nav [data-nav-group]')];
  const tabs = document.querySelector('#contextNav');
  const available = item => !item.hidden && item.style.display !== 'none';

  function openSection(group) {
    const items = [...group.querySelectorAll('[data-page]')].filter(available);
    const target = items.find(item => item.getAttribute('aria-disabled') !== 'true') || items[0];
    if (target) setPage(target.dataset.page);
  }

  function installGroups() {
    for (const group of primary) {
      const button = group.querySelector('.nav-group-toggle');
      button.setAttribute('aria-expanded', String(!group.classList.contains('collapsed')));
      button.insertAdjacentHTML('afterbegin', financeIcon(group.dataset.navGroup));
      button.addEventListener('click', () => {
        const active = Boolean(group.querySelector('[data-page].active'));
        const expanded = active ? group.classList.toggle('collapsed') === false : true;
        if (!active) group.classList.remove('collapsed');
        button.setAttribute('aria-expanded', String(expanded));
        if (!active) openSection(group);
      });
    }
    document.querySelectorAll('#navGroupSystem [data-page] i').forEach(icon => {
      const name = icon.parentElement.dataset.page;
      icon.innerHTML = financeIcon(name === 'ajustes' ? 'settings' : name);
    });
    for (const selector of ['#navSearchTrigger span:first-child', '#navSearchCompact']) {
      document.querySelector(selector).innerHTML = financeIcon('search');
    }
    const dockIcons = { inicio: 'home', despesas: 'movements', faturas: 'cards', patrimonio: 'assets' };
    document.querySelectorAll('#mobileNavDock .mobile-nav-icon').forEach(icon => {
      icon.innerHTML = financeIcon(dockIcons[icon.parentElement.dataset.mobilePage] || 'more');
    });
    document.querySelector('.brand').addEventListener('click', event => {
      event.preventDefault();
      setPage('inicio');
    });
    tabs.addEventListener('click', event => {
      const target = event.target.closest('[data-context-page]');
      if (!target) return;
      const id = target.dataset.contextPage;
      setPage(id);
      if (id === page) tabs.querySelector('[aria-current]')?.focus({ preventScroll: true });
    });
  }

  function refreshSections() {
    tabs.hidden = true;
    tabs.replaceChildren();
    for (const group of primary) {
      const items = [...group.querySelectorAll('[data-page]')].filter(available);
      const active = items.some(item => item.dataset.page === page);
      const button = group.querySelector('.nav-group-toggle');
      group.hidden = !items.length;
      button.classList.toggle('is-current', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
      if (!active || items.length < 2) continue;
      tabs.hidden = false;
      for (const item of items) {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.dataset.contextPage = item.dataset.page;
        tab.textContent = item.querySelector('.nav-label').textContent;
        const badge = item.querySelector('.nav-pending-badge');
        if (badge) tab.append(badge.cloneNode(true));
        if (item.hasAttribute('aria-label')) tab.setAttribute('aria-label', item.getAttribute('aria-label'));
        if (item.dataset.page === page) tab.setAttribute('aria-current', 'page');
        if (item.getAttribute('aria-disabled') === 'true') {
          tab.setAttribute('aria-disabled', 'true');
          tab.title = item.title;
          tab.insertAdjacentHTML('beforeend', financeIcon('lock'));
        }
        tabs.append(tab);
      }
      const current = tabs.querySelector('[aria-current]');
      if (current) tabs.scrollLeft = current.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - current.offsetWidth) / 2;
    }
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

  function dataEntries() {
    if (typeof db === 'undefined' || !db || !document.querySelector('#authScreen')?.hidden) return [];
    const entries = [];
    for (const item of (db.items || []).slice(0, 500)) {
      if (!item?.name) continue;
      entries.push({ kind: 'record', id: item.id, page: item.kind === 'income' ? 'receber' : 'despesas', label: item.name, detail: item.kind === 'income' ? 'Entrada' : 'Despesa', icon: '▤', search: `${item.name} ${item.category || ''} ${item.person || ''}` });
    }
    for (const person of (db.people || [])) entries.push({ kind: 'data', page: 'cobrancas', label: person, detail: 'Pessoa', icon: '◉', search: `pessoa ${person}` });
    for (const card of (db.cards || [])) entries.push({ kind: 'data', page: 'faturas', label: card.name, detail: 'Cartão', icon: '▣', search: `cartão ${card.name}` });
    for (const category of (db.categories || [])) entries.push({ kind: 'data', page: 'despesas', label: category, detail: 'Categoria', icon: '◷', search: `categoria ${category}` });
    return entries;
  }

  function getEntries(query) {
    const entries = [...pageEntries(), ...actionEntries(), ...dataEntries()];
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

  function selectResult(index) {
    const item = currentResults[index];
    if (!item) return;
    dialog?.close();
    if (item.kind === 'page') {
      setPage(item.id);
      return;
    }
    if (item.kind === 'record' || item.kind === 'data') {
      setPage(item.page);
      if (item.kind === 'record' && item.id && typeof openItem === 'function') openItem(item.page === 'receber' ? 'income' : 'expense', item.id);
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
  if (typeof render === 'function') {
    const renderWithPendingBadges = render;
    render = function (...args) {
      const value = renderWithPendingBadges.apply(this, args);
      refreshPendingBadges();
      refreshSections();
      return value;
    };
  }
  refreshPendingBadges();

  function installMobileNavigation() {
    const dock = document.querySelector('#mobileNavDock');
    const panel = document.querySelector('#mobileNavPanel');
    const groupRoot = document.querySelector('#mobileNavGroups');
    const backdrop = document.querySelector('#mobileNavBackdrop');
    const more = document.querySelector('#mobileNavMore');
    const search = document.querySelector('#mobileNavSearch');
    const closeButton = document.querySelector('#mobileNavClose');
    const addButton = document.querySelector('#mobileNavAdd');
    const authScreen = document.querySelector('#authScreen');
    if (!dock || !panel || !groupRoot || !backdrop) return;

    const originalPages = () => [...document.querySelectorAll('#nav [data-page], .side-bottom [data-page]')];
    function sourcePage(id) { return originalPages().find(item => item.dataset.page === id); }
    function closePanel(returnFocus = false) {
      panel.hidden = true;
      backdrop.hidden = true;
      backdrop.setAttribute('aria-hidden', 'true');
      more?.setAttribute('aria-expanded', 'false');
      more?.classList.remove('is-active');
      if (returnFocus) more?.focus();
    }
    function buildGroups() {
      groupRoot.replaceChildren();
      const activeId = page;
      const sources = [...document.querySelectorAll('#nav .nav-group, .side-bottom .nav-group')];
      sources.forEach(source => {
        const copy = source.cloneNode(true);
        copy.removeAttribute('data-nav-group');
        copy.querySelector('.nav-group-toggle')?.removeAttribute('aria-current');
        copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        copy.querySelectorAll('.nav-group-toggle').forEach(toggle => toggle.removeAttribute('aria-controls'));
        copy.querySelectorAll('[data-page]').forEach(item => {
          const id = item.dataset.page;
          const original = sourcePage(id);
          if (!original || original.hidden || original.style.display === 'none' || original.closest('[hidden]')) {
            item.remove();
            return;
          }
          item.removeAttribute('data-page');
          item.dataset.mobileTarget = id;
          item.classList.toggle('active', id === activeId);
          item.addEventListener('click', event => {
            event.preventDefault();
            setPage(id);
            closePanel();
          });
        });
        if (!copy.querySelector('[data-mobile-target]')) return;
        const activeGroup = [...copy.querySelectorAll('[data-mobile-target]')].some(item => item.dataset.mobileTarget === activeId);
        copy.classList.toggle('collapsed', !activeGroup);
        const toggle = copy.querySelector('.nav-group-toggle');
        toggle?.setAttribute('aria-expanded', String(activeGroup));
        toggle?.addEventListener('click', () => {
          const willExpand = copy.classList.contains('collapsed');
          groupRoot.querySelectorAll('.nav-group').forEach(group => {
            group.classList.add('collapsed');
            group.querySelector('.nav-group-toggle')?.setAttribute('aria-expanded', 'false');
          });
          copy.classList.toggle('collapsed', !willExpand);
          toggle.setAttribute('aria-expanded', String(willExpand));
        });
        groupRoot.append(copy);
      });
    }
    function openPanel() {
      buildGroups();
      panel.hidden = false;
      backdrop.hidden = false;
      backdrop.setAttribute('aria-hidden', 'false');
      more?.setAttribute('aria-expanded', 'true');
      more?.classList.add('is-active');
      requestAnimationFrame(() => closeButton?.focus());
    }
    function syncDock() {
      const authenticated = Boolean(authScreen?.hidden);
      dock.hidden = !authenticated;
      if (!authenticated) closePanel();
      const activeId = page;
      let hasPrimary = false;
      dock.querySelectorAll('[data-mobile-page]').forEach(button => {
        const active = sourcePage(button.dataset.mobilePage)?.closest('.nav-group')?.contains(sourcePage(activeId)) || false;
        button.classList.toggle('is-active', active);
        if (active) hasPrimary = true;
      });
      more?.classList.toggle('is-active', Boolean(activeId && !hasPrimary));
      const fab = document.querySelector('.quick-expense-fab');
      if (addButton) addButton.hidden = Boolean(fab?.hidden);
    }

    dock.querySelectorAll('[data-mobile-page]').forEach(button => {
      button.addEventListener('click', () => {
        const group = sourcePage(button.dataset.mobilePage)?.closest('.nav-group');
        if (group) openSection(group);
        closePanel();
      });
    });
    more?.addEventListener('click', () => panel.hidden ? openPanel() : closePanel());
    backdrop.addEventListener('click', () => closePanel(true));
    closeButton?.addEventListener('click', () => closePanel(true));
    function launchQuickExpense() {
      const fab = document.querySelector('.quick-expense-fab');
      if (fab?.hidden || typeof quickExpense !== 'function') return;
      const month = typeof selected === 'function' ? selected() : '';
      if (!month || typeof monthIsClosed !== 'function' || !monthIsClosed(month)) {
        quickExpense();
        return;
      }
      if (typeof showModal !== 'function') {
        toast('Este mês está fechado. Reabra pelo cadeado antes de lançar um gasto.');
        return;
      }

      const monthName = typeof longMonthLabel === 'function' ? longMonthLabel(month) : month;
      const safeMonth = typeof esc === 'function' ? esc(monthName) : String(monthName);
      const saveButton = document.querySelector('#saveRecord');
      const originalButtonText = saveButton?.textContent || 'Salvar';
      showModal(
        'Este mês está fechado',
        `<div class="notice"><strong>${safeMonth} está fechado.</strong><br>Para registrar um gasto nesta competência, reabra o mês. A reabertura também libera a edição dos demais registros do período.</div>`,
        () => {
          if (monthIsClosed(month)) {
            db.settings ||= {};
            const months = typeof closedMonths === 'function'
              ? closedMonths()
              : Array.isArray(db.settings.closedMonths) ? db.settings.closedMonths : [];
            db.settings.closedMonths = months.filter(value => value !== month);
            save();
            toast(`${monthName} reaberto. Continue com o lançamento.`);
          }
          window.setTimeout(() => {
            if (typeof quickExpense === 'function') quickExpense();
          }, 0);
        }
      );
      if (saveButton) saveButton.textContent = 'Reabrir e continuar';
      document.querySelector('#modal')?.addEventListener('close', () => {
        if (saveButton) saveButton.textContent = originalButtonText;
      }, { once: true });
    }

    addButton?.addEventListener('click', launchQuickExpense);
    search?.addEventListener('click', () => {
      closePanel();
      (document.querySelector('#navSearchTrigger') || document.querySelector('#navSearchCompact'))?.click();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) closePanel(true);
    });
    if (authScreen) new MutationObserver(syncDock).observe(authScreen, { attributes: true, attributeFilter: ['hidden'] });
    const nav = document.querySelector('#nav');
    if (nav) new MutationObserver(syncDock).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    const fab = document.querySelector('.quick-expense-fab');
    if (fab) new MutationObserver(syncDock).observe(fab, { attributes: true, attributeFilter: ['hidden'] });
    syncDock();
  }

  installMobileNavigation();
})();
