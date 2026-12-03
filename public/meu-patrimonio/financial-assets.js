/* Asset and portfolio views; shared state remains in the bridge. */
function assetsPage() {
  let m = selected(),
    records = db.assets.filter((a) => a.month === m);
  let total = assetTotal(m);
  return `${welcome("Acompanhe contas, aplicações e patrimônio", null, "")}<div class="grid stats">${statsCard("Patrimônio total", money(total), "Aportes e retiradas acumulados", "◈")}${statsCard("Equivalente em dólar", `US$ ${(total / Number(db.settings.usd || 1)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, `Cotação de referência: ${money(db.settings.usd)}`, "＄")}${statsCard("Instituições", `${new Set(db.assets.map((a) => a.bank.toLowerCase())).size}`, "Com histórico registrado", "⌂")}${statsCard("Movimentações no mês", `${records.length}`, "Aportes e retiradas do período", "▤")}</div><div class="grid two-col"><section class="card"><div class="section-head"><div><h2>Movimentações patrimoniais</h2><p>Movimento do mês e saldo acumulado</p></div><button class="btn primary" data-action="add-asset">＋ Registrar movimento</button></div>${assetTable(records)}</section><section class="card"><div class="section-head"><div><h2>Cotação do dólar</h2><p>Referência diária USD/BRL</p></div></div><div class="stat-value">${money(db.settings.usd)}</div><div class="metric">${db.settings.usdDate ? `Atualizada em ${esc(db.settings.usdDate)}` : "Consultando cotação…"}</div><button class="btn secondary" data-action="refresh-usd">Atualizar cotação diária</button><div class="field"><label>1 USD em reais</label><input id="usdInput" type="number" min="0.01" step="0.0001" value="${db.settings.usd || ""}"></div><button class="btn secondary" data-action="save-usd">Salvar cotação</button><div class="notice">Referência diária, não cotação em tempo real.</div></section></div><div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Saldos acumulados por instituição</h2><p>Posição até ${monthLabel(selected())}</p></div></div>${assetSnapshotTable(selected())}</section><div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Histórico de patrimônio</h2><p>Aportes positivos e retiradas negativas acumulam mês a mês; registros independem dos lançamentos de despesas e entradas.</p></div></div>${assetHistory()}</section>`;
}

function assetTable(arr) {
  if (!arr.length)
    return '<div class="empty"><strong>Nenhum movimento neste mês</strong>Os saldos acumulados anteriores permanecem salvos.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Instituição</th><th>Aporte / retirada</th><th>Saldo acumulado</th><th class="no-print">Ações</th></tr></thead><tbody>${arr.map((a) => `<tr><td><strong>${esc(a.bank)}</strong></td><td class="${a.delta >= 0 ? "positive" : "negative"}">${a.currency === "USD" ? `US$ ${Number(a.originalAmount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}<div class="metric">${money(a.delta)} convertido à época</div>` : money(a.delta)}</td><td>${money(latestAsset(String(a.bank || "").toLowerCase(), selected()))}</td><td class="no-print"><div class="row-actions"><button class="mini-btn" data-action="edit-asset" data-id="${esc(a.id)}">Editar</button><button class="mini-btn" data-action="delete-asset" data-id="${esc(a.id)}">Excluir</button></div></td></tr>`).join("")}</tbody></table><div class="section-head" style="margin-top:14px"><strong>Total de ${monthLabel(selected())}</strong><strong>${money(assetTotal(selected()))}</strong></div></div>`;
}
function assetHistory() {
  let ms = [...new Set(db.assets.map((a) => a.month))].sort().reverse().slice(0, 6);
  if (!ms.length) return '<div class="empty">Histórico aparecerá quando os saldos forem cadastrados.</div>';
  let banks = [...new Set(db.assets.map((a) => a.bank))];
  return `<div class="table-wrap"><table><thead><tr><th>Mês</th>${banks.map((b) => `<th>${esc(b)}</th>`).join("")}<th>Total</th></tr></thead><tbody>${ms
    .map((m) => {
      let vals = banks.map((b) => latestAsset(b.toLowerCase(), m)),
        sum = vals.reduce((s, v) => s + v, 0);
      return `<tr><td>${monthLabel(m)}</td>${vals.map((v) => `<td>${money(v)}</td>`).join("")}<td><strong>${money(sum)}</strong></td></tr>`;
    })
    .join("")}</tbody></table></div>`;
}
function assetSnapshotTable(m) {
  let banks = [...new Set(db.assets.map((a) => a.bank))];
  if (!banks.length) return '<div class="empty">Cadastre uma instituição para iniciar o acompanhamento.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Banco ou instituição</th><th>Saldo acumulado</th><th>Equivalente em USD</th></tr></thead><tbody>${banks
    .map((b) => {
      let v = latestAsset(b.toLowerCase(), m);
      return `<tr><td>${esc(b)}</td><td>${money(v)}</td><td>US$ ${(v / Number(db.settings.usd || 1)).toFixed(2)}</td></tr>`;
    })
    .join(
      "",
    )}<tr><td><strong>Total</strong></td><td><strong>${money(assetTotal(m))}</strong></td><td><strong>US$ ${(assetTotal(m) / Number(db.settings.usd || 1)).toFixed(2)}</strong></td></tr></tbody></table></div>`;
}
