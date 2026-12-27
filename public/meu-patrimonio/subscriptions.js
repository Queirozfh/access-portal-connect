/* Plan catalog, PF self-service screen, and administrator plan editor. */
const FREE_TRIAL_DAYS = 30;
let subscriptionCatalogCache = null;
let adminPlanCache = [];
let adminSubscriptionClients = [];
let adminUserDashboardClients = [];

document.addEventListener("admin-legal-access-saved", ({ detail: { id, enabled } }) => {
  const client = adminUserDashboardClients.find((entry) => entry.id === id);
  if (client) client.legal_calculators_enabled = enabled;
});
let adminUserDashboardSearch = "";
let adminSelectedUserId = "";
let publicPlanCatalogCache = null;
let publicPlanBillingPeriod = "monthly";

function subscriptionsCall(method = "GET", body = null) {
  const controller = method === "GET" ? new AbortController() : null;
  const request = async () => {
    const token = await cloudToken();
    const response = await fetch("/api/public/subscriptions", {
      method,
      headers: {
        Authorization: "Bearer " + token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.error || `Não foi possível concluir a operação (HTTP ${response.status}).`);
    return result;
  };
  if (!controller) return request();

  let timeout;
  const limit = new Promise((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort();
      reject(Error("O servidor demorou para responder. Tente carregar os planos novamente."));
    }, 90000);
  });
  return Promise.race([request(), limit]).finally(() => clearTimeout(timeout));
}

function subscriptionMoney(cents) {
  return (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parsePlanPrice(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/\s|R\$/gi, "")
    .replace(/\.(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".");
  return normalized ? Number(normalized) : Number.NaN;
}

function subscriptionDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" });
}

function subscriptionAdminWhatsAppUrl(plan) {
  const phone = "5585992776833";
  const period = Number(plan?.duration_days) >= 360 ? "anual" : "mensal";
  const days = Math.max(1, Number(plan?.duration_days) || (period === "anual" ? 365 : 30));
  const message = [
    "Olá! Gostaria de tratar da adesão ao Meu Patrimônio.",
    `Acesso: ${authUser?.name || authUser?.email || "Usuário"} (${authUser?.email || "e-mail não informado"})`,
    `Plano: ${plan?.name || "Plano selecionado"} · nível ${Number(plan?.access_level) || 1}`,
    `Período: ${period} · ${days} dias`,
  ].join("\n");
  return `https://api.whatsapp.com/send/?phone=${phone}&text=${encodeURIComponent(message)}&type=phone_number&app_absent=0`;
}

function subscriptionStatusText(status) {
  return ({
    admin: "Acesso administrativo",
    trialing: "Período de teste",
    active: "Ativo",
    expired: "Período encerrado",
    canceled: "Cancelado",
  })[status] || "Acesso atual";
}

function planFeatureMarkup(features) {
  if (!features?.length) return '<p class="plan-feature-empty">Nenhuma função configurada para este nível.</p>';
  const groups = new Map();
  for (const feature of features) {
    const category = feature.category || "Recursos";
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(feature);
  }
  return [...groups.entries()].map(([category, items]) =>
    `<div class="plan-feature-group"><strong>${esc(category)}</strong><ul>${items.map((feature) => `<li>${esc(feature.label)}</li>`).join("")}</ul></div>`,
  ).join("");
}

function subscriptionPlanHighlightFeatures(plan, visiblePlans) {
  const level = Number(plan.access_level) || 1;
  const previousPlan = visiblePlans
    .filter((entry) => Number(entry.access_level) < level)
    .sort((a, b) => Number(b.access_level) - Number(a.access_level))[0];
  const previousIds = new Set((previousPlan?.features || []).map((feature) => feature.id || feature.label));
  const features = (plan.features || [])
    .filter((feature) => !previousIds.has(feature.id || feature.label))
    .map((feature) => feature.id === "profile.pj"
      ? { ...feature, label: "Sistema PJ · ambiente financeiro empresarial separado" }
      : feature);
  if (level === 5 && !features.some((feature) => feature.id === "profile.pj")) {
    features.push({
      id: "profile.pj",
      label: "Sistema PJ · ambiente financeiro empresarial separado",
      category: "Ajustes e conta",
    });
  }
  if (level === 5 && !features.some((feature) => feature.id === "business.workspace.shared")) {
    features.push({
      id: "business.workspace.shared",
      label: `Espaço empresarial compartilhado para até ${Number(plan.member_limit) || 5} usuários`,
      category: "Conta empresarial",
    });
  }
  return features;
}

function subscriptionPlanHighlightsMarkup(plan, visiblePlans) {
  const highlights = subscriptionPlanHighlightFeatures(plan, visiblePlans);
  if (!highlights.length) return "";
  const hasPreviousLevel = visiblePlans.some((entry) => Number(entry.access_level) < Number(plan.access_level));
  const summary = hasPreviousLevel ? "Novidades deste nível" : "Recursos deste plano";
  const items = highlights.map((feature) => {
    const isPj = feature.id === "profile.pj";
    return `<li class="${isPj ? "is-pj-exclusive" : ""}"><span>${esc(feature.label)}</span>${isPj ? '<small>Exclusivo do nível 5</small>' : ""}</li>`;
  }).join("");
  return `<details class="subscription-plan-highlights"><summary><span>${summary}</span><small>${highlights.length} ${highlights.length === 1 ? "destaque" : "destaques"}</small></summary><ul>${items}</ul></details>`;
}

function subscriptionComparisonMarkup(plans) {
  const visiblePlans = plans || [];
  const grouped = new Map();
  for (const plan of visiblePlans) {
    for (const feature of plan.features || []) {
      const id = feature.id || feature.label;
      const normalized = id === "profile.pj"
        ? { ...feature, label: "Sistema PJ · ambiente financeiro empresarial separado", category: "Ajustes e conta" }
        : feature;
      const category = normalized.category || "Recursos";
      if (!grouped.has(category)) grouped.set(category, new Map());
      grouped.get(category).set(id, normalized);
    }
  }
  const settings = "Ajustes e conta";
  if (!grouped.has(settings)) grouped.set(settings, new Map());
  grouped.get(settings).set("profile.pj", {
    id: "profile.pj",
    label: "Sistema PJ · ambiente financeiro empresarial separado",
    category: settings,
  });
  if (visiblePlans.some((plan) => Number(plan.access_level) === 5)) {
    if (!grouped.has("Conta empresarial")) grouped.set("Conta empresarial", new Map());
    grouped.get("Conta empresarial").set("business.workspace.shared", {
      id: "business.workspace.shared",
      label: "Espaço empresarial compartilhado e equipe",
      category: "Conta empresarial",
    });
  }
  if (!visiblePlans.length) return "";

  const headers = visiblePlans.map((plan) => {
    const level = Number(plan.access_level) || 1;
    const highlights = subscriptionPlanHighlightFeatures(plan, visiblePlans);
    const novelty = highlights.length
      ? `<em class="subscription-compare-novelty">${highlights.length} ${highlights.length === 1 ? "novidade" : "novidades"}</em>`
      : "";
    const pj = level === 5 ? '<em class="subscription-compare-pj">PJ incluído</em>' : "";
    return `<th scope="col"><span>${esc(plan.name)}</span><small>Nível ${level}</small>${novelty}${pj}</th>`;
  }).join("");
  const rows = [...grouped.entries()].map(([category, features]) =>
    `<tr class="subscription-comparison-category"><th colspan="${visiblePlans.length + 1}" scope="colgroup">${esc(category)}</th></tr>${[...features.entries()].map(([featureId, feature]) => {
      const availableAt = featureId === "profile.pj" || featureId === "business.workspace.shared"
        ? 5
        : Math.min(...visiblePlans
          .filter((plan) => (plan.features || []).some((entry) => (entry.id || entry.label) === featureId))
          .map((plan) => Number(plan.access_level) || 1));
      const availability = featureId === "profile.pj" || featureId === "business.workspace.shared"
        ? '<small class="subscription-compare-availability is-exclusive">Exclusivo do nível 5</small>'
        : Number.isFinite(availableAt)
          ? `<small class="subscription-compare-availability">Disponível a partir do nível ${availableAt}</small>`
          : "";
      return `<tr class="${featureId === "profile.pj" ? "is-pj-exclusive" : ""}"><th scope="row"><span class="subscription-comparison-feature-label">${esc(feature.label)}</span>${availability}</th>${visiblePlans.map((plan) => {
        const level = Number(plan.access_level) || 1;
        const included = featureId === "profile.pj" || featureId === "business.workspace.shared"
          ? level === 5
          : (plan.features || []).some((entry) => (entry.id || entry.label) === featureId);
        return `<td><span class="subscription-compare-mark ${included ? "included" : "not-included"}" aria-label="${included ? "Incluído" : "Não incluído"}">${included ? "✓" : "—"}</span></td>`;
      }).join("")}</tr>`;
    }).join("")}`,
  ).join("");

  return `<section class="subscription-comparison card" aria-labelledby="subscriptionComparisonTitle">
    <div class="subscription-comparison-heading"><div><span class="eyebrow">COMPARAÇÃO</span><h3 id="subscriptionComparisonTitle">Veja o que cada plano inclui</h3><p>Os destaques mostram o que cada nível acrescenta. O sistema PJ é exclusivo do nível 5.</p></div><span class="subscription-comparison-count">${grouped.size} categorias</span></div>
    <div class="subscription-comparison-pj-note"><span aria-hidden="true">▤</span><p><strong>Nível 5 · Completo e PJ</strong> libera o perfil da empresa, com ambiente financeiro separado do perfil pessoal.</p></div>
    <div class="subscription-comparison-scroll" tabindex="0" aria-label="Tabela comparativa dos recursos dos planos">
      <table class="subscription-comparison-table"><thead><tr><th scope="col">Recursos</th>${headers}</tr></thead><tbody>${rows}</tbody></table>
    </div>
  </section>`;
}
let subscriptionBillingPeriod = "monthly";
let subscriptionAnnualMigrationState = { targetPlanId: "", days: null, discountPercent: null };

function subscriptionAnnualPlanName(plan) {
  const suffix = " Anual";
  return plan?.name?.endsWith(suffix) ? plan.name.slice(0, -suffix.length) : plan?.name || "";
}

function subscriptionAnnualPriceDetails(plan, allPlans) {
  const monthly = allPlans.find((entry) =>
    !entry.is_free &&
    Number(entry.access_level) === Number(plan.access_level) &&
    Number(entry.duration_days) === 30
  );
  if (!monthly) return "";
  const regularAnnualPrice = Number(monthly.price_cents) * 12;
  const savings = Math.max(0, regularAnnualPrice - Number(plan.price_cents));
  if (!regularAnnualPrice || !savings) return "";
  const discount = (savings / regularAnnualPrice * 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `<div class="subscription-annual-price-details">
      <div><s>${esc(subscriptionMoney(regularAnnualPrice))}</s><span>${discount}% de desconto</span></div>
      <p>Equivale a <strong>${esc(subscriptionMoney(Number(plan.price_cents) / 12))}</strong> por mês</p>
      <small>Economia anual de ${esc(subscriptionMoney(savings))}</small>
    </div>`;
}

function subscriptionAnnualDaysRemaining(expiresAt) {
  const expires = Date.parse(expiresAt || "");
  if (!Number.isFinite(expires)) return 365;
  return Math.max(1, Math.min(365, Math.ceil((expires - Date.now()) / 86400000)));
}

function recommendedAnnualUpgradeDiscount(currentLevel, targetLevel) {
  const discounts = {
    "2:3": 5, "2:4": 10, "2:5": 15,
    "3:4": 5, "3:5": 10,
    "4:5": 15,
  };
  return discounts[`${Number(currentLevel)}:${Number(targetLevel)}`] || 0;
}

function annualMigrationMarkup(snapshot) {
  const subscription = snapshot.subscription || {};
  const current = subscription.currentPlan;
  if (
    subscriptionBillingPeriod !== "annual" ||
    !current ||
    Number(current.duration_days) < 360 ||
    Number(current.access_level) >= 5 ||
    !["active", "trialing"].includes(subscription.status || "active") ||
    snapshot.expired
  ) return "";
  const targets = (snapshot.plans || [])
    .filter((plan) => !plan.is_free && Number(plan.duration_days) >= 360 && Number(plan.access_level) > Number(current.access_level))
    .sort((a, b) => Number(a.access_level) - Number(b.access_level));
  if (!targets.length) return "";
  const fallbackTarget = targets.find((plan) => Number(plan.access_level) === 5) || targets[targets.length - 1];
  const selectedTarget = targets.find((plan) => plan.id === subscriptionAnnualMigrationState.targetPlanId) || fallbackTarget;
  const days = Number.isInteger(subscriptionAnnualMigrationState.days)
    ? Math.max(1, Math.min(365, subscriptionAnnualMigrationState.days))
    : subscriptionAnnualDaysRemaining(subscription.expiresAt);
  const discount = Number.isFinite(subscriptionAnnualMigrationState.discountPercent)
    ? subscriptionAnnualMigrationState.discountPercent
    : recommendedAnnualUpgradeDiscount(current.access_level, selectedTarget.access_level);
  const pendingSamePlan = subscription.pendingPlan?.id === selectedTarget.id;
  return `<section class="subscription-annual-upgrade card" data-annual-upgrade>
    <div class="subscription-annual-upgrade-heading">
      <div><span class="eyebrow">MIGRAÇÃO ANUAL</span><h3>Simule um upgrade</h3><p>O crédito considera os dias restantes do seu plano anual. Você pode solicitar a mudança sem perder o período já pago.</p></div>
      <span class="subscription-upgrade-mark" aria-hidden="true">↗</span>
    </div>
    <div class="subscription-annual-upgrade-controls">
      <label><span>Plano atual</span><input type="text" readonly value="${esc(subscriptionAnnualPlanName(current))} · ${esc(subscriptionMoney(current.price_cents))}/ano"></label>
      <label><span>Plano desejado</span><select data-annual-target>${targets.map((plan) =>
        `<option value="${esc(plan.id)}" ${plan.id === selectedTarget.id ? "selected" : ""}>${esc(subscriptionAnnualPlanName(plan))} · ${esc(subscriptionMoney(plan.price_cents))}/ano</option>`
      ).join("")}</select></label>
      <label class="subscription-annual-days"><span>Dias restantes <output data-annual-days-label>${days} dias</output></span><input type="range" data-annual-days min="1" max="365" value="${days}"></label>
      <label><span>Desconto adicional</span><select data-annual-discount>
        ${[0, 5, 10, 15].map((value) => `<option value="${value}" ${value === discount ? "selected" : ""}>${value === 0 ? "Sem bônus" : value + "%"}`).join("")}
      </select></label>
    </div>
    <div class="subscription-annual-quote" data-annual-quote></div>
    <button type="button" class="btn primary subscription-plan-action subscription-annual-request" data-annual-upgrade-request data-request-plan="${esc(selectedTarget.id)}" data-annual-upgrade="true" ${pendingSamePlan ? "disabled" : ""}>${pendingSamePlan ? "Solicitação pendente" : "Solicitar análise do upgrade"}</button>
    <small class="subscription-annual-disclaimer">Estimativa para análise administrativa. O app não realiza cobrança online; o valor final e o incentivo dependem de confirmação.</small>
  </section>`;
}

function renderAnnualMigrationQuote() {
  const panel = document.querySelector("[data-annual-upgrade]");
  const snapshot = subscriptionCatalogCache;
  if (!panel || !snapshot?.subscription?.currentPlan) return;
  const current = snapshot.subscription.currentPlan;
  const targetSelect = panel.querySelector("[data-annual-target]");
  const discountSelect = panel.querySelector("[data-annual-discount]");
  const daysInput = panel.querySelector("[data-annual-days]");
  const target = snapshot.plans?.find((plan) => plan.id === targetSelect?.value);
  if (!target || !discountSelect || !daysInput) return;
  const days = Math.max(1, Math.min(365, Number(daysInput.value) || 1));
  const discountPercent = Math.max(0, Math.min(15, Number(discountSelect.value) || 0));
  const targetValue = Math.round(Number(target.price_cents) * days / 365);
  const currentCredit = Math.round(Number(current.price_cents) * days / 365);
  const difference = Math.max(0, targetValue - currentCredit);
  const discount = Math.round(difference * discountPercent / 100);
  const finalValue = Math.max(0, difference - discount);
  const quote = panel.querySelector("[data-annual-quote]");
  if (quote) quote.innerHTML = `<div><span>Valor proporcional do plano desejado</span><strong>${esc(subscriptionMoney(targetValue))}</strong></div>
    <div><span>Crédito do plano atual</span><strong>− ${esc(subscriptionMoney(currentCredit))}</strong></div>
    <div><span>Diferença antes do incentivo</span><strong>${esc(subscriptionMoney(difference))}</strong></div>
    <div><span>Desconto adicional (${discountPercent}%)</span><strong>− ${esc(subscriptionMoney(discount))}</strong></div>
    <div class="subscription-annual-quote-total"><span>Valor estimado da migração</span><strong>${esc(subscriptionMoney(finalValue))}</strong></div>`;
  const daysLabel = panel.querySelector("[data-annual-days-label]");
  if (daysLabel) daysLabel.textContent = `${days} dias`;
  const requestButton = panel.querySelector("[data-annual-upgrade-request]");
  if (requestButton) {
    requestButton.dataset.requestPlan = target.id;
    const pendingSamePlan = snapshot.subscription.pendingPlan?.id === target.id;
    requestButton.disabled = pendingSamePlan;
    requestButton.textContent = pendingSamePlan ? "Solicitação pendente" : "Solicitar análise do upgrade";
  }
}

function renderSubscriptionPageFromCache() {
  const content = document.querySelector("#content");
  if (!content || page !== "plano" || !subscriptionCatalogCache) return;
  content.innerHTML = subscriptionPageMarkup(subscriptionCatalogCache);
  renderAnnualMigrationQuote();
}

function subscriptionPageMarkup(snapshot) {
  const subscription = snapshot.subscription || {};
  const currentPlan = subscription.currentPlan;
  const pendingPlan = subscription.pendingPlan;
  const status = subscription.status || "active";
  const paymentRequest = subscription.paymentRequest;
  const expired = Boolean(snapshot.expired || authUser?.expired || status === "expired");
  const annualBilling = subscriptionBillingPeriod === "annual";
  const allPlans = snapshot.plans || [];
  const freePlans = allPlans.filter((plan) => plan.is_free);
  const paidPlans = allPlans.filter((plan) =>
    !plan.is_free &&
    (annualBilling ? Number(plan.duration_days) >= 360 : Number(plan.duration_days) < 360)
  );
  const plans = [...freePlans, ...paidPlans];
  const freeTrialExpired = status === "expired" && Boolean(currentPlan?.is_free);
  const statusCopy = status === "trialing" && subscription.expiresAt
    ? `Seu teste gratuito termina em ${esc(subscriptionDate(subscription.expiresAt))}.`
    : status === "expired"
      ? freeTrialExpired
        ? "Seu teste gratuito terminou. Você continua com acesso somente para consulta e pode exportar seus registros. Solicite um plano para voltar a criar e editar movimentações."
        : "Seu período de acesso terminou. Seus registros seguem disponíveis somente para consulta e exportação. Solicite um plano para voltar a editar movimentações."
      : status === "admin"
        ? "Sua conta administrativa tem acesso completo ao sistema."
        : currentPlan
          ? `Plano vigente até ${esc(subscriptionDate(subscription.expiresAt) || "prazo indeterminado")}.`
          : "Sua conta mantém as condições de acesso anteriores. Escolha um plano quando desejar conhecer as opções comerciais.";
  const current = currentPlan
    ? `<strong>${esc(subscriptionAnnualPlanName(currentPlan))}</strong><span>Nível ${currentPlan.access_level} · ${esc(subscriptionStatusText(status))}${Number(currentPlan.duration_days) >= 360 ? " · Anual" : ""}</span>`
    : `<strong>${status === "admin" ? "Administrador" : "Acesso atual"}</strong><span>Nível ${Number(subscription.currentAccessLevel) || 1} · ${esc(subscriptionStatusText(status))}</span>`;
  const pendingDowngrade = Boolean(
    currentPlan && pendingPlan && (Number(pendingPlan.access_level) < Number(currentPlan.access_level) || Number(pendingPlan.duration_days) < Number(currentPlan.duration_days))
  );
  const pending = paymentRequest
    ? `<div class="subscription-pending subscription-store-pending"><strong>Compra aguardando conferência</strong><span>${esc(paymentRequest.plan_name)} · ${esc(subscriptionMoney(paymentRequest.amount_cents))} · ${paymentRequest.duration_days >= 360 ? "anual" : "mensal"}. O administrador confirmará a compra depois de localizá-la na InfinitePay.</span><small>O pedido não altera seu acesso atual até a confirmação do pagamento.</small><span class="subscription-store-email"><strong>Use no checkout o mesmo e-mail desta conta:</strong> ${esc(authUser?.email || "E-mail indisponível")}</span></div>`
    : pendingPlan
    ? pendingDowngrade
      ? `<div class="subscription-pending"><strong>Redução solicitada: ${esc(subscriptionAnnualPlanName(pendingPlan))}</strong><span>Seu acesso atual continua até ${esc(subscriptionDate(subscription.expiresAt) || "o vencimento do ciclo")}. A mudança depende de confirmação administrativa.</span><small>Solicitado em ${esc(subscriptionDate(subscription.pendingRequestedAt))}</small><a class="btn secondary subscription-whatsapp-contact" href="${esc(subscriptionAdminWhatsAppUrl(pendingPlan))}" target="_blank" rel="noopener noreferrer">Abrir WhatsApp para combinar a mudança</a></div>`
      : `<div class="subscription-pending"><strong>Solicitação registrada: ${esc(subscriptionAnnualPlanName(pendingPlan))}</strong><span>Entre em contato com o administrador pelo WhatsApp para informar seu acesso, plano e período. O plano permanece pendente até a confirmação administrativa.</span><small>Solicitado em ${esc(subscriptionDate(subscription.pendingRequestedAt))}</small><a class="btn primary subscription-whatsapp-contact" href="${esc(subscriptionAdminWhatsAppUrl(pendingPlan))}" target="_blank" rel="noopener noreferrer">Abrir WhatsApp com os dados do pedido</a></div>`
    : "";
  const highestLevel = Math.max(0, ...paidPlans.map((plan) => Number(plan.access_level) || 0));
  const cards = plans.map((plan) => {
    const isAnnualPlan = !plan.is_free && Number(plan.duration_days) >= 360;
    const displayName = subscriptionAnnualPlanName(plan);
    const isCurrent = currentPlan?.id === plan.id && ["active", "trialing"].includes(status) && !expired;
    const isPending = Boolean(paymentRequest || pendingPlan?.id === plan.id);
    const action = plan.is_free
      ? (isCurrent ? "Plano atual" : "Teste incluído no cadastro")
      : isCurrent
        ? "Plano atual"
      : isPending
          ? "Aguardando conferência"
          : subscriptionCatalogCache?.paymentProvider?.available ? "Comprar na InfinitePay" : "Solicitar plano";
    const disabled = Boolean(plan.is_free || isCurrent || isPending || status === "admin");
    const isHighest = !plan.is_free && Number(plan.access_level) === highestLevel;
    const resourceSummary = Number(plan.access_level) === 5
      ? "+ de 100 recursos disponíveis"
      : `${plan.features?.length || 0} recursos disponíveis`;
    const businessSeats = Number(plan.access_level) === 5
      ? `<div class="subscription-business-seat-note"><strong>Espaço PJ compartilhado</strong><span>Até ${Number(plan.member_limit) || 5} pessoas na equipe</span></div>`
      : "";
    const priceMarkup = plan.is_free
      ? '<div class="subscription-price">Gratuito</div>'
      : isAnnualPlan
        ? `<div class="subscription-price">${esc(subscriptionMoney(plan.price_cents))}<small>por ano</small></div>${subscriptionAnnualPriceDetails(plan, allPlans)}`
        : `<div class="subscription-price">${esc(subscriptionMoney(plan.price_cents))}<small>por 30 dias</small></div>`;
    return `<article class="subscription-plan-card ${isCurrent ? "is-current" : ""} ${isHighest ? "is-highest" : ""} ${plan.is_free ? "is-free" : ""}">
      ${isHighest ? `<span class="subscription-plan-ribbon">${isAnnualPlan ? "Maior economia anual" : "Nível mais completo"}</span>` : ""}
      <div class="subscription-plan-heading"><div><span class="plan-level-pill">Nível ${plan.access_level}</span><h3>${esc(displayName)}</h3></div>${isCurrent ? '<span class="plan-current-badge">Atual</span>' : ""}</div>
      <p class="subscription-plan-description">${esc(plan.description || "Acesso financeiro pessoal com recursos definidos por nível.")}</p>
      ${priceMarkup}
      <p class="subscription-term">${plan.is_free ? `${FREE_TRIAL_DAYS} dias de teste gratuito` : isAnnualPlan ? "Acesso por 1 ano (365 dias)" : "Acesso por 30 dias"}</p>
      <div class="subscription-plan-includes"><span class="subscription-plan-includes-icon" aria-hidden="true">✓</span><span><strong>${esc(resourceSummary)}</strong><small>Confira a comparação completa abaixo</small></span></div>
      ${businessSeats}
      ${subscriptionPlanHighlightsMarkup(plan, plans)}
      <button class="btn ${disabled ? "secondary" : "primary"} subscription-plan-action" data-request-plan="${esc(plan.id)}" ${disabled ? "disabled" : ""}>${action}</button>
    </article>`;
  }).join("");
  const noAnnualPlans = annualBilling && !paidPlans.length
    ? '<div class="subscription-annual-empty">As opções anuais estão sendo preparadas. O administrador precisa atualizar o catálogo comercial.</div>'
    : "";
  const periodSwitch = `<div class="subscription-period-switch" role="group" aria-label="Período do plano">
    <button type="button" data-plan-period="monthly" aria-pressed="${String(!annualBilling)}" class="${annualBilling ? "" : "active"}">Mensal</button>
    <button type="button" data-plan-period="annual" aria-pressed="${String(annualBilling)}" class="${annualBilling ? "active" : ""}">Anual <span>Até 33,22% de economia</span></button>
  </div>`;
  const annualNotice = annualBilling
    ? '<p class="subscription-period-note">Pagamento anual com desconto progressivo. O plano Completo e PJ oferece a maior economia.</p>'
    : "";
  const renewalNotice = subscriptionCatalogCache?.paymentProvider?.available
    ? `<div class="subscription-payment-notice"><span class="subscription-payment-icon" aria-hidden="true">ⓘ</span><div><strong>Compra pela Loja InfinitePay</strong><span>Use no checkout exatamente o mesmo e-mail da sua conta (${esc(authUser?.email || "e-mail indisponível")}). Solicitar a compra não altera seu acesso atual. O plano escolhido só será liberado depois que o administrador conferir e aprovar o pagamento. Os pagamentos são avulsos, sem renovação automática.</span></div></div>`
    : '<div class="subscription-payment-notice"><span class="subscription-payment-icon" aria-hidden="true">ⓘ</span><div><strong>Solicitações e renovações</strong><span>O checkout online ainda está desligado. Os pedidos seguem pendentes de validação administrativa. Simulações de upgrade anual são estimativas; downgrades não reduzem seu acesso antes do vencimento do ciclo.</span></div></div>';
  const plansGrid = plans.length
    ? `<div class="subscription-plan-grid">${cards}</div>`
    : "";
  const migration = annualMigrationMarkup(snapshot);
  return `<section class="subscription-intro"><div class="subscription-intro-copy"><span class="eyebrow">PLANOS PARA SUA CONTA</span><h2>${annualBilling ? "Planos anuais com desconto" : "Escolha o nível ideal para você"}</h2><p>Compare níveis, recursos e período. Seu controle financeiro continua organizado no padrão do Meu Patrimônio.</p></div><span class="subscription-intro-mark" aria-hidden="true">✦</span></section>
    <section class="subscription-current-card"><div><span class="subscription-status-label">${esc(subscriptionStatusText(status))}</span><div class="subscription-current-info">${current}</div><p>${statusCopy}</p></div>${pending}</section>
    ${renewalNotice}
    ${periodSwitch}
    ${annualNotice}
    ${noAnnualPlans}
    ${plansGrid || '<div class="empty">Nenhum plano disponível no momento.</div>'}
    ${migration}
    ${subscriptionComparisonMarkup(plans)}`;
}

async function loadSubscriptionPage() {
  const content = document.querySelector("#content");
  if (!content || page !== "plano") return;
  content.innerHTML = '<section class="card"><p>Carregando planos…</p></section>';
  try {
    if (authUser?.role === "admin") {
      try {
        await subscriptionsCall("POST", { action: "sync-commercial-plans" });
      } catch (syncError) {
        console.warn("Não foi possível sincronizar o catálogo anual", syncError);
      }
    }
    const snapshot = await subscriptionsCall();
    if (page !== "plano") return;
    subscriptionCatalogCache = snapshot;
    renderSubscriptionPageFromCache();
  } catch (error) {
    if (page === "plano") content.innerHTML = `<section class="card"><div class="auth-error">${esc(error.message)}</div><button class="btn secondary" data-subscription-reload>↻ Tentar novamente</button></section>`;
  }
}

let infinitePayReturnAttempted = false;
async function processInfinitePayReturn() {
  if (infinitePayReturnAttempted || !authUser) return;
  const url = new URL(location.href);
  if (url.searchParams.get("infinitepay") !== "return") return;
  const orderNsu = url.searchParams.get("order_nsu") || "";
  const transactionNsu = url.searchParams.get("transaction_nsu") || "";
  const slug = url.searchParams.get("slug") || "";
  if (!orderNsu || !transactionNsu || !slug) {
    infinitePayReturnAttempted = true;
    toast("Retorno da InfinitePay incompleto. Se o pagamento foi concluído, aguarde a confirmação automática do servidor.");
    return;
  }
  infinitePayReturnAttempted = true;
  try {
    const result = await subscriptionsCall("POST", {
      action: "verify-infinitepay-payment",
      order_nsu: orderNsu,
      transaction_nsu: transactionNsu,
      slug,
    });
    if (!result.paid) {
      toast("Ainda não recebemos a confirmação do pagamento. Aguarde alguns instantes e atualize a página.");
      return;
    }
    for (const key of ["infinitepay", "order_nsu", "transaction_nsu", "slug", "capture_method", "receipt_url"]) url.searchParams.delete(key);
    history.replaceState(history.state, "", url.toString());
    if (typeof refreshCloudSession === "function") await refreshCloudSession().catch(() => {});
    if (typeof refreshAccess === "function") await refreshAccess();
    toast("Pagamento confirmado e plano liberado.");
    setPage("plano");
  } catch (error) {
    toast(error.message || "Não foi possível confirmar o retorno. O servidor continuará verificando o pagamento.");
  }
}

function adminPlansMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Planos comerciais PF e PJ</h2><p>Defina preço, duração, nível de funções e limite da equipe empresarial.</p></div><button class="btn primary" data-plan-new>＋ Novo plano pago</button></div>
    <form id="adminPlanForm" class="admin-plan-form" hidden novalidate>
      <input type="hidden" name="id"><input type="hidden" name="is_free">
      <div class="admin-plan-form-heading"><strong id="adminPlanFormTitle">Novo plano</strong><button type="button" class="mini-btn" data-plan-cancel>Fechar</button></div>
      <div class="admin-plan-fields">
        <label class="field"><span>Nome</span><input name="name" maxlength="80" required placeholder="Ex.: Essencial"></label>
        <label class="field"><span>Preço por período (R$)</span><input name="price" type="text" inputmode="decimal" autocomplete="off" placeholder="Ex.: 29,90" required></label>
        <label class="field"><span>Duração (dias)</span><input name="duration_days" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" placeholder="Ex.: 30" required value="30"></label>
        <label class="field"><span>Nível de acesso</span><select name="access_level">${[1, 2, 3, 4, 5].map((level) => `<option value="${level}">Nível ${level} · ${["Básico", "Essencial", "Intermediário", "Avançado", "Completo"][level - 1]}</option>`).join("")}</select></label>
        <label class="field admin-plan-members"><span>Usuários por espaço empresarial</span><input name="member_limit" type="number" min="1" max="500" step="1" value="1"><small>Aplicável somente aos planos de nível 5, que liberam o ambiente PJ compartilhado.</small></label>
        <label class="field admin-plan-description"><span>Descrição para o usuário</span><textarea name="description" maxlength="500" rows="2" placeholder="Resumo do que este plano oferece"></textarea></label>
        <label class="admin-plan-active"><input type="checkbox" name="is_active" checked> Exibir para novos usuários</label>
      </div>
      <div class="admin-plan-preview"><strong>Funções que este nível libera</strong><div data-plan-feature-preview>Escolha um nível.</div></div>
      <div class="admin-plan-form-actions"><span id="adminPlanStatus" role="status"></span><button type="submit" class="btn primary">Salvar plano</button></div>
    </form><div class="admin-plan-list" id="adminPlanList"><p class="empty">Carregando planos…</p></div>`;
}

function adminPaymentRequestsMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Pagamentos e conciliação</h2><p>Consulte pedidos, status e data de quitação. A confirmação pode ser feita pela API InfinitePay, sem depender do webhook.</p></div><button type="button" class="btn secondary" data-store-payments-reload>↻ Atualizar</button></div><div class="subscription-payment-note">Para conferir manualmente, informe o <strong>transaction_nsu</strong> e o <strong>slug</strong> do retorno/comprovante. O servidor valida o pedido pelo order_nsu registrado e consulta a InfinitePay antes de liberar o plano. Pedidos da Loja com link estático continuam exigindo conferência administrativa.</div><div id="adminStorePaymentList"><p class="empty">Carregando pedidos…</p></div>`;
}

function adminCustomersMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Clientes e assinaturas</h2><p>Cadastre clientes por convite, acompanhe planos, histórico de pagamentos e situação de acesso.</p></div><button type="button" class="btn secondary" data-admin-customers-reload>↻ Atualizar</button></div>
    <form class="admin-customer-invite" id="adminInviteCustomer"><label class="field"><span>Nome do cliente</span><input name="name" maxlength="60" required placeholder="Nome completo"></label><label class="field"><span>E-mail</span><input name="email" type="email" maxlength="255" required placeholder="cliente@exemplo.com"></label><button class="btn primary" type="submit">Enviar convite</button></form>
    <p class="admin-customer-invite-note">O cliente recebe um convite para definir a própria senha. A conta começa no nível 1.</p>
    <div id="adminCustomerList"><p class="empty">Carregando clientes…</p></div>`;
}

function adminUserDashboardMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Usuários</h2><p>Perfil único por pessoa: acesso, assinatura, pagamentos e histórico administrativo.</p></div><button type="button" class="btn secondary" data-admin-users-reload>↻ Atualizar</button></div>
    <form class="admin-customer-invite" id="adminInviteCustomer"><label class="field"><span>Nome do cliente</span><input name="name" maxlength="60" required placeholder="Nome completo"></label><label class="field"><span>E-mail</span><input name="email" type="email" maxlength="255" required placeholder="cliente@exemplo.com"></label><button class="btn primary" type="submit">Enviar convite</button></form>
    <p class="admin-customer-invite-note">O convite cria uma conta própria no nível 1; escolha o usuário abaixo para ver e administrar tudo num só lugar.</p>
    <div class="admin-user-picker"><label class="field"><span>Buscar usuário</span><input id="adminUserSearch" type="search" autocomplete="off" placeholder="Nome ou e-mail" value="${esc(adminUserDashboardSearch)}"></label><label class="field"><span>Situação</span><select id="adminUserStatus"><option value="all">Todos</option><option value="active">Ativos</option><option value="suspended">Suspensos</option><option value="expired">Vencidos</option></select></label><label class="field"><span>Perfil</span><select id="adminUserProfileFilter"><option value="all">PF e PJ</option><option value="PF">PF</option><option value="PJ">PJ</option></select></label><label class="field"><span>Selecionar perfil</span><select id="adminUserSelect" aria-label="Selecionar usuário"></select></label></div>
    <p class="admin-user-picker-meta" id="adminUserPickerMeta" aria-live="polite"></p>
    <div class="admin-own-data-shortcut"><span>Precisa importar ou restaurar o seu próprio backup?</span><button type="button" class="btn secondary" data-admin-open-own-data>Abrir meus dados</button></div>
    <div id="adminUserProfile"><div class="empty">Carregando perfis…</div></div>`;
}

function adminSubscriptionsMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Assinaturas e renovações</h2><p>Acompanhe a vigência dos planos, cobranças pendentes e o histórico de pagamentos por cliente.</p></div><button type="button" class="btn secondary" data-admin-subscriptions-reload>↻ Atualizar</button></div>
    <div class="admin-subscription-summary" id="adminSubscriptionSummary"><span>Carregando situação das assinaturas…</span></div>
    <div class="admin-subscription-filters"><label class="field"><span>Buscar cliente ou plano</span><input id="adminSubscriptionSearch" type="search" autocomplete="off" placeholder="Nome, e-mail ou plano"></label><label class="field"><span>Situação</span><select id="adminSubscriptionStatus"><option value="all">Todas</option><option value="active">Ativas</option><option value="pending">Renovação pendente</option><option value="expiring">Vencendo em 30 dias</option><option value="expired">Encerradas</option><option value="none">Sem assinatura</option></select></label></div>
    <div id="adminSubscriptionsList"><p class="empty">Carregando assinaturas…</p></div>`;
}

function adminHistoryMarkup() {
  return `<div class="admin-plan-toolbar"><div><h2>Auditoria e recuperação</h2><p>Veja alterações administrativas e restaure dados apagados nos últimos 30 dias.</p></div><button type="button" class="btn secondary" data-admin-history-reload>↻ Atualizar</button></div><div id="adminHistoryList"><p class="empty">Carregando histórico…</p></div>`;
}

function adminTabsMarkup() {
  return `<div class="admin-tabbar"><label class="admin-section-switch"><span>Área administrativa</span><select data-admin-tab-select aria-label="Selecionar área administrativa"><optgroup label="Gestão de usuários"><option value="users" selected>Usuários</option><option value="access">Níveis e regras de acesso</option><option value="history">Auditoria e recuperação</option></optgroup><optgroup label="Planos e pagamentos"><option value="plans">Planos comerciais</option><option value="payments">Pagamentos e conciliação</option></optgroup></select></label><a class="btn secondary" href="/calculadoras-juridicas/index.html#admin">Admin do Hub e Jurídico</a></div>`;
}

function mountAdminTabs() {
  const content = document.querySelector("#content");
  if (!content || content.querySelector(".admin-tabbar")) return;
  const oldContent = [...content.children];
  const accessPane = document.createElement("div");
  accessPane.className = "admin-tab-pane";
  accessPane.dataset.adminPane = "access";
  const accessList = oldContent.find((node) => node.querySelector?.(".access-panel"))?.querySelector(".access-panel");
  if (accessList) {
    accessList.innerHTML = `<div class="section-head"><div><h2>Controle de acesso</h2><p>As alterações individuais agora ficam no painel unificado de cada usuário.</p></div><button type="button" class="btn secondary" data-admin-go-users>Ir para usuários</button></div>`;
    accessList.classList.add("admin-access-rules-shortcut");
  }
  oldContent.forEach((node) => accessPane.append(node));
  const usersPane = document.createElement("div");
  usersPane.className = "admin-tab-pane";
  usersPane.dataset.adminPane = "users";
  usersPane.innerHTML = `<section class="card admin-plans-card admin-user-dashboard-card">${adminUserDashboardMarkup()}</section>`;
  const plansPane = document.createElement("div");
  plansPane.className = "admin-tab-pane";
  plansPane.dataset.adminPane = "plans";
  plansPane.hidden = true;
  plansPane.innerHTML = `<section class="card admin-plans-card">${adminPlansMarkup()}</section>`;
  const paymentsPane = document.createElement("div");
  paymentsPane.className = "admin-tab-pane";
  paymentsPane.dataset.adminPane = "payments";
  paymentsPane.hidden = true;
  paymentsPane.innerHTML = `<section class="card admin-plans-card">${adminPaymentRequestsMarkup()}</section>`;
  const historyPane = document.createElement("div");
  historyPane.className = "admin-tab-pane";
  historyPane.dataset.adminPane = "history";
  historyPane.hidden = true;
  historyPane.innerHTML = `<section class="card admin-plans-card">${adminHistoryMarkup()}</section>`;
  content.replaceChildren();
  content.insertAdjacentHTML("beforeend", adminTabsMarkup());
  content.append(usersPane, accessPane, plansPane, paymentsPane, historyPane);
  const planForm = plansPane.querySelector("#adminPlanForm");
  if (planForm) planForm.onsubmit = saveAdminPlanForm;
  activateAdminTab("users");
}

async function loadAdminStorePayments() {
  const root = document.querySelector("#adminStorePaymentList");
  if (!root) return;
  root.innerHTML = '<p class="empty">Carregando solicitações…</p>';
  try {
    const result = await subscriptionsCall("POST", { action: "admin-list-payment-orders" });
    const requests = result.orders || [];
    if (!requests.length) {
      root.innerHTML = '<div class="empty">Nenhum pedido de pagamento foi registrado.</div>';
      return;
    }
    const needMatch = requests.filter((request) => request.reconciliation_status === "manual_match_required").length;
    const needSync = requests.filter((request) => request.reconciliation_status === "access_sync_pending").length;
    root.innerHTML = `<div class="admin-payment-queue-summary"><span><small>Aguardando conciliação</small><strong>${needMatch}</strong></span><span><small>Pagamento confirmado · acesso a sincronizar</small><strong>${needSync}</strong></span></div><div class="admin-store-payment-list">${requests.map((request) => {
      const isStore = request.checkout_url?.startsWith("https://loja.infinitepay.io/");
      const statusLabel = ({ pending: "Pendente", paid: "Quitado", canceled: "Cancelado", refunded: "Estornado", payment_failed: "Falha no pagamento", checkout_failed: "Falha ao criar checkout" })[request.status] || request.status;
      const statusClass = request.status === "paid" ? "enabled" : request.status === "pending" ? "pending" : "disabled";
      const syncPending = request.status === "paid" && !request.auth_synced_at;
      const manualSyncPending = syncPending && request.capture_method === "manual_admin";
      const verification = request.status === "pending" && !isStore
        ? `<div class="admin-payment-verification"><label><span>transaction_nsu</span><input name="transaction_nsu" value="${esc(request.transaction_nsu || "")}" placeholder="Identificador da transação" maxlength="200"></label><label><span>slug do comprovante</span><input name="slug" value="${esc(request.invoice_slug || "")}" placeholder="Código da fatura" maxlength="200"></label><button type="button" class="btn primary" data-payment-verify="${esc(request.id)}">Consultar InfinitePay</button></div>`
        : "";
      const storeActions = request.status === "pending" && isStore
        ? `<button type="button" class="btn primary" data-store-payment-approve="${esc(request.id)}">Confirmar pagamento e liberar plano</button><button type="button" class="btn secondary" data-store-payment-reject="${esc(request.id)}">Rejeitar</button>`
        : manualSyncPending ? `<button type="button" class="btn primary" data-store-payment-approve="${esc(request.id)}">Sincronizar acesso aprovado</button>` : "";
      return `<article class="admin-store-payment-row">
        <div class="admin-store-payment-main"><div><span class="plan-level-pill">Nível ${Number(request.access_level)}</span><h3>${esc(request.plan_name)}</h3></div><span class="admin-plan-state ${statusClass}">${syncPending ? "Quitado · acesso pendente" : esc(statusLabel)}</span></div>
        <div class="admin-store-payment-details"><div><small>Cliente · pedido</small><strong>${esc(request.email || "E-mail indisponível")}</strong><span>${esc(request.order_nsu)}</span></div><div><small>Plano e valor</small><strong>${esc(subscriptionMoney(request.amount_cents))} · ${request.duration_days >= 360 ? "Anual" : `${request.duration_days} dias`}</strong><span>Pedido em ${esc(subscriptionDate(request.created_at))}</span></div><div><small>Status do pedido</small><strong>${esc(statusLabel)}</strong><span>${esc(subscriptionDate(request.paid_at) || (request.provider_checked_at ? `Consultado ${subscriptionDate(request.provider_checked_at)}` : "Sem data de quitação"))}</span></div><div><small>Status do acesso</small><strong>${esc(request.access_status || "Não verificado")}</strong><span>${esc(request.access_plan || "Sem plano ativo")}${request.access_level ? ` · nível ${Number(request.access_level)}` : ""}${request.access_expires_at ? ` · até ${esc(subscriptionDate(request.access_expires_at))}` : ""}</span></div><div><small>Conciliação</small><strong>${request.reconciliation_status === "manual_match_required" ? "Precisa de conferência" : request.reconciliation_status === "access_sync_pending" ? "Sincronizar liberação" : "Correspondência localizada"}</strong><span>${request.capture_method === "manual_admin" ? "Conferido pelo administrador" : esc(request.capture_method || "Aguardando InfinitePay")}</span></div></div>
        ${verification}<div class="admin-store-payment-actions">${storeActions}</div>
      </article>`;
    }).join("")}</div>`;
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message || "Não foi possível carregar as solicitações.")}</div>`;
  }
}

async function loadAdminHistory() {
  const root = document.querySelector("#adminHistoryList");
  if (!root) return;
  root.innerHTML = '<p class="empty">Carregando auditoria e cópias…</p>';
  try {
    const [auditResult, recoveryResult, securityResult] = await Promise.all([
      adminCall({ action: "admin-audit-list" }),
      adminCall({ action: "admin-recovery-list" }),
      adminCall({ action: "security-events" }),
    ]);
    const events = auditResult.events || [];
    const snapshots = recoveryResult.snapshots || [];
    const recoveryMarkup = snapshots.length
      ? `<div class="admin-recovery-list"><h3>Cópias recuperáveis</h3>${snapshots.map((snapshot) => `<article class="admin-recovery-row"><div><strong>${esc(snapshot.target_email || "Conta removida")}</strong><small>${snapshot.action === "delete" ? "Conta removida" : "Dados apagados"} em ${esc(subscriptionDate(snapshot.created_at))} · disponível até ${esc(subscriptionDate(snapshot.expires_at))}</small><small>${esc(snapshot.reason || "Sem motivo informado")}</small></div><button type="button" class="btn secondary" data-recovery-restore="${esc(snapshot.id)}" data-recovery-target="${esc(snapshot.target_user_id)}" data-recovery-action="${esc(snapshot.action)}">${snapshot.action === "delete" ? "Restaurar em conta recadastrada" : "Restaurar cópia"}</button></article>`).join("")}</div>`
      : '<div class="empty">Nenhuma cópia recuperável nos últimos 30 dias.</div>';
    const auditMarkup = events.length
      ? `<div class="admin-audit-list"><h3>Alterações administrativas</h3>${events.map((event) => `<article class="admin-audit-row"><header><strong>${esc(event.target_email || "Evento do sistema")}</strong><time>${esc(subscriptionDate(event.created_at))}</time></header><p><b>${esc(event.action)}</b> · por ${esc(event.actor_email || "Admin")}</p>${event.reason ? `<small>${esc(event.reason)}</small>` : ""}<details><summary>Ver valores anteriores e novos</summary><pre>${esc(JSON.stringify({ antes: event.before_data, depois: event.after_data }, null, 2))}</pre></details></article>`).join("")}</div>`
      : '<div class="empty">Nenhuma alteração administrativa registrada.</div>';
    const securityLabels = { 'admin.identity_denied': 'Conta sem autorização administrativa', 'admin.password_required': 'Solicitação sem segunda senha confirmada', 'admin.password_denied': 'Segunda senha incorreta', 'admin.password_attempt_limit': 'Limite de tentativas atingido', 'admin.recovery_denied': 'Recuperação recusada', 'admin.setup_success': 'Segunda senha definida', 'admin.unlock_success': 'Admin desbloqueado', 'admin.recover_success': 'Segunda senha recuperada' };
    const securityMarkup = `<div class="admin-audit-list"><h3>Tentativas e verificações de segurança</h3>${(securityResult.events || []).length ? securityResult.events.map(event => `<article class="admin-audit-row"><header><strong>${esc(securityLabels[event.event] || event.event)}</strong><time>${esc(subscriptionDate(event.created_at))}</time></header><p>${esc(event.request_path)}</p></article>`).join('') : '<p class="empty">Nenhuma tentativa registrada.</p>'}</div>`;
    root.innerHTML = `${securityMarkup}${recoveryMarkup}${auditMarkup}`;
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message || "Não foi possível carregar o histórico.")}</div>`;
  }
}

function adminUserStatus(client) {
  if (client.banned || client.suspended) return { label: "Suspenso / banido", tone: "disabled" };
  if (client.active) return { label: client.status === "trialing" ? "Teste ativo" : "Assinatura ativa", tone: "enabled" };
  if (client.status === "canceled") return { label: "Cancelada", tone: "disabled" };
  if (client.status === "expired") return { label: "Expirada", tone: "disabled" };
  if (client.status === "pending") return { label: "Renovação pendente", tone: "pending" };
  if (client.access_origin === "Concessão administrativa") return { label: "Acesso manual ativo", tone: "enabled" };
  if (client.access_origin === "Concessão administrativa expirada") return { label: "Concessão manual expirada", tone: "disabled" };
  return { label: "Sem assinatura", tone: "pending" };
}

function renderAdminUserProfile(client) {
  const root = document.querySelector("#adminUserProfile");
  if (!root) return;
  if (!client) {
    root.innerHTML = '<div class="empty">Nenhum perfil corresponde à busca.</div>';
    return;
  }
  const status = adminUserStatus(client);
  const access = {
    id: client.id,
    email: client.email,
    name: client.name || client.email,
    createdAt: client.created_at,
    lastAccessAt: client.last_sign_in_at,
    accessLevel: Number(client.access_level) || 1,
    accessOrigin: client.access_origin,
    profileType: client.profile_type,
    expiresAt: client.access_expires_at || client.expires_at || null,
    suspended: Boolean(client.suspended || client.banned),
    recoveryId: client.recovery_id || null,
    recoveryExpiresAt: client.recovery_expires_at || null,
  };
  accessCache = adminUserDashboardClients.map((entry) => ({
    id: entry.id, email: entry.email, name: entry.name || entry.email, createdAt: entry.created_at,
    expiresAt: entry.access_expires_at || entry.expires_at || null,
    suspended: Boolean(entry.suspended || entry.banned), recoveryId: entry.recovery_id || null,
    recoveryExpiresAt: entry.recovery_expires_at || null,
  }));
  if (!accessCache.some((entry) => entry.id === client.id)) accessCache.push(access);
  const expiry = access.expiresAt ? `${subscriptionDate(access.expiresAt)}${adminSubscriptionDaysLeft(access.expiresAt) !== null ? ` · ${adminSubscriptionDaysLeft(access.expiresAt) < 0 ? "vencido há " + Math.abs(adminSubscriptionDaysLeft(access.expiresAt)) + " dia(s)" : adminSubscriptionDaysLeft(access.expiresAt) + " dia(s) restantes"}` : ""}` : "Sem prazo definido";
  const plan = client.plan ? `${client.plan.name} · nível ${Number(client.plan.access_level)} · ${subscriptionMoney(client.plan.price_cents)} / ${Number(client.plan.duration_days) >= 360 ? "ano" : `${client.plan.duration_days} dias`}` : "Nenhum plano associado";
  const pending = client.pending_plan ? `<div class="admin-user-pending-plan"><strong>Pedido aguardando análise</strong><span>${esc(client.pending_plan.name)} · nível ${Number(client.pending_plan.access_level)} · solicitado em ${esc(subscriptionDate(client.pending_requested_at))}</span><small>O pedido não altera o acesso atual até o pagamento ser confirmado.</small></div>` : "";
  const paymentHistory = (client.payment_history || []).length
    ? `<ol class="admin-customer-history">${client.payment_history.map((entry) => `<li><span><strong>${esc(entry.plan_name)}</strong><small>${esc(subscriptionMoney(entry.amount_cents))} · pedido ${esc(subscriptionDate(entry.created_at))}</small><small>Pedido: ${esc(entry.order_nsu || "Identificador indisponível")}</small></span><span><b class="admin-customer-order-status ${entry.status === "paid" ? "is-paid" : ""}">${esc(({ paid: "Quitado", pending: "Pendente", canceled: "Cancelado", refunded: "Estornado", payment_failed: "Falhou", checkout_failed: "Checkout falhou" })[entry.status] || entry.status)}</b><small>${entry.paid_at ? `Quitado em ${esc(subscriptionDate(entry.paid_at))}` : "Sem data de quitação"}</small></span></li>`).join("")}</ol>`
    : '<p class="admin-customer-history-empty">Nenhum pedido registrado.</p>';
  const timelineEntries = [
    ...(client.admin_history || []).map((entry) => ({ date: entry.created_at, label: entry.action === "access.manual_feature_changed" ? "Permissão para Calculadoras Jurídicas alterada" : entry.action, detail: entry.reason || "Ação administrativa" })),
    ...(client.payment_history || []).map((entry) => ({ date: entry.paid_at || entry.created_at, label: `Pagamento ${entry.status}`, detail: `${entry.plan_name} · ${subscriptionMoney(entry.amount_cents)}${entry.paid_at ? ` · quitado em ${subscriptionDate(entry.paid_at)}` : ""}` })),
    ...(client.pending_plan ? [{ date: client.pending_requested_at, label: "Plano solicitado", detail: client.pending_plan.name }] : []),
    ...(client.started_at ? [{ date: client.started_at, label: "Assinatura iniciada", detail: client.plan?.name || "Plano associado" }] : []),
    { date: client.created_at, label: "Conta registrada", detail: `Perfil ${client.profile_type || "PF"}` },
  ].filter((entry) => entry.date).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 100);
  const timeline = timelineEntries.length
    ? `<ol class="admin-customer-timeline">${timelineEntries.map((entry) => `<li><time>${esc(subscriptionDate(entry.date))}</time><span><strong>${esc(entry.label)}</strong><small>${esc(entry.detail)}</small></span></li>`).join("")}</ol>`
    : '<p class="admin-customer-history-empty">Ainda não há eventos registrados.</p>';
  root.innerHTML = `<article class="admin-user-profile">
    <header class="admin-user-profile-head"><div><span class="admin-user-kicker">PERFIL DO USUÁRIO</span><h3>${esc(client.name || client.email || "Usuário")}</h3><span>${esc(client.email)}</span></div><span class="admin-plan-state ${status.tone}">${status.label}</span></header>
    <div class="admin-user-facts"><div><small>Acesso efetivo</small><strong>Nível ${Number(client.access_level) || 1}</strong><span>${esc(client.access_origin || "Origem não informada")}</span></div><div><small>Plano atual</small><strong>${esc(plan)}</strong><span>Assinatura: ${esc(client.status === "sem_assinatura" ? "sem registro" : subscriptionStatusText(client.status))}</span></div><div><small>Validade do acesso</small><strong>${expiry}</strong><span>${client.pending_plan ? "Existe solicitação aguardando" : "Nenhum pedido de mudança pendente"}</span></div><div><small>Perfil e cadastro</small><strong>${esc(client.profile_type || "PF")}</strong><span>Desde ${esc(subscriptionDate(client.created_at))}</span></div><div><small>Último acesso</small><strong>${client.last_sign_in_at ? esc(subscriptionDate(client.last_sign_in_at)) : "Ainda não entrou"}</strong><span>Última alteração dos dados: ${esc(subscriptionDate(client.last_changed_at || client.created_at))}</span></div><div><small>Compras de planos</small><strong>${Number(client.paid_subscription_count) || 0} quitada(s) · ${Number(client.total_payment_orders) || 0} pedido(s)</strong></div></div>
    ${pending}
    <section class="admin-user-section"><div class="admin-user-section-heading"><h4>Acesso e administração</h4><span>Controles desta conta</span></div><div class="admin-user-controls"><label class="field"><span>Nível</span><select data-admin-profile-level="${esc(client.id)}" aria-label="Nível de acesso de ${esc(client.email)}">${[1,2,3,4,5].map((level) => `<option value="${level}" ${Number(client.access_level) === level ? "selected" : ""}>Nível ${level}</option>`).join("")}</select></label>${adminLegalAccessControl(client.id, client.legal_calculators_enabled)}<div class="admin-user-access-actions"><button class="mini-btn" data-action="access-name" data-id="${esc(client.id)}">Editar nome</button><button class="mini-btn" data-action="access-term" data-id="${esc(client.id)}">Alterar prazo</button><button class="mini-btn" data-action="access-password" data-id="${esc(client.id)}">Nova senha</button>${client.recovery_id ? `<button class="mini-btn" data-action="access-restore" data-id="${esc(client.id)}">Restaurar dados</button>` : ""}<button class="mini-btn" data-action="access-clear" data-id="${esc(client.id)}">Apagar dados</button><button class="mini-btn danger secondary" data-action="access-delete" data-id="${esc(client.id)}">Excluir conta</button>${client.active || client.pending_plan || client.plan ? `<button class="mini-btn danger secondary" data-customer-cancel="${esc(client.id)}">Cancelar assinatura</button>` : ""}<button class="mini-btn ${client.banned ? "secondary" : "danger secondary"}" data-customer-ban="${esc(client.id)}" data-banned="${String(Boolean(client.banned))}">${client.banned ? "Reativar acesso" : "Suspender / banir"}</button></div></div></section>
    <section class="admin-user-history-grid"><details><summary>Histórico de pagamentos (${Number(client.total_payment_orders) || 0} pedidos · ${Number(client.paid_subscription_count) || 0} quitados)</summary>${paymentHistory}${Number(client.total_payment_orders) > (client.payment_history || []).length ? `<p class="admin-user-history-note">Mostrando os ${client.payment_history.length} pedidos mais recentes.</p>` : ""}</details><details><summary>Linha do tempo (${timelineEntries.length} eventos recentes)</summary>${timeline}</details></section>
  </article>`;
  bindPage();
  const levelInput = root.querySelector("[data-admin-profile-level]");
  if (levelInput) levelInput.onchange = async () => {
    const previous = Number(client.access_level) || 1;
    levelInput.disabled = true;
    try {
      await adminCall({ action: "access-level", id: client.id, access_level: Number(levelInput.value) });
      toast("Nível de acesso atualizado.");
      await loadAdminUserDashboard();
    } catch (error) {
      levelInput.value = String(previous);
      toast(error.message || "Não foi possível alterar o nível.");
    } finally { levelInput.disabled = false; }
  };
}

function renderAdminUserDashboard() {
  const input = document.querySelector("#adminUserSearch");
  const select = document.querySelector("#adminUserSelect");
  const meta = document.querySelector("#adminUserPickerMeta");
  if (!input || !select || !meta) return;
  const query = adminUserDashboardSearch.trim().toLocaleLowerCase("pt-BR");
  const status = document.querySelector('#adminUserStatus')?.value || 'all';
  const profile = document.querySelector('#adminUserProfileFilter')?.value || 'all';
  const filtered = adminUserDashboardClients.filter((client) => {
    if (!`${client.name || ""} ${client.email || ""}`.toLocaleLowerCase("pt-BR").includes(query)) return false;
    if (profile !== 'all' && client.profile_type !== profile) return false;
    const suspended = Boolean(client.suspended || client.banned);
    const expired = Boolean(client.access_expires_at && Date.parse(client.access_expires_at) < Date.now());
    return status === 'all' || status === 'active' && !suspended && !expired || status === 'suspended' && suspended || status === 'expired' && expired;
  });
  const options = filtered.slice(0, 120);
  let selected = options.find((client) => client.id === adminSelectedUserId);
  if (!selected && options.length) selected = options[0];
  adminSelectedUserId = selected?.id || "";
  select.innerHTML = `${options.length ? "" : '<option value="">Nenhum usuário encontrado</option>'}${options.map((client) => `<option value="${esc(client.id)}" ${client.id === adminSelectedUserId ? "selected" : ""}>${esc(client.name || "Usuário")} · ${esc(client.email || "sem e-mail")}</option>`).join("")}`;
  meta.textContent = filtered.length > options.length
    ? `${filtered.length} usuário(s) encontrados · exibindo os primeiros ${options.length}; refine a busca para localizar alguém.`
    : `${filtered.length} usuário(s) encontrado(s).`;
  input.oninput = () => {
    adminUserDashboardSearch = input.value;
    const start = input.selectionStart;
    renderAdminUserDashboard();
    const next = document.querySelector("#adminUserSearch");
    if (next) { next.focus(); next.setSelectionRange(start, start); }
  };
  for (const id of ['#adminUserStatus', '#adminUserProfileFilter']) {
    const filter = document.querySelector(id);
    filter.onchange = () => {
      const values = [document.querySelector('#adminUserStatus')?.value, document.querySelector('#adminUserProfileFilter')?.value];
      renderAdminUserDashboard();
      document.querySelector('#adminUserStatus').value = values[0];
      document.querySelector('#adminUserProfileFilter').value = values[1];
    };
  }
  select.onchange = () => {
    adminSelectedUserId = select.value;
    renderAdminUserDashboard();
  };
  renderAdminUserProfile(adminUserDashboardClients.find((client) => client.id === adminSelectedUserId));
}

async function loadAdminUserDashboard() {
  const root = document.querySelector("#adminUserProfile");
  if (!root) return;
  root.innerHTML = '<div class="empty">Carregando perfis dos usuários…</div>';
  try {
    const result = await adminCall({ action: "customer-management-list" });
    adminUserDashboardClients = (result.clients || []).sort((a, b) => String(a.name || a.email).localeCompare(String(b.name || b.email), "pt-BR"));
    renderAdminUserDashboard();
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message || "Não foi possível carregar os perfis dos usuários.")}</div>`;
  }
}

function renderAdminCustomers(clients) {
  const root = document.querySelector("#adminCustomerList");
  if (!root) return;
  if (!clients?.length) {
    root.innerHTML = '<div class="empty">Nenhum cliente cadastrado.</div>';
    return;
  }
  root.innerHTML = `<div class="admin-customer-list">${clients.map((client) => {
    const subscriptionLabel = client.active ? "Assinatura ativa" : client.status === "canceled" ? "Cancelada" : client.status === "expired" ? "Expirada" : "Sem assinatura ativa";
    const history = (client.payment_history || []).length
      ? `<ol class="admin-customer-history">${client.payment_history.map((entry) => `<li><span><strong>${esc(entry.plan_name)}</strong><small>${esc(subscriptionMoney(entry.amount_cents))} · pedido ${esc(subscriptionDate(entry.created_at))}</small></span><span><b class="admin-customer-order-status ${entry.status === "paid" ? "is-paid" : ""}">${esc(({ paid: "Quitado", pending: "Pendente", canceled: "Cancelado", refunded: "Estornado", payment_failed: "Falhou", checkout_failed: "Checkout falhou" })[entry.status] || entry.status)}</b><small>${entry.paid_at ? `Quitado em ${esc(subscriptionDate(entry.paid_at))}` : "Sem data de quitação"}</small></span></li>`).join("")}</ol>`
      : '<p class="admin-customer-history-empty">Sem pedidos de pagamento registrados.</p>';
    const plan = client.plan
      ? `${esc(client.plan.name)} · nível ${Number(client.plan.access_level)}${client.expires_at ? ` · até ${esc(subscriptionDate(client.expires_at))}` : ""}`
      : "Nenhum plano associado";
    const timelineEntries = [
      ...(client.admin_history || []).map((entry) => ({ date: entry.created_at, label: entry.action, detail: entry.reason || "Ação administrativa" })),
      ...(client.payment_history || []).map((entry) => ({ date: entry.paid_at || entry.created_at, label: `Pedido ${entry.status}`, detail: `${entry.plan_name} · ${subscriptionMoney(entry.amount_cents)}` })),
      ...(client.pending_plan ? [{ date: client.pending_requested_at, label: "Plano solicitado", detail: client.pending_plan.name }] : []),
      ...(client.started_at ? [{ date: client.started_at, label: "Assinatura iniciada", detail: client.plan?.name || "Plano associado" }] : []),
    ].filter((entry) => entry.date).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 30);
    const timeline = timelineEntries.length
      ? `<ol class="admin-customer-timeline">${timelineEntries.map((entry) => `<li><time>${esc(subscriptionDate(entry.date))}</time><span><strong>${esc(entry.label)}</strong><small>${esc(entry.detail)}</small></span></li>`).join("")}</ol>`
      : '<p class="admin-customer-history-empty">Ainda não há eventos registrados.</p>';
    return `<article class="admin-customer-row"><div class="admin-customer-main"><div><h3>${esc(client.name || client.email || "Cliente")}</h3><span>${esc(client.email)}</span></div><span class="admin-plan-state ${client.active ? "enabled" : client.banned ? "disabled" : "pending"}">${client.banned ? "Banido" : subscriptionLabel}</span></div><div class="admin-customer-facts"><span><small>Plano atual</small><strong>${plan}</strong></span><span><small>Assinaturas quitadas</small><strong>${Number(client.paid_subscription_count) || 0}</strong></span><span><small>Pedidos registrados</small><strong>${Number(client.total_payment_orders) || 0}</strong></span><span><small>Cliente desde</small><strong>${esc(subscriptionDate(client.created_at))}</strong></span></div><details><summary>Linha do tempo do cliente (${timelineEntries.length})</summary>${timeline}</details><details><summary>Histórico de pagamentos (${Number(client.total_payment_orders) || 0})</summary>${history}</details><div class="admin-customer-actions">${client.active ? `<button type="button" class="btn secondary" data-customer-cancel="${esc(client.id)}">Cancelar assinatura</button>` : ""}<button type="button" class="btn ${client.banned ? "secondary" : "danger secondary"}" data-customer-ban="${esc(client.id)}" data-banned="${String(Boolean(client.banned))}">${client.banned ? "Reativar acesso" : "Banir cliente"}</button></div></article>`;
  }).join("")}</div>`;
}

function adminSubscriptionDaysLeft(expiresAt) {
  if (!expiresAt) return null;
  const timestamp = Date.parse(expiresAt);
  return Number.isFinite(timestamp) ? Math.ceil((timestamp - Date.now()) / 86400000) : null;
}

function adminSafeCheckoutLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["checkout.infinitepay.io", "loja.infinitepay.io"].includes(url.hostname)
      ? url.toString()
      : "";
  } catch {
    return "";
  }
}

function renderAdminSubscriptions(clients = adminSubscriptionClients) {
  const summary = document.querySelector("#adminSubscriptionSummary");
  const root = document.querySelector("#adminSubscriptionsList");
  if (!summary || !root) return;
  const facts = clients.map((client) => {
    const history = client.payment_history || [];
    const pendingPayment = history.find((entry) => entry.status === "pending");
    const daysLeft = adminSubscriptionDaysLeft(client.expires_at);
    const renewalPending = Boolean(client.pending_plan || pendingPayment || client.status === "pending");
    return { client, history, pendingPayment, daysLeft, renewalPending };
  });
  const activeCount = facts.filter(({ client }) => client.active).length;
  const pendingCount = facts.filter(({ renewalPending }) => renewalPending).length;
  const expiringCount = facts.filter(({ client, daysLeft }) => client.active && daysLeft !== null && daysLeft >= 0 && daysLeft <= 30).length;
  const endedCount = facts.filter(({ client, daysLeft }) => !client.active && Boolean(client.plan) && (client.status === "expired" || client.status === "canceled" || (daysLeft !== null && daysLeft < 0))).length;
  const trialExpiringCount = facts.filter(({ client, daysLeft }) => client.status === "trialing" && daysLeft !== null && daysLeft >= 0 && daysLeft <= 7).length;
  const failedPaymentCount = facts.reduce((sum, { history }) => sum + history.filter((entry) => ["payment_failed", "checkout_failed"].includes(entry.status)).length, 0);
  summary.innerHTML = `<article><small>Ativas</small><strong>${activeCount}</strong></article><article class="is-warning"><small>Renovações pendentes</small><strong>${pendingCount}</strong></article><article><small>Vencem em até 30 dias</small><strong>${expiringCount}</strong></article><article><small>Testes vencem em 7 dias</small><strong>${trialExpiringCount}</strong></article><article class="is-warning"><small>Falhas de pagamento</small><strong>${failedPaymentCount}</strong></article><article><small>Encerradas</small><strong>${endedCount}</strong></article>`;

  const search = (document.querySelector("#adminSubscriptionSearch")?.value || "").trim().toLocaleLowerCase("pt-BR");
  const selectedStatus = document.querySelector("#adminSubscriptionStatus")?.value || "all";
  const filtered = facts.filter(({ client, pendingPayment, daysLeft, renewalPending }) => {
    const haystack = [client.name, client.email, client.plan?.name, client.pending_plan?.name].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR");
    if (search && !haystack.includes(search)) return false;
    if (selectedStatus === "active" && !client.active) return false;
    if (selectedStatus === "pending" && !renewalPending) return false;
    if (selectedStatus === "expiring" && !(client.active && daysLeft !== null && daysLeft >= 0 && daysLeft <= 30)) return false;
    if (selectedStatus === "expired" && !(!client.active && Boolean(client.plan) && (client.status === "expired" || client.status === "canceled" || (daysLeft !== null && daysLeft < 0)))) return false;
    if (selectedStatus === "none" && (client.plan || pendingPayment || client.pending_plan)) return false;
    return true;
  });
  if (!filtered.length) {
    root.innerHTML = '<div class="empty">Nenhuma assinatura corresponde aos filtros.</div>';
    return;
  }
  const statusLabels = { active: "Ativa", trialing: "Em teste", pending: "Pendente", expired: "Encerrada", canceled: "Cancelada", none: "Sem assinatura", banned: "Acesso suspenso" };
  const orderLabels = { paid: "Quitada", pending: "Pendente", canceled: "Cancelada", refunded: "Estornada", payment_failed: "Falha no pagamento", checkout_failed: "Falha no checkout" };
  root.innerHTML = `<div class="admin-subscription-list">${filtered.map(({ client, history, pendingPayment, daysLeft, renewalPending }) => {
    const latestCharge = history[0] || null;
    const link = pendingPayment ? adminSafeCheckoutLink(pendingPayment.checkout_url) : "";
    const effectiveStatus = client.banned ? "banned" : renewalPending ? "pending" : client.active ? client.status : client.plan ? (client.status === "canceled" ? "canceled" : "expired") : "none";
    const planMarkup = client.plan
      ? `${esc(client.plan.name)} · nível ${Number(client.plan.access_level)} · ${esc(subscriptionMoney(client.plan.price_cents))}`
      : "Nenhum plano vigente";
    const nextRenewal = client.pending_plan
      ? `Solicitada: ${esc(client.pending_plan.name)} · ${esc(subscriptionDate(client.pending_requested_at))}`
      : pendingPayment
        ? `Cobrança pendente desde ${esc(subscriptionDate(pendingPayment.created_at))}`
        : client.active && client.expires_at
          ? daysLeft === null ? "Vencimento não informado" : daysLeft < 0 ? `Vencida em ${esc(subscriptionDate(client.expires_at))}` : daysLeft === 0 ? "Vence hoje" : `Vence em ${daysLeft} dia(s) · ${esc(subscriptionDate(client.expires_at))}`
          : client.active ? "Sem vencimento definido" : "Nenhuma renovação agendada";
    const billingMarkup = latestCharge
      ? `${esc(orderLabels[latestCharge.status] || latestCharge.status)} · ${esc(subscriptionMoney(latestCharge.amount_cents))} · ${esc(subscriptionDate(latestCharge.paid_at || latestCharge.created_at))}`
      : "Sem cobranças registradas";
    const historyMarkup = history.length
      ? `<ol class="admin-customer-history">${history.map((entry) => {
          const receiptLink = entry.status === "pending" ? adminSafeCheckoutLink(entry.checkout_url) : "";
          return `<li><span><strong>${esc(entry.plan_name)}</strong><small>${esc(subscriptionMoney(entry.amount_cents))} · pedido ${esc(subscriptionDate(entry.created_at))}</small>${receiptLink ? `<a href="${esc(receiptLink)}" target="_blank" rel="noopener noreferrer">Abrir checkout</a>` : ""}</span><span><b class="admin-customer-order-status ${entry.status === "paid" ? "is-paid" : ""}">${esc(orderLabels[entry.status] || entry.status)}</b><small>${entry.paid_at ? `Quitada em ${esc(subscriptionDate(entry.paid_at))}` : "Sem data de quitação"}</small></span></li>`;
        }).join("")}</ol>`
      : '<p class="admin-customer-history-empty">Sem cobranças registradas.</p>';
    const accessSummary = `${client.access_origin || "Origem não informada"} · ${client.profile_type || "PF"}${client.expires_at ? ` · até ${esc(subscriptionDate(client.expires_at))}` : " · sem vencimento"}`;
    return `<article class="admin-subscription-row"><header class="admin-subscription-head"><div><h3>${esc(client.name || client.email || "Cliente")}</h3><span>${esc(client.email)}</span></div><span class="admin-plan-state ${effectiveStatus === "active" || effectiveStatus === "trialing" ? "enabled" : effectiveStatus === "banned" || effectiveStatus === "expired" || effectiveStatus === "canceled" ? "disabled" : "pending"}">${esc(client.banned ? statusLabels.banned : statusLabels[effectiveStatus] || "Sem assinatura")}</span></header><div class="admin-subscription-facts"><div><small>Plano</small><strong>${planMarkup}</strong></div><div><small>Status do acesso</small><strong>${esc(accessSummary)}</strong></div><div><small>Renovação / validade</small><strong>${nextRenewal}</strong></div><div><small>Última cobrança</small><strong>${billingMarkup}</strong></div><div><small>Histórico</small><strong>${Number(client.paid_subscription_count) || 0} quitada(s) · ${Number(client.total_payment_orders) || 0} pedido(s)</strong></div></div>${link ? `<a class="btn secondary admin-subscription-checkout" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Abrir checkout pendente</a>` : ""}<details><summary>Histórico de cobranças (${Number(client.total_payment_orders) || 0})</summary>${historyMarkup}</details></article>`;
  }).join("")}</div>`;
}

async function loadAdminCustomers() {
  const root = document.querySelector("#adminCustomerList");
  if (!root) return;
  root.innerHTML = '<p class="empty">Carregando clientes…</p>';
  try {
    const result = await adminCall({ action: "customer-management-list" });
    renderAdminCustomers(result.clients || []);
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message || "Não foi possível carregar clientes.")}</div>`;
  }
}

async function loadAdminSubscriptions() {
  const root = document.querySelector("#adminSubscriptionsList");
  if (!root) return;
  root.innerHTML = '<p class="empty">Carregando assinaturas…</p>';
  try {
    const result = await adminCall({ action: "customer-management-list" });
    adminSubscriptionClients = result.clients || [];
    renderAdminSubscriptions();
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message || "Não foi possível carregar as assinaturas.")}</div>`;
  }
}

function renderAdminPlanList(plans) {
  adminPlanCache = plans || [];
  const root = document.querySelector("#adminPlanList");
  if (!root) return;
  if (!adminPlanCache.length) {
    root.innerHTML = '<div class="empty">Nenhum plano cadastrado.</div>';
    return;
  }
  root.innerHTML = adminPlanCache.map((plan) => `<article class="admin-plan-row">
    <div class="admin-plan-row-head"><div><span class="plan-level-pill">Nível ${plan.access_level}</span>${plan.is_free ? '<span class="plan-free-pill">Teste inicial</span>' : ""}<h3>${esc(plan.name)}</h3></div><span class="admin-plan-state ${plan.is_active ? "enabled" : "disabled"}">${plan.is_active ? "Ativo" : "Oculto"}</span></div>
    <p>${esc(plan.description || "Sem descrição")}</p><div class="admin-plan-facts"><strong>${plan.is_free ? "Gratuito" : esc(subscriptionMoney(plan.price_cents))}</strong><span>${plan.is_free ? FREE_TRIAL_DAYS : plan.duration_days} dias</span><span>${plan.features?.length || 0} funções liberadas</span>${Number(plan.access_level) === 5 ? `<span>Até ${Number(plan.member_limit) || 1} usuários por empresa</span>` : ""}</div>
    <details class="plan-features"><summary>Ver funções do nível ${plan.access_level}</summary>${planFeatureMarkup(plan.features)}</details>
    <div class="admin-plan-actions"><button type="button" class="btn secondary" data-plan-edit="${esc(plan.id)}">Editar</button><button type="button" class="btn secondary" data-plan-history="${esc(plan.id)}">Versões</button><button type="button" class="btn secondary" data-plan-duplicate="${esc(plan.id)}" title="${plan.is_free ? "Cria uma cópia paga, oculta e com preço inicial de R$ 0,01." : "Cria uma cópia independente, oculta e salva automaticamente."}">Duplicar</button>${plan.is_free ? "" : `<button type="button" class="btn secondary" data-plan-archive="${esc(plan.id)}">${plan.is_active ? "Ocultar" : "Reexibir"}</button>`}</div>
  </article>`).join("");
}

async function showAdminPlanVersions(planId) {
  try {
    const result = await subscriptionsCall("POST", { action: "admin-plan-versions", id: planId });
    const versions = result.versions || [];
    const content = versions.length
      ? `<div class="admin-plan-version-list">${versions.map((version) => {
          const snapshot = version.snapshot || {};
          return `<article><header><strong>Versão ${Number(version.version_number)} · ${version.change_type === "created" ? "criação" : "alteração"}</strong><time>${esc(subscriptionDate(version.created_at))}</time></header><p>${esc(snapshot.name || "Plano")} · ${esc(subscriptionMoney(snapshot.price_cents || 0))} · ${Number(snapshot.duration_days) || 0} dias · nível ${Number(snapshot.access_level) || 1}</p><small>${esc(snapshot.description || "Sem descrição")}</small></article>`;
        }).join("")}</div>`
      : '<div class="empty">Ainda não há versões registradas. O histórico começa após a migração e a próxima alteração do plano.</div>';
    showModal("Histórico de versões do plano", content, () => true);
  } catch (error) {
    toast(error.message || "Não foi possível carregar as versões do plano.");
  }
}

async function loadAdminPlans() {
  const root = document.querySelector("#adminPlanList");
  if (!root) return;
  root.innerHTML = '<p class="empty">Carregando planos…</p>';
  try {
    const syncResult = await subscriptionsCall("POST", { action: "sync-commercial-plans" });
    const result = await subscriptionsCall();
    if (!document.querySelector("#adminPlanList")) return;
    renderAdminPlanList(result.plans);
    if (Number(syncResult.updated) > 0)
      toast(`${syncResult.updated} planos atualizados com sucesso`);
  } catch (error) {
    root.innerHTML = `<div class="auth-error">${esc(error.message)}</div>`;
  }
}

async function duplicateAdminPlan(plan, button) {
  if (!plan) return;
  button.disabled = true;
  const name = `Cópia de ${plan.name}`.slice(0, 80);
  const copiedFromFree = Boolean(plan.is_free);
  const priceCents = copiedFromFree ? 1 : Number(plan.price_cents);
  try {
    const result = await subscriptionsCall("POST", {
      action: "save-plan",
      name,
      description: plan.description || "",
      price_cents: priceCents,
      duration_days: Number(plan.duration_days),
      access_level: Number(plan.access_level),
      member_limit: Number(plan.member_limit) || (Number(plan.access_level) === 5 ? 5 : 1),
      is_active: false,
    });
    if (!result.id) throw Error("A cópia foi enviada, mas o servidor não confirmou o registro. Atualize a lista para conferir.");
    const copy = {
      ...plan,
      id: result.id,
      name,
      price_cents: priceCents,
      is_free: false,
      is_active: false,
    };
    adminPlanCache = [copy, ...adminPlanCache.filter((entry) => entry.id !== copy.id)];
    openAdminPlanForm(copy);
    const status = document.querySelector("#adminPlanStatus");
    status.textContent = copiedFromFree
      ? "Cópia salva como plano pago oculto, com preço inicial de R$ 0,01. Revise o preço e só marque “Exibir para novos usuários” quando estiver pronta."
      : "Cópia salva e oculta. Revise os dados e marque “Exibir para novos usuários” quando estiver pronta.";
    status.classList.remove("is-error");
    toast(copiedFromFree ? "Cópia do Free salva como plano pago oculto" : "Cópia salva como oculta");
    await loadAdminPlans();
  } catch (error) {
    toast(error.message);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function fillPlanFeaturePreview(level, plan = null) {
  const root = document.querySelector("[data-plan-feature-preview]");
  if (!root) return;
  const features = plan?.features ||
    subscriptionCatalogCache?.plans?.find((entry) => Number(entry.access_level) === Number(level))?.features ||
    adminPlanCache.find((entry) => Number(entry.access_level) === Number(level))?.features;
  root.innerHTML = features?.length
    ? `<ul>${features.map((feature) => `<li>${esc(feature.label)}</li>`).join("")}</ul>`
    : `<p>As funções detalhadas deste nível aparecerão depois de carregar o catálogo.</p>`;
}

function openAdminPlanForm(plan = null) {
  const form = document.querySelector("#adminPlanForm");
  if (!form) return;
  form.hidden = false;
  form.reset();
  form.elements.id.value = plan?.id || "";
  form.elements.is_free.value = String(Boolean(plan?.is_free));
  form.elements.name.value = plan?.name || "";
  form.elements.price.value = plan?.is_free
    ? "0.00"
    : plan
      ? (plan.price_cents / 100).toFixed(2)
      : "";
  form.elements.duration_days.value = String(plan?.duration_days || 30);
  form.elements.access_level.value = String(plan?.access_level || 1);
  form.elements.member_limit.value = String(plan?.member_limit || (Number(plan?.access_level) === 5 ? 5 : 1));
  form.elements.description.value = plan?.description || "";
  form.elements.is_active.checked = Boolean(plan?.is_active ?? true);
  form.elements.price.disabled = Boolean(plan?.is_free);
  form.elements.is_active.disabled = Boolean(plan?.is_free);
  form.elements.access_level.disabled = Boolean(plan?.is_free);
  form.elements.member_limit.disabled = Boolean(plan?.is_free) || Number(form.elements.access_level.value) !== 5;
  document.querySelector("#adminPlanFormTitle").textContent = plan
    ? `Editar ${plan.name}`
    : "Novo plano pago";
  document.querySelector("#adminPlanStatus").textContent = plan?.is_free
    ? "O Free mantém preço zero e permanece disponível para novos cadastros."
    : "O preço informado será cobrado por todo o prazo definido.";
  fillPlanFeaturePreview(plan?.access_level || 1, plan);
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function activateAdminTab(name) {
  const sectionSelect = document.querySelector("[data-admin-tab-select]");
  if (sectionSelect && sectionSelect.value !== name) sectionSelect.value = name;
  document.querySelectorAll("[data-admin-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.adminPane !== name;
  });
  if (name === "plans" && !adminPlanCache.length) loadAdminPlans();
  if (name === "users") loadAdminUserDashboard();
  if (name === "payments") loadAdminStorePayments();
  if (name === "history") loadAdminHistory();
}

window.refreshAdminUserDashboard = loadAdminUserDashboard;

const previousSubscriptionRender = render;
render = function () {
  const result = previousSubscriptionRender();
  if (page === "plano") loadSubscriptionPage();
  if (page === "admin" && authUser?.role === "admin") mountAdminTabs();
  if (authUser) void processInfinitePayReturn();
  return result;
};

const previousSubscriptionSetPage = setPage;
setPage = function (target) {
  return previousSubscriptionSetPage(target);
};

const previousSubscriptionRefreshAccess = refreshAccess;
refreshAccess = async function () {
  if (!authUser) return;
  restoreBillingNavigation();
  return previousSubscriptionRefreshAccess();
};

document.addEventListener(
  "click",
  (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('#adminPlanForm button[type="submit"]')
      : null;
    if (!button) return;
    event.preventDefault();
    const form = button.form;
    if (form) void saveAdminPlanForm({ preventDefault() {}, target: form });
  },
  true,
);

document.addEventListener("click", async (event) => {
  if (event.target.closest("[data-admin-open-own-data]")) {
    activateAdminTab("access");
    document.querySelector("#importFile")?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (event.target.closest("[data-admin-go-users]")) {
    activateAdminTab("users");
    return;
  }
  if (event.target.closest("[data-admin-users-reload]")) {
    await loadAdminUserDashboard();
    return;
  }
  const periodButton = event.target.closest("[data-plan-period]");
  if (periodButton) {
    subscriptionBillingPeriod = periodButton.dataset.planPeriod === "annual" ? "annual" : "monthly";
    renderSubscriptionPageFromCache();
    return;
  }
  if (event.target.closest("[data-store-payments-reload]")) {
    await loadAdminStorePayments();
    return;
  }
  if (event.target.closest("[data-admin-history-reload]")) {
    await loadAdminHistory();
    return;
  }
  if (event.target.closest("[data-admin-customers-reload]")) {
    await loadAdminUserDashboard();
    return;
  }
  if (event.target.closest("[data-admin-subscriptions-reload]")) {
    await loadAdminUserDashboard();
    return;
  }
  const restoreRecovery = event.target.closest("[data-recovery-restore]");
  if (restoreRecovery) {
    const deletedAccount = restoreRecovery.dataset.recoveryAction === "delete";
    const prompt = deletedAccount
      ? "Restaurar esta cópia na conta recadastrada com o mesmo e-mail? Os dados atuais dessa conta serão substituídos."
      : "Restaurar esta cópia? O estado financeiro atual da conta será substituído pelo backup selecionado.";
    if (!window.confirm(prompt)) return;
    restoreRecovery.disabled = true;
    try {
      if (deletedAccount) {
        await adminCall({ action: "restore-recovery-to-recreated-account", recovery_id: restoreRecovery.dataset.recoveryRestore });
      } else {
        await adminCall({ action: "restore-wipe", id: restoreRecovery.dataset.recoveryTarget, recovery_id: restoreRecovery.dataset.recoveryRestore });
      }
      toast("Cópia restaurada.");
      await loadAdminHistory();
      if (!deletedAccount) await loadAdminUserDashboard();
    } catch (error) {
      toast(error.message || "Não foi possível restaurar a cópia.");
      restoreRecovery.disabled = false;
    }
    return;
  }
  const planHistory = event.target.closest("[data-plan-history]");
  if (planHistory) {
    await showAdminPlanVersions(planHistory.dataset.planHistory);
    return;
  }
  const verifyPayment = event.target.closest("[data-payment-verify]");
  if (verifyPayment) {
    const row = verifyPayment.closest(".admin-store-payment-row");
    const transactionNsu = row?.querySelector('[name="transaction_nsu"]')?.value?.trim() || "";
    const slug = row?.querySelector('[name="slug"]')?.value?.trim() || "";
    verifyPayment.disabled = true;
    try {
      const result = await subscriptionsCall("POST", {
        action: "admin-check-payment-order",
        id: verifyPayment.dataset.paymentVerify,
        transaction_nsu: transactionNsu,
        slug,
      });
      toast(result.paid ? `Pagamento confirmado e plano liberado até ${subscriptionDate(result.expiresAt)}.` : "A InfinitePay ainda não confirma a quitação deste pedido.");
      await loadAdminStorePayments();
      if (result.paid) await loadAdminUserDashboard();
    } catch (error) {
      toast(error.message || "Não foi possível consultar a InfinitePay.");
      verifyPayment.disabled = false;
    }
    return;
  }
  const cancelCustomer = event.target.closest("[data-customer-cancel]");
  if (cancelCustomer) {
    if (!window.confirm("Cancelar agora a assinatura, encerrar pedidos pendentes e deixar este cliente somente para consulta?")) return;
    cancelCustomer.disabled = true;
    try {
      await adminCall({ action: "cancel-subscription", id: cancelCustomer.dataset.customerCancel });
      toast("Assinatura cancelada e acesso de gravação encerrado.");
      await loadAdminUserDashboard();
    } catch (error) {
      toast(error.message || "Não foi possível cancelar a assinatura.");
      cancelCustomer.disabled = false;
    }
    return;
  }
  const customerBan = event.target.closest("[data-customer-ban]");
  if (customerBan) {
    const banned = customerBan.dataset.banned === "true";
    if (!window.confirm(banned ? "Reativar o acesso deste cliente?" : "Banir este cliente e impedir novos acessos?")) return;
    customerBan.disabled = true;
    try {
      await adminCall({ action: banned ? "unsuspend" : "suspend", id: customerBan.dataset.customerBan });
      toast(banned ? "Acesso reativado." : "Cliente banido.");
      await loadAdminUserDashboard();
    } catch (error) {
      toast(error.message || "Não foi possível alterar o acesso do cliente.");
      customerBan.disabled = false;
    }
    return;
  }
  const approveStorePayment = event.target.closest("[data-store-payment-approve]");
  if (approveStorePayment) {
    const requestRow = approveStorePayment.closest(".admin-store-payment-row");
    const email = requestRow?.querySelector(".admin-store-payment-details div:first-child strong")?.textContent || "usuário";
    if (!window.confirm(`Confirme que você localizou e verificou o pagamento da conta ${email} na InfinitePay. A aprovação libera o plano pelo período completo.`)) return;
    approveStorePayment.disabled = true;
    try {
      const result = await subscriptionsCall("POST", { action: "approve-store-payment", id: approveStorePayment.dataset.storePaymentApprove });
      toast(`Pagamento confirmado. Nível ${result.accessLevel} liberado até ${subscriptionDate(result.expiresAt)}.`);
      await loadAdminStorePayments();
    } catch (error) {
      toast(error.message || "Não foi possível aprovar o pagamento.");
      approveStorePayment.disabled = false;
    }
    return;
  }
  const rejectStorePayment = event.target.closest("[data-store-payment-reject]");
  if (rejectStorePayment) {
    if (!window.confirm("Confirma rejeitar este pedido? O acesso atual da conta será preservado.")) return;
    rejectStorePayment.disabled = true;
    try {
      await subscriptionsCall("POST", { action: "reject-store-payment", id: rejectStorePayment.dataset.storePaymentReject });
      toast("Solicitação rejeitada. O acesso atual foi preservado.");
      await loadAdminStorePayments();
    } catch (error) {
      toast(error.message || "Não foi possível rejeitar a solicitação.");
      rejectStorePayment.disabled = false;
    }
    return;
  }
  if (event.target.closest("[data-plan-new]")) {
    openAdminPlanForm();
    return;
  }
  if (event.target.closest("[data-plan-cancel]")) {
    const form = document.querySelector("#adminPlanForm");
    if (form) form.hidden = true;
    return;
  }
  if (event.target.closest("[data-subscription-reload]")) {
    loadSubscriptionPage();
    return;
  }
  const duplicate = event.target.closest("[data-plan-duplicate]");
  if (duplicate) {
    const plan = adminPlanCache.find((entry) => entry.id === duplicate.dataset.planDuplicate);
    if (plan) await duplicateAdminPlan(plan, duplicate);
    return;
  }
  const edit = event.target.closest("[data-plan-edit]");
  if (edit) {
    openAdminPlanForm(adminPlanCache.find((plan) => plan.id === edit.dataset.planEdit));
    return;
  }
  const archive = event.target.closest("[data-plan-archive]");
  if (archive) {
    const plan = adminPlanCache.find((entry) => entry.id === archive.dataset.planArchive);
    if (!plan) return;
    try {
      await subscriptionsCall("POST", { action: "archive-plan", id: plan.id });
      adminPlanCache = [];
      toast(plan.is_active ? "Plano ocultado do catálogo" : "Plano reexibido no catálogo");
      await loadAdminPlans();
    } catch (error) {
      toast(error.message);
    }
    return;
  }
  const request = event.target.closest("[data-request-plan]");
  if (request) {
    request.disabled = true;
    let checkoutWindow = null;
    try {
      if (subscriptionCatalogCache?.paymentProvider?.mode === "store_manual" && request.dataset.annualUpgrade !== "true") {
        if (!window.confirm(`No checkout da InfinitePay, informe exatamente este mesmo e-mail: ${authUser?.email || "e-mail da conta"}. Seu acesso atual permanece inalterado até a confirmação do pagamento. Continuar?`)) {
          request.disabled = false;
          return;
        }
        // Open synchronously from the click so preview iframes and popup blockers
        // do not trap the external checkout inside the application frame.
        checkoutWindow = window.open("about:blank", "_blank");
        const checkout = await subscriptionsCall("POST", { action: "create-store-payment-request", plan_id: request.dataset.requestPlan });
        if (!checkout.checkoutUrl) throw Error("O servidor não retornou o link de pagamento.");
        const checkoutUrl = new URL(checkout.checkoutUrl);
        if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "loja.infinitepay.io")
          throw Error("O servidor retornou um endereço de checkout inválido.");
        if (checkoutWindow && !checkoutWindow.closed) {
          checkoutWindow.opener = null;
          checkoutWindow.location.replace(checkoutUrl.toString());
        } else {
          location.assign(checkoutUrl.toString());
          return;
        }
        toast("Pedido registrado. Seu acesso atual permanece inalterado até a confirmação do pagamento pelo administrador.");
        await loadSubscriptionPage();
        return;
      }
      await subscriptionsCall("POST", { action: "request-plan", plan_id: request.dataset.requestPlan });
      toast(request.dataset.annualUpgrade === "true"
        ? "Solicitação enviada para análise administrativa. A simulação anual não gerou cobrança."
        : "Pedido registrado. Abra o WhatsApp pelo cartão de solicitação para combinar o plano e o período com o administrador. Nenhuma cobrança foi feita.");
      await loadSubscriptionPage();
    } catch (error) {
      if (checkoutWindow && !checkoutWindow.closed) checkoutWindow.close();
      toast(error.message);
      request.disabled = false;
    }
  }
});

document.addEventListener("change", (event) => {
  const sectionSelect = event.target.closest("[data-admin-tab-select]");
  if (sectionSelect?.value) activateAdminTab(sectionSelect.value);
});

document.addEventListener("submit", async (event) => {
  const form = event.target.closest("#adminInviteCustomer");
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form));
  button.disabled = true;
  try {
    await adminCall({ action: "invite-customer", email: values.email, name: values.name });
    toast(`Convite enviado para ${values.email}. O cliente começará no nível 1.`);
    form.reset();
    await loadAdminUserDashboard();
  } catch (error) {
    toast(error.message || "Não foi possível enviar o convite.");
  } finally {
    button.disabled = false;
  }
});

document.addEventListener("input", (event) => {
  if (event.target?.id === "adminSubscriptionSearch") {
    renderAdminSubscriptions();
    return;
  }
  const daysInput = event.target?.closest?.("[data-annual-days]");
  if (!daysInput) return;
  subscriptionAnnualMigrationState.days = Number(daysInput.value);
  renderAnnualMigrationQuote();
});

document.addEventListener("change", (event) => {
  if (event.target?.id === "adminSubscriptionStatus") {
    renderAdminSubscriptions();
    return;
  }
  const annualTarget = event.target?.closest?.("[data-annual-target]");
  if (annualTarget) {
    const current = subscriptionCatalogCache?.subscription?.currentPlan;
    const target = subscriptionCatalogCache?.plans?.find((plan) => plan.id === annualTarget.value);
    subscriptionAnnualMigrationState.targetPlanId = annualTarget.value;
    if (current && target) {
      subscriptionAnnualMigrationState.discountPercent = recommendedAnnualUpgradeDiscount(current.access_level, target.access_level);
      const discountSelect = document.querySelector("[data-annual-discount]");
      if (discountSelect) discountSelect.value = String(subscriptionAnnualMigrationState.discountPercent);
    }
    renderAnnualMigrationQuote();
    return;
  }
  const annualDiscount = event.target?.closest?.("[data-annual-discount]");
  if (annualDiscount) {
    subscriptionAnnualMigrationState.discountPercent = Number(annualDiscount.value);
    renderAnnualMigrationQuote();
    return;
  }
  if (event.target?.matches('#adminPlanForm [name="access_level"]'))
  {
    const level = Number(event.target.value);
    fillPlanFeaturePreview(level);
    const memberLimit = document.querySelector('#adminPlanForm [name="member_limit"]');
    const freePlan = document.querySelector('#adminPlanForm [name="is_free"]')?.value === "true";
    if (memberLimit) {
      memberLimit.disabled = level !== 5 || freePlan;
      if (level === 5 && Number(memberLimit.value) < 2) memberLimit.value = "5";
      if (level !== 5) memberLimit.value = "1";
    }
  }
});

async function saveAdminPlanForm(event) {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.id !== "adminPlanForm") return;
  const values = Object.fromEntries(new FormData(form));
  const isFree = values.is_free === "true";
  const name = String(values.name || "").trim();
  const price = parsePlanPrice(values.price);
  const priceCents = isFree ? 0 : Math.round(price * 100);
  const durationText = String(values.duration_days || "").trim();
  const durationDays = /^\d+$/.test(durationText) ? Number(durationText) : Number.NaN;
  const accessLevel = isFree ? 1 : Number(values.access_level);
  const memberLimit = accessLevel === 5 ? Number(values.member_limit) : 1;
  const status = document.querySelector("#adminPlanStatus");
  const validationError = !name
    ? "Informe o nome do plano."
    : name.length > 80
      ? "O nome deve ter no máximo 80 caracteres."
      : !isFree && (!Number.isFinite(price) || price <= 0 || price > 999999.99)
        ? "Informe um preço válido entre R$ 0,01 e R$ 999.999,99. Você pode usar vírgula ou ponto nos centavos."
        : !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650
          ? "Informe uma duração inteira entre 1 e 3.650 dias."
          : !Number.isInteger(memberLimit) || memberLimit < 1 || memberLimit > 500
            ? "Informe um limite inteiro de 1 a 500 usuários para o plano de nível 5."
          : "";
  if (validationError) {
    status.textContent = validationError;
    status.classList.add("is-error");
    return;
  }
  const priceLabel = isFree ? "Gratuito" : subscriptionMoney(priceCents);
  if (!window.confirm(`Prévia do plano\n\n${name}\nNível ${accessLevel} · ${priceLabel} por ${durationDays} dias\n${form.elements.is_active.checked ? "Visível para novos usuários" : "Oculto do catálogo"}\n\n${values.id ? "Confirmar alteração?" : "Confirmar criação?"}`)) return;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  status.textContent = "Salvando…";
  status.classList.remove("is-error");
  try {
    await subscriptionsCall("POST", {
      action: "save-plan",
      id: values.id || undefined,
      name,
      description: values.description,
      price_cents: priceCents,
      duration_days: durationDays,
      access_level: accessLevel,
      member_limit: memberLimit,
      is_active: isFree ? true : form.elements.is_active.checked,
    });
    form.hidden = true;
    adminPlanCache = [];
    toast("Plano salvo");
    await loadAdminPlans();
  } catch (error) {
    status.textContent = error.message;
    status.classList.add("is-error");
  } finally {
    submit.disabled = false;
  }
}


function publicPlanCatalogMarkup(sourcePlans, billingPeriod = "monthly") {
  const allPlans = (sourcePlans || []).filter((plan) => plan.is_active !== false);
  const annualBilling = billingPeriod === "annual";
  const freePlans = allPlans.filter((plan) => plan.is_free);
  const paidPlans = allPlans
    .filter((plan) => !plan.is_free && (annualBilling ? Number(plan.duration_days) >= 360 : Number(plan.duration_days) < 360))
    .sort((a, b) => Number(a.access_level) - Number(b.access_level));
  const plans = [...freePlans.sort((a, b) => Number(a.access_level) - Number(b.access_level)), ...paidPlans];
  if (!plans.length) return '<div class="public-plan-empty">Os planos não estão disponíveis no momento.</div>';
  const highestLevel = Math.max(0, ...paidPlans.map((plan) => Number(plan.access_level) || 0));
  const periodSwitch = `<div class="subscription-period-switch" role="group" aria-label="Período do plano">
    <button type="button" data-public-plan-period="monthly" aria-pressed="${String(!annualBilling)}" class="${annualBilling ? "" : "active"}">Mensal</button>
    <button type="button" data-public-plan-period="annual" aria-pressed="${String(annualBilling)}" class="${annualBilling ? "active" : ""}">Anual <span>Até 33,22% de economia</span></button>
  </div>`;
  const cards = plans.map((plan) => {
    const isAnnualPlan = !plan.is_free && Number(plan.duration_days) >= 360;
    const displayName = subscriptionAnnualPlanName(plan);
    const isHighest = !plan.is_free && Number(plan.access_level) === highestLevel;
    const resourceSummary = Number(plan.access_level) === 5
      ? "+ de 100 recursos disponíveis"
      : `${plan.features?.length || 0} recursos disponíveis`;
    const businessSeats = Number(plan.access_level) === 5
      ? `<div class="subscription-business-seat-note"><strong>Espaço PJ compartilhado</strong><span>Até ${Number(plan.member_limit) || 5} pessoas na equipe</span></div>`
      : "";
    const priceMarkup = plan.is_free
      ? '<div class="subscription-price">Gratuito</div>'
      : isAnnualPlan
        ? `<div class="subscription-price">${esc(subscriptionMoney(plan.price_cents))}<small>por ano</small></div>${subscriptionAnnualPriceDetails(plan, allPlans)}`
        : `<div class="subscription-price">${esc(subscriptionMoney(plan.price_cents))}<small>por 30 dias</small></div>`;
    const cta = plan.is_free ? "Criar conta gratuita" : "Entrar para solicitar";
    const ctaMode = plan.is_free ? "register" : "login";
    return `<article class="subscription-plan-card public-subscription-plan ${isHighest ? "is-highest" : ""} ${plan.is_free ? "is-free" : ""}">
      ${isHighest ? `<span class="subscription-plan-ribbon">${isAnnualPlan ? "Maior economia anual" : "Nível mais completo"}</span>` : ""}
      <div class="subscription-plan-heading"><div><span class="plan-level-pill">Nível ${Number(plan.access_level) || 1}</span><h3>${esc(displayName)}</h3></div></div>
      <p class="subscription-plan-description">${esc(plan.description || "Acesso financeiro com recursos definidos por nível.")}</p>
      ${priceMarkup}
      <p class="subscription-term">${plan.is_free ? `${FREE_TRIAL_DAYS} dias de teste gratuito` : isAnnualPlan ? "Acesso por 1 ano (365 dias)" : "Acesso por 30 dias"}</p>
      <div class="subscription-plan-includes"><span class="subscription-plan-includes-icon" aria-hidden="true">✓</span><span><strong>${esc(resourceSummary)}</strong><small>Confira a comparação completa abaixo</small></span></div>
      ${businessSeats}
      ${subscriptionPlanHighlightsMarkup(plan, plans)}
      <button type="button" class="btn ${plan.is_free ? "primary" : "secondary"} subscription-plan-action" data-public-plan-cta="${ctaMode}">${cta}</button>
    </article>`;
  }).join("");
  const noAnnualPlans = annualBilling && !paidPlans.length
    ? '<div class="subscription-annual-empty">As opções anuais estão sendo preparadas.</div>'
    : "";
  const annualNotice = annualBilling
    ? '<p class="subscription-period-note">Planos anuais com desconto por pagamento do período completo.</p>'
    : "";
  return `<section class="public-plan-catalog">
    <section class="subscription-intro"><div class="subscription-intro-copy"><span class="eyebrow">PLANOS DO MEU PATRIMÔNIO</span><h2>${annualBilling ? "Planos anuais com desconto" : "Escolha o nível ideal para você"}</h2><p>Veja os recursos de cada nível e compare o que está incluído. O sistema PJ é exclusivo do nível 5.</p></div><span class="subscription-intro-mark" aria-hidden="true">✦</span></section>
    ${periodSwitch}
    ${annualNotice}
    ${noAnnualPlans}
    <div class="subscription-plan-grid">${cards}</div>
    <p class="public-plan-payment-note">O plano Free oferece 30 dias de teste. Para solicitar um plano pago, entre na sua conta; a ativação depende de confirmação administrativa.</p>
    ${subscriptionComparisonMarkup(plans)}
  </section>`;
}

function renderPublicPlanCatalog() {
  const root = document.querySelector("#publicPlanCatalog");
  if (!root || !publicPlanCatalogCache) return;
  root.innerHTML = publicPlanCatalogMarkup(publicPlanCatalogCache.plans, publicPlanBillingPeriod);
}

async function mountPublicPlanCatalog() {
  const root = document.querySelector("#publicPlanCatalog");
  if (!root || root.dataset.loading === "true") return;
  if (publicPlanCatalogCache) {
    renderPublicPlanCatalog();
    return;
  }
  root.dataset.loading = "true";
  root.innerHTML = '<div class="public-plan-loading" role="status">Carregando planos e funcionalidades…</div>';
  try {
    const response = await fetch("/api/public/subscriptions?catalog=public", { cache: "no-store", headers: { Accept: "application/json" } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.error || "Não foi possível carregar os planos.");
    publicPlanCatalogCache = { plans: Array.isArray(result.plans) ? result.plans : [] };
    renderPublicPlanCatalog();
  } catch (error) {
    root.innerHTML = `<div class="public-plan-error" role="alert">${esc(error.message)}<button type="button" class="btn secondary" data-public-plan-retry>↻ Tentar novamente</button></div>`;
  } finally {
    root.dataset.loading = "false";
  }
}

document.addEventListener("click", (event) => {
  const period = event.target?.closest?.("[data-public-plan-period]");
  if (period) {
    publicPlanBillingPeriod = period.dataset.publicPlanPeriod === "annual" ? "annual" : "monthly";
    renderPublicPlanCatalog();
    return;
  }
  if (event.target?.closest?.("[data-public-plan-retry]")) {
    publicPlanCatalogCache = null;
    void mountPublicPlanCatalog();
    return;
  }
  const cta = event.target?.closest?.("[data-public-plan-cta]");
  if (cta && typeof showAuthScreen === "function") {
    showAuthScreen(cta.dataset.publicPlanCta === "register" ? "register" : "login");
    document.querySelector(".auth-login")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
