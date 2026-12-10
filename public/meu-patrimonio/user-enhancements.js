/* User-requested daily workflow improvements. All values remain scoped to the active financial profile. */
function enhancementSafeSpendCard() {
  const today = new Date(), month = selected();
  if (month !== isoMonth(today)) return "";
  const budgets = db.settings.monthlyBudgets?.[month] || {};
  const totalLimit = Object.values(budgets).reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
  if (!totalLimit) return `<section class="card daily-safe-spend"><div><span class="eyebrow">GASTO SEGURO DIÁRIO</span><h3>Defina limites no Orçamento</h3><p>Com os limites por categoria, calculamos quanto ainda cabe por dia até o fim do mês.</p></div><button class="btn secondary" data-page="orcamento">Configurar orçamento</button></section>`;
  const spent = typeItems("expense", month).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const daysLeft = Math.max(1, new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1);
  const available = Math.max(0, totalLimit - spent);
  const exceeded = spent > totalLimit;
  return `<section class="card daily-safe-spend"><div><span class="eyebrow">GASTO SEGURO DIÁRIO</span><h3 class="${exceeded ? "negative" : ""}">${money(available / daysLeft)} <small>por dia</small></h3><p>${exceeded ? `Os lançamentos já ultrapassaram o orçamento em ${money(spent - totalLimit)}.` : `${money(available)} restantes no orçamento`} · ${daysLeft} dia(s), incluindo hoje. Baseado nos limites e lançamentos deste mês.</p></div><button class="btn secondary" data-page="orcamento">Ver orçamento</button></section>`;
}

function enhancementInstallmentRadar() {
  const month = selected();
  const diff = (a, b) => (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(b.slice(5, 7));
  const grouped = new Map();
  for (const item of db.items || []) {
    if (item.kind !== "expense" || Number(item.installments) <= 1 || item.recurring) continue;
    const key = item.seriesId || item.sourceId || item.name + "::" + item.person;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }
  const ending = [...grouped.values()].map(rows => {
    const last = rows.reduce((a, b) => String(a.due || a.month).localeCompare(String(b.due || b.month)) >= 0 ? a : b);
    const months = diff(last.due || last.month, month);
    return { item: last, months, amount: Math.max(...rows.map(row => Number(row.amount) || 0)) };
  }).filter(row => row.months >= 0 && row.months <= 3).sort((a, b) => a.months - b.months).slice(0, 5);
  if (!ending.length) return "";
  return `<section class="card installment-radar"><div class="section-head"><div><span class="eyebrow">PARCELAS PRÓXIMAS DO FIM</span><h3>Compromissos que vão liberar espaço no orçamento</h3></div><button class="btn secondary" data-page="compras">Ver parcelas</button></div><div class="installment-radar-list">${ending.map(row => `<div><span><strong>${esc(row.item.name)}</strong><small>${row.months === 0 ? "Última parcela neste mês" : `Termina em ${row.months} ${row.months === 1 ? "mês" : "meses"}`}</small></span><b>${money(row.amount)}/mês</b></div>`).join("")}</div><small class="metric">Estimativa com base nas parcelas cadastradas; itens já pagos ainda podem aparecer até o último mês da série.</small></section>`;
}

function enhancementMonthComparison() {
  const month = selected(), date = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
  const previous = isoMonth(new Date(date.getFullYear(), date.getMonth() - 1, 1));
  const totals = key => {
    const map = new Map();
    typeItems("expense", key).forEach(item => {
      const category = item.category || "Sem categoria";
      map.set(category, (map.get(category) || 0) + Number(item.amount || 0));
    });
    return map;
  };
  const currentTotals = totals(month), previousTotals = totals(previous);
  const rows = [...new Set([...currentTotals.keys(), ...previousTotals.keys()])].map(category => ({
    category, current: currentTotals.get(category) || 0, previous: previousTotals.get(category) || 0,
  })).sort((a, b) => (b.current + b.previous) - (a.current + a.previous)).slice(0, 8);
  return `<section class="card month-category-comparison"><div class="section-head"><div><span class="eyebrow">COMPARATIVO MENSAL</span><h3>${esc(monthLabel(month))} × ${esc(monthLabel(previous))}</h3></div></div>${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Categoria</th><th>${esc(monthLabel(previous))}</th><th>${esc(monthLabel(month))}</th><th>Variação</th></tr></thead><tbody>${rows.map(row => {
    const delta = row.current - row.previous, pct = row.previous ? delta / row.previous * 100 : null;
    const label = pct == null ? row.current ? "Nova" : "—" : `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${Math.abs(pct).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
    return `<tr><td><strong>${esc(row.category)}</strong></td><td>${money(row.previous)}</td><td>${money(row.current)}</td><td class="${delta > 0 ? "negative" : delta < 0 ? "positive" : ""}">${label}${pct == null ? "" : ` · ${delta > 0 ? "+" : delta < 0 ? "−" : ""}${money(Math.abs(delta))}`}</td></tr>`;
  }).join("")}</tbody></table></div>` : '<div class="empty">Ainda não há despesas para comparar nesses meses.</div>'}<small class="metric">A comparação usa os valores lançados em cada mês, não apenas os pagamentos efetuados.</small></section>`;
}

const originalUserEnhancementsHome = enhancedHome;
enhancedHome = function () {
  const html = originalUserEnhancementsHome();
  if (typeof isBusinessProfile === "function" && isBusinessProfile()) return html;
  const insights = `${enhancementSafeSpendCard()}${typeof bestBuyCardPanel === "function" ? bestBuyCardPanel() : ""}${enhancementInstallmentRadar()}`;
  const closingTag = html.lastIndexOf("</div>");
  if (closingTag < 0) return html;
  return `${html.slice(0, closingTag)}${insights}${html.slice(closingTag)}`;
};

const originalUserEnhancementsExpensesPage = expensesPage;
expensesPage = function () {
  const html = originalUserEnhancementsExpensesPage();
  if (typeof isBusinessProfile === "function" && isBusinessProfile()) return html;
  return html.replace('<section class="card expense-overview">', `<section class="card expense-overview">${expensePeriod === "month" ? enhancementMonthComparison() : ""}`);
};

const originalUserEnhancementsOpenItem = openItem;
openItem = function (kind, id, cloneSource = null) {
  originalUserEnhancementsOpenItem(kind, id, cloneSource);
  const form = document.querySelector("#modalForm");
  if (!form) return;
  if (cloneSource) {
    document.querySelector("#modalTitle").textContent = "Duplicar lançamento";
    for (const [name, value] of Object.entries({ name: cloneSource.name || "", amount: cloneSource.amount || "", category: cloneSource.category || "", month: selected(), installments: cloneSource.recurring ? 0 : cloneSource.installments || 1, startPart: 1, person: cloneSource.person || ownerName(), cardId: cloneSource.cardId || "", notes: cloneSource.notes || "" })) {
      const input = form.elements.namedItem(name);
      if (input && !(input instanceof RadioNodeList)) input.value = value;
    }
    if (form.elements.recurring) form.elements.recurring.checked = Boolean(cloneSource.recurring);
    if (form.elements.future) form.elements.future.checked = false;
  }
  const history = new Map();
  for (const item of db.items || []) {
    if (item.kind !== kind || !String(item.name || "").trim()) continue;
    const key = item.name.trim().toLocaleLowerCase("pt-BR"), entry = history.get(key) || { name: item.name.trim(), count: 0, categories: new Map(), cards: new Map() };
    entry.count++;
    if (item.category) entry.categories.set(item.category, (entry.categories.get(item.category) || 0) + 1);
    if (item.cardId) entry.cards.set(String(item.cardId), (entry.cards.get(String(item.cardId)) || 0) + 1);
    history.set(key, entry);
  }
  const datalistId = "historicItemNames";
  form.querySelector(`#${datalistId}`)?.remove();
  const datalist = document.createElement("datalist"); datalist.id = datalistId;
  [...history.values()].sort((a, b) => b.count - a.count).slice(0, 100).forEach(entry => {
    const option = document.createElement("option"); option.value = entry.name; datalist.append(option);
  });
  form.append(datalist);
  const name = form.elements.namedItem("name"); name?.setAttribute("list", datalistId);
  name?.addEventListener("change", () => {
    const entry = history.get(String(name.value || "").trim().toLocaleLowerCase("pt-BR"));
    if (!entry) return;
    const category = form.elements.namedItem("category");
    if (category && !category.value) category.value = [...entry.categories].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
    const card = form.elements.namedItem("cardId");
    if (card && !card.value) card.value = [...entry.cards].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  });
};

const originalUserEnhancementsAct = act;
act = function (action, id, index) {
  if (action === "duplicate-item") {
    const item = db.items.find(entry => String(entry.id) === String(id));
    if (!item || authUser?.readOnly) return;
    // Open a new-entry form prefilled from the chosen record. The user confirms
    // the copy through the normal save flow, so no transaction is silently added.
    openItem(item.kind, null, item);
    return;
  }
  originalUserEnhancementsAct(action, id, index);
};

const originalUserEnhancementsAccessFeature = accessFeatureForAction;
accessFeatureForAction = function (action, id) {
  if (action === "duplicate-item") {
    const item = db.items.find(entry => String(entry.id) === String(id));
    return item?.kind === "income" ? "receivable.add" : "expenses.add";
  }
  if (action === "invoice-payment-full") return "expenses.pay";
  return originalUserEnhancementsAccessFeature(action, id);
};

const originalUserEnhancementsInvoicePayment = openCardInvoicePayment;
openCardInvoicePayment = function (cardId, prefillRemaining = false) {
  originalUserEnhancementsInvoicePayment(cardId);
  if (!prefillRemaining) return;
  const card = (db.cards || []).find(entry => String(entry.id) === String(cardId));
  if (!card) return;
  const amount = document.querySelector("#cardInvoicePaymentAmount");
  if (amount) amount.value = (cardInvoicePaymentSummary(card, selected()).remainingCents / 100).toFixed(2);
};

const originalUserEnhancementsInvoiceAct = act;
act = function (action, id, index) {
  if (action === "invoice-payment-full") {
    const card = (db.cards || []).find(entry => String(entry.id) === String(id));
    if (!card) return;
    const summary = cardInvoicePaymentSummary(card, selected());
    if (summary.remainingCents <= 0) { toast("Esta fatura já está quitada."); return; }
    if (!confirm(`Registrar a quitação do restante de ${money(summary.remainingCents / 100)} da fatura ${card.name}?`)) return;
    openCardInvoicePayment(id, true);
    document.querySelector("#modalForm")?.requestSubmit(document.querySelector("#saveRecord"));
    return;
  }
  originalUserEnhancementsInvoiceAct(action, id, index);
};

function enhancementInstallDuplicateButtons() {
  document.querySelectorAll("[data-action='edit'][data-id]").forEach(edit => {
    const item = db.items.find(entry => String(entry.id) === String(edit.dataset.id));
    const rowActions = edit.closest(".row-actions");
    if (!item || !rowActions || rowActions.querySelector("[data-action='duplicate-item']")) return;
    const duplicate = document.createElement("button");
    duplicate.type = "button"; duplicate.className = "mini-btn"; duplicate.dataset.action = "duplicate-item"; duplicate.dataset.id = item.id; duplicate.textContent = "Duplicar"; duplicate.setAttribute("aria-label", `Duplicar ${item.name}`);
    duplicate.onclick = () => act(duplicate.dataset.action, duplicate.dataset.id);
    rowActions.insertBefore(duplicate, edit);
  });
}

const originalUserEnhancementsRender = render;
render = function () {
  const result = originalUserEnhancementsRender();
  enhancementInstallDuplicateButtons();
  return result;
};

async function enhancementApplyShortcut() {
  const url = new URL(window.location.href), shortcut = url.searchParams.get("shortcut");
  if (!shortcut || !authUser) return;
  url.searchParams.delete("shortcut"); history.replaceState({}, "", url);
  if (shortcut === "new-expense") { setPage("despesas"); openItem("expense"); }
  else if (shortcut === "view-invoice") setPage("faturas");
  else if (shortcut === "business-profile") await switchFinanceProfile("PJ");
  else if (shortcut === "financial-calculators") setPage("calculadoras");
}

const originalUserEnhancementsStart = startAuthenticatedApp;
startAuthenticatedApp = async function () {
  await originalUserEnhancementsStart();
  await enhancementApplyShortcut();
};
