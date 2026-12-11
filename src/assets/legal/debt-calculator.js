function createDebtCalculator() {
  const panel = document.createElement("div");
  panel.className = "legal-debt";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

  function entry(kind, first = false) {
    const credit = kind === "credit";
    return `<div class="legal-debt-entry" data-debt-entry>
      <label class="field"><span>${credit ? "Data-base" : "Data do abatimento"}</span><input type="date" data-entry-date required></label>
      <label class="field"><span>Valor (R$)</span><input type="text" inputmode="decimal" placeholder="0,00" maxlength="24" data-entry-value required></label>
      ${credit ? `<label class="field"><span>Natureza</span><select data-entry-kind><option value="principal">Principal</option>
        <option value="costs">Custas</option><option value="fees">Honorários do título</option></select></label>` : ""}
      <label class="field"><span>Descrição (opcional)</span><input type="text" maxlength="120" data-entry-note></label>
      ${first ? "" : `<button type="button" class="btn secondary" data-debt-remove aria-label="${credit ? "Remover crédito" : "Remover abatimento"}">Remover</button>`}
    </div>`;
  }

  panel.innerHTML = `<p class="legal-intro">Atualize créditos por data e gere a memória para conferência ou juntada. Use o índice, os juros e as datas definidos no título.</p>
    <form class="legal-form legal-debt-form" novalidate>
      <section class="legal-debt-section" aria-labelledby="debt-params">
        <h3 id="debt-params">Critérios do cálculo</h3>
        <div class="legal-form-grid">
          <label class="field"><span>Atualizar até</span><input type="date" name="end" value="${today}" required></label>
          <label class="field"><span>Correção monetária</span><select name="method">
            <option value="none">Sem correção</option><option value="fixed">Taxa mensal fixa</option>
            <option value="series">Série mensal informada</option></select></label>
          <label class="field" data-debt-fixed hidden><span>Taxa mensal de correção (%)</span><input type="text" name="fixedRate" inputmode="decimal" maxlength="18" placeholder="0,00" disabled></label>
          <label class="field legal-full-row" data-debt-series hidden><span>Taxas por competência</span>
            <textarea name="series" rows="4" maxlength="100000" placeholder="2026-01;0,42&#10;2026-02;0,35" disabled></textarea>
            <small>Uma competência por linha, no formato AAAA-MM;taxa percentual. Inclua as competências necessárias, inclusive as de taxa zero.</small></label>
          <label class="field legal-full-row" data-debt-source hidden><span>Índice, fonte ou critério da correção</span>
            <input type="text" name="source" maxlength="200" placeholder="Ex.: IPCA, tabela informada no processo" disabled></label>
          <label class="field"><span>Juros simples ao mês (%)</span><input type="text" name="interestRate" value="0" inputmode="decimal" maxlength="18" required>
            <small>Use zero se o fator de atualização adotado já incluir juros.</small></label>
          <label class="field"><span>Início dos juros</span><input type="date" name="interestStart"><small>Preencha se houver juros. Cada crédito só gera juros após entrar no saldo.</small></label>
        </div>
      </section>
      <section class="legal-debt-section" aria-labelledby="debt-credits">
        <div class="legal-debt-section-head"><h3 id="debt-credits">Créditos a atualizar</h3>
          <button type="button" class="btn secondary" data-debt-add="credit">+ Adicionar crédito</button></div>
        <p class="legal-intro">Informe o principal, as custas ou os honorários do título na data-base de cada valor. Os mesmos critérios de atualização se aplicam a todos os créditos desta memória.</p>
        <div class="legal-debt-entries" data-debt-entries="credit">${entry("credit", true)}</div>
      </section>
      <section class="legal-debt-section" aria-labelledby="debt-deductions">
        <div class="legal-debt-section-head"><h3 id="debt-deductions">Pagamentos e descontos</h3>
          <button type="button" class="btn secondary" data-debt-add="payment">+ Adicionar abatimento</button></div>
        <p class="legal-intro">Lance cada pagamento parcial ou desconto pelo valor e pela data em que deve reduzir o saldo.</p>
        <div class="legal-debt-entries" data-debt-entries="payment"></div>
      </section>
      <details class="legal-debt-section">
        <summary>Cumprimento de sentença e identificação</summary>
        <div class="legal-form-grid">
          <label class="field"><span>Ordem dos abatimentos</span><select name="paymentOrder">
            <option value="interest">Juros vencidos primeiro</option><option value="capital">Capital primeiro</option></select></label>
          <label class="field"><span>Processo ou referência (opcional)</span><input type="text" name="caseId" maxlength="100"></label>
          <label class="field"><span>Exequente e CPF/CNPJ (opcional)</span><input type="text" name="claimant" maxlength="180"></label>
          <label class="field"><span>Executado e CPF/CNPJ (opcional)</span><input type="text" name="defendant" maxlength="180"></label>
          <label class="field legal-full-row"><span>Bens indicados à penhora (opcional)</span><input type="text" name="assets" maxlength="240"></label>
          <label class="field legal-full-row legal-debt-check"><input type="checkbox" name="include523"><span>Aplicar multa e honorários do art. 523 do CPC</span></label>
          <label class="field legal-full-row" data-debt-deadline hidden><span>Último dia do prazo de pagamento voluntário</span><input type="date" name="deadline" disabled>
            <small>Informe o vencimento já conferido nos autos. Após o prazo, aplica 10% de multa e 10% de honorários ao saldo apurado no vencimento.</small></label>
        </div>
      </details>
      <div class="legal-debt-actions"><button class="btn primary" type="submit">Calcular débito</button>
        <p class="legal-error" data-debt-error role="alert" tabindex="-1" hidden></p></div>
    </form>
    <div data-debt-output hidden>
      <div class="legal-debt-actions"><button type="button" class="btn secondary" data-debt-pdf>Imprimir / Salvar PDF</button>
        <button type="button" class="btn secondary" data-debt-csv>Baixar planilha CSV</button>
        <p class="legal-intro" data-debt-status role="status"></p></div>
      <article class="legal-debt-report" aria-label="Memória de cálculo"></article>
    </div>`;

  const form = panel.querySelector("form");
  const output = panel.querySelector("[data-debt-output]");
  const report = panel.querySelector(".legal-debt-report");
  const status = panel.querySelector("[data-debt-status]");
  const error = form.querySelector("[data-debt-error]");
  const pdf = output.querySelector("[data-debt-pdf]");
  const csv = output.querySelector("[data-debt-csv]");
  let snapshot;

  function rows(kind) {
    return form.querySelector(`[data-debt-entries="${kind}"]`);
  }

  function readEntries(kind) {
    return Array.from(rows(kind).children, row => ({
      date: row.querySelector("[data-entry-date]").value,
      value: row.querySelector("[data-entry-value]").value,
      kind: row.querySelector("[data-entry-kind]")?.value,
      note: row.querySelector("[data-entry-note]").value.trim(),
    }));
  }

  function setField(selector, visible) {
    const field = form.querySelector(selector);
    field.hidden = !visible;
    field.querySelector("input, textarea").disabled = !visible;
  }

  function invalidate() {
    error.hidden = true;
    if (!snapshot) return;
    snapshot = undefined;
    report.removeAttribute("data-debt-fresh");
    pdf.disabled = csv.disabled = true;
    status.textContent = "Dados alterados. Calcule novamente para atualizar a memória e exportar.";
  }

  function updateFields() {
    const method = form.elements.namedItem("method").value;
    setField("[data-debt-fixed]", method === "fixed");
    setField("[data-debt-series]", method === "series");
    setField("[data-debt-source]", method !== "none");
    setField("[data-debt-deadline]", form.elements.namedItem("include523").checked);
  }

  const moneyCell = amount => amount ? legalDebt.money(amount) : "—";
  function table(title, headings, records) {
    return `<section class="legal-debt-report-section"><h4>${title}</h4><div class="legal-debt-scroll" tabindex="0" role="region" aria-label="${title}">
      <table><thead><tr>${headings.map(heading => `<th scope="col">${heading}</th>`).join("")}</tr></thead>
      <tbody>${records.map(line => `<tr>${line.map((value, index) => index === 0
        ? `<th scope="row">${escape(value)}</th>` : `<td>${escape(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
  }

  function renderReport(result) {
    const metadata = legalDebt.identity(result).concat(legalDebt.criteria(result));
    const summary = legalDebt.summary(result).slice(0, -1);
    const history = result.rows.map(row => [legalDebt.date(row.date), row.description,
      moneyCell(row.original), moneyCell(row.correction), moneyCell(row.interest), moneyCell(row.payment),
      moneyCell(row.penalty), moneyCell(row.attorneyFee), legalDebt.money(row.balance)]);
    const payments = result.rows.filter(row => row.allocations).map(row => [legalDebt.date(row.date), row.description,
      moneyCell(row.informedPayment), moneyCell(row.allocations.capital), moneyCell(row.allocations.interest),
      moneyCell(row.allocations.penalty), moneyCell(row.allocations.attorneyFee), moneyCell(row.excess)]);
    const indices = Array.from(result.appliedRates, ([month, rate]) => [month, legalDebt.percent(rate)]);
    report.innerHTML = `<header class="legal-debt-report-head">
      <span class="eyebrow">HUB CENTRALIZADO / CALCULADORAS JURÍDICAS</span><h3>Memória de cálculo judicial</h3>
      <p>Valores em reais atualizados até ${legalDebt.date(result.end)}.</p></header>
      <div class="legal-debt-total"><span>Saldo atualizado</span><strong>${legalDebt.money(result.balance)}</strong></div>
      <div class="legal-debt-report-grid">
        <section class="legal-debt-report-section"><h4>Composição do saldo</h4><dl class="legal-debt-summary">
          ${summary.map(([label, amount]) => `<div><dt>${label}</dt><dd>${legalDebt.money(amount)}</dd></div>`).join("")}</dl></section>
        <section class="legal-debt-report-section"><h4>Parâmetros e identificação</h4><dl class="legal-debt-criteria">
          ${metadata.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl></section></div>
      ${table("Evolução do saldo", ["Data", "Evento", "Crédito", "Correção", "Juros", "Abatido", "Multa", "Honorários do art. 523", "Saldo"], history)}
      ${payments.length ? table("Distribuição dos abatimentos", ["Data", "Descrição", "Informado", "Capital", "Juros", "Multa", "Honorários do art. 523", "Excedente"], payments) : ""}
      ${indices.length ? table("Índices utilizados", ["Competência", "Correção mensal"], indices) : ""}
      <footer class="legal-debt-report-footer">Referências. <a href="${legalDebt.cpc}" target="_blank" rel="noopener">CPC, arts. 523 e 524</a>
        e <a href="${legalDebt.civilCode}" target="_blank" rel="noopener">Código Civil, art. 354</a>. Confira os parâmetros e a incidência dos encargos com o título e os autos.</footer>`;
  }

  form.addEventListener("input", invalidate);
  form.addEventListener("change", () => { invalidate(); updateFields(); });
  form.addEventListener("click", event => {
    const add = event.target.closest("[data-debt-add]");
    if (add) {
      if (form.querySelectorAll("[data-debt-entry]").length >= 250) {
        error.textContent = "O cálculo aceita até 250 lançamentos.";
        error.hidden = false;
        error.focus();
        return;
      }
      const kind = add.dataset.debtAdd;
      const container = rows(kind);
      container.insertAdjacentHTML("beforeend", entry(kind));
      invalidate();
      container.lastElementChild.querySelector("[data-entry-date]").focus();
    }
    const remove = event.target.closest("[data-debt-remove]");
    if (remove) {
      const row = remove.closest("[data-debt-entry]");
      const kind = row.parentElement.dataset.debtEntries;
      row.remove();
      invalidate();
      form.querySelector(`[data-debt-add="${kind}"]`).focus();
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    invalidate();
    try {
      const fields = new FormData(form);
      const get = name => String(fields.get(name) ?? "").trim();
      snapshot = legalDebt.calculate({
        end: get("end"), method: get("method"), fixedRate: get("fixedRate"),
        series: get("series"), source: get("source"), interestRate: get("interestRate"),
        interestStart: get("interestStart"), paymentOrder: get("paymentOrder"),
        include523: fields.has("include523"), deadline: get("deadline"), caseId: get("caseId"),
        claimant: get("claimant"), defendant: get("defendant"), assets: get("assets"),
        credits: readEntries("credit"), payments: readEntries("payment"),
      });
      renderReport(snapshot);
      report.setAttribute("data-debt-fresh", "");
      pdf.disabled = csv.disabled = false;
      output.hidden = false;
      status.textContent = "Memória calculada. Saldo de " + legalDebt.money(snapshot.balance) + ".";
    } catch (cause) {
      error.textContent = cause.message || "Confira os dados informados.";
      error.hidden = false;
      error.focus();
    }
  });
  pdf.addEventListener("click", () => { if (snapshot) window.print(); });
  csv.addEventListener("click", () => {
    if (!snapshot) return;
    const blob = new Blob([legalDebt.csv(snapshot)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = "memoria-de-calculo-" + snapshot.end + ".csv";
    panel.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  });
  return panel;
}
