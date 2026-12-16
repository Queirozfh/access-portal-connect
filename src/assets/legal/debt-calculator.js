function createDebtCalculator() {
  const panel = document.createElement("div");
  panel.className = "legal-debt";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const catalog = new Map(legalIndices.map(index => [index.id, index]));
  const officialOptions = ["Preços e custos", "Taxas financeiras"].map(group =>
    '<optgroup label="' + group + '">' + legalIndices.filter(index => index.group === group).map(index =>
      '<option value="' + index.id + '">' + index.label + '</option>').join("") + '</optgroup>').join("");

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
          <label class="field legal-full-row"><span>Critério de cálculo</span><select name="calculationMode">
            <option value="daily">Por data (critério do Hub)</option>
            <option value="monthly">Mensal</option></select>
            <small data-debt-monthly-note hidden>Configure juros, multa e honorários abaixo. Para lançar abatimentos com data, use o critério do Hub.</small></label>
          <label class="field" data-debt-end><span>Atualizar até</span><input type="date" name="end" value="${today}" required></label>
          <label class="field" data-debt-reference hidden><span>Mês de referência</span>
            <input type="month" name="referenceMonth" value="${today.slice(0, 7)}" placeholder="AAAA-MM" disabled>
            <small>A competência de referência fica fora da correção e da contagem de juros.</small></label>
          <label class="field"><span>Correção monetária</span><select name="method">
            <option value="none">Sem correção</option>${officialOptions}
            <optgroup label="Critérios informados"><option value="fixed">Taxa mensal fixa</option>
            <option value="series">Série mensal informada</option></optgroup></select></label>
          <label class="field legal-full-row" data-debt-reference-source hidden><span>Série de correção</span>
            <select name="referenceSource" disabled>
              <option value="reference">Tabela mensal de referência</option>
              <option value="official">Série oficial sem ajustes</option>
            </select>
            <small data-reference-note></small></label>
          <label class="field legal-full-row" data-debt-basis hidden><span>Aplicação do índice mensal</span>
            <select name="monthlyBasis" disabled><option value="closed">Competências fechadas</option>
              <option value="pro-rata">Proporcional aos dias corridos</option></select>
            <small data-debt-source-description></small></label>
          <label class="field" data-debt-fixed hidden><span>Taxa mensal de correção (%)</span><input type="text" name="fixedRate" inputmode="decimal" maxlength="18" placeholder="0,00" disabled></label>
          <label class="field legal-full-row" data-debt-series hidden><span>Taxas por competência</span>
            <textarea name="series" rows="4" maxlength="100000" placeholder="2026-01;0,42&#10;2026-02;0,35" disabled></textarea>
            <small>Uma competência por linha, no formato AAAA-MM;taxa percentual. Inclua as competências necessárias, inclusive as de taxa zero.</small></label>
          <label class="field legal-full-row" data-debt-source hidden><span>Índice, fonte ou critério da correção</span>
            <input type="text" name="source" maxlength="200" placeholder="Ex.: IPCA, tabela informada no processo" disabled></label>
          <label class="field"><span data-debt-interest-label>Juros simples ao mês (%)</span><input type="text" name="interestRate" value="0" inputmode="decimal" maxlength="18" required>
            <small>Use zero se o fator de atualização adotado já incluir juros.</small></label>
          <label class="field"><span data-debt-interest-start-label>Início dos juros</span><input type="date" name="interestStart">
            <small data-debt-interest-start-note>Preencha se houver juros. Cada crédito só gera juros após entrar no saldo.</small></label>
          <label class="field legal-full-row legal-debt-check" data-debt-legacy-rate><input type="checkbox" name="legalInterest">
            <span>Consultar e aplicar a Taxa Legal do art. 406 do CC, a partir de 30/08/2024</span></label>
        </div>
        <details class="legal-debt-index-sources">
          <summary>Tabelas e índices com regras próprias</summary>
          <p class="legal-intro">Confira a tabela exigida pelo título. As tabelas judiciais publicadas em documentos e o IPCA-E trimestral têm metodologia própria.</p>
          <a href="https://www.tjce.jus.br/indices-contadoria/" target="_blank" rel="noopener">Contadoria do TJCE</a>
          <a href="https://www.cjf.jus.br/cjf/corregedoria-da-justica-federal/corregedoria-geral-da-justica-federal/comissao_manual_de_calculos/" target="_blank" rel="noopener">Manual de cálculos da Justiça Federal</a>
          <a href="https://www.ibge.gov.br/estatisticas/economicas/precos-e-custos/9262-indice-nacional-de-precos-ao-consumidor-amplo-especial.html" target="_blank" rel="noopener">IPCA-E (IBGE)</a>
        </details>
      </section>
      <section class="legal-debt-section" data-debt-advanced hidden>
        <h3>Juros e encargos do critério mensal</h3>
        <div class="legal-form-grid">
          <label class="field"><span>Tipo dos juros compensatórios</span><select name="compType">
            <option value="simple">Capitalização simples</option><option value="compound">Capitalização composta</option>
            <option value="historical">Taxa Legal com critério histórico de 6% e 12% a.a.</option></select></label>
          <label class="field"><span>Período dos juros compensatórios</span><select name="compPeriod">
            <option value="monthly">Mensal</option><option value="annual">Anual</option></select></label>
          <label class="field legal-full-row legal-debt-check"><input type="checkbox" name="compProrata"><span>Juros compensatórios pró-rata</span></label>
          <label class="field"><span>Tipo dos juros moratórios</span><select name="moraType">
            <option value="simple">Capitalização simples</option><option value="compound">Capitalização composta</option>
            <option value="historical">Taxa Legal com critério histórico de 6% e 12% a.a.</option>
            <option value="stj">Taxa Legal + Tema 1368/STJ</option></select></label>
          <label class="field"><span>Taxa dos juros moratórios (%)</span><input name="moraRate" type="text" value="0" inputmode="decimal" maxlength="18"></label>
          <label class="field"><span>Período dos juros moratórios</span><select name="moraPeriod">
            <option value="monthly">Mensal</option><option value="annual">Anual</option></select></label>
          <label class="field"><span>Início dos juros moratórios</span><input name="moraStart" type="date">
            <small>Deixe em branco para contar desde o vencimento de cada crédito.</small></label>
          <label class="field legal-debt-check"><input type="checkbox" name="moraProrata"><span>Juros moratórios pró-rata</span></label>
          <label class="field legal-debt-check"><input type="checkbox" name="moratoryOnCompensatory"><span>Incidir juros moratórios sobre os compensatórios</span></label>
          <p class="legal-intro legal-full-row" data-debt-statutory-note hidden>As modalidades de Taxa Legal usam a série oficial do Banco Central e juros simples proporcionais. O critério histórico de 6% e 12% deve ser adotado quando previsto no título. O Tema 1368 exige IPCA como índice selecionado e usa Selic como fator único no período de mora anterior a 30/08/2024.</p>
          <label class="field"><span>Multa informada (%)</span><input name="fineRate" type="text" value="0" inputmode="decimal" maxlength="18"></label>
          <label class="field legal-debt-check"><input type="checkbox" name="fineOnCompensatory"><span>Incidir multa sobre juros compensatórios</span></label>
          <label class="field legal-debt-check"><input type="checkbox" name="fineOnMoratory"><span>Incidir multa sobre juros moratórios</span></label>
          <label class="field legal-debt-check"><input type="checkbox" name="fineOnUpcoming"><span>Incidir multa sobre parcelas a vencer</span></label>
          <label class="field"><span>Tipo de honorários</span><select name="feeMode">
            <option value="percent">Percentual (%)</option><option value="fixed">Valor fixo (R$)</option></select></label>
          <label class="field"><span data-debt-fee-label>Honorários informados (%)</span><input name="feeValue" type="text" value="0" inputmode="decimal" maxlength="24"></label>
          <label class="field legal-full-row legal-debt-check"><input type="checkbox" name="feeOnFine"><span>Incidir honorários percentuais sobre a multa informada</span></label>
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
          <label class="field legal-full-row"><span>Encargos do art. 523 do CPC</span><select name="article523">
            <option value="none">Não aplicar</option><option value="both">Multa e honorários de 10% cada</option>
            <option value="fine">Somente multa de 10%</option></select></label>
          <label class="field legal-full-row" data-debt-deadline hidden><span>Último dia do prazo de pagamento voluntário</span><input type="date" name="deadline" disabled>
            <small>Informe o vencimento conferido nos autos. Os encargos selecionados incidem sobre o saldo apurado no vencimento. No modo mensal, o prazo precisa terminar antes do mês de referência.</small></label>
        </div>
      </details>
      <div class="legal-debt-actions"><button class="btn primary" type="submit">Calcular débito</button>
        <p class="legal-intro" data-debt-fetch-status role="status"></p>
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
  const submit = form.querySelector('[type="submit"]');
  const fetchStatus = form.querySelector("[data-debt-fetch-status]");
  let snapshot;
  let pending;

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
    field.querySelector("input, textarea, select").disabled = !visible;
  }

  function invalidate() {
    error.hidden = true;
    fetchStatus.textContent = "";
    if (pending) {
      pending.abort();
      pending = undefined;
      submit.disabled = false;
    }
    if (!snapshot) return;
    snapshot = undefined;
    report.removeAttribute("data-debt-fresh");
    pdf.disabled = csv.disabled = true;
    status.textContent = "Dados alterados. Calcule novamente para atualizar a memória e exportar.";
  }

  function updateFields() {
    const field = name => form.elements.namedItem(name);
    const method = form.elements.namedItem("method").value;
    const index = catalog.get(method);
    const monthly = form.elements.namedItem("calculationMode").value === "monthly";
    const useSelic = index?.id === "selic";
    const legalOption = form.elements.namedItem("legalInterest");
    setField("[data-debt-legacy-rate]", !monthly && !useSelic);
    const useLegal = !monthly && !useSelic && legalOption.checked;
    const compManual = ["simple", "compound"].includes(field("compType").value);
    const moraManual = ["simple", "compound"].includes(field("moraType").value);
    field("interestRate").disabled = useSelic || useLegal || (monthly && !compManual);
    form.elements.namedItem("interestStart").disabled = useSelic;
    setField("[data-debt-end]", !monthly);
    setField("[data-debt-reference]", monthly);
    form.querySelector("[data-debt-monthly-note]").hidden = !monthly;
    form.querySelector("[data-debt-advanced]").hidden = !monthly;
    form.querySelector("[data-debt-interest-label]").textContent = monthly ? "Taxa dos juros compensatórios (%)" : "Juros simples ao mês (%)";
    form.querySelector("[data-debt-interest-start-label]").textContent = monthly ? "Início dos juros compensatórios" : "Início dos juros";
    form.querySelector("[data-debt-interest-start-note]").textContent = monthly
      ? "Deixe em branco para contar desde o vencimento de cada crédito."
      : "Preencha se houver juros. Cada crédito só gera juros após entrar no saldo.";
    form.querySelector("[data-debt-statutory-note]").hidden = compManual && moraManual;
    for (const name of ["compPeriod", "compProrata"]) field(name).disabled = !compManual;
    for (const name of ["moraRate", "moraPeriod", "moraProrata"]) field(name).disabled = !moraManual;
    const fixedFee = field("feeMode").value === "fixed";
    field("feeOnFine").disabled = fixedFee;
    form.querySelector("[data-debt-fee-label]").textContent = fixedFee ? "Honorários informados (R$)" : "Honorários informados (%)";
    setField("[data-debt-basis]", Boolean(index) && !monthly);
    setField("[data-debt-reference-source]", monthly && Boolean(index?.hasReference));
    panel.querySelector("[data-reference-note]").textContent = field("referenceSource").value === "official"
      ? "Usa os percentuais mensais publicados na série oficial."
      : "Há taxas históricas e precisões diferentes da série oficial. Confira as duas colunas na memória." +
        (useSelic ? " Referência disponível a partir de fevereiro de 1995." : "");
    panel.querySelector("[data-debt-source-description]").textContent = index
      ? index.publisher + " · " + index.code + ". Consulta automática ao calcular. " + (useSelic
          ? "Neste modo, a Selic é aplicada como fator único."
          : "Nas competências fechadas, a taxa entra na virada para o mês seguinte.") : "";
    setField("[data-debt-fixed]", method === "fixed");
    setField("[data-debt-series]", method === "series");
    setField("[data-debt-source]", method === "series" || method === "fixed");
    setField("[data-debt-deadline]", field("article523").value !== "none");
  }

  async function consult(indices, signal, referenceId) {
    const query = new URLSearchParams({ resource: "indices" });
    indices.forEach(index => query.append("index", index.id));
    if (referenceId) query.set("monthlyReference", referenceId);
    const response = await fetch("/api/public/legal?" + query, {
      cache: "no-store", credentials: "same-origin", signal, headers: { Accept: "application/json" },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || "Não foi possível consultar as fontes oficiais.");
    if (!Array.isArray(payload?.series)) throw new Error("A consulta não retornou as séries oficiais.");
    return indices.map(index => {
      const feed = payload.series.find(item => item.id === index.id);
      if (!feed?.values?.length || !feed.last || !Number.isFinite(Date.parse(feed.asOf))) {
        throw new Error("O histórico de " + index.label + " está indisponível.");
      }
      return { ...index, feed };
    });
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
    const indices = Array.from(result.appliedRates, ([month, rate]) => [month, legalDebt.percent(rate),
      ...(result.reference ? [legalDebt.percent(result.officialRates.get(month))] : [])]);
    const legalInterest = Array.from(result.appliedLegalRates, ([month, rate]) => [month, legalDebt.percent(rate)]);
    const sources = legalDebt.sources(result).map(index =>
      '<a href="' + escape(index.source) + '" target="_blank" rel="noopener">' + escape(index.label) +
      ' (' + escape(index.code) + ')</a>');
    if (result.legalInterest || result.statutoryIndex) sources.push('<a href="' + legalDebt.legalRateRule +
      '" target="_blank" rel="noopener">Resolução CMN nº 5.171/2024</a>');
    report.innerHTML = `<header class="legal-debt-report-head">
      <span class="eyebrow">HUB CENTRALIZADO / CALCULADORAS JURÍDICAS</span><h3>Memória de cálculo judicial</h3>
      <p>${result.monthly ? "Valores em reais. Mês de referência " + legalDebt.monthDate(result.end)
        : "Valores em reais atualizados até " + legalDebt.date(result.end)}.</p></header>
      <div class="legal-debt-total"><span>Saldo atualizado</span><strong>${legalDebt.money(result.balance)}</strong></div>
      <div class="legal-debt-report-grid">
        <section class="legal-debt-report-section"><h4>Composição do saldo</h4><dl class="legal-debt-summary">
          ${summary.map(([label, amount]) => `<div><dt>${label}</dt><dd>${legalDebt.money(amount)}</dd></div>`).join("")}</dl></section>
        <section class="legal-debt-report-section"><h4>Parâmetros e identificação</h4><dl class="legal-debt-criteria">
          ${metadata.map(([label, value]) => `<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl></section></div>
      ${table("Evolução do saldo", ["Data", "Evento", "Crédito", "Correção", "Juros", "Abatido", "Multa", "Honorários do art. 523", "Saldo"], history)}
      ${payments.length ? table("Distribuição dos abatimentos", ["Data", "Descrição", "Informado", "Capital", "Juros", "Multa", "Honorários do art. 523", "Excedente"], payments) : ""}
      ${indices.length ? table("Índices utilizados", result.reference
        ? ["Competência", "Correção aplicada", "Série oficial"] : ["Competência", "Correção mensal"], indices) : ""}
      ${legalInterest.length ? table("Taxa Legal utilizada", ["Competência", "Juros do mês"], legalInterest) : ""}
      ${result.temporal?.selicRates.size ? table("Selic anterior à Taxa Legal", ["Competência", "Taxa acumulada no mês"],
        Array.from(result.temporal.selicRates, ([month, rate]) => [month, legalDebt.percent(rate)])) : ""}
      <footer class="legal-debt-report-footer">Referências. <a href="${legalDebt.cpc}" target="_blank" rel="noopener">CPC, arts. 523 e 524</a>
        e <a href="${legalDebt.civilCode}" target="_blank" rel="noopener">Código Civil, art. 354</a>.
        ${sources.length ? "Séries consultadas. " + sources.join(" · ") + "." : ""}
        Confira os parâmetros e a incidência dos encargos com o título e os autos.</footer>`;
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
  form.addEventListener("submit", async event => {
    event.preventDefault();
    invalidate();
    const controller = new AbortController();
    pending = controller;
    try {
      const fields = new FormData(form);
      const get = name => String(fields.get(name) ?? "").trim();
      const index = catalog.get(get("method"));
      const monthly = get("calculationMode") === "monthly";
      const useLegal = !monthly && fields.has("legalInterest") && index?.id !== "selic";
      const input = {
        end: get("end"), calculationMode: get("calculationMode"), referenceMonth: get("referenceMonth"),
        method: index ? "official" : get("method"), fixedRate: get("fixedRate"),
        series: get("series"), source: get("source"), interestRate: index?.id === "selic" ? "0" : get("interestRate"),
        interestStart: get("interestStart"), paymentOrder: get("paymentOrder"),
        article523: get("article523"), deadline: get("deadline"), caseId: get("caseId"),
        claimant: get("claimant"), defendant: get("defendant"), assets: get("assets"),
        credits: readEntries("credit"), payments: readEntries("payment"),
        monthlyBasis: get("monthlyBasis"),
        referenceSource: get("referenceSource"),
      };
      if (monthly) input.monthlyCharges = {
        compensatory: { type: get("compType"), rate: get("interestRate"), start: get("interestStart"),
          period: get("compPeriod"), prorata: fields.has("compProrata") },
        moratory: { type: get("moraType"), rate: get("moraRate"), start: get("moraStart"),
          period: get("moraPeriod"), prorata: fields.has("moraProrata") },
        moratoryOnCompensatory: fields.has("moratoryOnCompensatory"),
        fineRate: get("fineRate"), fineOnCompensatory: fields.has("fineOnCompensatory"),
        fineOnMoratory: fields.has("fineOnMoratory"), fineOnUpcoming: fields.has("fineOnUpcoming"),
        feeMode: get("feeMode"), feeValue: get("feeValue"), feeOnFine: fields.has("feeOnFine"),
      };
      const tema = monthly && get("moraType") === "stj";
      const historical = monthly && (get("compType") === "historical" || get("moraType") === "historical");
      if (tema && index?.id !== "ipca") throw new Error("Selecione IPCA para calcular a Taxa Legal com o Tema 1368.");
      if (index || useLegal || tema || historical) {
        const reference = monthly ? input.referenceMonth : input.end;
        if (!reference || input.credits.some(credit => !credit.date || !credit.value.trim())) {
          throw new Error("Informe a referência da atualização e as datas e valores dos créditos antes de consultar os índices.");
        }
        submit.disabled = true;
        fetchStatus.textContent = "Consultando as séries oficiais…";
        const needsHistoricalSelic = tema && input.credits.some(credit =>
          credit.date < "2024-08-30" && (!get("moraStart") || get("moraStart") < "2024-08-30"));
        const requested = [...new Set([index, (useLegal || tema || historical) ? catalog.get("taxa-legal") : null,
          needsHistoricalSelic ? catalog.get("selic") : null].filter(Boolean))];
        const consulted = await consult(requested, controller.signal,
          monthly && input.referenceSource === "reference" ? index?.id : null);
        if (controller.signal.aborted) return;
        input.index = consulted.find(series => series.id === index?.id);
        const tax = consulted.find(series => series.id === "taxa-legal");
        if (useLegal) input.legalInterest = tax;
        if (tema || historical) input.statutoryIndex = tax;
        if (needsHistoricalSelic) input.historicalSelic = consulted.find(series => series.id === "selic");
        fetchStatus.textContent = consulted.map(series =>
          series.label + " disponível até " + series.feed.last).join(" · ") + ".";
      }
      snapshot = legalDebt.calculate(input);
      renderReport(snapshot);
      report.setAttribute("data-debt-fresh", "");
      pdf.disabled = csv.disabled = false;
      output.hidden = false;
      status.textContent = "Memória calculada. Saldo de " + legalDebt.money(snapshot.balance) + ".";
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (!fetchStatus.textContent.includes("disponível até")) fetchStatus.textContent = "";
      error.textContent = cause.message || "Confira os dados informados.";
      error.hidden = false;
      error.focus();
    } finally {
      if (pending === controller) {
        pending = undefined;
        submit.disabled = false;
      }
    }
  });
  pdf.addEventListener("click", () => { if (snapshot) window.print(); });
  csv.addEventListener("click", () => {
    if (!snapshot) return;
    const blob = new Blob([legalDebt.csv(snapshot)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = "memoria-de-calculo-" + (snapshot.monthly ? snapshot.end.slice(0, 7) : snapshot.end) + ".csv";
    panel.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  });
  return panel;
}
