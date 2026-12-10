/* Calculadoras jurídicas: acesso individual concedido pelo administrador. */
(() => {
  const legalState = { tool: "dashboard", results: {} };
  const laborStorageKeys = ["cvt_escritorio", "cvt_logo"];
  let activeLaborFrame = null;
  let activeLaborStorageNamespace = "";
  const laborTheme = () => document.body.dataset.theme === "dark" ? "dark" : "light";
  new MutationObserver(() => {
    activeLaborFrame?.contentWindow?.postMessage({ type: "meu-patrimonio-legal-theme", theme: laborTheme() }, "*");
  }).observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("message", event => {
    if (!activeLaborFrame || event.source !== activeLaborFrame.contentWindow) return;
    const data = event.data;
    if (!data || data.type !== "meu-patrimonio-legal-storage" || !laborStorageKeys.includes(data.key)) return;
    const key = activeLaborStorageNamespace + data.key;
    try {
      if (data.action === "remove") localStorage.removeItem(key);
      else if (data.action === "set" && typeof data.value === "string" && data.value.length <= 5_000_000) localStorage.setItem(key, data.value);
    } catch { /* A calculadora continua funcionando nesta sessão se o armazenamento estiver cheio. */ }
  });
  const moneyBR = value => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = (form, name) => Number(new FormData(form).get(name) || 0);
  const dateBR = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : "—";
  const escLegal = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const entitled = () => authUser?.role === "admin" || hasFeature("legal.calculators");
  const tiles = [
    ["labor", "Calculadora trabalhista", "Estimativa de verbas rescisórias com parâmetros CLT", "⚖"],
    ["dosimetry", "Dosimetria da pena", "Memória de cálculo organizada nas três fases", "§"],
    ["remission", "Remição da pena", "Estimativa por trabalho, estudo e leitura", "▤"],
    ["fees", "Honorários OAB-CE", "Referência da tabela com desconto informado", "R$"],
  ];

  function dashboard() {
    return `<section class="card legal-hero"><div><span class="eyebrow">RECURSO JURÍDICO</span><h2>Calculadora Jurídica</h2><p>Ferramentas independentes para estimativas e conferência profissional.</p></div><span class="legal-hero-icon">⚖</span></section>
      <div class="legal-tool-grid">${tiles.map(([id, title, desc, icon]) => `<button type="button" class="card legal-tool-card ${entitled() ? "" : "locked"}" data-legal-tool="${id}" ${entitled() ? "" : `aria-disabled="true" title="Disponível mediante liberação individual do administrador"`}><span class="legal-tool-icon">${icon}</span><strong>${title}</strong><span>${desc}</span>${entitled() ? '<em>Abrir calculadora →</em>' : '<em>🔒 Liberação do administrador</em>'}</button>`).join("")}</div>
      <p class="notice legal-disclaimer">Os resultados são estimativas de apoio e não substituem análise dos autos, conferência de documentos, legislação e jurisprudência aplicáveis, nem decisão judicial. Os dados digitados ficam somente nesta sessão do navegador e não são salvos no sistema.</p>`;
  }
  function shell(content) {
    const selected = tiles.find(x => x[0] === legalState.tool);
    return `<section class="card legal-workbench"><div class="legal-workbench-head"><button class="btn secondary" type="button" data-legal-back>← Todas as calculadoras</button><div><span class="eyebrow">CALCULADORA JURÍDICA</span><h2>${selected?.[1] || "Calculadora Jurídica"}</h2></div></div>${content}</section>`;
  }
  function dashboardContent() { return dashboard(); }
  function laborForm() {
    return shell(`<p class="legal-intro">Calculadora Trabalhista completa. O conteúdo roda isolado nesta tela; os dados preenchidos não são enviados nem salvos na conta.</p><div class="labor-calculator-frame-wrap"><div class="labor-calculator-loading" data-labor-calculator-loading role="status">Carregando a calculadora trabalhista…</div><iframe class="labor-calculator-frame" data-labor-calculator-frame title="Calculadora Trabalhista" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" hidden></iframe></div><p class="notice legal-disclaimer">Ferramenta de apoio. Confira os parâmetros e resultados com os documentos do caso e a legislação vigente antes de usar em cálculos ou decisões.</p>`);
  }

  async function loadLaborCalculatorFrame() {
    const frame = document.querySelector('[data-labor-calculator-frame]');
    const loading = document.querySelector('[data-labor-calculator-loading]');
    if (!frame || frame.dataset.loading === 'true' || frame.dataset.loaded === 'true') return;
    frame.dataset.loading = 'true';
    try {
      const response = await fetch('/api/public/labor-calculator?v=85', {
        credentials: 'omit',
        headers: { Authorization: 'Bearer ' + await cloudToken(), Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw Error([403, 503].includes(response.status) && details.error
          ? details.error
          : 'Não foi possível carregar a calculadora trabalhista. Atualize a página e tente novamente.');
      }
      const { html } = await response.json();
      if (typeof html !== 'string' || !html.includes('<meta name="meu-patrimonio-calculator" content="labor-v6.5.1">')) {
        throw Error('A versão da calculadora ainda não está disponível no servidor.');
      }
      if (!entitled() || !frame.isConnected) return;
      activeLaborStorageNamespace = `meu-patrimonio-legal-calculator-${authUser.id}-`;
      const storageSeed = Object.fromEntries(laborStorageKeys.map(key => {
        try { return [key, localStorage.getItem(activeLaborStorageNamespace + key)]; }
        catch { return [key, null]; }
      }).filter(([, value]) => value !== null));
      const safeSeed = JSON.stringify(storageSeed).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
      const bootstrap = `<script>window.__MP_LEGAL_STORAGE_SEED__=${safeSeed};window.__MP_LEGAL_THEME__=${JSON.stringify(laborTheme())};</script>`;
      activeLaborFrame = frame;
      frame.srcdoc = html.replace("</head>", `${bootstrap}</head>`);
      frame.hidden = false;
      frame.dataset.loaded = 'true';
      if (loading) loading.remove();
    } catch (error) {
      if (loading) loading.textContent = error.message || 'Não foi possível carregar a calculadora trabalhista.';
    } finally {
      frame.dataset.loading = 'false';
    }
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
    return shell(`<p class="legal-intro">Referência OAB-CE. A tabela anexada traz os serviços em UAD; a ferramenta aplica a UAD atual informada pela OAB-CE (R$ 173,80) e permite simular desconto comercial.</p>
      <form class="legal-form" data-legal-form="fees"><div class="legal-form-grid">
        <label class="field"><span>Serviço de referência</span><select name="service"><option value="consult">Consulta · 5 UAD</option><option value="technical">Hora técnica · 5 UAD</option><option value="admin">Acompanhamento/defesa em processo administrativo · 30 UAD ou 10%</option><option value="civil">Procedimento civil ordinário · 60 UAD ou 20%</option><option value="labor">Juizado especial cível · 15 UAD ou 20%</option><option value="criminal-summary">Defesa criminal · procedimento sumário · 120 UAD</option><option value="criminal-common">Defesa criminal · procedimento comum · 160 UAD</option><option value="criminal-special">Defesa criminal · procedimento especial · 240 UAD</option><option value="criminal-execution">Defesa em execução penal · 120 UAD</option><option value="habeas">Habeas Corpus autônomo · 160 UAD</option><option value="custom">Valor fixo personalizado (informado pelo profissional)</option></select></label>
        <label class="field"><span>Valor econômico de referência (R$), se houver</span><input name="base" type="number" min="0" step="0.01" value="0"></label><label class="field"><span>Desconto simulado (%)</span><input name="discount" type="number" min="0" max="100" step="0.1" value="0"></label><label class="field"><span>UAD aplicada (R$)</span><input name="uad" type="number" min="0.01" step="0.01" value="173.80" required></label><label class="field legal-custom-fee" hidden><span>Honorário fixo informado (R$)</span><input name="custom" type="number" min="0" step="0.01" value="0"></label>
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
  function calculateLabor(form) {
    const f = new FormData(form), admission = new Date(`${f.get("admission")}T12:00:00`), termination = new Date(`${f.get("termination")}T12:00:00`), salary = Number(f.get("salary")) + Number(f.get("variable") || 0), type = f.get("type");
    if (!Number.isFinite(admission.getTime()) || !Number.isFinite(termination.getTime()) || termination < admission || salary <= 0) throw Error("Confira as datas e a remuneração informada.");
    const dayRate = salary / 30, workedDays = Math.min(30, num(form,"workedDays"));
    const salaryBalance = dayRate * workedDays;
    const years = Math.max(0, termination.getFullYear() - admission.getFullYear() - (termination.getMonth() < admission.getMonth() || (termination.getMonth() === admission.getMonth() && termination.getDate() < admission.getDate()) ? 1 : 0));
    const noticeDays = Math.min(90, 30 + Math.max(0, years) * 3);
    let notice = 0, noticeDeduction = 0;
    if (["dismissal","agreement"].includes(type) && f.get("notice") === "indemnified") notice = dayRate * noticeDays * (type === "agreement" ? .5 : 1);
    if (type === "resignation" && f.get("notice") === "unserved") noticeDeduction = Math.min(salary, dayRate * 30);
    const startMonth = termination.getFullYear() === admission.getFullYear() ? admission.getMonth() : 0;
    let thirteenthMonths = 0;
    for (let month = startMonth; month <= termination.getMonth(); month++) {
      let from = new Date(termination.getFullYear(), month, 1), to = new Date(termination.getFullYear(), month + 1, 0);
      if (admission > to || termination < from) continue;
      const first = admission > from ? admission : from, last = termination < to ? termination : to;
      if (Math.floor((last - first) / 86400000) + 1 >= 15) thirteenthMonths++;
    }
    thirteenthMonths = Math.min(12, Math.max(0, thirteenthMonths));
    const thirteenth = type === "cause" ? 0 : salary * thirteenthMonths / 12;
    let vacationMonths = 0;
    let eligibleServiceMonths = 0;
    for (let year = admission.getFullYear(), month = admission.getMonth(); year < termination.getFullYear() || (year === termination.getFullYear() && month <= termination.getMonth()); ) {
      const firstDay = new Date(year,month,1), lastDay = new Date(year,month+1,0);
      const from = admission > firstDay ? admission : firstDay, to = termination < lastDay ? termination : lastDay;
      if (to >= from && Math.floor((to-from)/86400000)+1 >= 15) eligibleServiceMonths++;
      month++; if(month===12){month=0;year++;}
    }
    vacationMonths = eligibleServiceMonths % 12;
    const proportionalVacation = type === "cause" ? 0 : salary * vacationMonths/12 * 4/3;
    const vacationPeriods = num(form,"vacationPeriods"), overduePeriods = Math.min(vacationPeriods, num(form,"overduePeriods"));
    const vacationFull = salary * 4/3 * (vacationPeriods + overduePeriods);
    const fgts = num(form,"fgts"), fgtsFine = type === "dismissal" ? fgts*.4 : type === "agreement" ? fgts*.2 : 0;
    const otherCredits = num(form,"otherCredits"), otherDeductions = num(form,"otherDeductions");
    const gross = salaryBalance + notice + thirteenth + proportionalVacation + vacationFull + fgtsFine + otherCredits;
    const total = Math.max(0, gross - noticeDeduction - otherDeductions);
    legalState.results.labor = resultCard("Verbas rescisórias (brutas)", [["Saldo de salário",moneyBR(salaryBalance)],["Aviso-prévio estimado",moneyBR(notice)],["13º proporcional ("+thirteenthMonths+"/12)",moneyBR(thirteenth)],["Férias proporcionais + 1/3",moneyBR(proportionalVacation)],["Férias integrais pendentes + 1/3",moneyBR(vacationFull)],["Multa estimada do FGTS",moneyBR(fgtsFine)],["Outros créditos",moneyBR(otherCredits)],["Descontos informados",moneyBR(otherDeductions+noticeDeduction)]], moneyBR(total), `Tempo de serviço estimado: ${years} ano(s) completos. Aviso considerado: ${noticeDays} dias. Valores não incluem tributos/descontos legais automáticos.`);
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
    consult:[5,0], technical:[5,0], admin:[30,.1], civil:[60,.2], labor:[15,.2],
    "criminal-summary":[120,0], "criminal-common":[160,0], "criminal-special":[240,0], "criminal-execution":[120,0], habeas:[160,0], custom:[0,0],
  };
  function calculateFees(form) {
    const f = new FormData(form), [uads,percent] = feeRules[f.get("service")] || [0,0], uad = num(form,"uad"), base = num(form,"base"), discount = num(form,"discount");
    if (uad<=0 || discount<0 || discount>100) throw Error("Confira o valor da UAD e o desconto informado.");
    const floor = f.get("service")==="custom" ? num(form,"custom") : uads*uad, percentAmount=base*percent, recommended=Math.max(floor,percentAmount), discountValue=recommended*discount/100, final=recommended-discountValue;
    legalState.results.fees = resultCard("Referência de honorários", [["Piso da tabela usado",moneyBR(floor)],[`Percentual ${percent*100}% sobre a base`,moneyBR(percentAmount)],["Valor de referência considerado",moneyBR(recommended)],[`Desconto simulado (${discount}%)`,moneyBR(discountValue)],["Valor após desconto simulado",moneyBR(final)]], moneyBR(final), `Equivalente aproximado: ${(final/uad).toLocaleString("pt-BR",{maximumFractionDigits:2})} UAD. O simulador compara piso e percentual somente nos itens parametrizados com ambos.`);
  }
  function toolMarkup(tool) {
    if (tool === "labor") return laborForm();
    if (tool === "dosimetry") return dosimetryForm();
    if (tool === "remission") return remissionForm();
    if (tool === "fees") return feesForm();
    return dashboardContent();
  }
  function legalPanel() {
    if (!entitled() && legalState.tool !== "dashboard") return `<section class="card legal-locked-panel"><span>🔒</span><h2>Acesso mediante liberação administrativa</h2><p>Esta área não está incluída em nenhum plano. Solicite ao administrador a liberação individual na aba Admin.</p><button class="btn secondary" type="button" data-legal-back>Ver opções disponíveis</button></section>`;
    return toolMarkup(legalState.tool);
  }
  function wrapCalculatorContent() {
    const content = document.querySelector("#content");
    if (!content) return;
    if (page === "calculadoras-juridicas") {
      if (content.querySelector(".legal-calculator-page")) return;
      content.innerHTML = `<div class="calculator-hub legal-calculator-page"><section class="legal-panel">${legalPanel()}</section></div>`;
      return;
    }
    if (page !== "calculadoras" || content.querySelector(".calculator-tabs")) return;
    const old = [...content.children];
    const welcome = old.find(el => el.classList.contains("welcome"));
    const planning = old.find(el => el.classList.contains("grid"));
    const compound = old.find(el => el.classList.contains("compound-card"));
    const shell = document.createElement("div"); shell.className = "calculator-hub";
    shell.innerHTML = `<div class="calculator-tabs" role="tablist" aria-label="Calculadoras financeiras"><button type="button" role="tab" data-calculator-tab="planning" aria-selected="true">Planejamento</button><button type="button" role="tab" data-calculator-tab="compound" aria-selected="false">Juros compostos</button></div><div class="calculator-panels"><section data-calculator-panel="planning" role="tabpanel"></section><section data-calculator-panel="compound" role="tabpanel" hidden></section></div>`;
    content.replaceChildren(shell);
    const panel = name => shell.querySelector(`[data-calculator-panel="${name}"]`);
    if (welcome) panel("planning").append(welcome);
    if (planning) panel("planning").append(planning);
    if (compound) panel("compound").append(compound);
    shell.querySelectorAll("[data-calculator-tab]").forEach(button => {
      button.addEventListener("click", () => {
        const tab = button.dataset.calculatorTab;
        shell.querySelectorAll("[data-calculator-tab]").forEach(item => item.setAttribute("aria-selected",String(item===button)));
        shell.querySelectorAll("[data-calculator-panel]").forEach(item => item.hidden=item.dataset.calculatorPanel!==tab);
      });
    });
  }
  const previousRender = render;
  render = function() { const result = previousRender(); wrapCalculatorContent(); if(page==='calculadoras-juridicas'&&legalState.tool==='labor') queueMicrotask(loadLaborCalculatorFrame); else { activeLaborFrame=null; activeLaborStorageNamespace=""; } return result; };
  const previousSetPage = setPage;
  setPage = function(next) { const feature=next==="calculadoras-juridicas"?"legal.calculators":next==="calculadoras"?"planning.view":null;if(feature&&!hasFeature(feature)){toast(next==="calculadoras-juridicas"?"Calculadoras Jurídicas dependem de liberação individual do administrador.":"Calculadoras financeiras não estão disponíveis no seu nível de acesso.");return}return previousSetPage(next); };
  const previousApplyFeatureAccess = applyFeatureAccess;
  applyFeatureAccess = function() { previousApplyFeatureAccess(); };
  document.addEventListener("click", event => {
    const back = event.target.closest("[data-legal-back]");
    if(back){legalState.tool="dashboard";const panel=document.querySelector('.legal-calculator-page>.legal-panel');if(panel)panel.innerHTML=legalPanel();activeLaborFrame=null;activeLaborStorageNamespace="";return;}
    const tile = event.target.closest("[data-legal-tool]");
    if(tile){event.preventDefault();if(!entitled()){toast("A Calculadora Jurídica depende de liberação individual do administrador.");return;}legalState.tool=tile.dataset.legalTool;const panel=document.querySelector('.legal-calculator-page>.legal-panel');if(panel)panel.innerHTML=legalPanel();if(legalState.tool==='labor')queueMicrotask(loadLaborCalculatorFrame);}
  });
  document.addEventListener("change", event => {
    if(event.target.name==="service" && event.target.form?.dataset.legalForm==="fees") event.target.form.querySelector(".legal-custom-fee").hidden=event.target.value!=="custom";
  });
  document.addEventListener("submit", event => {
    const form=event.target; if(!form?.matches("[data-legal-form]"))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!entitled()){toast("A Calculadora Jurídica depende de liberação individual do administrador.");return;}
    try {
      const kind=form.dataset.legalForm;
      ({labor:calculateLabor,dosimetry:calculateDosimetry,remission:calculateRemission,fees:calculateFees})[kind](form);
      const holder=form.parentElement.querySelector(`[data-legal-result="${kind}"]`);if(holder)holder.innerHTML=legalState.results[kind];
    } catch(error) { toast(error.message || "Não foi possível calcular. Confira os dados informados."); }
  },true);
})();
