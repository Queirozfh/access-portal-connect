/* User-requested daily workflow improvements. All values remain scoped to the active financial profile. */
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
