/* Financial view domain extracted from app.js; shared state remains in the bridge. */
function expensesPage() {
  normalizeItemOrder();
  let all = db.items.filter((x) => x.kind === "expense"),
    monthly = typeItems("expense"),
    total = monthly.reduce((s, x) => s + Number(x.amount || 0), 0),
    mine = monthly
      .filter((x) => (x.person || ownerName()) === ownerName())
      .reduce((s, x) => s + Number(x.amount || 0), 0),
    third = total - mine,
    periodItems = expensePeriod === "month" ? monthly : all,
    personItems = expensePerson
      ? periodItems.filter(
          (x) => (x.person || ownerName()) === expensePerson && (!expenseCategory || x.category === expenseCategory),
        )
      : [],
    personTotal = personItems.reduce((s, x) => s + Number(x.amount || 0), 0),
    personScopeTotal = periodItems
      .filter((x) => !expenseCategory || x.category === expenseCategory)
      .reduce((s, x) => s + Number(x.amount || 0), 0);
  let people = [...new Set([...db.people, ...all.map((x) => x.person).filter(Boolean)])],
    categories = [...new Set([...db.categories, ...all.map((x) => x.category).filter(Boolean)])];
  let statusBase = (expensePeriod === "month" ? monthly : all).filter(
      (x) =>
        (!expensePerson || x.person === expensePerson) &&
        (!expenseCategory || x.category === expenseCategory) &&
        (!filterText ||
          `${x.name} ${x.category || ""} ${x.person || ""}`.toLowerCase().includes(filterText.toLowerCase())),
    ),
    pendingExpenseCount = statusBase.filter((x) => remaining(x) > 0).length,
    paidExpenseCount = statusBase.length - pendingExpenseCount,
    arr = statusBase
      .filter(
        (x) =>
          expenseStatusFilter === "all" || (expenseStatusFilter === "pending" ? remaining(x) > 0 : remaining(x) <= 0),
      )
      .sort((a, b) => Number(a.ord) - Number(b.ord));
  let chip = (type, value, label, active) =>
    `<button class="expense-chip ${active ? "active" : ""}" data-expense-filter="${type}" data-value="${esc(value)}">${label}</button>`;
  return `<section class="card expense-overview"><div class="expense-intro"><span class="expense-icon">♧</span><div><h2>Compras, parcelas e assinaturas</h2><p>Cadastre cada item uma vez. Os meses seguintes aparecem sozinhos.</p></div></div><div class="expense-summary">Em ${monthLabel(selected())}: <strong>${money(total)}</strong> em itens, sendo <strong>${money(mine)}</strong> seus e <strong>${money(third)}</strong> de terceiros.<button class="btn primary" data-action="add-expense">＋ Novo item</button></div><div class="expense-filter-row">${chip("period", "month", "Neste mês", expensePeriod === "month")}${chip("period", "all", "Todos os itens", expensePeriod === "all")}${people.map((p) => chip("person", p, esc(p), expensePerson === p)).join("")}</div><div class="expense-filter-row categories">${chip("category", "", "Todas as categorias", !expenseCategory)}${categories.map((c) => chip("category", c, esc(c), expenseCategory === c)).join("")}</div>${expensePerson ? `<div class="expense-person-consolidated"><strong>Consolidado de ${esc(expensePerson)}: ${money(personTotal)}</strong><span>${personItems.length} lançamento(s) · ${personScopeTotal ? ((100 * personTotal) / personScopeTotal).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "0,0"}% do total ${expensePeriod === "month" ? "do mês" : "dos períodos selecionados"}</span></div>` : ""}<div class="section-head expense-search"><div><h2>${expensePeriod === "month" ? "Despesas do mês" : "Todos os itens"}</h2><p>${arr.length} lançamento(s) · sua parte ${money(arr.filter((x) => (x.person || ownerName()) === ownerName()).reduce((s, x) => s + Number(x.amount || 0), 0))}</p></div><div class="filters"><input id="searchRows" placeholder="Buscar item" value="${esc(filterText)}"></div></div><div class="subtabs installment-status-tabs" role="tablist" aria-label="Filtrar despesas por situação"><button type="button" class="${expenseStatusFilter === "pending" ? "active" : ""}" data-action="expense-status" data-id="pending" role="tab" aria-selected="${expenseStatusFilter === "pending"}">Pendentes <span>${pendingExpenseCount}</span></button><button type="button" class="${expenseStatusFilter === "paid" ? "active" : ""}" data-action="expense-status" data-id="paid" role="tab" aria-selected="${expenseStatusFilter === "paid"}">Pagos <span>${paidExpenseCount}</span></button><button type="button" class="${expenseStatusFilter === "all" ? "active" : ""}" data-action="expense-status" data-id="all" role="tab" aria-selected="${expenseStatusFilter === "all"}">Todos <span>${statusBase.length}</span></button></div><div id="listTable">${itemsTable(arr, false, true, true)}</div></section>`;
}
function budgetPage() {
  const month = selected();
  const items = typeItems("expense", month);
  const preferenceKey = `cdm-budget-view-${authUser?.id || "guest"}-${activeFinanceProfile || "PF"}`;
  const budgetView = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
  const scope = budgetView.scope === "mine" ? "mine" : "total";
  const basis = budgetView.basis === "paid" ? "paid" : "committed";
  const scopedItems = items.filter(item => scope !== "mine" || (item.person || ownerName()) === ownerName());
  const monthBudgets = db.settings.monthlyBudgets?.[month] || {};
  const categories = [...new Set([
    ...db.categories,
    ...scopedItems.map((item) => item.category || "Sem categoria"),
    ...Object.keys(monthBudgets),
  ])].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const rows = categories.map((category) => {
    const categoryItems = scopedItems.filter((item) => (item.category || "Sem categoria") === category);
    const spent = categoryItems.reduce((sum, item) => sum + (basis === "paid" ? paid(item, month) : Number(item.amount || 0)), 0);
    const limit = Math.max(0, Number(monthBudgets[category]) || 0);
    return { category, spent, limit, remaining: limit - spent, count: categoryItems.length };
  });
  const categoriesWithLimit = rows.filter((row) => row.limit > 0);
  const totalBudget = categoriesWithLimit.reduce((sum, row) => sum + row.limit, 0);
  const totalSpent = categoriesWithLimit.reduce((sum, row) => sum + row.spent, 0);
  const totalRemaining = totalBudget - totalSpent;
  const budgetedItemCount = categoriesWithLimit.reduce((sum, row) => sum + row.count, 0);
  const totalUse = totalBudget ? totalSpent / totalBudget * 100 : 0;
  const budgetEditor = `<section class="card budget-editor"><div class="section-head"><div><h2>Defina seus limites</h2><p>Os valores ficam salvos para ${monthLabel(month)} e são independentes em cada perfil.</p></div></div><div class="budget-limit-list">${rows.map((row) => `<label class="budget-limit-row"><span><strong>${esc(row.category)}</strong><small>${row.count} lançamento(s) neste mês</small></span><span class="budget-input-wrap"><span>R$</span><input type="number" min="0" step="0.01" inputmode="decimal" placeholder="Sem limite" aria-label="Limite mensal para ${esc(row.category)}" data-budget-category="${esc(row.category)}" value="${row.limit || ""}"></span></label>`).join("")}</div><div class="budget-editor-actions"><span class="metric">Deixe em branco para remover o limite.</span><button class="btn primary" data-action="save-budgets">Salvar limites</button></div></section>`;
  const categoryCards = categoriesWithLimit.length ? categoriesWithLimit.map((row) => {
    const percent = row.limit ? row.spent / row.limit * 100 : 0;
    const remaining = row.remaining;
    const status = percent >= 100 ? "over" : percent >= 80 ? "near" : "";
    return `<article class="budget-category-card ${status}"><div class="budget-category-head"><div><h3>${esc(row.category)}</h3><small>${row.count} lançamento(s)</small></div><span class="budget-percent ${status}">${percent.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%</span></div><div class="budget-progress" role="img" aria-label="${esc(row.category)}: ${money(row.spent)} de ${money(row.limit)}"><i class="${status}" style="width:${Math.min(percent, 100)}%"></i></div><div class="budget-values"><span>Usado<strong>${money(row.spent)}</strong></span><span>Limite<strong>${money(row.limit)}</strong></span><span>Saldo do limite<strong class="${remaining < 0 ? "negative" : ""}">${money(remaining)}</strong></span></div><div class="budget-remaining ${row.spent > row.limit ? "negative" : ""}">${row.spent > row.limit ? `Acima do limite em ${money(row.spent - row.limit)}` : `Restam ${money(row.limit - row.spent)}`}</div></article>`;
  }).join("") : '<div class="empty">Defina limites para acompanhar seus gastos por categoria.</div>';
  const controls = `<section class="card budget-view-controls"><div class="section-head"><div><h2>O que acompanhar</h2><p>Esta escolha muda apenas os valores exibidos, não os lançamentos.</p></div></div><div class="form-grid"><div class="field"><label for="budgetScope">Parte considerada</label><select id="budgetScope"><option value="total" ${scope === "total" ? "selected" : ""}>Compromisso total</option><option value="mine" ${scope === "mine" ? "selected" : ""}>Somente a parte atribuída a ${esc(ownerName())}</option></select></div><div class="field"><label for="budgetBasis">Valor comparado ao limite</label><select id="budgetBasis"><option value="committed" ${basis === "committed" ? "selected" : ""}>Lançado / comprometido</option><option value="paid" ${basis === "paid" ? "selected" : ""}>Pago até agora</option></select></div></div></section>`;
  return `${welcome("Orçamento mensal por categoria", null, "")}${controls}<div class="grid stats budget-summary">${statsCard("Limites definidos", money(totalBudget), `${categoriesWithLimit.length} categoria(s) com orçamento`, "◈")}${statsCard(basis === "paid" ? "Pago no mês" : "Lançado no mês", money(totalSpent), `${budgetedItemCount} lançamento(s) em categorias com limite`, "↘", totalUse >= 100 ? "negative" : "")}${statsCard("Uso do orçamento", `${totalUse.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`, totalBudget ? `${money(Math.max(0, totalBudget - totalSpent))} disponíveis no total` : "Defina limites para começar", "◔", totalUse >= 100 ? "negative" : totalUse >= 80 ? "warning" : "")}${statsCard("Saldo dos limites", money(totalRemaining), "Limites menos valor usado até agora", "⌁", totalRemaining < 0 ? "negative" : "")}</div><div class="grid two-col budget-layout">${budgetEditor}<section class="card"><div class="section-head"><div><h2>Acompanhamento por categoria</h2><p>${monthLabel(month)} · ${basis === "paid" ? "pago comparado ao limite" : "lançado comparado ao limite"}</p></div></div><div class="budget-category-list">${categoryCards}</div></section></div><p class="notice budget-note">${basis === "paid" ? "O valor usado soma os pagamentos registrados no período." : "O valor usado soma os compromissos lançados no mês, inclusive compras ainda não pagas."} Não há extrapolação diária: pagamentos podem se concentrar em uma data e distorcer uma estimativa. ${scope === "total" ? "A visão total inclui os valores atribuídos a terceiros." : `A visão pessoal considera apenas itens atribuídos a ${esc(ownerName())}.`}</p>`;
}
function listPage(kind) {
  let isIn = kind === "income",
    title = isIn ? "Entradas e parcelas que você recebe" : "Despesas e contas que você paga";
  let arr = typeItems(kind).filter((x) =>
    `${x.name} ${x.category} ${x.bank || ""}`.toLowerCase().includes(filterText.toLowerCase()),
  );
  let cats = [
    ...new Set(
      db.items
        .filter((x) => x.kind === kind)
        .map((x) => x.category)
        .filter(Boolean),
    ),
  ];
  return `${welcome(title, `add-${kind}`, isIn ? "Adicionar entrada" : "Adicionar despesa")}<div class="card"><div class="section-head"><div><h2>${isIn ? "A receber" : "Despesas"} do mês</h2><p>Valores restantes ${monthLabel(selected())}</p></div><div class="filters"><input id="searchRows" placeholder="Buscar lançamento" value="${esc(filterText)}"><select id="categoryFilter"><option value="">Todas as categorias</option>${cats.map((x) => `<option>${esc(x)}</option>`).join("")}</select></div></div><div id="listTable">${itemsTable(arr, false, true)}</div></div><div class="notice">${isIn ? "Informe o total e as parcelas. Use prazo 0 para uma entrada recorrente sem data final; ela aparecerá nos meses seguintes." : "Cadastre também compras futuras de cartão com a data de vencimento esperada. Pagamentos parciais atualizam o valor restante sem perder o histórico."}</div>`;
}
function itemsTable(arr, compact = false, selectable = false, reorder = false) {
  if (!arr.length)
    return `<div class="empty"><strong>Nenhum lançamento neste mês</strong>Adicione uma entrada ou despesa para começar.</div>`;
  if (reorder) normalizeItemOrder();
  let bulkCardControls =
    arr[0]?.kind === "expense"
      ? '<select data-bulk-card aria-label="Cartão para vincular itens"><option value="">Escolha o cartão</option>' +
        (db.cards || [])
          .map((card) => '<option value="' + esc(card.id) + '">' + esc(card.name) + "</option>")
          .join("") +
        '</select><button type="button" class="btn secondary" data-action="assign-card-selected" disabled>Vincular cartão</button>'
      : "";
  return `${selectable ? `<div class="bulk-actions"><div class="bulk-selection-summary"><span id="bulkSelectionLabel">Nenhum item selecionado</span><span id="bulkSelectionTotal" class="bulk-selection-total" aria-live="polite" hidden></span></div>${bulkCardControls}<button type="button" class="btn danger" data-action="delete-selected" disabled>Excluir selecionados</button></div>` : ""}<div class="table-wrap"><table><thead><tr>${selectable ? '<th class="select-column"><input type="checkbox" data-select-all aria-label="Selecionar todos os itens visíveis"></th>' : ""}${reorder ? "<th>#</th>" : ""}<th>Descrição</th><th>Categoria / pessoa</th><th>Vencimento</th><th>Valor</th><th>${arr[0]?.kind === "income" ? "Recebido" : "Pago / recebido"}</th><th>Restante</th><th>Status</th><th class="no-print">Ações</th></tr></thead><tbody>${arr
    .map((x, index) => {
      let rem = remaining(x),
        amountPaid = paid(x),
        income = x.kind === "income",
        state = rem <= 0 ? (income ? "Recebido" : "Pago") : amountPaid > 0 ? "Parcial" : "Pendente",
        markLabel = income ? "✓ Marcar recebido" : "✓ Marcar pago";
      return `<tr>${selectable ? `<td class="select-column"><input type="checkbox" data-select-item="${esc(x.id)}" aria-label="Selecionar ${esc(x.name)}"></td>` : ""}${reorder ? `<td><input class="order-input" type="number" min="1" max="${arr.length}" value="${index + 1}" data-order-item="${esc(x.id)}" aria-label="Posição de ${esc(x.name)}"></td>` : ""}<td><strong>${esc(x.name)}</strong>${x.installments > 1 ? `<div class="metric">Parcela ${x.part || 1} de ${x.installments}</div>` : ""}${x.recurring ? '<div class="metric">Recorrente</div>' : ""}${x.notes ? `<div class="metric">${esc(x.notes)}</div>` : ""}</td><td>${esc(x.category || "—")}${x.kind === "expense" && x.person ? `<div class="metric">${esc(x.person === ownerName() ? "Sua parte" : x.person)}</div>` : ""}</td><td>${monthLabel(x.due || x.month)}${x.future ? '<div class="metric">Previsto</div>' : ""}</td><td class="currency">${money(x.amount)}</td><td class="currency">${money(amountPaid)}</td><td class="currency">${money(rem)}</td><td><span class="badge ${rem <= 0 ? "paid" : amountPaid > 0 ? "partial" : "pending"}">${state}</span></td><td class="no-print"><div class="row-actions">${reorder ? `<button class="mini-btn" data-action="move-item" data-id="${esc(x.id)}" data-index="-1" aria-label="Subir item" ${index === 0 ? "disabled" : ""}>↑</button><button class="mini-btn" data-action="move-item" data-id="${esc(x.id)}" data-index="1" aria-label="Descer item" ${index === arr.length - 1 ? "disabled" : ""}>↓</button>` : ""}<button class="mini-btn" data-action="partial" data-id="${esc(x.id)}">+ ${income ? "Recebimento" : "Pagamento"}</button>${amountPaid > 0 ? `<button class="mini-btn" data-action="undo-receipt" data-id="${esc(x.id)}">↶ Marcar pendente</button>` : `<button class="mini-btn" data-action="mark-paid" data-id="${esc(x.id)}" ${rem <= 0 ? "disabled" : ""}>${rem <= 0 ? (income ? "Recebido" : "Pago") : markLabel}</button>`}<button class="mini-btn" data-action="edit" data-id="${esc(x.id)}">Editar</button><button class="mini-btn" data-action="delete" data-id="${esc(x.id)}">Excluir</button></div></td></tr>`;
    })
    .join("")}</tbody></table></div>`;
}
