/* Collections and invoices domain; state persistence remains in bridge. */
function monthStats(month) {
  let items = typeItems("expense", month),
    groups = {};
  for (let person of new Set([...db.people, ...items.map((x) => x.person || ownerName())]))
    groups[person] = { items: [], total: 0, received: 0, open: 0 };
  for (let item of items) {
    let group = groups[item.person || ownerName()];
    group.items.push(item);
    group.total += Number(item.amount) || 0;
    if (Array.isArray(item.reimbursements))
      group.received += item.reimbursements
        .filter((r) => (r.month || String(r.date || "").slice(0, 7)) === month)
        .reduce((s, r) => s + Number(r.amount || 0), 0);
    else if (!item.recurring) group.received += Number(item.reimbursed) || 0;
  }
  for (let r of db.reimbursements || [])
    if (r.month === month) {
      groups[r.person] ||= { items: [], total: 0, received: 0, open: 0 };
      groups[r.person].received += Number(r.unallocated ?? r.amount) || 0;
    }
  let open = 0,
    third = 0;
  for (let [person, g] of Object.entries(groups)) {
    g.open = Math.max(0, Math.round((g.total - g.received) * 100) / 100);
    if (person !== ownerName()) {
      open += g.open;
      third += g.total;
    }
  }
  let bills = db.bills.filter((b) => b.month === month),
    billTotal = bills.reduce((s, b) => s + Number(b.amount || 0), 0),
    embedded = items
      .filter((x) => x.person !== ownerName() && db.peopleInBill.includes(x.person))
      .reduce((s, x) => s + Number(x.amount || 0), 0);
  return {
    items,
    groups,
    open,
    third,
    bills,
    billTotal,
    physicalOwner: Math.max(
      0,
      bills.filter((b) => /f[ií]sico/i.test(b.name)).reduce((s, b) => s + Number(b.amount || 0), 0) - embedded,
    ),
  };
}
function sharedBillsPage() {
  let stats = monthStats(selected()),
    groups = Object.entries(stats.groups).filter(([person]) => person !== ownerName()),
    received = groups.reduce((sum, [, group]) => sum + group.received, 0),
    all = stats.items.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    paidBills = stats.bills.filter((b) => b.paid).reduce((sum, b) => sum + Number(b.amount || 0), 0);
  return `${welcome("Faturas e valores a receber", null, "")}<div class="grid stats">${statsCard("Compras do mês", money(all), "Itens e parcelas ativos", "▣")}${statsCard("Faturas pagas", money(paidBills), "Pagamentos confirmados", "✓", "positive")}${statsCard("Recebido de terceiros", money(received), "Reembolsos registrados", "↗", "positive")}${statsCard("Ainda a receber", money(stats.open), "Saldo em aberto por pessoa", "◷", "negative")}</div><section class="card"><div class="section-head"><div><h2>Consolidado por pessoa</h2><p>${monthLabel(selected())} · previsto, recebido e pendente</p></div><button class="btn secondary" data-action="print">Exportar PDF</button></div>${groups.length ? `<div class="table-wrap reimbursements-table"><table><thead><tr><th>Pessoa</th><th>Modelo de cobrança</th><th>Previsto</th><th>Recebido</th><th>Em aberto</th><th>Ações</th></tr></thead><tbody>${groups.map(([person, g]) => `<tr><td><strong>${esc(person)}</strong></td><td>${db.peopleInBill.includes(person) ? "Dentro da sua fatura" : "Paga por conta própria"}</td><td>${money(g.total)}</td><td>${money(g.received)}</td><td class="negative">${money(g.open)}</td><td><div class="row-actions reimbursement-actions">${g.open > 0 ? g.items.map((item) => `<button class="mini-btn" data-action="reimburse" data-id="${esc(item.id)}">Receber ${esc(item.name)}</button>`).join("") : ""}</div></td></tr>`).join("")}</tbody></table></div><div class="spacer"></div>${itemsTable(shareRows(selected()))}` : '<div class="empty">Nenhuma despesa atribuída a terceiros neste mês.</div>'}</section>`;
}

function openReimburse(id) {
  let item = db.items.find((x) => x.id === id);
  if (!item) return;
  let month = selected(),
    group = monthStats(month).groups[item.person];
  showModal(
    "Registrar recebimento",
    `<p>${esc(item.person)} · saldo do mês ${money(group.open)}</p><div class="field"><label>Valor recebido (R$)</label><input name="amount" required type="number" min="0.01" max="${group.open}" step="0.01"></div>`,
    () => {
      let amount = Number(new FormData(document.querySelector("#modalForm")).get("amount"));
      if (!Number.isFinite(amount) || amount <= 0 || amount > monthStats(month).groups[item.person].open) {
        toast("Valor acima do saldo do mês");
        return false;
      }
      db.reimbursements.push({ id: crypto.randomUUID(), person: item.person, month, amount, unallocated: amount });
      save();
      toast("Recebimento registrado");
    },
  );
}
function faturasPage() {
  let html = sourceFaturasPage();
  return html
    .replace("<h2>Faturas do sistema anterior</h2>", "<h2>Faturas</h2>")
    .replace(`<p>Registros importados de ${monthLabel(selected())}</p>`, `<p>${monthLabel(selected())}</p>`);
}

function openBill(id) {
  let bill = db.bills.find((b) => b.id === id);
  showModal(
    bill ? "Editar fatura" : "Adicionar fatura",
    `<div class="field"><label>Nome</label><input name="name" required value="${esc(bill?.name || "")}"></div><div class="field"><label>Valor (R$)</label><input name="amount" type="number" min="0" step="0.01" required value="${bill?.amount ?? ""}"></div><div class="field"><label>Mês</label><input name="month" type="month" required value="${bill?.month || selected()}"></div>`,
    () => {
      let fields = Object.fromEntries(new FormData(document.querySelector("#modalForm"))),
        value = {
          id: bill?.id || crypto.randomUUID(),
          name: fields.name,
          amount: Number(fields.amount),
          month: fields.month,
          paid: bill?.paid || false,
        };
      if (bill) Object.assign(bill, value);
      else db.bills.push(value);
      save();
    },
  );
}
function deleteBill(id) {
  if (confirm("Excluir esta fatura?")) {
    db.bills = db.bills.filter((b) => b.id !== id);
    save();
    render();
  }
}
function nextVisibleMonth(month) {
  let hidden = db.settings.hiddenMonths || [];
  for (let i = 0; i <= hidden.length; i++) {
    let candidate = monthsFrom(month, i + 1)[i];
    if (!hidden.includes(candidate)) return candidate;
  }
  return month;
}
function monthSettled(month) {
  let s = monthStats(month);
  return (
    s.bills.every((b) => b.paid) &&
    s.open <= 0.005 &&
    s.items
      .filter((x) => (x.person || ownerName()) === ownerName())
      .every((x) => s.bills.length || remaining(x, month) <= 0.005)
  );
}
function hideMonth() {
  let month = selected();
  if (!monthSettled(month)) {
    toast("Só é possível excluir um mês completamente quitado.");
    return;
  }
  openDeleteConfirm({
    title: "Excluir mês quitado?",
    description: monthLabel(month),
    name: month,
    meta: "Dados preservados",
    warning: "O mês poderá ser restaurado em Ajustes.",
    button: "Excluir mês",
    onConfirm: () => {
      if (!monthSettled(month)) {
        toast("Mês não quitado. Exclusão bloqueada.");
        return;
      }
      db.settings.hiddenMonths = [...new Set([...(db.settings.hiddenMonths || []), month])];
      monthInput.value = nextVisibleMonth(month);
      save();
      render();
    },
  });
}
function restoreMonth(month) {
  db.settings.hiddenMonths = (db.settings.hiddenMonths || []).filter((m) => m !== month);
  monthInput.value = month;
  save();
  render();
}
function movePerson(index, direction) {
  let other = index + direction;
  if (other < 0 || other >= db.people.length) return;
  [db.people[index], db.people[other]] = [db.people[other], db.people[index]];
  save();
  render();
}
function moveItem(id, direction) {
  let index = db.items.findIndex((x) => x.id === id),
    other = index + direction;
  if (index < 0 || other < 0 || other >= db.items.length) return;
  [db.items[index], db.items[other]] = [db.items[other], db.items[index]];
  save();
  render();
}

function sourceSharedBillsPage() {
  let third = shareRows(selected()),
    groups = {};
  third.forEach((x) => {
    let k = x.person;
    groups[k] ||= { items: [], total: 0, reimbursed: 0 };
    groups[k].items.push(x);
    groups[k].total += Number(x.amount || 0);
    groups[k].reimbursed += Number(x.reimbursed || 0);
  });
  (db.reimbursements || [])
    .filter((r) => r.month === selected() && Number(r.unallocated || 0) > 0)
    .forEach((r) => {
      groups[r.person] ||= { items: [], total: 0, reimbursed: 0 };
      groups[r.person].reimbursed += Number(r.unallocated || 0);
    });
  let exp = typeItems("expense"),
    invoices = (db.bills || []).filter((b) => b.month === selected()),
    all = exp.reduce((s, x) => s + Number(x.amount || 0), 0),
    paidBills = invoices.length
      ? invoices.filter((b) => b.paid).reduce((s, b) => s + Number(b.amount || 0), 0)
      : exp.reduce((s, x) => s + paid(x), 0),
    total = third.reduce((s, x) => s + Number(x.amount || 0), 0),
    received = Object.values(groups).reduce((s, g) => s + g.reimbursed, 0),
    open = Object.values(groups).reduce((s, g) => s + Math.max(0, g.total - g.reimbursed), 0);
  let table = Object.keys(groups).length
    ? `<div class="table-wrap"><table><thead><tr><th>Pessoa</th><th>Modelo de cobrança</th><th>Previsto</th><th>Recebido</th><th>Em aberto</th><th>Ações</th></tr></thead><tbody>${Object.entries(
        groups,
      )
        .map(
          ([name, g]) =>
            `<tr><td><strong>${esc(name)}</strong></td><td>${(db.peopleInBill || []).includes(name) ? "Dentro da sua fatura" : "Paga por conta própria"}</td><td>${money(g.total)}</td><td>${money(g.reimbursed)}</td><td class="negative">${money(Math.max(0, g.total - g.reimbursed))}</td><td><div class="row-actions">${g.items
              .filter((x) => Number(x.reimbursed || 0) < Number(x.amount || 0))
              .map(
                (x) =>
                  `<button class="mini-btn" data-action="reimburse" data-id="${esc(x.id)}">Receber ${esc(x.name)}</button>`,
              )
              .join(" ")}</div></td></tr>`,
        )
        .join("")}</tbody></table></div><div class="spacer"></div>${itemsTable(third)}`
    : '<div class="empty">Nenhuma despesa atribuída a terceiros neste mês. Cadastre a pessoa responsável ao lançar uma compra.</div>';
  return `${welcome("Faturas e valores a receber", null, "")}<div class="grid stats">${statsCard("Compras do mês", money(all), "Itens e parcelas ativos", "▣")}${statsCard("Faturas pagas", money(paidBills), "Pagamentos confirmados no portal antigo", "✓", "positive")}${statsCard("Recebido de terceiros", money(received), "Reembolsos registrados", "↗", "positive")}${statsCard("Ainda a receber", money(open), "Saldo em aberto por pessoa", "◷", "negative")}</div><section class="card"><div class="section-head"><div><h2>Consolidado por pessoa</h2><p>${monthLabel(selected())} · previsto, recebido e pendente</p></div><button class="btn secondary" data-action="print">Exportar PDF</button></div>${table}</section>`;
}
function sourceFaturasPage() {
  let bills = (db.bills || []).filter((b) => b.month === selected());
  return `${sharedBillsPage()}${bills.length ? `<div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Faturas do sistema anterior</h2><p>Registros importados de ${esc(monthLabel(selected()))}</p></div></div><div class="table-wrap"><table><thead><tr><th>Fatura</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Ação</th></tr></thead><tbody>${bills.map((b) => `<tr><td><strong>${esc(b.name)}</strong></td><td>${esc(monthLabel(b.month))}</td><td>${money(b.amount)}</td><td><span class="badge ${b.paid ? "paid" : "pending"}">${b.paid ? "Paga" : "Pendente"}</span></td><td><button class="mini-btn" data-action="toggle-bill" data-id="${esc(b.id)}">${b.paid ? "Marcar pendente" : "Marcar paga"}</button></td></tr>`).join("")}</tbody></table></div></section>` : ""}`;
}
