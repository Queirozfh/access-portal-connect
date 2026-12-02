function cardInvoicePaymentItems(cardId, month) {
  const statement = (db.cardStatements || []).find(
    (entry) => String(entry.cardId) === String(cardId) && entry.month === month,
  );
  return typeItems("expense", month).filter(
    (item) =>
      String(item.cardId || "") === String(cardId) &&
      (!statement?.itemIds || statement.itemIds.some((itemId) => String(itemId) === String(item.id))),
  );
}

function cardInvoiceReconciliationCard(card, month, items, estimatedTotal, isClosed) {
  if (!isClosed) return "";
  const key = `${String(card.id)}::${month}`;
  const saved = db.settings?.invoiceReconciliation?.[key] || {};
  const checkedIds = new Set((saved.checkedIds || []).map(String));
  const checkedItems = items.filter((item) => checkedIds.has(String(item.id)));
  const checkedCents = checkedItems.reduce((sum, item) => sum + Math.round(Number(item.amount || 0) * 100), 0);
  const bankCents = saved.bankTotalCents != null && Number.isFinite(Number(saved.bankTotalCents)) ? Number(saved.bankTotalCents) : null;
  const deltaCents = bankCents == null ? null : bankCents - checkedCents;
  const allChecked = items.length > 0 && checkedItems.length === items.length;
  const exact = allChecked && deltaCents === 0;
  const canEdit = !authUser?.readOnly && hasFeature("expenses.edit");
  const inputs = items.map((item) => {
    const checked = checkedIds.has(String(item.id));
    return `<label class="invoice-reconcile-item ${checked ? "checked" : ""}"><input type="checkbox" data-reconcile-item="${esc(item.id)}" data-reconcile-card="${esc(card.id)}" data-reconcile-month="${esc(month)}" ${checked ? "checked" : ""} ${canEdit ? "" : "disabled"}><span><strong>${esc(item.name || "Lançamento")}</strong><small>${esc(item.category || "Despesa")}${Number(item.installments || 1) > 1 ? ` · Parcela ${esc(item.part || 1)}/${esc(item.installments)}` : ""}</small></span><b>${money(item.amount)}</b></label>`;
  }).join("");
  let status = "Informe o total cobrado pelo banco e confira os lançamentos.";
  let statusClass = "pending";
  if (bankCents != null) {
    if (exact) {
      status = "Conferência concluída: todos os itens foram marcados e o total bate com o banco.";
      statusClass = "matched";
    } else if (allChecked) {
      status = `Todos os itens conferidos. Diferença em relação ao banco: ${money(Math.abs(deltaCents) / 100)} ${deltaCents > 0 ? "a mais no banco" : "a mais nos lançamentos"}.`;
      statusClass = "mismatch";
    } else {
      status = `${checkedItems.length} de ${items.length} itens conferidos · soma marcada ${money(checkedCents / 100)} · diferença para o total do banco ${money(Math.abs(deltaCents) / 100)}.`;
      statusClass = "pending";
    }
  }
  return `<details class="invoice-reconciliation"><summary><span><strong>Conferir fatura fechada</strong><small>${items.length} lançamento(s) · estimativa ${money(estimatedTotal)}</small></span><span class="invoice-reconcile-badge ${statusClass}">${exact ? "Conferida" : "Conferir"}</span></summary><div class="invoice-reconcile-body"><p class="invoice-estimate-note">Marque cada lançamento localizado no aplicativo do banco. A conferência compara a soma marcada com o total cobrado informado por você.</p><label class="invoice-reconcile-total"><span>Total cobrado pelo banco</span><span class="invoice-reconcile-money"><span>R$</span><input type="number" min="0" step="0.01" inputmode="decimal" placeholder="0,00" aria-label="Total cobrado pelo banco" data-reconcile-total data-reconcile-card="${esc(card.id)}" data-reconcile-month="${esc(month)}" value="${bankCents == null ? "" : (bankCents / 100).toFixed(2)}" ${canEdit ? "" : "disabled"}></span></label><div class="invoice-reconcile-summary ${statusClass}" role="status" aria-live="polite"><span>${esc(status)}</span><strong>Soma marcada: ${money(checkedCents / 100)}</strong></div><div class="invoice-reconcile-list">${inputs || '<div class="empty">Esta fatura não tem lançamentos para conferir.</div>'}</div><small class="metric">A comparação usa centavos para evitar diferenças de arredondamento.</small></div></details>`;
}

function persistInvoiceReconciliation(target) {
  const cardId = String(target.dataset.reconcileCard || "");
  const month = String(target.dataset.reconcileMonth || "");
  if (!cardId || !/^\d{4}-\d{2}$/.test(month) || !db?.settings) return;
  const key = `${cardId}::${month}`;
  db.settings.invoiceReconciliation ||= {};
  const previous = db.settings.invoiceReconciliation[key] || {};
  const card = (db.cards || []).find((entry) => String(entry.id) === cardId);
  const items = card ? cardInvoicePaymentItems(cardId, month) : [];
  const checkedIds = Array.isArray(previous.checkedIds) ? previous.checkedIds.map(String) : [];
  const state = { ...previous, checkedIds };
  if (target.matches("[data-reconcile-total]")) {
    const amount = target.value === "" ? null : Number(target.value);
    if (amount != null && (!Number.isFinite(amount) || amount < 0 || amount > 100000000)) {
      toast("Informe um total válido para a fatura.");
      return;
    }
    state.bankTotalCents = amount == null ? null : Math.round(amount * 100);
  } else {
    const itemId = String(target.dataset.reconcileItem || "");
    if (!items.some((item) => String(item.id) === itemId)) return;
    state.checkedIds = target.checked
      ? [...new Set([...checkedIds, itemId])]
      : checkedIds.filter((id) => id !== itemId);
  }
  db.settings.invoiceReconciliation[key] = state;
  save();
  render();
}

if (!window.__invoiceReconciliationBound) {
  window.__invoiceReconciliationBound = true;
  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.matches("[data-reconcile-total], [data-reconcile-item]")) persistInvoiceReconciliation(target);
  });
}

function cardInvoicePaymentSummary(card, month = selected()) {
  const statement = (db.cardStatements || []).find(
      (entry) => String(entry.cardId) === String(card.id) && entry.month === month,
    ),
    items = cardInvoicePaymentItems(card.id, month),
    itemTotalCents = items.reduce((sum, item) => sum + Math.round(Number(item.amount || 0) * 100), 0),
    totalCents = Math.max(0, Math.round(Number(statement?.total ?? itemTotalCents / 100) * 100)),
    payments = (db.cardInvoicePayments || []).filter(
      (payment) => String(payment.cardId) === String(card.id) && payment.month === month,
    ),
    itemPaidCents = items.reduce((sum, item) => sum + Math.round(paid(item, month) * 100), 0),
    paymentLedgerCents = payments.reduce((sum, payment) => sum + Math.round(Number(payment.amount || 0) * 100), 0),
    paidCents = Math.min(totalCents, Math.max(itemPaidCents, paymentLedgerCents));

  return {
    card,
    month,
    items,
    payments,
    totalCents,
    paidCents,
    remainingCents: Math.max(0, totalCents - paidCents),
    creditCents: Math.max(0, Math.max(itemPaidCents, paymentLedgerCents) - totalCents),
  };
}

function localDateInputValue() {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
}

function cardInvoicePaymentDateLabel(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "Data não informada";
  return new Intl.DateTimeFormat("pt-BR").format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

function cardInvoicePaymentsSection() {
  const month = selected(),
    cards = (db.cards || []).filter((card) => {
      const summary = cardInvoicePaymentSummary(card, month);
      return summary.totalCents > 0 || summary.payments.length > 0;
    });
  if (!cards.length) return "";

  const cardRows = cards.map((card) => {
    const summary = cardInvoicePaymentSummary(card, month),
      total = summary.totalCents / 100,
      paidAmount = summary.paidCents / 100,
      remainingAmount = summary.remainingCents / 100,
      percent = summary.totalCents ? Math.min(100, (summary.paidCents / summary.totalCents) * 100) : 0,
      state = !summary.totalCents ? "Sem fatura" : remainingAmount <= 0 ? "Paga" : paidAmount > 0 ? "Parcial" : "Em aberto",
      stateClass = !summary.totalCents ? "" : remainingAmount <= 0 ? "paid" : paidAmount > 0 ? "partial" : "pending",
      paymentRows = summary.payments
        .slice()
        .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
        .map(
          (payment) =>
            '<li><span><strong>' +
            money(payment.amount) +
            '</strong><small>' +
            esc(cardInvoicePaymentDateLabel(payment.date)) +
            '</small></span><button type="button" class="mini-btn" data-action="invoice-payment-undo" data-id="' +
            esc(payment.id) +
            '" aria-label="Estornar pagamento de ' +
            esc(money(payment.amount)) +
            '">Estornar</button></li>',
        )
        .join("");

    return (
      '<article class="card-invoice-payment-card"><div class="card-invoice-payment-head"><div><span class="eyebrow">' +
      esc(monthLabel(month)) +
      '</span><h3>' +
      esc(card.name || "Cartão") +
      '</h3></div><span class="badge ' +
      stateClass +
      '">' +
      state +
      '</span></div><div class="card-invoice-payment-values"><div><small>Fatura</small><strong>' +
      money(total) +
      '</strong></div><div><small>Pago</small><strong class="positive">' +
      money(paidAmount) +
      '</strong></div><div><small>Restante</small><strong class="' +
      (remainingAmount > 0 ? "negative" : "") +
      '">' +
      money(remainingAmount) +
      '</strong></div></div><div class="card-invoice-payment-progress" role="img" aria-label="' +
      percent.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) +
      '% da fatura paga"><i style="width:' +
      percent +
      '%"></i></div>' +
      (summary.creditCents > 0
        ? '<p class="card-invoice-payment-credit">Crédito registrado: ' + money(summary.creditCents / 100) + '</p>'
        : "") +
      (summary.items.length
        ? ""
        : '<p class="card-invoice-payment-empty">Nenhum lançamento vinculado a este cartão no período.</p>') +
      (remainingAmount > 0
        ? '<button type="button" class="btn primary" data-action="invoice-payment" data-id="' +
          esc(card.id) +
          '">Registrar pagamento</button>'
        : "") +
      (remainingAmount > 0
        ? '<button type="button" class="btn secondary" data-action="invoice-payment-full" data-id="' +
          esc(card.id) +
          '">Quitar restante</button>'
        : "") +
      (paymentRows
        ? '<details class="card-invoice-payment-history"><summary>Pagamentos registrados (' +
          summary.payments.length +
          ')</summary><ul>' +
          paymentRows +
          '</ul></details>'
        : "") +
      '</article>'
    );
  });

  return (
    '<section class="card card-invoice-payments"><div class="section-head"><div><h2>Pagamento das faturas</h2><p>' +
    esc(monthLabel(month)) +
    ' · totais agrupados por cartão</p></div></div><p class="card-invoice-payment-note">O registro é somente para controle financeiro. Nenhum pagamento é enviado ao banco.</p><div class="card-invoice-payment-grid">' +
    cardRows.join("") +
    "</div></section>"
  );
}

function openCardInvoicePayment(cardId) {
  const card = (db.cards || []).find((entry) => String(entry.id) === String(cardId));
  if (!card) return;

  const summary = cardInvoicePaymentSummary(card, selected());
  if (summary.remainingCents <= 0) return;

  showModal(
    "Pagamento da fatura · " + card.name,
    '<div class="notice">Fatura de ' +
      esc(monthLabel(summary.month)) +
      ' · total <strong>' +
      money(summary.totalCents / 100) +
      '</strong> · já pago <strong>' +
      money(summary.paidCents / 100) +
      '</strong> · restante <strong>' +
      money(summary.remainingCents / 100) +
      '</strong></div><div class="field"><label for="cardInvoicePaymentAmount">Valor pago (R$)</label><input id="cardInvoicePaymentAmount" name="amount" type="number" min="0.01" max="' +
      (summary.remainingCents / 100).toFixed(2) +
      '" step="0.01" required></div><div class="field"><label for="cardInvoicePaymentDate">Data do pagamento</label><input id="cardInvoicePaymentDate" name="date" type="date" value="' +
      localDateInputValue() +
      '" required></div><p class="card-invoice-payment-note">Você pode informar um valor menor que o restante. O saldo em aberto será recalculado automaticamente.</p>',
    () => {
      const form = new FormData(document.querySelector("#modalForm")),
        amountCents = Math.round(Number(form.get("amount")) * 100),
        date = String(form.get("date") || ""),
        current = cardInvoicePaymentSummary(card, summary.month);

      if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > current.remainingCents) {
        toast("Informe um pagamento positivo que não exceda o saldo da fatura.");
        return false;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        toast("Informe a data do pagamento.");
        return false;
      }

      const payment = {
        id: crypto.randomUUID(),
        cardId: String(card.id),
        month: summary.month,
        amount: amountCents / 100,
        date,
        allocations: [],
      };
      let amountToAllocate = amountCents;
      const items = cardInvoicePaymentItems(card.id, summary.month).slice().sort((a, b) => {
        const dueOrder = String(a.due || a.month || "").localeCompare(String(b.due || b.month || ""));
        if (dueOrder) return dueOrder;
        const orderA = Number.isFinite(Number(a.ord)) ? Number(a.ord) : Number.MAX_SAFE_INTEGER,
          orderB = Number.isFinite(Number(b.ord)) ? Number(b.ord) : Number.MAX_SAFE_INTEGER;
        return orderA - orderB || String(a.name || "").localeCompare(String(b.name || ""), "pt-BR");
      });

      for (const item of items) {
        if (amountToAllocate <= 0) break;
        const itemOpenCents = Math.max(0, Math.round(remaining(item, summary.month) * 100)),
          allocatedCents = Math.min(amountToAllocate, itemOpenCents);
        if (!allocatedCents) continue;

        item.payments ||= [];
        item.payments.push({
          id: crypto.randomUUID(),
          amount: allocatedCents / 100,
          date,
          month: summary.month,
          cardInvoicePaymentId: payment.id,
        });
        if (!item.recurring) {
          item.paid = (Math.round(Number(item.paid || 0) * 100) + allocatedCents) / 100;
        }
        payment.allocations.push({ itemId: String(item.id), amount: allocatedCents / 100 });
        amountToAllocate -= allocatedCents;
      }

      db.cardInvoicePayments ||= [];
      db.cardInvoicePayments.push(payment);
      save();
      toast("Pagamento da fatura registrado");
    },
  );
}

function undoCardInvoicePayment(paymentId) {
  const payment = (db.cardInvoicePayments || []).find((entry) => String(entry.id) === String(paymentId));
  if (!payment) return;
  if (!confirm("Estornar este pagamento da fatura? Os valores vinculados aos itens também serão revertidos.")) return;

  const paymentItems = new Map((payment.allocations || []).map((allocation) => [String(allocation.itemId), allocation]));
  for (const item of db.items || []) {
    const allocation = paymentItems.get(String(item.id));
    if (!allocation) continue;
    const amountCents = Math.round(Number(allocation.amount || 0) * 100);
    item.payments = (item.payments || []).filter((entry) => entry.cardInvoicePaymentId !== payment.id);
    if (!item.recurring) {
      item.paid = Math.max(0, Math.round(Number(item.paid || 0) * 100) - amountCents) / 100;
    }
  }

  db.cardInvoicePayments = db.cardInvoicePayments.filter((entry) => entry.id !== payment.id);
  save();
  toast("Pagamento da fatura estornado");
  render();
}

const expensesPageBeforeCardInvoicePayments = expensesPage;
expensesPage = function () {
  return expensesPageBeforeCardInvoicePayments().replace(
    '<div class="section-head expense-search">',
    cardInvoicePaymentsSection() + '<div class="section-head expense-search">',
  );
};

const previousInvoicePaymentAccessFeature = accessFeatureForAction;
accessFeatureForAction = function (action, id) {
  if (action === "invoice-payment" || action === "invoice-payment-undo") return "expenses.pay";
  return previousInvoicePaymentAccessFeature(action, id);
};
