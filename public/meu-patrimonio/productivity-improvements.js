/* Onboarding, dashboard preferences, safe CSV import preview, and compact mobile tables. */
const productivityHomeBase = enhancedHome;
function productivitySetupState() {
  return db.settings.setupChecklist || (db.settings.setupChecklist = {});
}
function productivitySetupSteps() {
  const state = productivitySetupState();
  return [
    { id: "people", title: "Pessoas e rateio", page: "ajustes", done: state.people || (db.people || []).length > 1, hint: "Cadastre as pessoas que participam das despesas." },
    { id: "categories", title: "Categorias", page: "ajustes", done: state.categories, hint: "Revise as categorias usadas nos lançamentos." },
    { id: "cards", title: "Cartões", page: "faturas", done: (db.cards || []).length > 0, hint: "Cadastre cartões e os dias de fechamento e vencimento." },
    { id: "income", title: "Renda", page: "receber", done: (db.items || []).some(item => item.kind === "income"), hint: "Registre sua renda para contextualizar os indicadores." },
    { id: "budget", title: "Orçamento", page: "orcamento", done: Object.keys(db.settings.monthlyBudgets?.[selected()] || {}).length > 0, hint: "Defina limites por categoria para acompanhar o mês." },
  ];
}
function productivityOnboardingCard() {
  if (authUser?.readOnly) return "";
  if (typeof isBusinessProfile === "function" && isBusinessProfile()) return "";
  if (db.settings.setupChecklistDismissed) return "";
  const steps = productivitySetupSteps(), done = steps.filter(step => step.done).length;
  if (done === steps.length) return "";
  return `<section class="card setup-checklist"><div class="section-head"><div><span class="eyebrow">PRIMEIROS PASSOS</span><h3>Configure seu espaço financeiro</h3><p>Um roteiro curto para deixar os indicadores mais úteis para sua rotina.</p></div><button type="button" class="mini-btn" data-setup-dismiss>Dispensar</button></div><div class="setup-progress"><span style="width:${Math.round(done / steps.length * 100)}%"></span></div><small class="metric">${done} de ${steps.length} etapas concluídas</small><div class="setup-steps">${steps.map(step => `<div class="setup-step ${step.done ? "is-done" : ""}"><span class="setup-check" aria-hidden="true">${step.done ? "✓" : "○"}</span><span><strong>${esc(step.title)}</strong><small>${esc(step.hint)}</small></span>${step.done ? '<span class="setup-complete">Concluído</span>' : `<button type="button" class="mini-btn" data-page="${step.page}" data-setup-open="${step.id}">Abrir</button>${step.id === "categories" ? `<button type="button" class="mini-btn" data-setup-complete="${step.id}">Marcar concluído</button>` : ""}`}</div>`).join("")}</div></section>`;
}
function productivityDashboardPreferences() {
  if (authUser?.readOnly) return "";
  const visible = db.settings.homeWidgets || { safeSpend: true, bestCard: true, installments: true, comparison: true };
  const options = [["safeSpend", "Gasto seguro diário"], ["bestCard", "Melhor dia de compra"], ["installments", "Parcelas próximas do fim"], ["comparison", "Comparativo de despesas"]];
  return `<details class="card dashboard-preferences"><summary>Personalizar indicadores da tela inicial</summary><p class="metric">Escolha o que aparece primeiro na Início. Os recursos continuam disponíveis nas respectivas abas.</p><div class="dashboard-widget-options">${options.map(([id, label]) => `<label><input type="checkbox" data-home-widget="${id}" ${visible[id] !== false ? "checked" : ""}> <span>${label}</span></label>`).join("")}</div></details>`;
}
enhancedHome = function () {
  let html = productivityHomeBase();
  if (typeof isBusinessProfile === "function" && isBusinessProfile()) return html;
  const insertion = `${productivityOnboardingCard()}<section class="card home-actionable"><div class="section-head"><div><span class="eyebrow">PENDÊNCIAS ACIONÁVEIS</span><h3>O que merece sua atenção</h3></div></div>${productivityActionableMarkup()}</section>${productivityDashboardPreferences()}`;
  return `${html}${insertion}`;
};
function productivityActionableMarkup() {
  const uncategorized = (db.items || []).filter(item => item.kind === "expense" && inMonth(item) && !String(item.category || "").trim());
  const openShares = typeof monthStats === "function" ? Object.entries(monthStats(selected()).groups || {}).filter(([person, group]) => person !== ownerName() && Number(group.open) > 0) : [];
  const rows = [];
  const invitations = businessWorkspaceCatalog?.invitations || [];
  if (invitations.length) rows.push(`<div class="home-action-row"><span><strong>${invitations.length} convite(s) empresarial(is) aguardando resposta</strong><small>Confira a empresa e a função antes de aceitar.</small></span><button type="button" class="mini-btn" data-page="empresas">Ver convites</button></div>`);
  if (selected() === isoMonth(new Date()) && typeof cardInvoicePaymentSummary === "function") {
    const today = new Date(), dueSoon = (db.cards || []).flatMap(card => {
      const dueDay = Number(card.dueDay), due = new Date(today.getFullYear(), today.getMonth(), dueDay);
      const days = Math.ceil((new Date(due.getFullYear(), due.getMonth(), due.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
      if (!Number.isInteger(dueDay) || days < 0 || days > 7) return [];
      try {
        const summary = cardInvoicePaymentSummary(card, selected());
        return summary.remainingCents > 0 ? [{ card, due, days, amount: summary.remainingCents / 100 }] : [];
      } catch { return []; }
    });
    for (const invoice of dueSoon) rows.push(`<div class="home-action-row"><span><strong>Fatura de ${esc(invoice.card.name)} vence ${invoice.days === 0 ? "hoje" : `em ${invoice.days} dia(s)`}</strong><small>Saldo aberto estimado: ${money(invoice.amount)} · confira o valor no aplicativo do cartão.</small></span><button type="button" class="mini-btn" data-page="faturas">Ver faturas</button></div>`);
  }
  if (uncategorized.length) rows.push(`<div class="home-action-row"><span><strong>${uncategorized.length} despesa(s) sem categoria</strong><small>Classifique para melhorar seus relatórios e orçamento.</small></span><button type="button" class="mini-btn" data-page="despesas">Revisar</button></div>`);
  if (openShares.length) rows.push(`<div class="home-action-row"><span><strong>${openShares.length} pessoa(s) com valor a receber</strong><small>Confira os acertos pendentes de ${esc(monthLabel(selected()))}.</small></span><button type="button" class="mini-btn" data-page="cobrancas">Ver cobranças</button></div>`);
  const queueKey = typeof accountRow === "string" ? `cdm-pending-state-${accountRow}` : "";
  if (queueKey && localStorage.getItem(queueKey)) rows.push(`<div class="home-action-row sync-action-row"><span><strong>Há alterações aguardando sincronização</strong><small>O envio à nuvem ainda não foi confirmado para este perfil.</small></span><button type="button" class="mini-btn" data-sync-now>Sincronizar</button></div>`);
  return rows.length ? rows.join("") : '<div class="empty home-action-empty">Nenhuma pendência acionável identificada neste mês.</div>';
}
const productivitySafeSpendBase = enhancementSafeSpendCard;
enhancementSafeSpendCard = function () {
  const today = new Date(), month = selected();
  if (month !== isoMonth(today)) return "";
  const budgets = db.settings.monthlyBudgets?.[month] || {};
  const limits = Object.entries(budgets).map(([category, value]) => [category, Math.max(0, Number(value) || 0)]).filter(([, value]) => value > 0);
  const totalLimit = limits.reduce((sum, [, value]) => sum + value, 0);
  if (!totalLimit) return productivitySafeSpendBase();
  const categories = new Set(limits.map(([category]) => category));
  const budgetedItems = typeItems("expense", month).filter(item => categories.has(item.category || "Sem categoria"));
  const spent = budgetedItems.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const daysLeft = Math.max(1, new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate() + 1);
  const available = totalLimit - spent, exceeded = available < 0;
  return `<section class="card daily-safe-spend"><div><span class="eyebrow">GASTO SEGURO DIÁRIO</span><h3 class="${exceeded ? "negative" : ""}">${money(Math.max(0, available) / daysLeft)} <small>por dia</small></h3><p>${exceeded ? `As categorias orçadas ultrapassaram os limites em ${money(-available)}.` : `${money(available)} restantes nos limites configurados`} · ${daysLeft} dia(s), incluindo hoje. Considera somente categorias com limite e lançamentos comprometidos deste mês (${budgetedItems.length} item(ns)).</p></div><button class="btn secondary" data-page="orcamento">Ver orçamento</button></section>`;
};
function productivityApplyWidgetVisibility() {
  const visible = db.settings.homeWidgets || {};
  const selectors = { safeSpend: ".daily-safe-spend", bestCard: ".best-card-panel", installments: ".installment-radar", comparison: ".month-category-comparison" };
  for (const [id, selector] of Object.entries(selectors)) document.querySelectorAll(selector).forEach(node => { node.hidden = visible[id] === false; });
}
function productivityLabelTables(root = document) {
  root.querySelectorAll(".table-wrap table").forEach(table => {
    const labels = [...table.querySelectorAll("thead th")].map(th => th.textContent.trim());
    table.querySelectorAll("tbody tr").forEach(row => [...row.cells].forEach((cell, index) => {
      if (labels[index]) cell.dataset.mobileLabel = labels[index];
    }));
    if (table.querySelector("[data-select-all]")) {
      const bulk = table.closest(".table-wrap")?.previousElementSibling;
      if (bulk?.classList.contains("bulk-actions") && !bulk.querySelector(".mobile-select-all")) {
        const label = document.createElement("label");
        label.className = "mobile-select-all";
        label.innerHTML = '<input type="checkbox" data-select-all aria-label="Selecionar todos os itens visíveis"> <span>Selecionar tudo</span>';
        bulk.prepend(label);
      }
    }
  });
}
const productivityRenderBase = render;
render = function () {
  const result = productivityRenderBase();
  productivityApplyWidgetVisibility();
  productivityLabelTables(document.querySelector("#content") || document);
  productivityRestoreImportUndo();
  return result;
};
document.addEventListener("click", event => {
  const complete = event.target.closest("[data-setup-complete]");
  if (complete) {
    productivitySetupState()[complete.dataset.setupComplete] = true;
    save(); render();
    return;
  }
  if (event.target.closest("[data-setup-dismiss]")) {
    db.settings.setupChecklistDismissed = true; save(); render(); return;
  }
  const undo = event.target.closest("[data-undo-csv-import]");
  if (undo) {
    event.preventDefault(); event.stopImmediatePropagation();
    if (authUser?.readOnly) { toast("Importação e desfazer estão desativados no modo somente para consulta."); return; }
    if (!window.productivityCsvUndo || Date.now() - window.productivityCsvUndo.at > 10 * 60 * 1000) { window.productivityCsvUndo = null; toast("O prazo para desfazer esta importação terminou."); render(); return; }
    db = window.productivityCsvUndo.previous;
    window.productivityCsvUndo = null;
    save(); render(); toast("Importação desfeita; estado anterior restaurado.");
  }
  const sync = event.target.closest("[data-sync-now]");
  if (sync) {
    event.preventDefault(); event.stopImmediatePropagation();
    if (typeof flushPendingState !== "function") { toast("Não foi possível localizar a fila de sincronização."); return; }
    sync.disabled = true;
    flushPendingState().then(() => {
      const queueKey = `cdm-pending-state-${accountRow}`;
      if (localStorage.getItem(queueKey)) toast("A sincronização ainda está pendente. Verifique a conexão e tente novamente.");
      else { toast("Alterações sincronizadas."); render(); }
    }).catch(() => toast("Não foi possível sincronizar. Tente novamente quando a conexão estiver estável.")).finally(() => { if (sync.isConnected) sync.disabled = false; });
  }
}, true);
document.addEventListener("change", event => {
  const widget = event.target.closest("[data-home-widget]");
  if (widget) {
    db.settings.homeWidgets = { safeSpend: true, bestCard: true, installments: true, comparison: true, ...(db.settings.homeWidgets || {}), [widget.dataset.homeWidget]: widget.checked };
    save(); productivityApplyWidgetVisibility();
    return;
  }
  const file = event.target;
  if (!file.matches?.("#importFile") || !file.files?.[0] || !/\.csv$/i.test(file.files[0].name)) return;
  event.preventDefault(); event.stopImmediatePropagation();
  productivityPreviewCsv(file.files[0]).finally(() => { file.value = ""; });
}, true);
function productivityCsvDuplicateCount(text) {
  const lines = parseCsv(text);
  if (lines.length < 2) return 0;
  const headers = lines.shift().map(normalizeHeader), find = (...names) => headers.findIndex(h => names.some(n => h.includes(n)));
  const ix = { name: find("descricao", "nome", "item", "lancamento"), amount: find("valorparcela", "valortotal", "valor", "amount"), month: find("mesreferencia", "mes", "competencia", "vencimento", "month"), kind: find("tipo"), person: find("pessoa", "responsavel", "quem"), parts: find("parcelas", "parcelamento"), part: find("parcelaatual", "parcela") };
  if (ix.name < 0 || ix.amount < 0) return 0;
  const seen = new Set((db.items || []).map(item => `${item.kind}|${item.name}|${item.month}|${item.part || 1}|${item.person || ""}`));
  let duplicates = 0;
  for (const row of lines) {
    const get = key => ix[key] >= 0 ? String(row[ix[key]] || "").trim() : "";
    const name = get("name"), amount = parseMoneyValue(get("amount"));
    if (!name || !amount) continue;
    const kind = /receita|entrada|renda|income/i.test(get("kind")) ? "income" : "expense";
    const month = parseMonthValue(get("month")), parts = Math.max(1, Number(get("parts")) || 1), first = Math.min(parts, Math.max(1, Number(get("part")) || 1));
    monthsFrom(month, parts - first + 1).forEach((m, offset) => {
      const part = first + offset, key = `${kind}|${name}|${m}|${part}|${get("person") || ownerName()}`;
      if (seen.has(key)) duplicates++;
      else seen.add(key);
    });
  }
  return duplicates;
}
async function productivityPreviewCsv(file) {
  try {
    const text = await file.text(), before = db, snapshot = JSON.parse(JSON.stringify(db));
    let newCount = 0, duplicateCount = productivityCsvDuplicateCount(text), sample = [];
    try {
      db = JSON.parse(JSON.stringify(snapshot));
      const oldIds = new Set((db.items || []).map(item => String(item.id)));
      newCount = importCsv(text);
      sample = db.items.filter(item => !oldIds.has(String(item.id))).slice(0, 6);
    } finally { db = before; }
    if (!newCount) { toast(duplicateCount ? "O CSV não trouxe novos registros: os itens válidos já existem." : "Nenhum lançamento novo válido encontrado no CSV."); return; }
    showModal("Prévia da importação CSV", `<div class="notice import-preview-summary"><strong>${newCount} lançamento(s) serão adicionados</strong><br>${duplicateCount ? `${duplicateCount} possível(is) duplicata(s) serão ignorados.` : "Nenhuma duplicata exata foi identificada."} Os dados atuais não serão substituídos.</div><div class="table-wrap"><table><thead><tr><th>Descrição</th><th>Categoria</th><th>Competência</th><th>Valor</th></tr></thead><tbody>${sample.map(item => `<tr><td>${esc(item.name)}</td><td>${esc(item.category || "—")}</td><td>${esc(monthLabel(item.month))}</td><td>${money(item.amount)}</td></tr>`).join("")}</tbody></table></div>${newCount > sample.length ? `<small class="metric">Mostrando ${sample.length} de ${newCount} lançamentos.</small>` : ""}<p class="metric">A prévia não altera os dados. Você pode cancelar sem gravar o arquivo.</p>`, () => {
      const previous = JSON.parse(JSON.stringify(db));
      const count = importCsv(text);
      if (!count) { toast("Nenhum lançamento novo para importar."); return; }
      window.productivityCsvUndo = { previous, at: Date.now() };
      save(); toast(`${count} lançamento(s) importado(s). Você pode desfazer por 10 minutos.`);
    });
  } catch (error) { toast(error.message || "Não foi possível ler o CSV."); }
}
function productivityRestoreImportUndo() {
  const file = document.querySelector("#importFile");
  if (!file || authUser?.readOnly || !window.productivityCsvUndo || Date.now() - window.productivityCsvUndo.at > 10 * 60 * 1000) return;
  if (file.parentElement.querySelector("[data-undo-csv-import]")) return;
  const button = document.createElement("button"); button.type = "button"; button.className = "mini-btn undo-import-btn"; button.dataset.undoCsvImport = "true"; button.textContent = "↶ Desfazer última importação CSV";
  file.insertAdjacentElement("afterend", button);
}
let productivityAdminPage = 0;
const productivityAdminPageSize = 25;
let productivityAdminQuery = "";
function productivityAdminToolbar() {
  return `<div class="access-list-toolbar"><label class="field"><span>Buscar nesta página por nome ou e-mail</span><input id="accessListSearch" type="search" value="${esc(productivityAdminQuery)}" placeholder="Digite para filtrar até 50 contas"></label><span id="accessListCount" class="metric"></span></div><nav class="access-list-pagination" aria-label="Páginas de acessos"><button type="button" class="mini-btn" data-access-page="-1">← Anterior</button><span id="accessListPage" class="metric"></span><button type="button" class="mini-btn" data-access-page="1">Próxima →</button></nav>`;
}
function productivityApplyAdminPage() {
  if (page !== "admin") return;
  const rows = [...document.querySelectorAll("#accessRows .access-row")], query = productivityAdminQuery.trim().toLocaleLowerCase("pt-BR");
  const filtered = rows.filter(row => !query || row.textContent.toLocaleLowerCase("pt-BR").includes(query));
  const pageCount = Math.max(1, Math.ceil(filtered.length / productivityAdminPageSize));
  productivityAdminPage = Math.min(productivityAdminPage, pageCount - 1);
  const visible = new Set(filtered.slice(productivityAdminPage * productivityAdminPageSize, (productivityAdminPage + 1) * productivityAdminPageSize));
  rows.forEach(row => { row.hidden = !visible.has(row); });
  const count = document.querySelector("#accessListCount"), label = document.querySelector("#accessListPage");
  if (count) count.textContent = `${filtered.length} acesso(s) carregado(s) nesta página`;
  if (label) label.textContent = filtered.length ? `Página ${Number(window.adminUsersPage) || 1} · bloco ${productivityAdminPage + 1}/${pageCount}` : `Página ${Number(window.adminUsersPage) || 1} · sem resultados`;
  const previous = document.querySelector('[data-access-page="-1"]'), next = document.querySelector('[data-access-page="1"]');
  if (previous) previous.disabled = productivityAdminPage <= 0 && (Number(window.adminUsersPage) || 1) <= 1;
  if (next) next.disabled = productivityAdminPage >= pageCount - 1 && !window.adminUsersHasMore;
}
const productivityAdminPageBase = adminPage;
adminPage = function () {
  let html = productivityAdminPageBase();
  return html.replace('<div id="accessRows">', `${productivityAdminToolbar()}<div id="accessRows">`);
};
const productivityLoadAccessesBase = loadAccesses;
loadAccesses = async function () {
  await productivityLoadAccessesBase();
  const rows = [...document.querySelectorAll("#accessRows .access-row")];
  rows.forEach((row, index) => {
    const user = accessCache[index];
    if (!user || row.querySelector(".effective-access-summary")) return;
    const detail = document.createElement("small");
    detail.className = "effective-access-summary";
    const nextExpiry = user.nextExpiryAt ? new Date(user.nextExpiryAt).toLocaleString("pt-BR") : "sem vencimento";
    detail.textContent = `Acesso efetivo: nível ${user.accessLevel || 1}${user.planName ? ` · ${user.planName}` : ""} · ${user.accessOrigin || "origem não informada"}${user.subscriptionStatus ? ` · assinatura ${user.subscriptionStatus}` : ""} · ${user.profileType || "PF"} · vence ${nextExpiry}`;
    row.querySelector(".access-info")?.append(detail);
  });
  productivityApplyAdminPage();
};
document.addEventListener("input", event => {
  if (event.target.id !== "accessListSearch") return;
  productivityAdminQuery = event.target.value; productivityAdminPage = 0; productivityApplyAdminPage();
});
document.addEventListener("click", event => {
  const step = event.target.closest("[data-access-page]");
  if (!step) return;
  event.preventDefault();
  const direction = Number(step.dataset.accessPage), rows = document.querySelectorAll("#accessRows .access-row");
  const pageCount = Math.max(1, Math.ceil(rows.length / productivityAdminPageSize));
  if (direction < 0 && productivityAdminPage > 0) { productivityAdminPage--; productivityApplyAdminPage(); }
  else if (direction > 0 && productivityAdminPage < pageCount - 1) { productivityAdminPage++; productivityApplyAdminPage(); }
  else if (direction < 0 && (Number(window.adminUsersPage) || 1) > 1) {
    window.adminUsersPage = (Number(window.adminUsersPage) || 1) - 1; productivityAdminPage = 0; loadAccesses();
  } else if (direction > 0 && window.adminUsersHasMore) {
    window.adminUsersPage = (Number(window.adminUsersPage) || 1) + 1; productivityAdminPage = 0; loadAccesses();
  }
  document.querySelector("#accessRows")?.scrollIntoView({ behavior: "smooth", block: "start" });
});
const productivityStyles = `
.setup-checklist,.home-actionable,.dashboard-preferences{margin:0 0 14px;border-color:color-mix(in srgb,var(--line) 70%,#c39d60)}
.setup-checklist h3,.home-actionable h3{margin:4px 0;font:700 15px Manrope,sans-serif}
.setup-checklist .section-head{align-items:flex-start}.setup-progress{height:5px;margin:12px 0 6px;border-radius:99px;background:var(--line);overflow:hidden}.setup-progress span{display:block;height:100%;border-radius:inherit;background:var(--gold,#c39d60);transition:width .2s ease}
.setup-steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:7px;margin-top:12px}.setup-step,.home-action-row{display:flex;align-items:center;gap:10px;min-width:0;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--paper) 94%,var(--ink))}.setup-step>span:nth-child(2),.home-action-row>span{display:grid;gap:3px;min-width:0;flex:1}.setup-step small,.home-action-row small{color:var(--muted);font-size:10px;line-height:1.4}.setup-check,.setup-complete{color:var(--gold,#c39d60);font-weight:700}.setup-step.is-done{opacity:.72}.setup-step button{white-space:nowrap}.home-actionable .section-head{margin-bottom:10px}.home-action-empty{padding:16px}.home-action-row+.home-action-row{margin-top:7px}.dashboard-preferences summary{cursor:pointer;font-weight:700}.dashboard-widget-options{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:10px}.dashboard-widget-options label{display:flex;align-items:center;gap:6px;color:var(--text);font-size:11px}.dashboard-widget-options input{accent-color:var(--gold,#c39d60)}
.undo-import-btn{display:block;margin-top:8px}.import-preview-summary{line-height:1.7}
.access-list-toolbar{display:flex;align-items:end;justify-content:space-between;gap:14px;margin:12px 0}.access-list-toolbar .field{flex:1;max-width:520px;margin:0}.access-list-pagination{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:12px}.effective-access-summary{display:block;margin-top:6px;color:var(--gold,#c39d60);font-size:10px}
.access-row[hidden]{display:none!important}
.mobile-select-all{display:none;align-items:center;gap:7px;color:var(--text);font-size:11px;font-weight:650}.mobile-select-all input{accent-color:var(--gold,#c39d60)}
@media(max-width:680px){.setup-steps{grid-template-columns:1fr}.setup-step{flex-wrap:wrap}.setup-step>span:nth-child(2){flex-basis:calc(100% - 36px)}.setup-step button{margin-left:30px}.home-action-row{align-items:flex-start}.dashboard-widget-options{display:grid;grid-template-columns:1fr 1fr}.mobile-select-all{display:flex}.table-wrap:has(table tbody tr){overflow:visible}.table-wrap table,.table-wrap thead,.table-wrap tbody,.table-wrap tr,.table-wrap td{display:block;width:100%;white-space:normal}.table-wrap thead{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.table-wrap tbody{display:grid;gap:9px}.table-wrap tbody tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;padding:11px;border:1px solid var(--line);border-radius:13px;background:var(--paper);box-shadow:0 5px 16px rgba(0,0,0,.08)}.table-wrap tbody td{display:flex;flex-direction:column;gap:4px;min-width:0;padding:5px 6px;border:0;font-size:11px;overflow-wrap:anywhere}.table-wrap tbody td::before{content:attr(data-mobile-label);color:var(--muted);font-size:9px;letter-spacing:.04em;text-transform:uppercase}.table-wrap tbody td.select-column{grid-column:1/-1;display:flex;flex-direction:row;align-items:center}.table-wrap tbody td.select-column::before{content:"Selecionar"}.table-wrap tbody td.no-print{grid-column:1/-1}.table-wrap tbody td.no-print .row-actions{display:flex;flex-wrap:wrap;gap:5px}.table-wrap tbody td.no-print .mini-btn{min-height:34px;flex:0 0 auto;white-space:nowrap;word-break:normal;overflow-wrap:normal}.table-wrap tbody td.currency{font-variant-numeric:tabular-nums}.table-wrap .order-input{max-width:72px}.reimbursements-table tbody td:last-child{grid-column:1/-1;min-width:0}.reimbursements-table .reimbursement-actions{display:grid;width:100%;grid-template-columns:repeat(auto-fit,minmax(min(100%,112px),1fr));gap:6px}.reimbursements-table .reimbursement-actions .mini-btn{width:100%;min-width:0;min-height:40px;padding:8px 9px;white-space:normal;word-break:normal;overflow-wrap:normal;line-height:1.25;text-align:center}}
`;
document.head.insertAdjacentHTML("beforeend", `<style id="productivity-improvements-styles">${productivityStyles}</style>`);
