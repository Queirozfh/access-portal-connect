/* Carregado somente após autorização na sessão jurídica. */
window.mountLegalWorkbench = function mountLegalWorkbench(root, userId, verify, options) {
  const legalState = { tool: "dashboard", results: {}, feePickerOpen: false, feeService: null };
  let settings = options;
  const feeReference = () => settings?.fees ?? {
    amountCents: 17380, effectiveFrom: null,
    source: "https://oabce.org.br/wp-content/uploads/2024/05/TABELA-DE-HONORARIOS-23032023.pdf",
  };
  const feeKey = () => JSON.stringify(feeReference());
  const defaultUad = () => (feeReference().amountCents / 100).toFixed(2);
  const accessState = id => settings?.tools[id] ?? "available";
  const mayOpen = id => accessState(id) === "available" || (accessState(id) === "pilot" && settings?.isAdmin);
  const stateLabel = id => accessState(id) === "pilot" ? "Em teste" : "Em manutenção";
  let calculatorArea = "all";
  let calculatorQuery = "";
  const storageKeys = ["cvt_escritorio", "cvt_logo"];
  const storagePrefix = `meu-patrimonio-legal-calculator-${userId}-`;
  const feeDraftKey = storagePrefix + "fee-draft";
  try {
    const draft = JSON.parse(sessionStorage.getItem(feeDraftKey) || "null");
    if (draft && typeof draft.service === "string") legalState.feeService = draft.service;
    if (draft && typeof draft.discount === "string") legalState.feeDiscount = draft.discount;
    if (draft && typeof draft.base === "string") legalState.feeBase = draft.base;
    if (draft && draft.uadReference === feeKey() && typeof draft.uad === "string") legalState.feeUad = draft.uad;
    if (draft && typeof draft.custom === "string") legalState.feeCustom = draft.custom;
  } catch { /* O rascunho é opcional. */ }
  function rememberFeeDraft(form) {
    if (form) {
      const value = name => String(new FormData(form).get(name) ?? "");
      legalState.feeService = value("service") || legalState.feeService;
      legalState.feeDiscount = value("discount");
      legalState.feeBase = value("base");
      legalState.feeUad = value("uad");
      legalState.feeCustom = value("custom");
    }
    try { sessionStorage.setItem(feeDraftKey, JSON.stringify({ service: legalState.feeService, discount: legalState.feeDiscount ?? "0", base: legalState.feeBase ?? "", uad: legalState.feeUad, uadReference: feeKey(), custom: legalState.feeCustom ?? "0" })); }
    catch { /* O cálculo continua disponível sem armazenamento. */ }
  }
  const portal = root.closest(".legal-portal");
  let frame = null;
  let preferencesSent = false;
  let opening = false;
  let disposed = false;
  function sendFramePreferences() {
    frame?.contentWindow?.postMessage({
      type: "hub-legal-preferences",
      theme: portal.dataset.theme,
      office: Object.fromEntries(storageKeys.map(key => {
        try { return [key, localStorage.getItem(storagePrefix + key)]; }
        catch { return [key, null]; }
      })),
    }, "*");
  }
  const themeObserver = new MutationObserver(() => {
    frame?.contentWindow?.postMessage({ type: "meu-patrimonio-legal-theme", theme: portal.dataset.theme }, "*");
  });
  themeObserver.observe(portal, { attributes: true, attributeFilter: ["data-theme"] });
  function rememberLaborMessage(event) {
    if (!frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data?.type === "hub-legal-labor-ready" && !preferencesSent) {
      preferencesSent = true;
      sendFramePreferences();
      return;
    }
    if (data?.type === "hub-legal-labor-height" && Number.isFinite(data.height)) {
      const height = Math.min(30000, Math.max(550, Math.ceil(data.height) + 4));
      if (Math.abs(frame.offsetHeight - height) > 4) frame.style.height = `${height}px`;
      return;
    }
    if (!data || data.type !== "meu-patrimonio-legal-storage" || !storageKeys.includes(data.key)) return;
    try {
      const key = storagePrefix + data.key;
      if (data.action === "remove") localStorage.removeItem(key);
      if (data.action === "set" && typeof data.value === "string" && data.value.length <= 5_000_000) localStorage.setItem(key, data.value);
    } catch { /* O armazenamento local pode estar indisponível. */ }
  }
  window.addEventListener("message", rememberLaborMessage);
  const moneyBR = value => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = (form, name) => Number(new FormData(form).get(name) || 0);
  const dateBR = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : "—";
  let debtPanel;
  const tiles = [
    ["inss", "Aposentadoria do INSS por conta própria", "Recolhimento mensal, carência e projeção de benefício", "R$"],
    ["deadline", "Prazos processuais", "Contagem pelo CPC, CPP e CLT com calendário e memória dia a dia", "◷"],
    ["debt", "Atualização de débitos judiciais e cumprimento de sentença", "Correção, juros, abatimentos e memória de cálculo", "▤"],
    ["vehicle", "Financiamento veicular e troca de veículos", "Tabela Price, antecipação de parcelas e simulação de troca", "R$"],
    ["labor", "Calculadora trabalhista", "Estimativa de verbas rescisórias com parâmetros CLT", "⚖"],
    ["dosimetry", "Dosimetria da pena", "Memória de cálculo organizada nas três fases", "§"],
    ["remission", "Remição da pena", "Estimativa por trabalho, estudo e leitura", "▤"],
    ["fees", "Honorários OAB-CE", "Referência da tabela com desconto informado", "R$"],
  ];
  const calculatorAreas = [
    ["general", "Geral", "Geral", "Ferramentas úteis em qualquer área da advocacia", ["deadline", "fees"]],
    ["labor", "Direito do Trabalho", "Trabalho", "Verbas e cálculos da Justiça do Trabalho", ["labor"]],
    ["social-security", "Direito Previdenciário", "Previdenciário", "Benefícios, tempo de contribuição e atrasados", ["inss"]],
    ["civil", "Direito Cível", "Cível", "Débitos, contratos e cumprimento de sentença", ["debt", "vehicle"]],
    ["criminal", "Direito Criminal", "Criminal", "Dosimetria e execução penal", ["dosimetry", "remission"]],
  ];
  const upcoming = [
    ["criminal", "Execução penal", "Projeções de progressão de regime e livramento condicional com datas-base, detração e dias de remição. Possibilidade de aproveitar o resultado da calculadora de remição.", "§"],
    ["criminal", "Prescrição penal", "Linha do tempo com o prazo aplicável, a data estimada da prescrição e os marcos interruptivos e suspensivos informados.", "◷"],
    ["civil", "Repetição de indébito", "Comparação entre restituição simples e em dobro, com demonstrativo por cobrança e reaproveitamento da atualização monetária da calculadora de débitos judiciais.", "↺"],
    ["civil", "Pensão alimentícia e parcelas em atraso", "Demonstrativo mensal a partir do valor ou percentual fixado, com reajustes, pagamentos parciais e saldo por competência.", "R$"],
    ["civil", "Inventário e partilha", "Simulação de meação e quinhões em cenários simples, com demonstrativo por bem e herdeiro. O ITCMD do Ceará fica para uma etapa posterior.", "▤"],
  ];

  function calculatorCard([id, title, description, icon]) {
    const body = `<span class="legal-tool-icon" aria-hidden="true">${icon}</span><strong>${title}</strong><span>${description}</span>`;
    const status = accessState(id);
    return mayOpen(id)
      ? `<button type="button" class="card legal-tool-card" data-legal-tool="${id}">${body}<em>${status === "pilot" ? "Testar calculadora" : "Abrir calculadora"} <span aria-hidden="true">→</span></em></button>`
      : `<div class="card legal-tool-card locked">${body}<em>${stateLabel(id)}</em></div>`;
  }

  function calculatorResults() {
    const normalize = value => value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "").trim();
    const query = normalize(calculatorQuery);
    const matches = (title, description) => !query || normalize(title + " " + description).includes(query);
    const areaMatches = id => calculatorArea === "all" || calculatorArea === id;
    const sections = calculatorAreas.filter(([id]) => areaMatches(id)).map(([id, name, , description, tools]) => {
      const cards = tools.map(tool => tiles.find(tile => tile[0] === tool)).filter(tile => matches(tile[1], tile[2]));
      if (query && !cards.length) return "";
      const count = tools.length;
      return `<section class="legal-calculator-area" aria-labelledby="legal-calculator-area-${id}">
        <div class="legal-calculator-area-head"><h2 id="legal-calculator-area-${id}">${name}</h2><span>${count} ${count === 1 ? "calculadora" : "calculadoras"}</span><p>${description}</p></div>
        <div class="legal-tool-grid legal-calculator-grid">
          ${cards.length ? cards.map(calculatorCard).join("") : '<div class="legal-calculator-empty"><strong>Nenhuma calculadora nesta área</strong><span>Em breve</span></div>'}
        </div>
      </section>`;
    }).join("");
    const planned = upcoming.filter(([area, title, description]) => areaMatches(area) && matches(title, description));
    const plannedSection = planned.length ? `<section class="legal-calculator-area legal-tool-upcoming" aria-labelledby="legal-upcoming">
      <div class="legal-calculator-area-head"><h2 id="legal-upcoming">Em breve</h2></div>
      <div class="legal-tool-grid legal-calculator-grid">
        ${planned.map(([, title, description, icon]) => `<div class="card legal-tool-card locked"><span class="legal-tool-icon" aria-hidden="true">${icon}</span><strong>${title}</strong><span>Primeira versão prevista</span><span>${description}</span></div>`).join("")}
      </div>
    </section>` : "";
    return sections + plannedSection || '<p class="legal-calculator-no-results" role="status">Nenhuma calculadora encontrada.</p>';
  }

  function dashboard() {
    const filters = [["all", "Todas", tiles.length], ...calculatorAreas.map(([id, , label, , tools]) => [id, label, tools.length])];
    return `<div class="legal-calculator-menu">
      <div class="legal-calculator-bar">
        <div class="legal-calculator-filters" role="group" aria-label="Filtrar por área">
          ${filters.map(([id, label, count]) => `<button class="legal-calculator-filter" type="button" data-calculator-area="${id}" aria-pressed="${id === calculatorArea}" aria-controls="legal-calculator-results">${label} <span>${count}</span></button>`).join("")}
        </div>
        <input class="legal-calculator-search" type="search" data-calculator-search placeholder="Buscar calculadora" aria-label="Buscar calculadora" aria-controls="legal-calculator-results">
      </div>
      <div id="legal-calculator-results" data-calculator-results>${calculatorResults()}</div>
      <p class="notice legal-disclaimer">Os resultados são estimativas de apoio e não substituem análise dos autos, conferência de documentos, legislação e jurisprudência aplicáveis, nem decisão judicial. Os dados digitados ficam somente nesta sessão do navegador e não são salvos no sistema.</p>
    </div>`;
  }

  function shell(content) {
    const selected = tiles.find(x => x[0] === legalState.tool);
    return `<section class="card legal-workbench"><div class="legal-workbench-head"><button class="btn secondary" type="button" data-legal-back>← Todas as calculadoras</button><div><span class="eyebrow">CALCULADORA JURÍDICA</span><h2 tabindex="-1" data-legal-tool-heading>${selected?.[1] || "Calculadora Jurídica"}</h2></div></div>${content}</section>`;
  }
  function laborForm() {
    return `<div class="legal-labor-view"><button class="btn secondary" type="button" data-legal-back>← Todas as calculadoras</button><iframe class="labor-calculator-frame" data-labor-calculator-frame title="Calculadora Trabalhista" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" scrolling="no" src="/api/public/legal?resource=labor&embed=1"></iframe><p class="notice legal-disclaimer">Ferramenta de apoio. Confira os parâmetros e resultados com os documentos do caso e a legislação vigente antes de usar em cálculos ou decisões.</p></div>`;
  }

  function dosimetryForm() {
    const groups = [
      ["judicial", "Circunstâncias judiciais · art. 59", ["Culpabilidade — reprovação da conduta no caso concreto", "Antecedentes — condenações definitivas que não configuram reincidência", "Conduta social — família, trabalho e comunidade", "Personalidade do agente", "Motivos do crime", "Circunstâncias do crime — modo, tempo, lugar e meios", "Consequências do crime além das próprias do tipo", "Comportamento da vítima"]],
      ["aggravating", "Agravantes · arts. 61 e 62", ["61, I · Reincidência", "61, II, a · Motivo fútil ou torpe", "61, II, b · Facilitar ou assegurar outro crime", "61, II, c · Traição, emboscada ou dissimulação", "61, II, d · Meio insidioso ou cruel, ou perigo comum", "61, II, e · Contra ascendente, descendente, irmão ou cônjuge", "61, II, f · Abuso de autoridade, relações domésticas ou violência contra a mulher", "61, II, g · Abuso de poder ou violação de dever profissional", "61, II, h · Contra criança, maior de 60 anos, enfermo ou gestante", "61, II, i · Ofendido sob proteção imediata da autoridade", "61, II, j · Calamidade pública ou desgraça da vítima", "61, II, l · Embriaguez preordenada", "61, II, m · Nas dependências de instituição de ensino", "62, I · Promove ou organiza cooperação; dirige os agentes", "62, II · Coage ou induz outrem à execução", "62, III · Instiga ou determina pessoa sob autoridade ou não punível", "62, IV · Participa mediante paga ou promessa de recompensa"]],
      ["mitigating", "Atenuantes · arts. 65 e 66", ["65, I · Menor de 21 anos no fato ou maior de 70 na sentença (ressalva legal para violência sexual contra a mulher)", "65, II · Desconhecimento da lei", "65, III, a · Relevante valor social ou moral", "65, III, b · Evitou/minorou consequências ou reparou o dano", "65, III, c · Coação resistível, ordem superior ou violenta emoção", "65, III, d · Confissão espontânea", "65, III, e · Influência de multidão em tumulto não provocado", "66 · Circunstância relevante não prevista expressamente"]],
    ];
    const checklist = ([name, title, items]) => `<fieldset class="legal-dosimetry-options"><legend>${title}</legend><div class="legal-dosimetry-checklist">${items.map((label, index) => `<label class="legal-dosimetry-choice"><input type="checkbox" name="${name}" value="${index}"><span>${label}</span></label>`).join("")}</div></fieldset>`;
    const duration = (name, title) => `<fieldset class="legal-dosimetry-duration"><legend>${title}</legend><div class="legal-dosimetry-units">${[["years","Anos"],["months","Meses"],["days","Dias"]].map(([unit,label]) => `<label class="field"><span>${label}</span><input name="${name}_${unit}" type="number" min="0" step="1" value="0" inputmode="numeric" required></label>`).join("")}</div></fieldset>`;
    return shell(`<p class="legal-intro">Simule as três fases em anos, meses e dias. Marque apenas circunstâncias fundamentadas e não utilizadas como elementares, qualificadoras ou em outra fase.</p>
      <form class="legal-form" data-legal-form="dosimetry">
        <section class="legal-dosimetry-section"><span class="eyebrow">01 · PENA-BASE</span><h3>Limites legais e circunstâncias judiciais</h3><div class="legal-dosimetry-limits">${duration("minimum","Pena mínima")}${duration("maximum","Pena máxima")}</div><p class="legal-intro">Critério da simulação: cada marcação soma 1/8 do intervalo entre o mínimo e o máximo. A pena-base começa no mínimo legal.</p>${checklist(groups[0])}</section>
        <section class="legal-dosimetry-section"><span class="eyebrow">02 · PENA INTERMEDIÁRIA</span><h3>Agravantes e atenuantes</h3><p class="legal-intro">Cada marcação altera em 1/6 a pena-base da 1ª fase. A soma é aplicada sobre a mesma base, sem juros compostos. Confira a preponderância do art. 67.</p><div class="legal-dosimetry-limits">${checklist(groups[1])}${checklist(groups[2])}</div><label class="field"><span>Observar o mínimo legal na 2ª fase (Súmula 231/STJ)</span><select name="floor"><option value="yes" selected>Sim</option><option value="no">Não · apenas simulação comparativa</option></select></label></section>
        <section class="legal-dosimetry-section"><span class="eyebrow">03 · PENA DEFINITIVA</span><h3>Causas legais de aumento e diminuição</h3><label class="field"><span>Frações aplicáveis, na ordem informada (ex.: +1/3, -1/6)</span><input name="factors" placeholder="+1/3, -1/6" autocomplete="off"></label><p class="legal-intro">Informe somente causas previstas para o delito. Em concurso de causas, confira o art. 68, parágrafo único.</p></section>
        <button class="btn primary" type="submit">Calcular as três fases</button></form><div data-legal-result="dosimetry">${legalState.results.dosimetry||""}</div>
        <p class="notice legal-disclaimer">As frações de 1/8 e 1/6 são parâmetros didáticos, não valores obrigatórios. A valoração concreta, a compensação/preponderância do art. 67, os limites da 2ª fase e o concurso de causas exigem conferência profissional. Conversão aritmética desta tela: 1 ano = 12 meses; 1 mês = 30 dias, sem cálculo de data de cumprimento.</p>`);
  }
  function remissionForm() {
    const today = new Date(), localToday = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0,10);
    return shell(`<p class="legal-intro">Registre os períodos anuais de trabalho, estudo e leitura, depois informe a data prevista para progressão. O cálculo segue a estrutura da calculadora fornecida, com conferência separada por ano.</p>
      <form class="legal-form" data-legal-form="remission">
        <div class="legal-remission-section"><div class="legal-remission-heading"><div><span class="eyebrow">01 · REGISTROS</span><h3>Remições por ano</h3></div><button class="btn secondary" type="button" data-remission-add>+ Adicionar ano</button></div>
          <p class="legal-intro">Informe cada ano uma vez. As horas de diploma são parte das horas de estudo do mesmo ano e servem somente para calcular o bônus de 1/3.</p>
          <div class="legal-remission-rows" data-remission-rows>${remissionRow(today.getFullYear())}</div>
        </div>
        <div class="legal-remission-section"><span class="eyebrow">02 · DATAS E CRITÉRIOS</span><h3>Projeção da progressão</h3><div class="legal-form-grid">
          <label class="field"><span>Data de hoje</span><input name="today" type="date" value="${localToday}" required></label>
          <label class="field"><span>Data prevista para progressão</span><input name="progression" type="date" value="${localToday}" required></label>
        </div></div>
        <div class="legal-remission-actions"><button class="btn primary" type="submit">Calcular atualização</button><button class="btn secondary" type="button" data-remission-clear>Limpar</button></div>
      </form><div data-legal-result="remission">${legalState.results.remission||""}</div>
      <p class="notice legal-disclaimer">Fórmula-base por ano: ⌊dias de trabalho ÷ 3⌋ + ⌊horas totais de estudo ÷ 12⌋ + (livros × 4). Bônus por conclusão certificada: ⌊⌊horas do diploma ÷ 12⌋ ÷ 3⌋, somado apenas uma vez. Estudo exige horas distribuídas em pelo menos três dias. O bônus do art. 126, § 5º, da LEP depende de conclusão certificada de ensino fundamental, médio ou superior durante a pena. Leitura, data-base e progressão exigem análise do caso e decisão judicial.</p>`);
  }
  function remissionRow(year) {
    return `<div class="legal-remission-row" data-remission-row><label class="field"><span>Ano</span><input name="year" type="number" min="1900" max="2200" step="1" value="${year}" required></label><label class="field"><span>Dias de trabalho</span><input name="workDays" type="number" min="0" step="1" value="0" required></label><label class="field"><span>Horas totais de estudo</span><input name="studyHours" type="number" min="0" step="1" value="0" required></label><label class="field"><span>Horas ligadas a diploma certificado <small>(incluídas no total)</small></span><input name="diplomaHours" type="number" min="0" step="1" value="0" required></label><label class="field"><span>Livros avaliados</span><input name="books" type="number" min="0" max="12" step="1" value="0" required></label><button class="btn secondary legal-remission-remove" type="button" data-remission-remove aria-label="Remover ano">Remover</button></div>`;
  }
  // Entries with a simple UAD floor and, where stated, a percentage of one economic base.
  // Conditional and compound formulas in the PDF need dedicated inputs before inclusion.
  const feeCatalog = [
    ["Avulsas e extrajudiciais",[
      ["1.1","Consulta",5],["1.1e","Consulta em condições excepcionais",10],["1.2","Hora técnica",5],["1.3","Hora intelectual",8],
      ["1.4","Acompanhamento ou exame de documentos em órgão público",15,10],["1.5","Acompanhamento de citação, notificação ou perícia",10],
      ["1.6","Acompanhamento de depoimento ou testemunha, por ato",10],["1.7","Cobrança amigável",6,10],["1.8","Consignação extrajudicial",20,10],
      ["1.9","Exame e visto em constituição de pessoa jurídica",20],["1.11","Notificação extrajudicial",8],["1.12","Minuta de contrato ou documento",32,3],
      ["1.13","Parecer ou memorial escrito",20],["1.14","Parecer ou memorial complexo",40],["1.15","Participação em assembleia",16],["1.16","Petição à autoridade",12]
    ]],
    ["Administrativo e juizados especiais",[
      ["2.1","Sindicância ou processo administrativo: defesa",30,10],["2.2","Recurso administrativo",60,5],["2.3","Ação ou defesa em Direito Administrativo",100,20],
      ["3.1","Juizado especial: inicial ou contestação e audiência",15,20],["3.2","Juizado especial: segunda instância",10,10],["3.3","Sustentação oral na turma recursal",8,5]
    ]],
    ["Cível",[
      ["4.1","Procedimento ordinário: proposição ou defesa",60,20],["4.2","Procedimento sumário: proposição ou defesa",36,20],
      ["4.3","Cumprimento de sentença",30,20],["4.4","Impugnação ao cumprimento de sentença",30,20],["4.5","Execução extrajudicial",30,20],
      ["4.6","Embargos à execução extrajudicial",30,20],["4.8","Cautelar específica",30,10],["4.9","Cautelar inominada",40,20],
      ["4.10.1.1","Consignação em pagamento",40,20],["4.10.4","Prestação de contas",100],["4.10.5.1","Ação possessória de bem móvel",30,20],
      ["4.10.5.2","Ação possessória de imóvel",50,20],["4.10.7","Usucapião",60,20],["4.10.8","Divisão e demarcação",120,20],
      ["4.10.9","Embargos de terceiro",60,20],["4.10.14","Ação monitória",20,10],["4.11.1","Retificação de registro público",30],
      ["4.11.2","Alvará judicial",20,10],["4.13","Despejo contestado",60,20],["4.14","Despejo não contestado",30,10],
      ["4.19","Revisão ou arbitramento de aluguel",40,20],["4.20","Consignação de aluguel",40,20],["4.24","Cancelamento de protesto",40,10],
      ["4.25","Mandado de injunção",80],["4.26","Habeas data",40]
    ]],
    ["Família e sucessões",[
      ["6.1.10a","Ação negatória de paternidade",160],["6.1.10b","Ação rescisória de paternidade",140],
      ["6.1.13","Execução de alimentos",20],["6.1.14","Curatela",100],["6.1.15","Tutela",100],["6.1.16","Emancipação",40],
      ["6.1.17","Suprimento de outorga",60],["6.1.18a","Adoção por nacional",80],["6.1.18b","Adoção por estrangeiro",160],
      ["6.1.20","Regulamentação de visitas",80],["6.1.21","Busca e apreensão de criança ou adolescente",60],
      ["6.1.22","Interdição ou levantamento",80],["6.1.23","Alteração de guarda",60],["6.1.24","Habeas corpus em prisão civil",160],
      ["6.2.3","Inventário negativo",50],["6.2.6","Remoção de inventariante",100],["6.2.10","Nulidade de testamento",120],
      ["6.2.11","Anulação de testamento",120],["6.2.18","Retificação de partilha",40],["6.2.19","Abertura de testamento",60]
    ]],
    ["Previdenciário e trabalhista",[
      ["7.1.3","Certidão de tempo de contribuição",45],["7.1.4","Justificativa de tempo de serviço",60],["7.1.5","Recurso administrativo previdenciário",60],
      ["7.2.4","Reconhecimento judicial de tempo de contribuição",60],["8.2.1","Patrocínio do reclamado",40,20],
      ["8.2.2","Recurso ordinário do reclamado",30,5],["8.2.4a","Execução ou embargos como mandatário específico",40,20],
      ["8.6.1","Dissídio: empresa até 100 empregados",100],["8.6.2","Dissídio: empresa de 101 a 300 empregados",200],
      ["8.9","Consultoria: empresa com menos de 50 empregados",80],["8.10","Consultoria: empresa com mais de 50 empregados",120],
      ["8.11","Habilitação de crédito trabalhista",20,10]
    ]],
    ["Tributário, consumidor e ambiental",[
      ["9.1","Defesa tributária administrativa: 1ª instância",40,10],["9.1.1","Defesa tributária administrativa: 2ª instância",40,10],
      ["9.2","Parecer ou planejamento tributário",80,10],["9.3","Anulação de débito tributário",100,15],
      ["9.4","Defesa em execução fiscal",100,15],["9.5","Repetição de indébito",80,15],["9.6","Liberação de mercadorias",40,10],
      ["10.1","Defesa administrativa de fornecedor",60,20],["10.2","Parecer sobre relação de consumo",40,20],
      ["10.3","Responsabilidade por fato do produto ou serviço",60,20],["10.4","Responsabilidade por vício do produto ou serviço",60,20],
      ["10.7","Defesa judicial do fornecedor",100,20],["10.8","Audiência isolada de prova oral",24],
      ["11.1","Análise ambiental de contrato",24,3],["11.2","Defesa ambiental administrativa",48,10],
      ["11.3","Licenciamento ou certificação ambiental",100,3],["11.9","Processo criminal ambiental",200]
    ]],
    ["Eleitoral, penal e trânsito",[
      ["12.1","Queixa ou representação eleitoral",100],["12.2","Defesa em processo eleitoral",160],["12.3","Defesa por crime eleitoral",240],
      ["12.5","Requerimento ao juiz eleitoral",20],["12.6","Defesa junto ao juiz eleitoral",60],["12.7","Defesa junto ao TRE",90],
      ["12.8","Recurso ao TRE ou TSE",150],["12.9","Sustentação oral eleitoral",30],
      ["13.1","Diligência em termo circunstanciado",20],["13.2","Diligência noturna em termo circunstanciado",40],
      ["13.3","Atuação em inquérito policial",100],["13.4","Ato judicial penal",50],["13.5","Ato policial diurno",20],
      ["13.6","Ato policial noturno",50],["13.7","Exame penal com parecer verbal",20],["13.8","Exame penal com parecer escrito",60],
      ["13.9","Defesa em procedimento sumário",120],["13.10","Defesa em procedimento comum",160],
      ["13.11","Defesa em procedimento especial",240],["13.12","Defesa em procedimento especial com foro privilegiado",360],
      ["13.13","Júri até a pronúncia",360],["13.14","Júri em plenário",360],["13.16.1","Queixa-crime: representação",60],
      ["13.16.2","Queixa-crime: acompanhamento",90],["13.17","Defesa em execução penal",120],
      ["13.18","Relaxamento de flagrante ou fiança",80],["13.19","Benefício incidental em execução penal",80],
      ["13.20","Acompanhamento de busca e apreensão",50],["13.22","Habeas corpus autônomo",160],
      ["13.23","Habeas corpus autônomo em plantão",240],["13.24","Habeas corpus para trancamento",160],
      ["13.25","Mandado de segurança penal",160],["13.26","Revisão criminal",160],
      ["15.1","Defesa prévia de infração de trânsito",5,20],["15.2","Suspensão do direito de dirigir por pontuação",10,20]
    ]],
    ["Tribunais e correspondência",[
      ["16.1a","Agravo de instrumento",60],["16.1b","Apelação ou contrarrazões",80],["16.1c","Embargos declaratórios ou infringentes",60],
      ["16.2a","Recurso especial ou extraordinário",160],["16.2b","Outros recursos aos tribunais superiores",120],
      ["16.4","Mandado de injunção perante tribunal",120],["16.5","Mandado de segurança perante tribunal",120],
      ["16.6","Tribunal de contas",160],["16.7","Conselho profissional",100],["16.8","Conselho administrativo",120],
      ["17.1","Obtenção de até 200 cópias",1.5],["17.2","Obtenção de mais de 200 cópias",3],
      ["17.3","Protocolo em órgão público",1.5],["17.7","Despacho de petição",3],
      ["17.8","Diligência de impulso processual",2.5],["17.9","Diligência em delegacia",3],
      ["17.10","Audiência preliminar",3.5],["17.11","Audiência de conciliação",3.5],
      ["17.12","Audiência de instrução cível ou trabalhista",5.5],["17.14","Audiência criminal de instrução",6],
      ["17.19","Monitoramento processual mensal",2],["17.20","Acompanhamento de cliente a órgão",5],
      ["17.21","Petição avulsa",5.5]
    ]]
  ];
  const feeItem = item => item.replace(/^(1\.1|6\.1\.10|8\.2\.4)[a-z]$/, "$1");
  const feeRules = Object.fromEntries(feeCatalog.flatMap(([, entries]) => entries.map(([item, label, uads, percent = 0]) => [item, { item:feeItem(item), label, uads, percent: percent / 100 }])));
  feeRules.custom = { item:"Personalizado", uads:0, percent:0 };
  function feeOptionLabel(item, label, uads, percent = 0) {
    return `${feeItem(item)} ${label} · ${uads} UAD${percent ? ` ou ${percent}%` : ""}`;
  }
  function feeOptions() {
    return feeCatalog.map(([group, entries]) => `<div class="legal-fee-group"><strong>${group}</strong>${entries.map(([item, label, uads, percent = 0]) => `<button type="button" role="option" data-fee-option="${item}">${feeOptionLabel(item, label, uads, percent)}</button>`).join("")}</div>`).join("") + '<div class="legal-fee-group"><button type="button" role="option" data-fee-option="custom">Valor fixo personalizado (informado pelo profissional)</button></div>';
  }
  function feesForm() {
    const reference = feeReference();
    const referenceUrl = new URL(reference.source);
    const safeSource = referenceUrl.protocol === "https:" ? referenceUrl.href.replace(/&/g, "&amp;").replace(/"/g, "&quot;") : "";
    const [firstItem, firstLabel, firstUads, firstPercent = 0] = feeCatalog[0][1][0];
    const selected = Object.hasOwn(feeRules, legalState.feeService) ? legalState.feeService : firstItem;
    const selectedLabel = selected === firstItem ? feeOptionLabel(firstItem, firstLabel, firstUads, firstPercent)
      : selected === "custom" ? "Valor fixo personalizado (informado pelo profissional)"
      : feeCatalog.flatMap(([, entries]) => entries).filter(([item]) => item === selected).map(([item, label, uads, percent = 0]) => feeOptionLabel(item, label, uads, percent))[0];
    return shell(`<p class="legal-intro">UAD de referência cadastrada: ${moneyBR(reference.amountCents / 100)}${reference.effectiveFrom ? " · Vigência desde " + dateBR(reference.effectiveFrom) : ""}. Confira a fonte e o valor vigente antes de usar a estimativa.</p>
      <form class="legal-form" data-legal-form="fees"><div class="legal-form-grid">
        <div class="field legal-fee-field"><span id="legal-fee-label">Serviço de referência</span><input name="service" type="hidden" value="${selected}"><div class="legal-fee-picker" data-open="${legalState.feePickerOpen}"><button class="legal-fee-toggle" data-fee-toggle type="button" aria-labelledby="legal-fee-label legal-fee-selection" aria-expanded="${legalState.feePickerOpen}" aria-controls="legal-fee-menu"><span id="legal-fee-selection" data-fee-selection>${selectedLabel}</span><span aria-hidden="true">⌄</span></button><div class="legal-fee-menu" id="legal-fee-menu" ${legalState.feePickerOpen ? "" : "hidden"}><input type="search" data-fee-search aria-label="Buscar serviço de referência" placeholder="Buscar por serviço, código ou área" autocomplete="off"><div class="legal-fee-options" role="listbox" aria-label="Serviços de referência">${feeOptions()}</div><p class="legal-fee-empty" hidden>Nenhum serviço encontrado.</p></div></div></div>
        <label class="field legal-economic-base" ${feeRules[selected]?.percent ? "" : "hidden"}>
          <span>Valor econômico da causa ou operação (R$)</span><input name="base" type="number" min="0" step="0.01" inputmode="decimal">
          <small>Aplicado somente ao percentual do item escolhido. Sem valor informado, a referência será calculada pelas UAD.</small>
        </label>
        <label class="field" for="legal-fee-discount">
          <span>Desconto simulado (%)</span><input id="legal-fee-discount" name="discount" type="text" inputmode="decimal" autocomplete="off" aria-describedby="legal-discount-hint">
          <small id="legal-discount-hint">Aceita vírgula decimal. Clique em Calcular referência quando terminar.</small>
        </label>
        <label class="field"><span>UAD aplicada (R$)</span><input name="uad" type="number" min="0.01" step="0.01" required></label>
        <label class="field legal-custom-fee" ${selected === "custom" ? "" : "hidden"}><span>Honorário fixo informado (R$)</span><input name="custom" type="number" min="0" step="0.01"></label>
      </div><button class="btn primary" type="submit">Calcular referência</button></form><div data-legal-result="fees">${legalState.results.fees||""}</div>
      <p class="notice legal-disclaimer">O desconto é apenas uma simulação informada pelo usuário, não uma recomendação de preço nem uma autorização para reduzir honorários abaixo dos parâmetros éticos. Confirme item, escopo, base, percentual e versão da tabela antes de contratar.
        <a href="https://oabce.org.br/wp-content/uploads/2024/05/TABELA-DE-HONORARIOS-23032023.pdf" target="_blank" rel="noopener noreferrer">Tabela de Honorários OAB-CE</a>
        ${safeSource ? ` · <a href="${safeSource}" target="_blank" rel="noopener noreferrer">Fonte cadastrada da UAD</a>` : ""}</p>`);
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
    const f = new FormData(form);
    const duration = prefix => {
      const parts = ["years","months","days"].map(unit => Number(f.get(`${prefix}_${unit}`)));
      if (parts.some(value => !Number.isSafeInteger(value) || value < 0) || parts[1] > 11 || parts[2] > 29) throw Error("Informe anos, meses de 0 a 11 e dias de 0 a 29 nos limites legais.");
      return parts[0] * 360 + parts[1] * 30 + parts[2];
    };
    const sentence = value => { const days = Math.max(0,Math.round(value)); return `${Math.floor(days/360)} ano(s), ${Math.floor(days%360/30)} mês(es) e ${days%30} dia(s)`; };
    const min = duration("minimum"), max = duration("maximum");
    if (!(min > 0 && max >= min)) throw Error("Informe uma pena mínima positiva e um máximo igual ou superior ao mínimo.");
    const judicial = f.getAll("judicial").length, aggravating = f.getAll("aggravating").length, mitigating = f.getAll("mitigating").length;
    const increment = (max-min)/8, base = Math.min(max,min + judicial*increment);
    const rawSecond = base * (1 + (aggravating-mitigating)/6);
    const second = Math.min(max, f.get("floor") === "yes" ? Math.max(min,rawSecond) : Math.max(0,rawSecond));
    const factors = fraction(f.get("factors"));
    if (factors.some(x => !Number.isFinite(x) || x <= -1 || x > 10)) throw Error("Informe frações válidas. A redução deve ser inferior a 1 e o aumento não pode ultrapassar 10 vezes nesta simulação.");
    let third = second; for (const factor of factors) third *= 1+factor;
    if (!Number.isFinite(third)) throw Error("O resultado excede o limite desta simulação.");
    legalState.results.dosimetry = resultCard("Memória de dosimetria", [["Pena mínima legal",sentence(min)],["Pena máxima legal",sentence(max)],[`1ª fase · ${judicial} circunstância(s) × 1/8 do intervalo`,sentence(base)],[`2ª fase · ${aggravating} agravante(s) e ${mitigating} atenuante(s) × 1/6 da pena-base`,sentence(second)],["3ª fase · após causas legais",sentence(third)]],sentence(third),`Incremento da 1ª fase por marcação: ${sentence(increment)}. 2ª fase antes dos limites: ${sentence(rawSecond)}. Frações da 3ª fase, na ordem: ${factors.join(", ") || "nenhuma"}. Arredondamento somente na exibição final de cada etapa.`);
  }
  function calculateRemission(form) {
    const f = new FormData(form), today = String(f.get("today") || ""), progression = String(f.get("progression") || "");
    if (!today || !progression || progression < today) throw Error("Informe as duas datas. A data prevista para progressão deve ser igual ou posterior à data de hoje.");
    const rows = [...form.querySelectorAll("[data-remission-row]")], years = new Set();
    if (!rows.length) throw Error("Adicione ao menos um ano de registros.");
    let workDays = 0, studyBase = 0, studyBonus = 0, reading = 0;
    for (const row of rows) {
      const values = ["year","workDays","studyHours","diplomaHours","books"].map(name => Number(row.querySelector(`[name="${name}"]`).value));
      const [year, work, hours, diplomaHours, books] = values;
      if (values.some(value => !Number.isInteger(value) || value < 0) || year < 1900 || year > 2200 || books > 12) throw Error("Confira os anos e as quantidades inteiras. São aceitos até 12 livros por ano.");
      if (diplomaHours > hours) throw Error(`No ano ${year}, as horas ligadas ao diploma não podem superar as horas totais de estudo.`);
      if (years.has(year)) throw Error(`O ano ${year} está repetido. Reúna os registros desse ano para não duplicar o limite de leitura.`);
      years.add(year);
      workDays += Math.floor(work / 3);
      studyBase += Math.floor(hours / 12);
      studyBonus += Math.floor(Math.floor(diplomaHours / 12) / 3);
      reading += books * 4;
    }
    const studyDays = studyBase + studyBonus;
    const total = workDays + studyDays + reading;
    const projected = new Date(`${progression}T12:00:00`);
    if (!Number.isFinite(projected.getTime())) throw Error("Informe uma data prevista válida.");
    projected.setDate(projected.getDate() - total);
    const resultDate = `${projected.getFullYear()}-${String(projected.getMonth()+1).padStart(2,"0")}-${String(projected.getDate()).padStart(2,"0")}`;
    const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
    const [resultYear, resultMonth, resultDay] = resultDate.split("-").map(Number);
    const daysUntil = Math.round((Date.UTC(resultYear,resultMonth-1,resultDay) - Date.UTC(todayYear,todayMonth-1,todayDay)) / 86400000);
    const status = daysUntil > 0 ? `Faltam ${daysUntil} dia(s) a partir da data de hoje informada.` : daysUntil === 0 ? "A data projetada é hoje." : `A data projetada antecede a data de hoje informada em ${Math.abs(daysUntil)} dia(s).`;
    const longDate = new Intl.DateTimeFormat("pt-BR", { dateStyle:"long", timeZone:"UTC" }).format(new Date(`${resultDate}T12:00:00Z`));
    const outcome = `<section class="legal-remission-outcome" role="status"><span class="eyebrow">DATA PROJETADA DA PROGRESSÃO</span><strong><time datetime="${resultDate}">${longDate}</time></strong><p>${status}</p><small>Resultado aritmético do requisito temporal, sujeito à homologação da remição e à verificação judicial dos demais requisitos.</small></section>`;
    legalState.results.remission = outcome + resultCard("Memória do cálculo", [["Trabalho",`${workDays} dia(s)`],["Estudo pelas horas totais",`${studyBase} dia(s)`],["Bônus de 1/3 apenas pelas horas de diploma",`${studyBonus} dia(s)`],["Estudo com bônus",`${studyDays} dia(s)`],["Leitura",`${reading} dia(s)`],["Total estimado a remir",`${total} dia(s)`],["Data prevista antes da remição",dateBR(progression)]], `${total} dia(s)`, `${years.size} ano(s) de registros. Data de hoje: ${dateBR(today)}. Subtraímos os ${total} dia(s) remidos da data prevista de ${dateBR(progression)}. As horas do diploma já integram o total de estudo; somente o bônus é acrescido.`);
  }
  function calculateFees(form) {
    const f = new FormData(form), rule = feeRules[f.get("service")];
    if (!rule) throw Error("Selecione um serviço da tabela.");
    const discountText = String(f.get("discount") || "0").trim().replace("%", "").replace(",", ".");
    const { item, uads, percent } = rule, uad = num(form,"uad"), discount = Number(discountText);
    if (uad<=0 || !discountText || !Number.isFinite(discount) || discount<0 || discount>100) throw Error("Informe um desconto entre 0% e 100% e confira o valor da UAD.");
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
  function deadlineForm() {
    return shell(`<form class="legal-form" data-legal-form="deadline">
      <div class="legal-form-grid">
        <label class="field"><span>Matéria e regra de contagem</span><select name="regime">
          <option value="civil">Cível · CPC (dias úteis)</option>
          <option value="penal">Criminal · CPP (dias corridos)</option>
          <option value="penal-exception">Criminal · exceção do art. 798-A do CPP</option>
          <option value="labor">Trabalhista · CLT (dias úteis)</option>
        </select></label>
        <label class="field"><span>Formato do processo</span><select name="format"><option value="electronic">Eletrônico</option><option value="physical">Físico</option></select></label>
        <label class="field"><span>Estado ou DF</span><select name="state">
          <option value="">Sem recorte estadual</option>
          ${legalDeadlineCalendars.states.map(([uf, name]) => `<option value="${uf}">${name} (${uf})</option>`).join("")}
        </select></label>
        <label class="field"><span>Tribunal</span><select name="court"></select></label>
        <label class="field"><span>Município da unidade judiciária</span><input name="municipality" list="legal-deadline-municipalities" maxlength="100" autocomplete="off"></label>
        <datalist id="legal-deadline-municipalities"></datalist>
        <p data-deadline-coverage aria-live="polite"></p>
        <label class="field"><span>Marco informado</span><select name="origin">
          <option value="start">Data do começo já apurada · excluir o dia</option>
          <option value="publication">Data legal da publicação · iniciar no próximo dia útil</option>
          <option value="availability">Disponibilização no diário eletrônico</option>
        </select></label>
        <label class="field"><span>Data do marco</span><input name="start" type="date" min="2026-01-01" max="2099-12-31" required aria-describedby="legal-deadline-start"></label>
        <label class="field"><span>Prazo em dias</span><input name="days" type="number" min="1" max="366" step="1" required></label>
      </div>
      <p id="legal-deadline-start">Use o marco legal do ato. Para diário eletrônico, a publicação corresponde ao primeiro dia útil após a disponibilização, e a contagem começa no dia útil seguinte.</p>
      <p>A suspensão de 20/12 a 20/01 segue o CPC, o CPP e a CLT. No CPP, selecione a exceção para processos vinculados à prisão de réu preso, procedimentos da Lei Maria da Penha ou medidas urgentes reconhecidas pelo juízo.</p>
      <details>
        <summary>Complementar com atos e ocorrências do tribunal</summary>
        <p>Dia do Servidor Público (28 de outubro). Se houver ato do tribunal, informe a data observada, inclusive quando transferida, e o efeito previsto no ato.</p>
        <div class="legal-form-grid">
          <label class="field"><span>Dia do Servidor Público · data observada</span><input name="publicServiceDate" type="date" min="2026-01-01" max="2099-12-31"></label>
          <label class="field"><span>Efeito do ato do tribunal</span><select name="publicServiceEffect">
            <option value="closure">Sem expediente</option>
            <option value="suspension">Suspensão da contagem dos prazos</option>
          </select></label>
        </div>
        <p>Use AAAA-MM-DD por linha. Para um período, use AAAA-MM-DD a AAAA-MM-DD, com as duas datas incluídas.</p>
        <div class="legal-form-grid">
          <label class="field"><span>Feriados locais e dias sem expediente</span><textarea name="closed" rows="3" maxlength="24000"></textarea></label>
          <label class="field"><span>Períodos de suspensão da contagem</span><textarea name="suspended" rows="3" maxlength="24000"></textarea></label>
          <label class="field" data-deadline-electronic><span>Indisponibilidade oficial do sistema que prorroga o vencimento</span><textarea name="outages" rows="3" maxlength="24000"></textarea></label>
        </div>
      </details>
      <button class="btn primary" type="submit">Calcular vencimento</button>
    </form><div data-legal-result="deadline"></div>`);
  }

  function updateDeadlineFields(form, changed) {
    const { elements } = form;
    const state = elements.namedItem("state");
    const regime = elements.namedItem("regime");
    const court = elements.namedItem("court");
    const cityInput = elements.namedItem("municipality");
    if (changed === "state") cityInput.value = "";
    if (!changed || changed === "state" || changed === "regime") {
      const previous = court.value;
      const choices = legalDeadlineCalendars.courts(state.value, regime.value);
      court.replaceChildren(new Option("Base nacional", ""), ...choices.map(name => new Option(legalDeadlineCalendars.label(name), name)));
      court.value = choices.includes(previous) ? previous : choices[0] && state.value ? choices[0] : "";
    }
    if (!changed || ["court", "state", "regime"].includes(changed)) {
      const municipalities = court.value === "TJCE" ? legalDeadlineCalendars.tjceCities : court.value === "JFCE" ? ["Fortaleza"] : [];
      form.querySelector("datalist").replaceChildren(...municipalities.map(name => new Option(name, name)));
    }
    const origin = elements.namedItem("origin");
    const electronic = elements.namedItem("format").value === "electronic";
    origin.querySelector('[value="availability"]').disabled = !electronic;
    if (!electronic && origin.value === "availability") origin.value = "start";
    form.querySelector("[data-deadline-electronic]").hidden = !electronic;
    elements.namedItem("outages").disabled = !electronic;
    const calendar = legalDeadlineCalendars.profile(court.value, cityInput.value);
    form.querySelector("[data-deadline-coverage]").textContent = calendar.coverage || (calendar.federal
      ? "Base nacional e feriados forenses da Justiça Federal. Acrescente os atos da região."
      : "Base nacional disponível. Acrescente as datas específicas do tribunal e do município selecionados.");
  }

  function calculateDeadline(form) {
    const inputs = new FormData(form);
    const regime = inputs.get("regime");
    const court = inputs.get("court");
    if (court && !legalDeadlineCalendars.courts(inputs.get("state"), regime).includes(court)) {
      throw Error("Selecione um tribunal compatível com a matéria e o estado.");
    }
    const calendar = legalDeadlineCalendars.profile(court, inputs.get("municipality"));
    const dateLabel = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" });
    const displayDate = date => dateLabel.format(new Date(date + "T00:00:00Z"));
    const { due, originalDue, rows, includesOtherYear } = legalDeadline.calculate({
      start: inputs.get("start"),
      days: Number(inputs.get("days")),
      origin: inputs.get("origin"),
      electronic: inputs.get("format") === "electronic",
      penal: regime === "penal" || regime === "penal-exception",
      penalException: regime === "penal-exception",
      calendar,
      closed: inputs.get("closed"),
      suspended: inputs.get("suspended"),
      outages: inputs.get("outages") ?? "",
      publicServiceDate: inputs.get("publicServiceDate"),
      publicServiceSuspends: inputs.get("publicServiceEffect") === "suspension",
    });
    legalState.results.deadline = `<section class="legal-result">
      <h3>Vencimento estimado</h3>
      <p><strong><time datetime="${due}">${displayDate(due)}</time></strong></p>
      ${due !== originalDue ? `<p>Termo original em ${displayDate(originalDue)}, prorrogado até o próximo dia útil.</p>` : ""}
      ${calendar.source ? `<p>Fonte das datas locais de 2027: <a href="${calendar.source}" target="_blank" rel="noopener noreferrer">${calendar.sourceLabel}</a>. Confira alterações e atos específicos da unidade.</p>`
        : "<p>Resultado calculado com a base geral e os eventos informados. Confira feriados e atos específicos do tribunal e da unidade.</p>"}
      ${includesOtherYear ? "<p>Fora de 2027, a base nacional aplica as datas recorrentes. Confira os calendários dos anos envolvidos.</p>" : ""}
      <details open><summary>Memória da contagem</summary>
        <div class="legal-deadline-table"><table><thead><tr><th scope="col">Data</th><th scope="col">Dia do prazo</th><th scope="col">Motivo</th></tr></thead>
        <tbody>${rows.map(row => `<tr><td><time datetime="${row.date}">${displayDate(row.date)}</time></td><td>${row.count ?? "—"}</td><td>${row.note}</td></tr>`).join("")}</tbody></table></div>
      </details>
    </section>`;
  }

  function inssForm() {
    const { floor, ceiling } = legalInss.reference2026;
    return shell(`<div class="legal-inss">
      <form class="legal-form" data-legal-form="inss">
        <p class="legal-inss-intro">Simule a aposentadoria urbana por idade no INSS e o recolhimento por GPS. A projeção usa contribuições mensais contínuas e valores em reais da tabela informada.</p>
        <section class="legal-inss-section" aria-labelledby="legal-inss-profile"><h3 id="legal-inss-profile">Perfil e contribuição</h3>
          <div class="legal-form-grid">
            <label class="field"><span>Data de nascimento</span><input type="date" name="birth" required></label>
            <label class="field"><span>Requisitos de aposentadoria</span><select name="rule"><option value="female">Mulher</option><option value="male">Homem</option></select></label>
            <label class="field"><span>Filiação ao INSS</span><select name="affiliation"><option value="after-reform">Após 13/11/2019 ou primeira contribuição</option><option value="through-reform">De agosto de 1994 a 13/11/2019</option><option value="before-jul-1994">Até julho de 1994</option></select></label>
            <label class="field"><span>Última competência já contabilizada</span><input type="month" name="reference" min="2019-11" required></label>
            <label class="field"><span>Forma de recolhimento</span><select name="plan">
              <option value="individual-20">Autônomo · plano normal (20%)</option>
              <option value="individual-11">Autônomo · plano simplificado (11%)</option>
              <option value="optional-20">Facultativo · plano normal (20%)</option>
              <option value="optional-11">Facultativo · plano simplificado (11%)</option>
            </select></label>
            <label class="field"><span>Salário de contribuição futuro (R$)</span><input name="base" type="number" inputmode="decimal" step="0.01" min="0.01" value="${floor}" required></label>
          </div>
          <p data-inss-plan-note></p>
        </section>
        <details class="legal-inss-section">
          <summary>Histórico de contribuições e carência</summary>
          <p>Use apenas meses válidos, sem repetir competências concomitantes. Tempo de contribuição e carência podem ser diferentes.</p>
          <div class="legal-form-grid">
            <label class="field"><span>Tempo de contribuição já reconhecido (meses)</span><input name="time" type="number" min="0" step="1" value="0" required></label>
            <label class="field"><span>Carência já reconhecida (meses)</span><input name="carencia" type="number" min="0" step="1" value="0" required></label>
            <label class="field"><span>Quantidade de salários já considerados desde julho de 1994</span><input name="salaryMonths" type="number" min="0" step="1" value="0" required></label>
            <label class="field"><span>Média corrigida desses salários (R$)</span><input name="salaryAverage" type="number" min="0.01" inputmode="decimal" step="0.01"></label>
          </div>
          <p>Se já contribuiu desde julho de 1994, preencha a quantidade e a média dos salários corrigidos para que entrem na projeção de renda.</p>
        </details>
        <details class="legal-inss-section">
          <summary>Meta de renda e faixa do INSS</summary>
          <p>A meta é opcional. O salário mínimo e o teto vêm preenchidos com a tabela de 2026 e podem ser atualizados.</p>
          <div class="legal-form-grid">
            <label class="field"><span>Benefício mensal bruto desejado (R$)</span><input name="target" type="number" min="0.01" inputmode="decimal" step="0.01"></label>
            <label class="field"><span>Salário mínimo da tabela (R$)</span><input name="floor" type="number" value="${floor}" min="0.01" inputmode="decimal" step="0.01" required></label>
            <label class="field"><span>Teto do INSS da tabela (R$)</span><input name="ceiling" type="number" value="${ceiling}" min="0.01" inputmode="decimal" step="0.01" required></label>
          </div>
        </details>
        <button class="btn primary" type="submit">Projetar aposentadoria</button>
      </form><div data-legal-result="inss"></div>
    </div>`);
  }

  function updateInssFields(form) {
    const fields = form.elements;
    const planName = fields.namedItem("plan").value;
    const { rate } = legalInss.plans[planName];
    const base = fields.namedItem("base");
    const salaryMonths = fields.namedItem("salaryMonths");
    const reference = fields.namedItem("reference");
    if (!reference.value) {
      const now = new Date();
      reference.value = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7);
    }
    base.readOnly = rate === 0.11;
    if (base.readOnly) base.value = fields.namedItem("floor").value;
    fields.namedItem("salaryAverage").required = Number(salaryMonths.value) > 0;
    form.querySelector("[data-inss-plan-note]").textContent = planName.startsWith("optional")
      ? "Facultativo é o recolhimento de quem não exerce atividade remunerada. No plano de 11%, a base é o salário mínimo."
      : "Para quem recolhe por conta própria. O plano de 11% usa o salário mínimo e é destinado ao autônomo que trabalha por conta própria sem prestar serviço a empresa.";
  }

  function calculateInss(form) {
    const input = new FormData(form);
    const get = name => input.get(name);
    const number = name => Number(get(name));
    if (number("time") > 0 && number("salaryMonths") === 0 && get("affiliation") !== "before-jul-1994") {
      throw Error("Informe a quantidade e a média dos salários do histórico para estimar o benefício.");
    }
    const p = legalInss.project({
      birth: get("birth"), reference: get("reference"), rule: get("rule"), affiliation: get("affiliation"), plan: get("plan"),
      contributionBase: number("base"), floor: number("floor"), ceiling: number("ceiling"), time: number("time"),
      carencia: number("carencia"), salaryMonths: number("salaryMonths"), salaryAverage: number("salaryAverage"),
      target: get("target") === "" ? null : number("target"),
    });
    const month = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", year: "numeric", month: "long" })
      .format(new Date(p.retirementMonth + "-01T00:00:00Z"));
    const duration = months => {
      const years = Math.floor(months / 12);
      const rest = months % 12;
      return [years && `${years} ${years === 1 ? "ano" : "anos"}`, rest && `${rest} ${rest === 1 ? "mês" : "meses"}`].filter(Boolean).join(" e ") || "0 meses";
    };
    const benefit = p.benefit === null ? "Histórico insuficiente" : moneyBR(p.benefit);
    const metrics = [
      ["GPS mensal", moneyBR(p.contribution), `Código ${p.code} · ${p.rate * 100}% de ${moneyBR(p.base)}`],
      ["Prazo até os requisitos", duration(p.futureMonths), `Competência estimada: ${month}`],
      ["Benefício mensal bruto", benefit, "Em reais da tabela selecionada"],
    ];
    const details = [
      ["Idade e tempo mínimos", `${p.ageRequired} anos de idade e ${p.yearsRequired} anos de contribuição`],
      ["Carência exigida", `${p.carenciaRequired} meses`],
      ["Tempo mínimo que falta", duration(p.timeMissing)],
      ["Carência que falta", duration(p.carenciaMissing)],
      ["Idade mínima em", duration(p.ageMissing)],
      ["Mínimo de recolhimentos adicionais", p.minimumAdditional + " competências"],
      ["Contribuições assumidas na projeção", p.futureMonths + " competências"],
      ["Média dos salários de contribuição", p.average === null ? "Indisponível" : moneyBR(p.average)],
      ["Coeficiente sobre a média", (p.coefficient * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%"],
    ];
    if (p.divisor > p.countedSalaries) details.push(["Divisor mínimo aplicado", String(p.divisor)]);
    const targetMessages = {
      "missing-history": "Informe o histórico de salários para calcular a meta.",
      "met": "O cenário calculado já alcança a meta.",
      "no-future-months": "A meta fica acima do benefício estimado e o cenário chega aos requisitos sem meses futuros de contribuição.",
      "fixed-base": "A contribuição de 11% usa base fixa no salário mínimo. Nesse plano, a projeção fica abaixo da meta.",
      "above-ceiling": "Para o mesmo prazo, a base necessária ficaria acima do teto da tabela informada.",
    };
    const target = p.targetResult?.status === "projected"
      ? `Para a meta de ${moneyBR(number("target"))}, seriam necessários cerca de <strong>${moneyBR(p.targetResult.contribution)} por mês</strong> sobre uma base de ${moneyBR(p.targetResult.base)}. Para autônomos, essa base deve corresponder à remuneração sujeita à contribuição.`
      : targetMessages[p.targetResult?.status];
    legalState.results.inss = `<section class="legal-inss-result" aria-label="Resultado da projeção">
      <div class="legal-inss-metrics">${metrics.map(([label, value, note]) => `<div class="card"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`).join("")}</div>
      ${target ? `<p class="card legal-inss-target">${target}</p>` : ""}
      <details class="legal-inss-section" open>
        <summary>Memória de cálculo</summary>
        <dl>${details.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
        <p>A média combina os salários corrigidos informados com as contribuições futuras projetadas. O coeficiente parte de 60% e acrescenta 2 pontos percentuais por ano completo acima de 15 anos para mulheres ou de 20 para homens. A renda respeita o piso e o teto.</p>
        <p>Escopo: aposentadoria urbana por idade pela regra geral ou pela transição por idade da EC 103/2019. A competência estimada pressupõe recolhimentos válidos e consecutivos até o mês projetado. Consulte o CNIS para confirmar os períodos reconhecidos.</p>
      </details>
    </section>`;
  }

  function toolMarkup(tool) {
    if (tool === "inss") return inssForm();
    if (tool === "deadline") return deadlineForm();
    if (tool === "debt") return shell("<div data-debt-mount></div>");
    if (tool === "vehicle") return shell('<div class="legal-vehicle-tools" data-vehicle-mount><p role="status">Carregando simuladores…</p></div>');
    if (tool === "labor") return laborForm();
    if (tool === "dosimetry") return dosimetryForm();
    if (tool === "remission") return remissionForm();
    if (tool === "fees") return feesForm();
    return dashboard();
  }
  const calculations = { inss: calculateInss, deadline: calculateDeadline, dosimetry: calculateDosimetry, remission: calculateRemission, fees: calculateFees };

  function showError(message) {
    const box = root.querySelector("[data-legal-error]");
    box.textContent = message;
    box.hidden = !message;
  }

  let vehicleScript;
  function loadVehicleCalculators() {
    if (typeof window.mountVehicleCalculators === "function") {
      return Promise.resolve(window.mountVehicleCalculators);
    }
    vehicleScript ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/meu-patrimonio/financing.js?v=90";
      script.onload = () => {
        script.remove();
        if (typeof window.mountVehicleCalculators === "function") resolve(window.mountVehicleCalculators);
        else reject(new Error("Simuladores indisponíveis"));
      };
      script.onerror = () => {
        script.remove();
        reject(new Error("Simuladores indisponíveis"));
      };
      document.head.append(script);
    }).catch(error => {
      vehicleScript = undefined;
      throw error;
    });
    return vehicleScript;
  }

  function render(focus = false) {
    portal.dataset.legalTool = legalState.tool;
    root.innerHTML = '<p class="legal-error" data-legal-error role="status" hidden></p>' + toolMarkup(legalState.tool);
    const calculatorSearch = root.querySelector("[data-calculator-search]");
    if (calculatorSearch) calculatorSearch.value = calculatorQuery;
    const inss = root.querySelector('[data-legal-form="inss"]');
    if (inss) updateInssFields(inss);
    const deadline = root.querySelector('[data-legal-form="deadline"]');
    if (deadline) updateDeadlineFields(deadline);
    const debtMount = root.querySelector("[data-debt-mount]");
    if (debtMount) {
      debtPanel ??= createDebtCalculator();
      debtMount.append(debtPanel);
    }
    const vehicleMount = root.querySelector("[data-vehicle-mount]");
    if (vehicleMount) {
      loadVehicleCalculators().then(mount => {
        if (root.contains(vehicleMount)) mount(vehicleMount);
      }).catch(() => {
        if (root.contains(vehicleMount)) {
          vehicleMount.innerHTML = '<p role="alert">Não foi possível carregar os simuladores. Volte à lista e tente novamente.</p>';
        }
      });
    }
    const fees = root.querySelector('[data-legal-form="fees"]');
    if (fees) {
      fees.elements.namedItem("discount").value = legalState.feeDiscount ?? "0";
      fees.elements.namedItem("base").value = legalState.feeBase ?? "";
      fees.elements.namedItem("uad").value = legalState.feeUad ?? defaultUad();
      fees.elements.namedItem("custom").value = legalState.feeCustom ?? "0";
    }
    frame = root.querySelector("[data-labor-calculator-frame]");
    preferencesSent = false;
    if (focus) {
      const heading = root.querySelector("[data-legal-tool-heading]");
      (heading ?? root.querySelector('[data-legal-back], [data-calculator-area][aria-pressed="true"]'))?.focus();
    }
  }
  function showAllTools() {
    calculatorArea = "all";
    calculatorQuery = "";
    legalState.tool = "dashboard";
    render(true);
  }
  window.addEventListener("hub-legal-show-all", showAllTools);

  function applySettings(next) {
    if (!next || JSON.stringify(next) === JSON.stringify(settings)) return;
    const oldFee = feeKey();
    settings = next;
    const feeChanged = feeKey() !== oldFee;
    if (feeChanged) {
      delete legalState.feeUad;
      delete legalState.results.fees;
      rememberFeeDraft();
    }
    if (legalState.tool === "dashboard") {
      root.querySelector("[data-calculator-results]").innerHTML = calculatorResults();
    } else if (!mayOpen(legalState.tool)) {
      legalState.tool = "dashboard";
      render(true);
      showError("A disponibilidade desta calculadora mudou. Confira o estado no menu.");
    } else if (feeChanged && legalState.tool === "fees") {
      render();
    }
  }
  const receiveSettings = event => applySettings(event.detail);
  window.addEventListener("hub-legal-settings", receiveSettings);

  async function handleClick(event) {
    const areaFilter = event.target.closest("[data-calculator-area]");
    if (areaFilter) {
      calculatorArea = areaFilter.dataset.calculatorArea;
      root.querySelectorAll("[data-calculator-area]").forEach(button => {
        button.setAttribute("aria-pressed", String(button === areaFilter));
      });
      root.querySelector("[data-calculator-results]").innerHTML = calculatorResults();
      return;
    }
    const feeToggle = event.target.closest("[data-fee-toggle]");
    if (feeToggle) {
      const picker = feeToggle.closest(".legal-fee-picker");
      legalState.feePickerOpen = !legalState.feePickerOpen;
      picker.dataset.open = String(legalState.feePickerOpen);
      feeToggle.setAttribute("aria-expanded", String(legalState.feePickerOpen));
      picker.querySelector(".legal-fee-menu").hidden = !legalState.feePickerOpen;
      if (legalState.feePickerOpen) picker.querySelector("[data-fee-search]").focus();
      return;
    }
    const feeOption = event.target.closest("[data-fee-option]");
    if (feeOption) {
      const form = feeOption.closest('form[data-legal-form="fees"]');
      const service = form.querySelector('[name="service"]');
      service.value = feeOption.dataset.feeOption;
      legalState.feeService = service.value;
      rememberFeeDraft(form);
      legalState.results.fees = "";
      form.parentElement.querySelector('[data-legal-result="fees"]').innerHTML = "";
      form.querySelector("[data-fee-selection]").textContent = feeOption.textContent;
      legalState.feePickerOpen = false;
      form.querySelector(".legal-fee-picker").dataset.open = "false";
      const toggle = form.querySelector("[data-fee-toggle]");
      toggle.setAttribute("aria-expanded", "false");
      form.querySelector(".legal-fee-menu").hidden = true;
      form.querySelector(".legal-custom-fee").hidden = service.value !== "custom";
      form.querySelector(".legal-economic-base").hidden = !feeRules[service.value]?.percent;
      toggle.focus({ preventScroll: true });
      return;
    }
    const add = event.target.closest("[data-remission-add]");
    if (add) { const rows = root.querySelector("[data-remission-rows]"); rows.insertAdjacentHTML("beforeend", remissionRow(new Date().getFullYear())); rows.lastElementChild.querySelector('[name="year"]').focus(); return; }
    const remove = event.target.closest("[data-remission-remove]");
    if (remove) { const rows = remove.closest("[data-remission-rows]"); remove.closest("[data-remission-row]").remove(); if (!rows.children.length) rows.innerHTML = remissionRow(new Date().getFullYear()); return; }
    const clear = event.target.closest("[data-remission-clear]");
    if (clear) { legalState.results.remission = ""; render(); return; }
    const back = event.target.closest("[data-legal-back]");
    if (back) {
      legalState.tool = "dashboard";
      render(true);
      return;
    }
    const tile = event.target.closest("button[data-legal-tool]");
    if (!tile || !root.contains(tile) || opening) return;
    opening = true;
    tile.disabled = true;
    showError("");
    try {
      const current = await verify();
      if (disposed) return;
      applySettings(current?.workbench);
      const id = tile.dataset.legalTool;
      if (!mayOpen(id)) {
        showError(stateLabel(id));
        return;
      }
      legalState.tool = id;
      render(true);
    } catch (error) {
      if (!disposed) showError(error.message);
    } finally {
      opening = false;
      tile.disabled = false;
    }
  }

  function handleChange(event) {
    const form = event.target.form;
    if (form?.dataset.legalForm === "inss") {
      updateInssFields(form);
      delete legalState.results.inss;
      form.parentElement.querySelector('[data-legal-result="inss"]').innerHTML = "";
      showError("");
      return;
    }
    if (form?.dataset.legalForm === "deadline") {
      updateDeadlineFields(form, event.target.name);
      delete legalState.results.deadline;
      form.parentElement.querySelector('[data-legal-result="deadline"]').innerHTML = "";
      showError("");
      return;
    }
    if (event.target.name === "service" && event.target.form?.dataset.legalForm === "fees") {
      event.target.form.querySelector(".legal-custom-fee").hidden = event.target.value !== "custom";
      event.target.form.querySelector(".legal-economic-base").hidden = !feeRules[event.target.value]?.percent;
      rememberFeeDraft(event.target.form);
    }
    if (event.target.form?.dataset.legalForm === "fees") rememberFeeDraft(event.target.form);
  }
  function handleInput(event) {
    if (event.target.matches("[data-calculator-search]")) {
      calculatorQuery = event.target.value;
      root.querySelector("[data-calculator-results]").innerHTML = calculatorResults();
      return;
    }
    if (event.target.form?.dataset.legalForm === "fees" && ["discount", "uad", "base", "custom"].includes(event.target.name)) {
      rememberFeeDraft(event.target.form);
      // Não descarte o último resultado enquanto o usuário ainda está
      // digitando. O cálculo só deve mudar após o envio explícito do formulário.
      showError("");
      return;
    }
    if (!event.target.matches("[data-fee-search]")) return;
    const menu = event.target.closest(".legal-fee-menu");
    const query = event.target.value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    let visible = 0;
    menu.querySelectorAll(".legal-fee-group").forEach(group => {
      let inGroup = 0;
      group.querySelectorAll("[data-fee-option]").forEach(option => {
        const label = option.textContent.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        option.hidden = !label.includes(query);
        if (!option.hidden) { inGroup++; visible++; }
      });
      group.hidden = inGroup === 0;
    });
    menu.querySelector(".legal-fee-empty").hidden = visible > 0;
  }
  function handleKeydown(event) {
    if (event.key === "Enter" && !event.isComposing && event.target.matches('form[data-legal-form="fees"] input')) {
      event.preventDefault();
    }
  }

  function handleSubmit(event) {
    const form = event.target;
    const kind = form.dataset.legalForm;
    if (!Object.hasOwn(calculations, kind)) return;
    event.preventDefault();
    showError("");
    try {
      if (kind === "fees") rememberFeeDraft(form);
      calculations[kind](form);
      const result = form.parentElement.querySelector(`[data-legal-result="${kind}"]`);
      result.innerHTML = legalState.results[kind];
      result.setAttribute("role", "status");
    } catch (error) {
      if (kind === "deadline" || kind === "inss") {
        delete legalState.results[kind];
        form.parentElement.querySelector(`[data-legal-result="${kind}"]`).innerHTML = "";
      }
      showError(error.message || "Não foi possível calcular. Confira os dados informados.");
    }
  }
  root.addEventListener("click", handleClick);
  root.addEventListener("change", handleChange);
  root.addEventListener("input", handleInput);
  root.addEventListener("submit", handleSubmit);
  root.addEventListener("keydown", handleKeydown);
  render();

  return () => {
    disposed = true;
    frame = null;
    themeObserver.disconnect();
    window.removeEventListener("message", rememberLaborMessage);
    window.removeEventListener("hub-legal-show-all", showAllTools);
    window.removeEventListener("hub-legal-settings", receiveSettings);
    delete portal.dataset.legalTool;
    root.removeEventListener("click", handleClick);
    root.removeEventListener("change", handleChange);
    root.removeEventListener("input", handleInput);
    root.removeEventListener("submit", handleSubmit);
    root.removeEventListener("keydown", handleKeydown);
    root.replaceChildren();
  };
};
