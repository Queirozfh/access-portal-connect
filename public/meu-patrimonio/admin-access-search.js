// Administrative account filters live outside app.js so this domain can evolve independently.
window.adminUsersPage = Number(window.adminUsersPage) || 1;
window.adminAccessFilters = window.adminAccessFilters || {};
let adminAccessSearchTimer = null;
let adminAccessLoadBase = loadAccesses;

function adminAccessSearchToolbar() {
  const filters = window.adminAccessFilters || {};
  return `<form id="adminAccessFilters" class="card admin-access-filters">
    <label class="field admin-access-search-field"><span>Buscar em todas as contas</span><input name="search" type="search" maxlength="120" value="${esc(filters.search || "")}" placeholder="Nome ou e-mail"></label>
    <label class="field"><span>Nível</span><select name="level"><option value="">Todos</option>${[1, 2, 3, 4, 5].map(level => `<option value="${level}" ${String(filters.level || "") === String(level) ? "selected" : ""}>Nível ${level}</option>`).join("")}</select></label>
    <label class="field"><span>Situação</span><select name="status"><option value="">Todas</option><option value="active" ${filters.status === "active" ? "selected" : ""}>Acesso ativo</option><option value="trial" ${filters.status === "trial" ? "selected" : ""}>Teste / sem plano</option><option value="expired" ${filters.status === "expired" ? "selected" : ""}>Expirado</option><option value="suspended" ${filters.status === "suspended" ? "selected" : ""}>Suspenso</option><option value="no_subscription" ${filters.status === "no_subscription" ? "selected" : ""}>Sem assinatura</option></select></label>
    <label class="field"><span>Plano</span><select name="plan"><option value="">Todos os planos</option>${(window.adminPlanOptions || []).map(plan => `<option value="${esc(plan.id)}" ${filters.plan === plan.id ? "selected" : ""}>${esc(plan.name)} · Nível ${plan.access_level}</option>`).join("")}</select></label>
    <label class="field"><span>Vence a partir de</span><input name="expires_from" type="date" value="${esc(filters.expires_from || "")}"></label>
    <label class="field"><span>Vence até</span><input name="expires_to" type="date" value="${esc(filters.expires_to || "")}"></label>
    <label class="field"><span>Perfil</span><select name="profile"><option value="">PF e PJ</option><option value="PF" ${filters.profile === "PF" ? "selected" : ""}>PF</option><option value="PJ" ${filters.profile === "PJ" ? "selected" : ""}>Com dados PJ</option></select></label>
    <button class="btn primary" type="submit">Filtrar</button><button class="btn secondary" type="button" id="clearAdminAccessFilters">Limpar</button>
    <div class="admin-access-pagination"><span id="adminAccessResultCount" class="metric" aria-live="polite"></span><button class="mini-btn" type="button" data-admin-access-page="-1">← Anterior</button><span id="adminAccessPageLabel" class="metric"></span><button class="mini-btn" type="button" data-admin-access-page="1">Próxima →</button></div>
  </form>`;
}

const adminAccessAdminPageBase = adminPage;
adminPage = function () {
  return adminAccessAdminPageBase().replace('<div id="accessRows">', `${adminAccessSearchToolbar()}<div id="accessRows">`);
};

function syncAdminPlanOptions() {
  const select = document.querySelector('#adminAccessFilters [name="plan"]');
  if (!select) return;
  const selected = window.adminAccessFilters?.plan || select.value;
  select.innerHTML = `<option value="">Todos os planos</option>${(window.adminPlanOptions || []).map(plan => `<option value="${esc(plan.id)}">${esc(plan.name)} · Nível ${plan.access_level}</option>`).join("")}`;
  select.value = selected;
}

function refreshAdminAccessPagination() {
  if (page !== "admin") return;
  const label = document.querySelector("#adminAccessPageLabel");
  const count = document.querySelector("#adminAccessResultCount");
  const previous = document.querySelector('[data-admin-access-page="-1"]');
  const next = document.querySelector('[data-admin-access-page="1"]');
  const currentPage = Number(window.adminUsersPage) || 1;
  const total = window.adminUsersTotal;
  if (label) label.textContent = Number.isFinite(total) ? `Página ${currentPage} · ${total} conta(s)` : `Página ${currentPage}`;
  if (count) count.textContent = Number.isFinite(total) ? `${total} resultado(s)` : "Busca e filtros são aplicados no servidor.";
  if (previous) previous.disabled = currentPage <= 1;
  if (next) next.disabled = !window.adminUsersHasMore;
}

loadAccesses = async function () {
  window.adminUsersPage = Math.max(1, Number(window.adminUsersPage) || 1);
  await adminAccessLoadBase();
  syncAdminPlanOptions();
  refreshAdminAccessPagination();
};

function applyAdminAccessFilters(form) {
  const values = Object.fromEntries(new FormData(form).entries());
  window.adminAccessFilters = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value || "").trim()]));
  window.adminUsersPage = 1;
  loadAccesses();
}

document.addEventListener("submit", event => {
  if (event.target.id !== "adminAccessFilters") return;
  event.preventDefault();
  clearTimeout(adminAccessSearchTimer);
  applyAdminAccessFilters(event.target);
});
document.addEventListener("input", event => {
  if (event.target.form?.id !== "adminAccessFilters" || event.target.name !== "search") return;
  clearTimeout(adminAccessSearchTimer);
  adminAccessSearchTimer = setTimeout(() => applyAdminAccessFilters(event.target.form), 350);
});
document.addEventListener("change", event => {
  if (event.target.form?.id !== "adminAccessFilters" || event.target.name === "search") return;
  applyAdminAccessFilters(event.target.form);
});
document.addEventListener("click", event => {
  const clear = event.target.closest("#clearAdminAccessFilters");
  if (clear) {
    window.adminAccessFilters = {};
    window.adminUsersPage = 1;
    const form = document.querySelector("#adminAccessFilters");
    if (form) form.reset();
    loadAccesses();
    return;
  }
  const button = event.target.closest("[data-admin-access-page]");
  if (!button) return;
  const nextPage = (Number(window.adminUsersPage) || 1) + Number(button.dataset.adminAccessPage);
  if (nextPage < 1 || (Number(button.dataset.adminAccessPage) > 0 && !window.adminUsersHasMore)) return;
  window.adminUsersPage = nextPage;
  loadAccesses();
  document.querySelector("#accessRows")?.scrollIntoView({ behavior: "smooth", block: "start" });
});

const adminAccessSearchStyles = `
.admin-access-filters{display:grid;grid-template-columns:minmax(180px,2fr) repeat(6,minmax(105px,1fr)) auto auto;align-items:end;gap:9px;margin:12px 0;padding:12px}
.admin-access-filters .field{min-width:0;margin:0}.admin-access-filters .field>span{font-size:10px}.admin-access-filters input,.admin-access-filters select{min-width:0;width:100%;height:38px;padding:7px 9px;font-size:11px}
.admin-access-pagination{grid-column:1/-1;display:flex;align-items:center;justify-content:flex-end;gap:9px;min-height:30px}.admin-access-pagination #adminAccessResultCount{margin-right:auto}
@media(max-width:900px){.admin-access-filters{grid-template-columns:repeat(3,minmax(0,1fr))}.admin-access-search-field{grid-column:span 2}}
@media(max-width:600px){.admin-access-filters{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;padding:10px}.admin-access-search-field{grid-column:1/-1}.admin-access-pagination{flex-wrap:wrap;justify-content:center}.admin-access-pagination #adminAccessResultCount{flex-basis:100%;text-align:center}}
`;
document.head.insertAdjacentHTML("beforeend", `<style id="admin-access-search-styles">${adminAccessSearchStyles}</style>`);
