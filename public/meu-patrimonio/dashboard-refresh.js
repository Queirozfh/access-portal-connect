// Build the view from the active profile. Never add card statements to the purchases they summarize.
const homeView = new Map();
const dashboardSections = {
  categories: "Gastos por categoria",
  budget: "Orçamento e limites",
  history: "Evolução das despesas",
  invoices: "Faturas dos cartões",
  wealth: "Patrimônio e metas",
  installments: "Parcelas próximas do fim",
  shares: "Reembolsos em aberto",
  safeSpend: "Gasto seguro diário",
  bestCard: "Melhor dia de compra",
  comparison: "Comparativo de despesas",
};
function dashboardKey() {
  return `cdm-dashboard-${authUser?.id}-${activeFinanceProfile}-${activeBusinessWorkspaceId || "personal"}`;
}
function dashboardLocalOnly() {
  return Boolean(activeBusinessWorkspaceId || authUser?.readOnly);
}
function dashboardPreferences() {
  let prefs = db.settings.homeDashboard;
  if (dashboardLocalOnly()) {
    try { prefs = JSON.parse(localStorage.getItem(dashboardKey())) || prefs; } catch { /* defaults below */ }
  }
  const widgets = { ...db.settings.homeWidgets, ...prefs?.widgets };
  const valid = Object.keys(dashboardSections).filter(key => !isBusinessProfile() || key !== "shares");
  const order = Array.isArray(prefs?.order) ? prefs.order.filter(key => valid.includes(key)) : [];
  return {
    widgets, order: [...new Set([...order, ...valid])],
    compact: Boolean(prefs?.compact), line: Boolean(prefs?.line),
    paidOnly: Boolean(prefs?.paidOnly), everyone: isBusinessProfile() || Boolean(prefs?.everyone),
  };
}
function dashboardMonth(month, { everyone, paidOnly }) {
  const business = isBusinessProfile();
  const stats = monthStats(month);
  const incomeItems = typeItems("income", month);
  const amounts = item => {
    if (!paidOnly) return Number(item.amount || 0);
    if (business && item.payments?.length) {
      return businessReportPaymentEvents(item)
        .filter(event => event.date.slice(0,7) === month)
        .reduce((n, event) => n + event.amount, 0);
    }
    return paid(item, month);
  };
  const sum = rows => rows.reduce((total, item) => total + Math.round(amounts(item) * 100), 0) / 100;
  // PJ reports attribute cash movements to the payment date, even for a different competence.
  const cashItems = business && paidOnly ? db.items.filter(item => item.payments?.length || inMonth(item, month)) : null;
  const income = sum(cashItems ? cashItems.filter(item => item.kind === "income") : incomeItems);
  const isMine = item => (item.person || ownerName()) === ownerName();
  const items = stats.items.filter(item => business ? !item.future : everyone || isMine(item));
  const spending = cashItems ? cashItems.filter(item => item.kind === "expense" && !item.future) : items;
  const categories = new Map();
  for (const item of spending) {
    const category = expenseCategoryName(item);
    const value = Math.round(amounts(item) * 100) / 100;
    if (value) categories.set(category, (categories.get(category) || 0) + value);
  }

  // Preserve the existing floor for manual household bills. Only the uncovered
  // difference enters the total, separately from categorized transactions.
  const bills = stats.bills.reduce((n, bill) => n + (!paidOnly || bill.paid ? Number(bill.amount) || 0 : 0), 0);
  const inside = stats.items.filter(item => !isMine(item) && db.peopleInBill.includes(item.person));
  const itemTotal = sum(spending);
  const extra = business ? 0 : Math.max(0, Math.round((bills - sum(inside) - sum(items.filter(isMine))) * 100) / 100);
  const spent = Math.round((itemTotal + extra) * 100) / 100;
  const budget = Object.entries(db.settings.monthlyBudgets?.[month] || {})
    .filter(([, value]) => Number(value) > 0)
    .map(([name, value]) => ({ name, limit: Number(value), used: categories.get(name) || 0 }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit);
  return {
    month, stats, income, spent, extra, balance: Math.round((income - spent) * 100) / 100,
    items, categories, budget, populated: Boolean(incomeItems.length || items.length || extra || income || spent),
    unissued: incomeItems.filter(item => item.invoiceStatus === "no").length,
  };
}
function dashboardPeriod(month, offset) {
  const [year, number] = month.split("-").map(Number);
  return isoMonth(new Date(year, number - 1 + offset, 1));
}
function dashboardDelta(value, before, invert = false) {
  if (before == null) return '<small>Sem mês anterior</small>';
  const delta = Math.round((value - before) * 100) / 100;
  if (!delta) return '<small>Sem variação</small>';
  const percent = before ? `${(Math.abs(delta / before) * 100).toLocaleString("pt-BR", {maximumFractionDigits: 1})}%` : money(Math.abs(delta));
  return `<small class="${(delta > 0) !== invert ? "dash-good" : "dash-bad"}">${delta > 0 ? "+" : "−"}${percent}</small>`;
}
function dashboardBar(percent, color = "var(--dash-gold)") {
  return `<span class="dash-track" aria-hidden="true"><i style="width:${Math.max(0, Math.min(percent, 100))}%;background:${color}"></i></span>`;
}
function dashboardChart(rows, field, title, line) {
  const values = rows.map(row => row[field]);
  const max = Math.max(0, ...values), min = Math.min(0, ...values);
  const y = value => max === min ? 84 : 84 - (value - min) * 76 / (max - min);
  const points = values.map((value, i) => `${(i + .5) * 100 / values.length},${y(value)}`).join(" ");
  const overlay = `<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
    <path d="M0 ${y(0)}H100" stroke="currentColor" opacity=".28" vector-effect="non-scaling-stroke"/>
    ${line ? `<polyline points="${points}" fill="none" stroke="var(--dash-gold)" stroke-width="2" vector-effect="non-scaling-stroke"/>` : ""}
  </svg>`;
  return `<div class="dash-chart" role="group" aria-label="${title}">${overlay}${rows.map(row => {
    const value = row[field];
    const label = `${longMonthLabel(row.month)} · ${money(value)}`;
    const style = line ? `top:${y(value)}%` : `top:${Math.min(y(0),y(value))}%;height:${Math.abs(y(value)-y(0))}%`;
    return `<button type="button" data-dash-month="${row.month}" aria-label="${label}" ${row.month === selected() ? 'aria-current="date"' : ""}>
      <span class="dash-point ${line ? "dot" : "bar"} ${value < 0 ? "below" : ""}" style="${style}"></span>
      <span class="dash-tooltip">${money(value)}</span><small>${monthLabel(row.month)}</small></button>`;
  }).join("")}</div>`;
}
function dashboardChoices(key, labels, enabled) {
  return `<div class="dash-choice" role="group" aria-label="${key === "everyone" ? "Abrangência das despesas" : "Base do cálculo"}">${labels.map((label, i) =>
    `<button type="button" data-dash-choice="${key}" data-value="${i}" aria-pressed="${Boolean(i) === enabled}">${label}</button>`).join("")}</div>`;
}
function dashboardHero(view, current, previous, forecast) {
  const { income, spent, balance, extra, stats } = current;
  const business = isBusinessProfile();
  const { paidOnly, everyone, widgets } = view;
  const ratio = income > 0 ? spent / income * 100 : null;
  const level = ratio >= Number(db.settings.redAlert || 90) ? "bad" : ratio >= Number(db.settings.yellowAlert || 70) ? "watch" : "good";
  const caption = ratio == null ? (paidOnly ? "Nenhuma entrada recebida" : "Nenhuma entrada prevista") :
    `${ratio.toLocaleString("pt-BR", {maximumFractionDigits: 1})}% da renda ${paidOnly ? "utilizada" : "comprometida"}`;
  const status = { good: "Dentro do limite", watch: "Acompanhe seus gastos", bad: "Renda muito comprometida" };
  const scope = business ? "da empresa" : everyone ? "incluindo terceiros" : "da sua parte";
  const kpi = (id, label, value, note, route, icon, color) => widgets[id] === false ? "" :
    `<button type="button" class="card dash-kpi" ${route === "despesas" ? 'data-dash-expenses="all"' : `data-page="${route}"`}>
      <span>${financeIcon(icon)}${label}</span><strong class="${color}">${value}</strong><small>${note}</small></button>`;
  return `<section class="card dash-balance">
    <div>
      <h2>${business ? "Saldo operacional" : "Saldo"} ${paidOnly ? "realizado" : "previsto"}</h2>
      <strong class="dash-amount ${balance < 0 ? "dash-bad" : ""}">${money(balance)}</strong>
      <div class="dash-change">${dashboardDelta(balance, previous?.balance)} ${previous ? `em relação a ${monthLabel(previous.month)}` : ""}</div>
      <p>${paidOnly ? "Recebimentos menos pagamentos" : "Receitas menos despesas"} ${scope}.</p>
      ${paidOnly ? `<p>${business ? "Pela data de pagamento, quando informada." : "Considera pagamentos parciais dos lançamentos deste mês."}</p>` : ""}
      ${extra ? `<p>Inclui ${money(extra)} de faturas sem lançamento correspondente.</p>` : ""}
      <div class="dash-ratio dash-${level}">${ratio != null ? dashboardBar(ratio, "currentColor") : ""}${caption}${ratio != null ? ` · ${status[level]}` : ""}</div>
    </div>
    ${widgets.forecast === false ? "" : `<div class="dash-forecast"><h3>${paidOnly ? "Saldo realizado por mês" : "Projeção de saldo"}</h3>
      ${dashboardChart(forecast, "balance", "Selecionar mês pelo saldo", view.line)}</div>`}
  </section>
  <div class="dash-kpis">${kpi("income", `${business ? "Faturamento" : "Entradas"} ${business ? (paidOnly ? "recebido" : "previsto") : (paidOnly ? "recebidas" : "previstas")}`, money(income), paidOnly ? "Recebido nos lançamentos do mês" : "Receitas do mês", "receber", "down", "dash-good")}
    ${kpi("expenses", business ? "Despesas operacionais" : paidOnly ? "Despesas pagas" : "Compromissos", money(spent), business ? "Saídas da empresa" : everyone ? "Sua parte e a de terceiros" : "Somente sua parte", "despesas", "up", "dash-bad")}
    ${business ? kpi("receivables","Notas fiscais pendentes",current.unissued,"Lançamentos a receber sem NF","receber","clock","") :
      kpi("receivables","A receber",money(stats.open),"Reembolsos pendentes de terceiros","cobrancas","clock","")}
  </div>`;
}
function dashboardInstallments(current, everyone) {
  const lastBySeries = new Map();
  const eligible = item => item.kind === "expense" && Number(item.installments) > 1 && !item.recurring;
  for (const item of db.items.filter(eligible)) {
    const key = item.seriesId || item.sourceId || JSON.stringify([item.name, item.person, item.cardId, item.installments]);
    const end = String(item.due || item.month).slice(0, 7);
    if (!lastBySeries.has(key) || end > lastBySeries.get(key).end) lastBySeries.set(key, { item, end });
  }
  return [...lastBySeries.values()].filter(({ item, end }) =>
    end >= current.month && end <= dashboardPeriod(current.month, 3) && !db.settings.hiddenMonths?.includes(end) &&
    (isBusinessProfile() ? !item.future : everyone || (item.person || ownerName()) === ownerName())
  ).sort((a, b) => a.end.localeCompare(b.end));
}
function dashboardInvoices(month) {
  if (!hasFeature("invoices.view")) return [];
  return (db.cards || []).map(card => ({ card, ...cardInvoicePaymentSummary(card, month) }));
}
function dashboardAttention(current, invoices, installments) {
  const rows = [];
  const add = (title, note, label, page, data = "") => {
    if (page && ACCESS_UI_PAGE[page] && !hasFeature(ACCESS_UI_PAGE[page])) return;
    rows.push(`<div class="dash-task"><span><strong>${esc(title)}</strong><small>${esc(note)}</small></span>
      <button type="button" class="mini-btn" ${data || `data-page="${page}"`}>${label}</button></div>`);
  };
  const today = new Date();
  const todayIso = localDateInputValue();
  const month = current.month;
  const daysUntil = (month, day) => {
    if (!Number.isInteger(Number(day)) || day < 1 || day > 31) return null;
    const [y, m] = month.split("-").map(Number);
    const due = new Date(y, m - 1, Math.min(Number(day), new Date(y, m, 0).getDate()));
    return Math.round((due - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
  };
  const when = n => n === 0 ? "hoje" : n === 1 ? "amanhã" : `em ${n} dias`;
  const overdue = current.items.filter(item => {
    if (remaining(item, month) < .005) return false;
    const exact = [item.dueDate, item.dueOn, item.paymentDueDate, item.due].find(date => /^\d{4}-\d{2}-\d{2}$/.test(date || ""));
    if (exact && !item.recurring) return exact < todayIso;
    const card = (db.cards || []).find(c => c.id === item.cardId);
    const days = daysUntil(month, item.dueDay || card?.dueDay || exact?.slice(-2));
    return days == null ? month < isoMonth(today) : days < 0;
  });
  if (overdue.length) add(`${overdue.length} ${overdue.length === 1 ? "despesa vencida" : "despesas vencidas"}`, `${money(overdue.reduce((total, item) => total + remaining(item, month), 0))} em aberto`, "Ver pendentes", "despesas", 'data-dash-expenses="pending"');
  for (const {card, remainingCents} of invoices) {
    const due = daysUntil(month, card.dueDay);
    if (remainingCents && due != null && due >= 0 && due <= 7) add(`${card.name} vence ${when(due)}`, `${money(remainingCents / 100)} em aberto na fatura`, "Ver fatura", "faturas");
    const closing = daysUntil(month, card.closingDay);
    if (closing != null && closing >= 0 && closing <= 3) add(`${card.name} fecha ${when(closing)}`, "Confira os lançamentos antes do fechamento.", "Conferir", "faturas");
  }
  const high = current.budget.filter(entry => entry.used / entry.limit >= .9);
  if (high.length) add(`${high.length} ${high.length === 1 ? "categoria" : "categorias"} com 90% ou mais do limite`, high.map(row => `${row.name} (${Math.round(100 * row.used / row.limit)}%)`).join(" · "), "Ver limites", "orcamento", "data-dash-budget");
  const ending = installments.filter(row => row.end === month);
  if (ending.length) add(`${ending.length} ${ending.length === 1 ? "parcelamento termina" : "parcelamentos terminam"} neste mês`, ending.map(row => row.item.name).join(" · "), "Ver parcelas", "compras");
  const people = Object.entries(current.stats.groups).filter(([person, group]) => person !== ownerName() && group.open > 0);
  if (!isBusinessProfile() && people.length) add(`${people.length} ${people.length === 1 ? "pessoa" : "pessoas"} com acertos pendentes`, `${money(current.stats.open)} a receber neste mês`, "Ver cobranças", "cobrancas");
  const missing = current.items.filter(item => !String(item.category || "").trim());
  if (missing.length) add(`${missing.length} ${missing.length === 1 ? "despesa" : "despesas"} sem categoria`, "Classifique os itens para acompanhar o orçamento.", "Revisar", "despesas", 'data-dash-category="Sem categoria"');
  const invitations = businessWorkspaceCatalog?.invitations || [];
  if (invitations.length) add(`${invitations.length} ${invitations.length === 1 ? "convite" : "convites"} para empresas`, "Confira a empresa e a função antes de aceitar.", "Ver convites", "empresas");
  if (accountRow && localStorage.getItem(`cdm-pending-state-${accountRow}`)) add("Há alterações aguardando sincronização", "O envio à nuvem ainda não foi confirmado.", "Sincronizar", "", "data-sync-now");
  if (!rows.length) return "";
  return `<section class="card dash-attention"><h2>${financeIcon("alert")}O que requer sua atenção hoje? <small>${rows.length}</small></h2>
    ${rows.slice(0,3).join("")}${dashboardMore(rows.slice(3), "avisos")}</section>`;
}
function dashboardSyncComplete() {
  const task = document.querySelector(".dash-attention [data-sync-now]")?.closest(".dash-task");
  if (!task) return;
  const panel = task.closest(".dash-attention");
  const more = task.closest("details");
  task.remove();
  const count = panel.querySelectorAll(".dash-task").length;
  if (!count) return panel.remove();
  panel.querySelector("h2 small").textContent = count;
  if (more) {
    const rest = more.querySelectorAll(".dash-task").length;
    if (!rest) more.remove();
    else more.querySelector("summary").textContent = `Ver mais ${rest} ${rest === 1 ? "aviso" : "avisos"}`;
  }
}
function dashboardMore(entries, label) {
  if (!entries.length) return "";
  return `<details class="dash-more"><summary>Ver mais ${entries.length} ${entries.length === 1 ? (label === "cartões" ? "cartão" : label.slice(0,-1)) : label}</summary>${entries.join("")}</details>`;
}
function dashboardPanel(title, content, footer = "") {
  return `<section class="card dash-panel"><h2>${title}</h2>${content}${footer}</section>`;
}
function dashboardCategories(current, previous, comparison = false) {
  const total = current.spent - current.extra;
  const colors = ["#c39d60","#82c7ae","#8aa8d1","#c88bb3","#d98d79","#969db5"];
  const keys = new Set(current.categories.keys());
  if (comparison) for (const key of previous?.categories.keys() || []) keys.add(key);
  const list = [...keys].sort((a,b) => (current.categories.get(b) || 0) - (current.categories.get(a) || 0));
  if (!list.length || (comparison && !previous)) return "";
  const rows = list.map((key, i) => {
    const value = current.categories.get(key) || 0;
    const before = previous ? previous.categories.get(key) || 0 : null;
    const percent = total ? 100 * value / total : 0;
    const label = comparison ? `${money(before)} → ${money(value)}` : `${money(value)} · ${Math.round(percent)}%`;
    return `<button type="button" class="dash-row dash-category" data-dash-category="${esc(key)}">
      <span><b>${esc(key)}</b>${before === 0 && value > 0 ? "<small>Nova</small>" : dashboardDelta(value, before, true)}</span>
      <strong>${label}</strong>${comparison ? "" : dashboardBar(percent, colors[i % colors.length])}</button>`;
  });
  return dashboardPanel(comparison ? "Comparativo de despesas" : "Gastos por categoria", `
    ${comparison ? "" : `<strong class="dash-subtotal">${money(total)}</strong>`}
    <p>${comparison ? `${monthLabel(previous.month)} → ${monthLabel(current.month)}` : `Lançamentos de ${monthLabel(current.month)}`}${previous && !comparison ? ` · variação sobre ${monthLabel(previous.month)}` : ""}</p>
    ${rows.slice(0,5).join("")}${dashboardMore(rows.slice(5),"categorias")}`);
}
function dashboardBudget(current, daily) {
  if (!hasFeature("budgets.view") || !current.budget.length) return "";
  const limits = current.budget.reduce((sum, row) => sum + row.limit, 0);
  const used = current.budget.reduce((sum, row) => sum + row.used, 0);
  const available = limits - used;
  const button = '<button type="button" class="mini-btn" data-dash-budget>Ver orçamento</button>';
  if (daily) {
    const today = new Date();
    if (isoMonth(today) !== current.month) return "";
    const days = new Date(today.getFullYear(), today.getMonth()+1, 0).getDate() - today.getDate() + 1;
    return dashboardPanel("Gasto seguro diário", `<strong class="dash-subtotal">${money(Math.max(0, available) / days)} por dia</strong>
      <p>${available < 0 ? `${money(-available)} acima do limite` : `${money(available)} restantes`} · ${days} dia(s), incluindo hoje.</p>
      <p>Limites menos despesas comprometidas nas categorias orçadas, divididos pelos dias restantes.</p>`, button);
  }
  const rows = current.budget.map(({name, used, limit}) => `<div class="dash-row"><b>${esc(name)}</b>
    <span>${money(used)} de ${money(limit)}</span>${dashboardBar(100 * used / limit, used > limit ? "var(--dash-red)" : used >= .9 * limit ? "var(--dash-gold)" : "var(--dash-green)")}</div>`);
  return dashboardPanel("Orçamento e limites", `<strong class="dash-subtotal ${available < 0 ? "dash-bad" : ""}">${money(Math.abs(available))} ${available < 0 ? "acima do limite" : "disponíveis"}</strong>
    <p>${money(used)} de ${money(limits)} · só categorias com limite</p>${rows.slice(0,4).join("")}${dashboardMore(rows.slice(4),"limites")}`, button);
}
function dashboardWealth(current, previous) {
  if (!hasFeature("assets.view")) return "";
  const goals = hasFeature("assets.goals") && Array.isArray(db.settings.goals) ? db.settings.goals.filter(Boolean) : [];
  if (!db.assets.some(asset => asset.month <= current.month) && !goals.length) return "";
  const total = assetTotal(current.month);
  const rows = goals.map(goal => {
    const percent = goal.target > 0 ? 100 * Number(goal.saved || 0) / goal.target : 0;
    return `<div class="dash-row"><b>${esc(goal.name)}</b><span>${Math.round(percent)}% de ${money(goal.target)}</span>${dashboardBar(percent)}</div>`;
  });
  return dashboardPanel("Patrimônio e metas", `<strong class="dash-subtotal">${money(total)}</strong>
    <p>Saldo acumulado ${previous ? `· ${dashboardDelta(total,assetTotal(previous.month))} sobre ${monthLabel(previous.month)}` : ""}</p>
    ${rows.slice(0,3).join("")}${dashboardMore(rows.slice(3), "metas")}`, '<button class="mini-btn" data-page="patrimonio">Ver patrimônio</button>');
}
function dashboardShares(current) {
  if (!hasFeature("billing.view")) return "";
  const rows = Object.entries(current.stats.groups).filter(([person, group]) => person !== ownerName() && group.open > 0)
    .map(([person, group]) => {
      const item = group.items[0];
      return `<div class="dash-row"><span><b>${esc(person)}</b><small>${money(group.open)} em aberto</small></span>
        ${item ? `<button class="mini-btn" data-action="reimburse" data-id="${esc(item.id)}">Registrar</button>` : ""}</div>`;
    });
  if (!rows.length) return "";
  return dashboardPanel("Reembolsos em aberto", rows.slice(0,4).join("") + dashboardMore(rows.slice(4),"pessoas"), '<button class="mini-btn" data-page="cobrancas">Ver cobranças</button>');
}
function dashboardInvoicePanel(invoices) {
  const rows = invoices.filter(row => row.totalCents || row.paidCents).map(({card,totalCents,remainingCents,paidCents}) =>
    `<div class="dash-row"><b>${esc(card.name)}</b><span>${money(totalCents / 100)}<small class="${remainingCents ? "" : "dash-good"}">${remainingCents ? `${money(remainingCents / 100)} em aberto` : "Paga"}</small></span>
    ${dashboardBar(100 * paidCents / totalCents,"var(--dash-green)")}</div>`);
  if (!rows.length) return "";
  return dashboardPanel("Faturas dos cartões", `<p>Total por cartão, incluindo terceiros · proporção paga</p>${rows.slice(0,4).join("")}${dashboardMore(rows.slice(4),"cartões")}`,
    '<button class="mini-btn" data-page="faturas">Ver faturas</button>');
}
function dashboardEnding(installments) {
  if (!installments.length) return "";
  const rows = installments.map(({item, end}) =>
    `<div class="dash-row"><span><b>${esc(item.name)}</b><small>Última parcela em ${monthLabel(end)}</small></span><strong>${money(item.amount)}/mês</strong></div>`);
  return dashboardPanel("Parcelas próximas do fim", `<p>Últimas parcelas previstas nos próximos três meses ou no mês selecionado, inclusive as já pagas.</p>
    ${rows.slice(0,4).join("")}${dashboardMore(rows.slice(4),"parcelas")}`, '<button class="mini-btn" data-page="compras">Ver parcelas</button>');
}
function dashboardState() {
  return { ...dashboardPreferences(), ...homeView.get(dashboardKey()) };
}
function financialDashboard() {
  const view = dashboardState();
  const month = selected();
  const visible = key => !db.settings.hiddenMonths?.includes(key);
  const current = dashboardMonth(month, view);
  const prior = dashboardPeriod(month,-1);
  const previous = visible(prior) ? dashboardMonth(prior, view) : null;
  const needsHistory = view.widgets.history !== false || (view.paidOnly && view.widgets.forecast !== false);
  const history = !needsHistory ? [] : Array.from({length:6},(_,i) => dashboardPeriod(month, i-5))
    .filter(visible).map(key => key === month ? current : key === prior ? previous : dashboardMonth(key,view));
  const forecast = view.widgets.forecast === false ? [] : view.paidOnly ? history : monthsFrom(month,6).filter(visible)
    .map(key => key === month ? current : dashboardMonth(key,view));
  const invoices = dashboardInvoices(month);
  const installments = hasFeature("installments.view") ? dashboardInstallments(current, view.everyone) : [];
  const panels = {
    categories: () => dashboardCategories(current,previous),
    comparison: () => dashboardCategories(current,previous,true),
    budget: () => dashboardBudget(current,false),
    history: () => history.some(row => row.spent) ? dashboardPanel("Despesas ao longo do tempo",
      `<p>Últimos seis meses · selecione um mês para abrir</p>${dashboardChart(history,"spent","Selecionar mês pelas despesas",view.line)}`,
      '<button class="mini-btn" data-page="timeline">Ver 12 meses</button>') : "",
    invoices: () => dashboardInvoicePanel(invoices),
    wealth: () => dashboardWealth(current,previous),
    installments: () => dashboardEnding(installments),
    shares: () => dashboardShares(current),
    safeSpend: () => dashboardBudget(view.paidOnly ? dashboardMonth(month, {...view,paidOnly:false}) : current,true),
    bestCard: () => hasFeature("invoices.view") ? bestBuyCardPanel() : "",
  };
  const widgets = view.order.filter(key => view.widgets[key] !== false).map(key => {
    const panel = panels[key]();
    return panel ? `<div data-dash-widget="${key}">${panel}</div>` : "";
  }).join("");
  return `<div class="finance-dashboard ${view.compact ? "dash-compact" : ""}">
    <div class="dash-toolbar">
      <div>${dashboardChoices("paidOnly",["Previsto","Realizado"],view.paidOnly)}
        ${isBusinessProfile() ? "" : dashboardChoices("everyone",["Minha parte","Incluindo terceiros"],view.everyone)}</div>
      <div><button class="btn secondary" type="button" data-dash-settings>${financeIcon("settings")}Personalizar painel</button>
      <button class="btn primary" data-action="add-expense">${financeIcon("add")}Adicionar</button></div>
    </div>
    <nav class="dash-shortcuts" aria-label="Ações rápidas">
      <button type="button" class="btn secondary" data-action="add-expense">Nova despesa</button>
      <button type="button" class="btn secondary" data-action="add-income">Nova entrada</button>
      <button type="button" class="btn secondary" data-page="despesas">Registrar pagamento</button>
      <button type="button" class="btn secondary" data-action="add-asset">Adicionar patrimônio</button>
      <button type="button" class="btn secondary" data-page="faturas">Abrir faturas</button>
      <button type="button" class="btn secondary" data-page="ajustes">Restaurar cópia</button>
    </nav>
    ${dashboardHero(view,current,previous?.populated ? previous : null,forecast)}
    ${dashboardAttention(current,invoices,installments)}
    ${isBusinessProfile() ? businessHomeDetails() : ""}
    ${widgets ? `<div class="dash-grid">${widgets}</div>` : ""}
    ${productivityOnboardingCard()}
  </div>`;
}

function dashboardSettings() {
  const view = dashboardState();
  const key = dashboardKey();
  const localOnly = dashboardLocalOnly();
  const dialog = document.createElement("dialog");
  dialog.className = "dash-config";
  dialog.setAttribute("aria-labelledby","dash-config-title");
  const choices = {
    income: isBusinessProfile() ? "Faturamento" : "Entradas",
    expenses: "Despesas",
    receivables: isBusinessProfile() ? "Notas fiscais pendentes" : "Reembolsos a receber",
    forecast: "Gráfico de saldo",
  };
  const option = id => `<label><input type="checkbox" data-widget="${id}" ${view.widgets[id] === false ? "" : "checked"}>${choices[id] || dashboardSections[id]}</label>`;
  dialog.innerHTML = `<form>
    <header><h2 id="dash-config-title">Personalizar painel</h2><button type="button" class="mini-btn" data-dismiss aria-label="Fechar">×</button></header>
    <div class="dash-options">
      <p>${localOnly ? "Preferências locais para este usuário e perfil neste dispositivo." : "A ordem, a aparência e os filtros atuais serão salvos neste perfil e sincronizados entre dispositivos."}</p>
      <div class="dash-switches"><label><input type="checkbox" name="compact" ${view.compact ? "checked" : ""}>Modo compacto</label>
        <label>Gráficos<select name="chart"><option value="bar">Barras</option><option value="line" ${view.line ? "selected" : ""}>Linhas</option></select></label>
      </div>
      <h3>Indicadores</h3><div class="dash-switches">${Object.keys(choices).map(option).join("")}</div>
      <h3>Ordem dos painéis</h3><p>Arraste ou use as setas. Painéis sem dados aparecem quando houver registros.</p>
      <div class="dash-sort">${view.order.map(id => `<div draggable="true" data-order="${id}">${option(id)}
        <button type="button" class="mini-btn" data-move="up" aria-label="Subir ${dashboardSections[id]}">${financeIcon("up")}</button>
        <button type="button" class="mini-btn" data-move="down" aria-label="Descer ${dashboardSections[id]}">${financeIcon("down")}</button>
      </div>`).join("")}</div>
    </div>
    <footer><button type="button" class="mini-btn" data-reset>Restaurar padrão</button><button type="submit" class="btn primary">Salvar painel</button></footer>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const list = dialog.querySelector(".dash-sort");
  let dragging;
  list.addEventListener("dragstart",event => {
    dragging = event.target.closest("[data-order]");
    if (dragging) event.dataTransfer.setData("text/plain",dragging.dataset.order);
  });
  list.addEventListener("dragover",event => {
    if (!dragging) return;
    event.preventDefault();
    const target = event.target.closest("[data-order]");
    if (!target || dragging === target) return;
    const rect = target.getBoundingClientRect();
    list.insertBefore(dragging, event.clientY < rect.top + rect.height / 2 ? target : target.nextElementSibling);
  });
  list.addEventListener("dragend",() => { dragging = null; });
  list.addEventListener("click",event => {
    const button = event.target.closest("[data-move]");
    if (!button) return;
    const row = button.parentElement;
    if (button.dataset.move === "up") row.previousElementSibling?.before(row);
    else row.nextElementSibling?.after(row);
    button.focus();
  });
  dialog.querySelector("[data-dismiss]").onclick = () => dialog.close();
  dialog.querySelector("[data-reset]").onclick = () => {
    form.elements.compact.checked = false;
    form.elements.chart.value = "bar";
    form.querySelectorAll("[data-widget]").forEach(box => box.checked = true);
    for (const id of Object.keys(dashboardSections)) {
      const row = list.querySelector(`[data-order="${id}"]`);
      if (row) list.append(row);
    }
    view.paidOnly = false;
    view.everyone = isBusinessProfile();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (dashboardKey() !== key || dashboardLocalOnly() !== localOnly || !authUser || !hasFeature("home.view")) {
      dialog.close();
      return;
    }
    const prefs = {
      order: [...list.children].map(row => row.dataset.order),
      widgets: Object.fromEntries([...form.querySelectorAll("[data-widget]")].map(box => [box.dataset.widget,box.checked])),
      compact: form.elements.compact.checked, line: form.elements.chart.value === "line",
      paidOnly: view.paidOnly, everyone: view.everyone,
    };
    if (localOnly) localStorage.setItem(key, JSON.stringify(prefs));
    else {
      db.settings.homeDashboard = prefs;
      // A layout change must not reorder transactions or trigger a calendar export.
      queueFinancialState({ normalizeOrder: false });
    }
    homeView.delete(key);
    dialog.close();
    render();
  };
  dialog.addEventListener("close",() => {
    dialog.remove();
    document.querySelector("[data-dash-settings]")?.focus({preventScroll:true});
  }, { once:true });
  dialog.showModal();
}
document.querySelector("#content").addEventListener("click", event => {
  const button = event.target.closest(".finance-dashboard button");
  if (!button) return;
  const data = button.dataset;
  if (button.hasAttribute("data-dash-settings")) return dashboardSettings();
  if (data.dashMonth) return setSelectedMonth(data.dashMonth);
  if (["everyone", "paidOnly"].includes(data.dashChoice)) {
    const key = dashboardKey();
    homeView.set(key, {...homeView.get(key),[data.dashChoice]:data.value === "1"});
    render();
    document.querySelector(`[data-dash-choice="${data.dashChoice}"][aria-pressed="true"]`)?.focus({preventScroll:true});
  }
  if (data.dashCategory || data.dashExpenses) {
    if (!hasFeature("expenses.view")) return setPage("despesas");
    filterText = "";
    if (isBusinessProfile()) {
      businessExpenseScope = dashboardKey();
      businessExpenseCategory = data.dashCategory || "";
    } else {
      expensePeriod = "month";
      expensePerson = dashboardState().everyone ? "" : ownerName();
      expenseCard = "";
      expenseCategory = data.dashCategory || "";
      expenseStatusFilter = data.dashExpenses || "all";
    }
    setPage("despesas");
    // The independent merchant analysis and invoice controls precede the list.
    const heading = document.querySelector(".expense-search") || document.querySelector("#categoryFilter")?.closest(".section-head");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      heading.style.scrollMarginTop = (document.querySelector(".topbar").offsetHeight + 12) + "px";
      heading.scrollIntoView?.({block:"start"});
    }
  }
  if (button.hasAttribute("data-dash-budget") && hasFeature("budgets.view")) {
    const view = dashboardState();
    const basis = view.paidOnly && !button.closest('[data-dash-widget="safeSpend"]') ? "paid" : "committed";
    localStorage.setItem(`cdm-budget-view-${authUser?.id || "guest"}-${activeFinanceProfile || "PF"}`, JSON.stringify({scope:view.everyone ? "total" : "mine",basis}));
    setPage("orcamento");
  }
});
