/* Installment and timeline views; shared state remains in the bridge. */
function installmentsPage() {
  normalizeItemOrder();
  let candidates = db.items
    .filter(
      (x) =>
        x.kind === "expense" &&
        (x.installments > 1 || x.recurring || inMonth(x, selected())) &&
        (!filterText ||
          [x.name, x.category, x.person].filter(Boolean).join(" ").toLowerCase().includes(filterText.toLowerCase())),
    )
    .sort((a, b) => Number(a.ord) - Number(b.ord));
  let pendingCount = candidates.filter((x) => remaining(x) > 0).length,
    paidCount = candidates.length - pendingCount;
  let arr = candidates.filter(
    (x) =>
      installmentStatusFilter === "all" ||
      (installmentStatusFilter === "pending" ? remaining(x) > 0 : remaining(x) <= 0),
  );
  let next = monthsFrom(selected(), 12).map((m) => ({
    month: m,
    items: db.items.filter((x) => x.kind === "expense" && inMonth(x, m)),
    total: db.items.filter((x) => x.kind === "expense" && inMonth(x, m)).reduce((s, x) => s + Number(x.amount || 0), 0),
  }));
  return `${welcome("Compras, parcelas e recorrências", null, "")}<div class="grid stats">${statsCard("Itens na lista", arr.length, "Compras com parcelas ou repetição", "◷")}${statsCard("Compromisso em 12 meses", money(next.reduce((s, x) => s + x.total, 0)), "Parcelas e itens recorrentes", "▥")}${statsCard("Maior parcela mensal", money(Math.max(0, ...next.map((x) => x.total))), "No horizonte projetado", "↘")}</div><section class="card"><div class="section-head"><div><h2>Previsão mês a mês</h2><p>Parcelas restantes e recorrências até 12 meses</p></div></div><div class="table-wrap"><table><thead><tr><th>Mês</th><th>Itens ativos</th><th>Despesas previstas</th><th>Acumulado</th></tr></thead><tbody>${(() => {
    let running = 0;
    return next
      .map((r) => {
        running += r.total;
        return `<tr><td>${monthLabel(r.month)}</td><td>${r.items.length}</td><td>${money(r.total)}</td><td>${money(running)}</td></tr>`;
      })
      .join("");
  })()}</tbody></table></div></section><div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Itens e parcelas</h2><p>Uma compra aparece em cada mês de vencimento · ajuste a posição ou use ↑ ↓</p></div><div class="filters"><input id="searchRows" placeholder="Buscar descrição ou pessoa" value="${esc(filterText)}"></div></div><div class="subtabs installment-status-tabs" role="tablist" aria-label="Filtrar itens por situação"><button type="button" class="${installmentStatusFilter === "pending" ? "active" : ""}" data-action="installment-status" data-id="pending" role="tab" aria-selected="${installmentStatusFilter === "pending"}">Pendentes <span>${pendingCount}</span></button><button type="button" class="${installmentStatusFilter === "paid" ? "active" : ""}" data-action="installment-status" data-id="paid" role="tab" aria-selected="${installmentStatusFilter === "paid"}">Pagos <span>${paidCount}</span></button><button type="button" class="${installmentStatusFilter === "all" ? "active" : ""}" data-action="installment-status" data-id="all" role="tab" aria-selected="${installmentStatusFilter === "all"}">Todos <span>${candidates.length}</span></button></div>${itemsTable(arr, false, true, true)}</section>`;
}
function timelinePage() {
  let months = monthsFrom(selected(), 12 + (db.settings.hiddenMonths || []).length)
      .filter((m) => !(db.settings.hiddenMonths || []).includes(m))
      .slice(0, 12),
    rows = months.map((m) => {
      let inc = typeItems("income", m).reduce((s, x) => s + Number(x.amount || 0), 0),
        exp = typeItems("expense", m),
        all = exp.reduce((s, x) => s + Number(x.amount || 0), 0),
        third = exp.filter((x) => x.person && x.person !== ownerName()).reduce((s, x) => s + Number(x.amount || 0), 0);
      return { month: m, inc, all, third, mine: all - third, balance: inc - (all - third) };
    });
  return `${welcome("Linha do tempo financeira", null, "")}<div class="notice">Projeção dos próximos 12 meses, com receitas, compromissos, reembolsos esperados e resultado líquido.</div><section class="card"><div class="section-head"><div><h2>Meses lado a lado</h2><p>Valores previstos para cada período</p></div></div><div class="table-wrap"><table><thead><tr><th>Indicador</th>${rows.map((r) => `<th>${monthLabel(r.month)}</th>`).join("")}</tr></thead><tbody><tr><td>Receitas</td>${rows.map((r) => `<td class="positive">${money(r.inc)}</td>`).join("")}</tr><tr><td>Despesas totais</td>${rows.map((r) => `<td class="negative">${money(r.all)}</td>`).join("")}</tr><tr><td>Parte de terceiros</td>${rows.map((r) => `<td>${money(r.third)}</td>`).join("")}</tr><tr><td>Sua parte</td>${rows.map((r) => `<td>${money(r.mine)}</td>`).join("")}</tr><tr><td><strong>Resultado líquido</strong></td>${rows.map((r) => `<td class="${r.balance >= 0 ? "positive" : "negative"}"><strong>${money(r.balance)}</strong></td>`).join("")}</tr></tbody></table></div></section><div class="spacer"></div><section class="card installment-card"><div class="section-head"><div><h2>Até quando vai cada parcela</h2><p>Cada barra mostra os meses em que o item cobra. Listrado: recorrente. O número é a parcela do mês.</p></div></div>${installmentCalendar(months)}</section>`;
}
function installmentColor(person = "") {
  let palette = [
    "#8dbfe6",
    "#afa2e7",
    "#f5b69e",
    "#f6dc72",
    "#93c7ed",
    "#b6a4e8",
    "#92c7e9",
    "#f1cb6b",
    "#f4a98b",
    "#8fd0bc",
  ];
  let hash = 0;
  for (let c of person) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}
function installmentCalendar(months) {
  let byId = new Map();
  for (let item of db.items.filter((x) => x.kind === "expense")) {
    let key = item.sourceId || item.seriesId || item.id;
    if (!byId.has(key)) byId.set(key, []);
    byId.get(key).push(item);
  }
  let series = [...byId.values()]
    .map((parts) => {
      parts.sort((a, b) => (a.month || "").localeCompare(b.month || ""));
      return { items: parts, first: parts[0], person: parts[0].person || ownerName() };
    })
    .filter((s) => s.items.some((x) => months.some((m) => inMonth(x, m))))
    .sort(
      (a, b) =>
        a.person.localeCompare(b.person, "pt-BR") ||
        a.first.name.localeCompare(b.first.name, "pt-BR") ||
        (a.first.month || "").localeCompare(b.first.month || ""),
    );
  if (!series.length) return '<div class="empty">Adicione compras para ver o calendário de parcelas.</div>';
  return `<div class="installment-scroll"><table class="installment-table"><thead><tr><th class="installment-label-head">${series.length} itens</th>${months.map((m) => `<th>${monthLabel(m)}</th>`).join("")}</tr></thead><tbody>${series
    .map(
      (s) =>
        `<tr><td class="installment-label"><strong>${esc(s.first.name)}</strong><small>${esc(s.person)}</small></td>${months
          .map((m) => {
            let part = s.items.find((x) => x.month === m || x.due === m || (x.recurring && x.month <= m));
            if (!part) return '<td class="installment-empty"></td>';
            let color = installmentColor(s.person),
              recurring = !!part.recurring,
              label = `${part.part || 1}/${part.installments || 1}`;
            return `<td class="installment-slot"><span class="installment-pill ${recurring ? "recurring" : ""}" style="--pill-color:${color}" title="${esc(s.first.name)} · ${monthLabel(m)} · ${money(part.amount)}${recurring ? " · recorrente" : ""}">${label}</span></td>`;
          })
          .join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
}
