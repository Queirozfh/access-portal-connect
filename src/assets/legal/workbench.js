/* Carregado somente após autorização na sessão jurídica. */
window.mountLegalWorkbench = function mountLegalWorkbench(root, userId, verify) {
  const legalState = { tool: "dashboard", results: {} };
  const storageKeys = ["cvt_escritorio", "cvt_logo"];
  const storagePrefix = `meu-patrimonio-legal-calculator-${userId}-`;
  const portal = root.closest(".legal-portal");
  let frame = null;
  let preferencesSent = false;
  let opening = false;
  let disposed = false;

  function sendFramePreferences() {
    frame?.contentWindow?.postMessage({
      type: "hub-legal-preferences",
      theme: portal.dataset.theme,
      office: Object.fromEntries(storageKeys.map((key) => {
        try { return [key, localStorage.getItem(storagePrefix + key)]; }
        catch { return [key, null]; }
      })),
    }, "*");
  }
  const themeObserver = new MutationObserver(() => {
    frame?.contentWindow?.postMessage({ type: "meu-patrimonio-legal-theme", theme: portal.dataset.theme }, "*");
  });
  themeObserver.observe(portal, { attributes: true, attributeFilter: ["data-theme"] });

  function rememberOffice(event) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data?.type === "hub-legal-labor-ready" && !preferencesSent) {
      preferencesSent = true;
      sendFramePreferences();
      return;
    }
    if (!data || data.type !== "meu-patrimonio-legal-storage" || !storageKeys.includes(data.key)) return;
    try {
      const key = storagePrefix + data.key;
      if (data.action === "remove") localStorage.removeItem(key);
      if (data.action === "set" && typeof data.value === "string" && data.value.length <= 5_000_000) {
        localStorage.setItem(key, data.value);
      }
    } catch { /* O navegador pode limitar o armazenamento de preferências. */ }
  }
  window.addEventListener("message", rememberOffice);
  const moneyBR = value => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = (form, name) => Number(new FormData(form).get(name) || 0);
  const dateBR = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : "—";
  const tiles = [
    ["labor", "Calculadora trabalhista", "Estimativa de verbas rescisórias com parâmetros CLT", "⚖"],
    ["dosimetry", "Dosimetria da pena", "Memória de cálculo organizada nas três fases", "§"],
    ["remission", "Remição da pena", "Estimativa por trabalho, estudo e leitura", "▤"],
    ["fees", "Honorários OAB-CE", "Referência da tabela com desconto informado", "R$"],
  ];

  function dashboard() {
    return `<div class="legal-tool-grid">${tiles.map(([id, title, desc, icon]) => `<button type="button" class="card legal-tool-card" data-legal-tool="${id}"><span class="legal-tool-icon">${icon}</span><strong>${title}</strong><span>${desc}</span><em>Abrir calculadora →</em></button>`).join("")}</div>
      <p class="notice legal-disclaimer">Os resultados são estimativas de apoio e não substituem análise dos autos, conferência de documentos, legislação e jurisprudência aplicáveis, nem decisão judicial. Os dados digitados ficam somente nesta sessão do navegador e não são salvos no sistema.</p>`;
  }
  function shell(content) {
    const selected = tiles.find(x => x[0] === legalState.tool);
    return `<section class="card legal-workbench"><div class="legal-workbench-head"><button class="btn secondary" type="button" data-legal-back>← Todas as calculadoras</button><div><span class="eyebrow">CALCULADORA JURÍDICA</span><h2>${selected?.[1] || "Calculadora Jurídica"}</h2></div></div>${content}</section>`;
  }
  function laborForm() {
    return shell(`<p class="legal-intro">Calculadora Trabalhista completa. O conteúdo roda isolado nesta tela; os dados preenchidos não são enviados nem salvos na conta.</p><div class="labor-calculator-frame-wrap"><iframe class="labor-calculator-frame" data-labor-calculator-frame title="Calculadora Trabalhista" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" src="/api/public/legal?resource=labor"></iframe></div><p class="notice legal-disclaimer">Ferramenta de apoio. Confira os parâmetros e resultados com os documentos do caso e a legislação vigente antes de usar em cálculos ou decisões.</p>`);
  }

  function dosimetryForm() {
    return shell(`<p class="legal-intro">Registre os parâmetros que serão ponderados pelo profissional. O simulador não atribui peso automático a vetores ou circunstâncias.</p>
      <form class="legal-form" data-legal-form="dosimetry"><div class="legal-form-grid">
        <label class="field"><span>Pena mínima legal (dias)</span><input name="minimum" type="number" min="0" step="1" required></label><label class="field"><span>Pena máxima legal (dias)</span><input name="maximum" type="number" min="1" step="1" required></label>
        <label class="field"><span>Pena-base fixada (dias)</span><input name="base" type="number" min="0" step="1" required></label><label class="field"><span>Agravantes na 2ª fase (dias a somar)</span><input name="aggravating" type="number" min="0" step="1" value="0"></label>
        <label class="field"><span>Atenuantes na 2ª fase (dias a reduzir)</span><input name="mitigating" type="number" min="0" step="1" value="0"></label><label class="field"><span>Aplicar piso mínimo na 2ª fase (Súmula 231/STJ)</span><select name="floor"><option value="yes" selected>Sim</option><option value="no">Não</option></select></label>
        <label class="field legal-full-row"><span>Causas da 3ª fase (em ordem de aplicação; use + e −, ex.: +1/3, -1/6)</span><input name="factors" placeholder="+1/3, -1/6"></label>
        <label class="field"><span>Detração informada pelo usuário (dias)</span><input name="credit" type="number" min="0" step="1" value="0"></label>
      </div><button class="btn primary" type="submit">Calcular as três fases</button></form><div data-legal-result="dosimetry">${legalState.results.dosimetry||""}</div>
      <div class="legal-phase-strip"><div><b>1ª fase</b><span>Pena-base · art. 59 do CP</span></div><div><b>2ª fase</b><span>Agravantes e atenuantes · arts. 61–67 do CP</span></div><div><b>3ª fase</b><span>Causas de aumento e diminuição · art. 68 do CP</span></div></div><p class="notice legal-disclaimer">O critério de incremento na 2ª fase e a ordem/concurso de causas variam conforme o caso e a fundamentação judicial. A detração informada é exibida à parte, sem fixar regime inicial ou substituir a análise do art. 387, §2º, do CPP.</p>`);
  }
  function remissionForm() {
    return shell(`<p class="legal-intro">Informe os registros certificados de trabalho e estudo e, quando aplicável, a leitura reconhecível no procedimento local.</p>
      <form class="legal-form" data-legal-form="remission"><div class="legal-form-grid">
        <label class="field"><span>Data-base para projeção</span><input name="baseDate" type="date" required></label><label class="field"><span>Dias de trabalho</span><input name="workDays" type="number" min="0" step="1" value="0"></label>
        <label class="field"><span>Horas de estudo certificadas</span><input name="studyHours" type="number" min="0" step="1" value="0"></label><label class="field"><span>Livros reconhecíveis no período de 12 meses (máx. 12)</span><input name="books" type="number" min="0" max="12" step="1" value="0"></label>
        <label class="field"><span>Conclusão certificada de etapa de ensino durante a execução</span><select name="completion"><option value="no">Não</option><option value="yes">Sim · acréscimo de 1/3 sobre estudo</option></select></label>
      </div><button class="btn primary" type="submit">Calcular estimativa</button></form><div data-legal-result="remission">${legalState.results.remission||""}</div>
      <p class="notice legal-disclaimer">Regra-base da LEP, art. 126: 1 dia por 3 dias de trabalho ou por 12 horas de estudo distribuídas em pelo menos 3 dias. A leitura usa a referência informada no formulário (4 dias por obra, até 12 por 12 meses) e pode depender de regulamentação e validação do juízo. A remição é declarada judicialmente; faltas graves e outras hipóteses podem alterar o saldo.</p>`);
  }
  function feesForm() {
    return shell(`<p class="legal-intro">Referência dos serviços: tabela OAB-CE indicada abaixo. UAD aplicada: R$ 173,80, conforme valor informado pelo administrador. Confira o valor vigente antes de usar a estimativa.</p>
      <form class="legal-form" data-legal-form="fees"><div class="legal-form-grid">
        <label class="field"><span>Serviço de referência</span><select name="service"><option value="consult">1.1 Consulta · 5 UAD</option><option value="technical">1.2 Hora técnica · 5 UAD</option><option value="admin">2.1 Acompanhamento/defesa em processo administrativo · 30 UAD ou 10%</option><option value="civil">4.1 Procedimento civil ordinário · 60 UAD ou 20%</option><option value="labor">3.1 Juizado especial cível · 15 UAD ou 20%</option><option value="criminal-summary">13.9 Defesa criminal · procedimento sumário · 120 UAD</option><option value="criminal-common">13.10 Defesa criminal · procedimento comum · 160 UAD</option><option value="criminal-special">13.11 Defesa criminal · procedimento especial · 240 UAD</option><option value="criminal-execution">13.17 Defesa em execução penal · 120 UAD</option><option value="habeas">13.22 Habeas Corpus autônomo · 160 UAD</option><option value="custom">Valor fixo personalizado (informado pelo profissional)</option></select></label>
        <label class="field legal-economic-base" hidden><span>Valor econômico da causa ou operação (R$)</span><input name="base" type="number" min="0" step="0.01" inputmode="decimal"><small>Aplicado somente ao percentual do item escolhido. Sem valor informado, a referência será calculada pelas UAD.</small></label><label class="field"><span>Desconto simulado (%)</span><input name="discount" type="number" min="0" max="100" step="0.1" value="0"></label><label class="field"><span>UAD aplicada (R$)</span><input name="uad" type="number" min="0.01" step="0.01" value="173.80" required></label><label class="field legal-custom-fee" hidden><span>Honorário fixo informado (R$)</span><input name="custom" type="number" min="0" step="0.01" value="0"></label>
      </div><button class="btn primary" type="submit">Calcular referência</button></form><div data-legal-result="fees">${legalState.results.fees||""}</div>
      <p class="notice legal-disclaimer">O desconto é apenas uma simulação informada pelo usuário, não uma recomendação de preço nem uma autorização para reduzir honorários abaixo dos parâmetros éticos. Confirme item, escopo, base, percentual e versão da tabela antes de contratar. PDF de referência: <a href="https://oabce.org.br/wp-content/uploads/2024/05/TABELA-DE-HONORARIOS-23032023.pdf" target="_blank" rel="noopener">Tabela de Honorários OAB-CE</a>.</p>`);
  }
  function fraction(text) {
    return String(text || "").split(",").map(part => part.trim()).filter(Boolean).map(part => {
      const match = part.match(/^([+-]?)(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/);
      if (!match) return NaN;
      const value=Number(match[2])/(match[3]?Number(match[3]):1);
      return match[1]==="-"?-value:value;
    });
  }
  function daysAsSentence(days) { const d = Math.max(0, Math.round(days)); return `${Math.floor(d/365)} ano(s), ${Math.floor((d%365)/30)} mês(es) e ${d%30} dia(s) · ${d} dias` }
  function resultCard(title, items, total, detail = "") {
    return `<section class="legal-result-card"><div class="section-head"><div><span class="eyebrow">RESULTADO ESTIMADO</span><h3>${title}</h3></div></div><div class="legal-result-list">${items.map(([label,value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("")}</div><div class="legal-result-total"><span>Total estimado</span><strong>${total}</strong></div>${detail ? `<p>${detail}</p>` : ""}</section>`;
  }
  function calculateDosimetry(form) {
    const f = new FormData(form), min = num(form,"minimum"), max = num(form,"maximum"), base = num(form,"base"), agrav = num(form,"aggravating"), mitig = num(form,"mitigating"), credit = num(form,"credit");
    if (!(max >= min && base >= min && base <= max)) throw Error("A pena-base e os limites legais precisam estar coerentes.");
    let second = base + agrav - mitig; if (f.get("floor") === "yes") second = Math.max(min, second); second = Math.min(max, second);
    const factors = fraction(f.get("factors"));
    if (factors.some(x => !Number.isFinite(x) || Math.abs(x) >= 1)) throw Error("Informe frações válidas, como +1/3 ou -1/6.");
    let third = second; for(const x of factors) third *= (1+x);
    const final = Math.max(0,Math.round(third)), afterCredit = Math.max(0,final-credit);
    legalState.results.dosimetry = resultCard("Memória de dosimetria", [["1ª fase · pena-base",daysAsSentence(base)],["2ª fase · após agravantes/atenuantes",daysAsSentence(Math.max(0,second))],["3ª fase · pena provisória",daysAsSentence(final)],["Detração informada (exibida à parte)",`${credit} dia(s)`],["Saldo aritmético após crédito informado",daysAsSentence(afterCredit)]], daysAsSentence(final), `Fatores da 3ª fase aplicados na ordem informada: ${factors.join(", ") || "nenhum"}. Conversão meramente ilustrativa: 365 dias/ano e 30 dias/mês.`);
  }
  function calculateRemission(form) {
    const f = new FormData(form), work = num(form,"workDays"), hours = num(form,"studyHours"), books = num(form,"books");
    if (books > 12) throw Error("O campo de leitura aceita até 12 obras em cada período de 12 meses.");
    const workDays = Math.floor(work/3), studyBase = Math.floor(hours/12), studyDays = studyBase * (f.get("completion")==="yes" ? 4/3 : 1), reading = books*4, total = Math.floor(workDays + studyDays + reading);
    const base = new Date(`${f.get("baseDate")}T12:00:00`); if (!Number.isFinite(base.getTime())) throw Error("Informe a data-base.");
    const projected = new Date(base); projected.setDate(projected.getDate()-total);
    legalState.results.remission = resultCard("Estimativa de remição", [["Trabalho · 1 dia a cada 3 trabalhados",`${workDays} dia(s)`],["Estudo · 1 dia a cada 12 horas",`${Math.floor(studyDays)} dia(s)`],["Leitura · referência de 4 dias por obra",`${reading} dia(s)`],["Total estimado a remir",`${total} dia(s)`],["Data projetada após subtração",dateBR(projected.toISOString().slice(0,10))]], `${total} dia(s)`, `Data-base: ${dateBR(f.get("baseDate"))}. A projeção aritmética não equivale à declaração judicial da remição.`);
  }
  const feeRules = {
    consult:{ item:"1.1", uads:5, percent:0 }, technical:{ item:"1.2", uads:5, percent:0 },
    admin:{ item:"2.1", uads:30, percent:.1 }, civil:{ item:"4.1", uads:60, percent:.2 },
    labor:{ item:"3.1", uads:15, percent:.2 },
    "criminal-summary":{ item:"13.9", uads:120, percent:0 },
    "criminal-common":{ item:"13.10", uads:160, percent:0 },
    "criminal-special":{ item:"13.11", uads:240, percent:0 },
    "criminal-execution":{ item:"13.17", uads:120, percent:0 },
    habeas:{ item:"13.22", uads:160, percent:0 },
    custom:{ item:"Personalizado", uads:0, percent:0 },
  };
  function calculateFees(form) {
    const f = new FormData(form), rule = feeRules[f.get("service")];
    if (!rule) throw Error("Selecione um serviço da tabela.");
    const { item, uads, percent } = rule, uad = num(form,"uad"), discount = num(form,"discount");
    if (uad<=0 || discount<0 || discount>100) throw Error("Confira o valor da UAD e o desconto informado.");
    const rawBase = String(f.get("base") || "").trim();
    if (percent && rawBase && (!Number.isFinite(Number(rawBase)) || Number(rawBase) < 0)) throw Error("Informe um valor econômico válido.");
    const base = percent && rawBase ? Number(rawBase) : null;
    const floor = f.get("service")==="custom" ? num(form,"custom") : uads*uad;
    if (!Number.isFinite(floor) || floor < 0) throw Error("Informe um honorário válido.");
    const percentAmount = base === null ? null : base*percent;
    const recommended = Math.max(floor,percentAmount ?? 0), discountValue=recommended*discount/100, final=recommended-discountValue;
    const details = [["Item da tabela OAB-CE",item],["Referência em UAD",moneyBR(floor)]];
    if (percentAmount !== null) details.push([`Percentual ${percent*100}% sobre ${moneyBR(base)}`,moneyBR(percentAmount)]);
    details.push(["Valor de referência considerado",moneyBR(recommended)],[`Desconto simulado (${discount}%)`,moneyBR(discountValue)],["Valor após desconto simulado",moneyBR(final)]);
    legalState.results.fees = resultCard("Referência de honorários", details, moneyBR(final), `Equivalente aproximado: ${(final/uad).toLocaleString("pt-BR",{maximumFractionDigits:2})} UAD. Nos itens com percentual e valor econômico informado, foi considerada a maior referência entre UAD e percentual. A redução simulada pode ficar abaixo da referência da tabela.`);
  }
  function toolMarkup(tool) {
    if (tool === "labor") return laborForm();
    if (tool === "dosimetry") return dosimetryForm();
    if (tool === "remission") return remissionForm();
    if (tool === "fees") return feesForm();
    return dashboard();
  }
  const calculations = { dosimetry: calculateDosimetry, remission: calculateRemission, fees: calculateFees };

  function showError(message) {
    const box = root.querySelector("[data-legal-error]");
    box.textContent = message;
    box.hidden = !message;
  }

  function render(focus = false) {
    root.innerHTML = '<p class="legal-error" data-legal-error role="status" hidden></p>' + toolMarkup(legalState.tool);
    frame = root.querySelector("[data-labor-calculator-frame]");
    preferencesSent = false;
    if (focus) root.querySelector("[data-legal-back], [data-legal-tool]")?.focus();
  }

  async function handleClick(event) {
    const back = event.target.closest("[data-legal-back]");
    if (back) {
      legalState.tool = "dashboard";
      render(true);
      return;
    }
    const tile = event.target.closest("[data-legal-tool]");
    if (!tile || opening) return;
    opening = true;
    tile.disabled = true;
    showError("");
    try {
      await verify();
      if (disposed) return;
      legalState.tool = tile.dataset.legalTool;
      render(true);
    } catch (error) {
      if (!disposed) showError(error.message);
    } finally {
      opening = false;
      tile.disabled = false;
    }
  }

  function handleChange(event) {
    if (event.target.name === "service" && event.target.form?.dataset.legalForm === "fees") {
      event.target.form.querySelector(".legal-custom-fee").hidden = event.target.value !== "custom";
      event.target.form.querySelector(".legal-economic-base").hidden = !feeRules[event.target.value]?.percent;
    }
  }

  function handleSubmit(event) {
    const form = event.target;
    const kind = form.dataset.legalForm;
    if (!Object.hasOwn(calculations, kind)) return;
    event.preventDefault();
    showError("");
    try {
      calculations[kind](form);
      const result = form.parentElement.querySelector(`[data-legal-result="${kind}"]`);
      result.innerHTML = legalState.results[kind];
      result.setAttribute("role", "status");
    } catch (error) {
      showError(error.message || "Não foi possível calcular. Confira os dados informados.");
    }
  }
  root.addEventListener("click", handleClick);
  root.addEventListener("change", handleChange);
  root.addEventListener("submit", handleSubmit);
  render();

  return () => {
    disposed = true;
    frame = null;
    themeObserver.disconnect();
    window.removeEventListener("message", rememberOffice);
    root.removeEventListener("click", handleClick);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("submit", handleSubmit);
    root.replaceChildren();
  };
};
