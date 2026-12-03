/* Financial view domain extracted from app.js; shared state remains in the bridge. */
const donutPalette = [
  "#c39d60",
  "#80c5ac",
  "#80a9d6",
  "#d88a91",
  "#a995d8",
  "#d9b85f",
  "#86b8c2",
  "#d39776",
  "#97b58b",
  "#b484a6",
];
function donutColor(name) {
  let hash = Array.from(String(name || "")).reduce((n, c) => n + c.codePointAt(0), 0);
  return donutPalette[hash % donutPalette.length];
}
function donutReport(title, subtitle, values, total) {
  let rows = values.filter(([, amount]) => Number(amount) > 0).sort((a, b) => b[1] - a[1]),
    sum = Number(total || 0),
    cursor = 0,
    stops = rows.map(([label, amount]) => {
      let start = cursor,
        pct = sum ? (amount / sum) * 100 : 0;
      cursor += pct * 3.6;
      return `${donutColor(label)} ${start}deg ${cursor}deg`;
    }),
    gradient = rows.length ? `conic-gradient(${stops.join(",")})` : "conic-gradient(#454b59 0deg 360deg)";
  return `<section class="card distribution-card"><div class="section-head"><div><h2>${esc(title)} em ${monthLabel(selected())}</h2><p>${esc(subtitle)}</p></div></div>${rows.length ? `<div class="distribution-layout"><div class="distribution-donut-wrap"><div class="distribution-donut" role="img" aria-label="${esc(title)}: ${money(sum)} no total" style="background:${gradient}"><div class="distribution-hole"><span>Total do mês</span><strong>${money(sum)}</strong></div></div></div><div class="distribution-legend">${rows.map(([label, amount]) => `<div class="distribution-legend-row"><i style="--slice-color:${donutColor(label)}"></i><span>${esc(label)}</span><strong>${money(amount)}</strong><small>${sum ? ((100 * amount) / sum).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "0,0"}%</small></div>`).join("")}</div></div><p class="distribution-foot">Soma das despesas ativas em ${monthLabel(selected())}. O gráfico acompanha o mês selecionado e os lançamentos cadastrados.</p>` : '<div class="empty">Sem despesas para este período.</div>'}</section>`;
}
function reportsPage() {
  let t = totals(),
    inc = typeItems("income"),
    exp = typeItems("expense"),
    cats = {},
    people = {},
    expenseTotal = exp.reduce((s, x) => s + Number(x.amount || 0), 0);
  exp.forEach((x) => {
    let category = x.category || "Sem categoria",
      person = x.person || ownerName();
    cats[category] = (cats[category] || 0) + Number(x.amount || 0);
    people[person] = (people[person] || 0) + Number(x.amount || 0);
  });
  return `${welcome("Relatórios financeiros", null, "")}<div class="welcome no-print" style="margin-top:-10px"><p>Resumo estruturado por mês, pessoa e categoria. Use Imprimir para salvar como PDF.</p><button class="btn primary" data-action="print">⇩ Exportar PDF</button></div><div class="grid stats">${statsCard("Entradas", money(inc.reduce((s, x) => s + x.amount, 0)), "Total previsto no mês", "↗", "positive")}${statsCard("Despesas", money(expenseTotal), "Total previsto no mês", "↘", "negative")}${statsCard("Saldo", money(t.bal), "Previsto após compromissos", "◒", t.bal >= 0 ? "positive" : "negative")}${statsCard("Patrimônio", money(t.assets), "Posição selecionada", "◈")}</div>${donutReport("Quanto cada um gastou", "Fatia percentual de cada pessoa no total de compras e assinaturas ativas.", Object.entries(people), expenseTotal)}${donutReport("Gasto por categoria", "Fatia percentual de cada categoria no total de compras e assinaturas ativas.", Object.entries(cats), expenseTotal)}<div class="grid two-col"><section class="card"><div class="section-head"><div><h2>Detalhamento por categoria</h2><p>${monthLabel(selected())} · valor, quantidade e participação</p></div></div>${
    Object.keys(cats).length
      ? `<div class="table-wrap"><table><thead><tr><th>Categoria</th><th>Quantidade</th><th>Total</th><th>% despesas</th></tr></thead><tbody>${Object.entries(
          cats,
        )
          .sort((a, b) => b[1] - a[1])
          .map(
            ([k, v]) =>
              `<tr><td>${esc(k)}</td><td>${exp.filter((x) => (x.category || "Sem categoria") === k).length}</td><td>${money(v)}</td><td>${expenseTotal ? ((100 * v) / expenseTotal).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "0,0"}%</td></tr>`,
          )
          .join("")}</tbody></table></div>`
      : '<div class="empty">Sem despesas para este período.</div>'
  }</section><section class="card"><div class="section-head"><div><h2>Fluxo de caixa</h2><p>Itens cadastrados no período</p></div></div>${itemsTable([...inc, ...exp])}</section></div><div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Posição patrimonial</h2><p>Saldo acumulado por instituição até ${monthLabel(selected())}</p></div></div>${assetSnapshotTable(selected())}</section>`;
}
