/* Cloud adaptation: authenticated state only; never adopts another browser's records. */
const CLOUD = "https://c--445ea0b9-2520-4ebf-8832-751b19b49956-prod.lovable.cloud",
  PUBLIC_KEY = "sb_publishable_7t6ExUJhxBEHMvQ3NaX6ug_2F3PUtSc",
  OWNER_ID = "ad46a5e7-af23-4cff-b190-ea6b6140013d";
let cloudSession = null,
  originalState = null,
  accountRow = "",
  accessBusy = false,
  activeFinanceProfile = "PF",
  financeProfileStates = {},
  activeBusinessWorkspaceId = null;
let pendingSyncBusy = false;
let stateUpdatedAt = null;
let stateConflict = false;
let financialSyncTimer = null;
let unsavedFormEdits = false;
let financialSyncBusy = false;
const LOGIN_LIMIT_KEY = "cdm-login-limit-v1";
function safeHiddenMonths(values) {
  return [...new Set((Array.isArray(values) ? values : []).filter((value) => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)))];
}
function passwordMeetsPolicy(value) {
  return value.length >= 8 && value.length <= 72 && /\p{L}/u.test(value) && /\p{N}/u.test(value);
}
function emptyState(name = "Eu") {
  return {
    items: [],
    assets: [],
    bills: [],
    cardInvoicePayments: [],
    reimbursements: [],
    people: [name],
    peopleInBill: [name],
    categories: ["Alimentação", "Mercado", "Assinaturas", "Saúde", "Lazer", "Transporte", "Casa", "Outros"],
    settings: { ownerName: name, usd: 0, theme: "dark", yellowAlert: 70, redAlert: 90, hiddenMonths: [] },
  };
}
function load() {
  return emptyState(authUser?.name || "Eu");
}
async function refreshCloudSession(legacyRefreshToken){let response=await fetch("/api/public/session",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(legacyRefreshToken?{refresh_token:legacyRefreshToken}:{})}),data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||"Sua sessão expirou.");cloudSession={at:data.access_token,exp:Date.now()+(data.expires_in-60)*1000};return cloudSession}
async function cloudToken(){if(!cloudSession)throw Error("Entre novamente.");if(Date.now()>cloudSession.exp)await refreshCloudSession();return cloudSession.at}
async function cloudLogin(body){let response=await fetch("/api/public/register",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"login",email:body.email,password:body.password})}),data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error_code==="user_banned"?"suspenso":data.error||data.msg||"E-mail ou senha incorretos.");let session=data.session;cloudSession={at:session.access_token,exp:Date.now()+(session.expires_in-60)*1000};localStorage.removeItem("cdm-sessao")}
async function cloudFetch(path, options = {}) {
  let headers = { ...options.headers, apikey: PUBLIC_KEY, Authorization: "Bearer " + (await cloudToken()) };
  return fetch(CLOUD + path, { ...options, headers });
}
function convertState(source) {
  if (Array.isArray(source.items) && Array.isArray(source.assets))
    return {
      ...emptyState(source.settings?.ownerName || source.titular || "Eu"),
      ...source,
      settings: { ...emptyState().settings, ...source.settings, hiddenMonths: safeHiddenMonths(source.settings?.hiddenMonths) },
    };
  let result = emptyState(source.titular || "Eu");
  result.legacyOriginal = source;
  result.people = [
    ...new Set(
      [source.titular, ...(source.people || []).map((p) => (typeof p === "string" ? p : p.name))].filter(Boolean),
    ),
  ];
  result.peopleInBill = [source.titular, ...(source.people || []).filter((p) => p.inBill).map((p) => p.name)].filter(
    Boolean,
  );
  result.categories = source.cats || result.categories;
  result.settings = {
    ...result.settings,
    ownerName: source.titular || "Eu",
    usd: source.fx?.rate || 0,
    usdDate: source.fx?.date,
    hiddenMonths: safeHiddenMonths(source.hidden),
    yellowAlert: (source.yellow || 0.7) * 100,
    redAlert: (source.red || 0.9) * 100,
  };
  for (let [list, kind] of [
    [source.incomes || [], "income"],
    [source.purchases || [], "expense"],
  ])
    for (let entry of list) {
      let recurring = entry.n == null,
        n = recurring ? 1 : entry.n;
      for (let i = 0; i < n; i++) {
        let month = monthsFrom(entry.start || source.start || isoMonth(new Date()), i + 1)[i];
        result.items.push({
          id: String(entry.id) + "-" + i,
          sourceId: String(entry.id),
          kind,
          name: entry.desc,
          amount: Number(entry.valor) || 0,
          month,
          due: month,
          person: entry.who || source.titular,
          category: entry.cat || "Outros",
          installments: recurring ? 0 : n,
          part: i + 1,
          recurring,
          paid: 0,
          notes: entry.obs || "",
          order: entry.ord ?? result.items.length,
          endMonth: entry.end,
        });
      }
    }
  result.bills = (source.bills || []).map((b) => ({ ...b, name: b.desc, amount: b.valor }));
  result.reimbursements = (source.received || []).map((r) => ({
    ...r,
    person: r.who,
    amount: r.valor,
    unallocated: r.valor,
  }));
  result.assets = (source.assets || []).map((a) => ({
    ...a,
    bank: a.bank || a.name,
    month: a.month || source.start,
    delta: a.currency === "USD" ? a.balance * (source.fx?.rate || 0) : a.balance,
    originalAmount: a.balance,
    usdRate: a.currency === "USD" ? source.fx?.rate : null,
  }));
  return result;
}
function financeProfileMapKey() {
  return "cdm-finance-profiles-" + authUser.id + (activeBusinessWorkspaceId ? "-workspace-" + activeBusinessWorkspaceId : "");
}
function financeProfileKey(profile = activeFinanceProfile) {
  return "meu-patrimonio-" + authUser.id + (activeBusinessWorkspaceId ? "-workspace-" + activeBusinessWorkspaceId : "") + "-" + profile;
}
function stateScopeHeaders(workspaceId = activeBusinessWorkspaceId) {
  return workspaceId ? { "X-Business-Workspace-Id": workspaceId } : {};
}
function serializeState() {
  financeProfileStates[activeFinanceProfile] = db;
  if (activeBusinessWorkspaceId) return { v: originalState?.v, financeProfiles: { PJ: db }, patrimonioApp: db };
  return {
    ...(originalState || {}),
    financeProfiles: { ...financeProfileStates },
    patrimonioApp: financeProfileStates.PF || db,
  };
}
async function readCloudState() {
  accountRow = activeBusinessWorkspaceId ? "business-" + activeBusinessWorkspaceId + "-" + authUser.id : authUser.id === OWNER_ID ? "main" : authUser.id;
  let response = await fetch("/api/public/financial-state", { headers: { Authorization: "Bearer " + (await cloudToken()), ...stateScopeHeaders() } });
  if (!response.ok) throw Error("Não foi possível carregar os dados online.");
  let result = await response.json();
  let source = result.state || {};
  stateUpdatedAt = result.updated_at || null;
  stateConflict = false;
  authUser.readOnly = Boolean(authUser.readOnly || authUser.expired || result.read_only);
  if (authUser.readOnly) authUser.expired = true;
  originalState = source;
  activeFinanceProfile = activeBusinessWorkspaceId ? "PJ" : localStorage.getItem("cdm-active-finance-profile-" + authUser.id) === "PJ" ? "PJ" : "PF";
  KEY = financeProfileKey();
  const queueKey = "cdm-pending-state-" + accountRow;
  const queued = localStorage.getItem(queueKey);
  // Keep queued edits untouched while access is read-only. The server copy remains
  // authoritative until access is restored or the user downloads an export.
  if (queued && !authUser.readOnly) {
    try {
      let pending = JSON.parse(queued),
        cached =
          localStorage.getItem(KEY) ||
          (activeFinanceProfile === "PF" ? localStorage.getItem("meu-patrimonio-" + authUser.id) : null);
      if (pending.id === accountRow && cached && !pending.json) {
        let local = JSON.parse(cached);
        if (source.financeProfiles) source.financeProfiles[activeFinanceProfile] = local;
        else source = { ...source, patrimonioApp: local };
      }
      if (pending.json) source = JSON.parse(pending.json);
    } catch {}
  }
  financeProfileStates = activeBusinessWorkspaceId
    ? { PJ: source.financeProfiles?.PJ || source.patrimonioApp || source }
    : source.financeProfiles && typeof source.financeProfiles === "object"
      ? { ...source.financeProfiles }
      : { PF: source.patrimonioApp || source };
  if (!activeBusinessWorkspaceId && !financeProfileStates.PF) financeProfileStates.PF = emptyState(authUser.name);
  if (!financeProfileStates.PJ) financeProfileStates.PJ = emptyState(authUser.name);
  originalState = source;
  db = convertState(financeProfileStates[activeFinanceProfile]);
  db.settings.ownerName = db.settings.ownerName || authUser.name;
  financeProfileStates[activeFinanceProfile] = db;
  localStorage.setItem(financeProfileMapKey(), JSON.stringify(financeProfileStates));
  localStorage.setItem(KEY, JSON.stringify(db));
  backendSyncEnabled = true;
  document.querySelector("#saveStatus").textContent = authUser.readOnly
    ? queued ? "Somente consulta · alteração local preservada" : "Somente consulta"
    : queued ? "Alterações pendentes de sincronização" : "Salvo online";
  if (queued && !authUser.readOnly) flushPendingState();
}
function flushPendingState() {
  if (authUser?.readOnly) {
    const status = document.querySelector("#saveStatus");
    if (status) status.textContent = "Somente consulta · alterações locais preservadas";
    return backendWrites;
  }
  if (stateConflict || pendingSyncBusy || !navigator.onLine || !backendSyncEnabled || !authUser) return backendWrites;
  pendingSyncBusy = true;
  backendWrites = backendWrites
    .catch(() => {})
    .then(async () => {
      const queueKey = "cdm-pending-state-" + accountRow;
      while (navigator.onLine) {
        let queued = localStorage.getItem(queueKey);
        if (!queued) break;
        let marker = JSON.parse(queued),
          body = JSON.stringify({
            json: marker.json || JSON.stringify(serializeState()),
            expected_updated_at: marker.expected_updated_at ?? stateUpdatedAt,
          }),
          response = await fetch("/api/public/financial-state", {
            method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await cloudToken()), ...stateScopeHeaders(marker.workspace_id || null) },
            body,
          });
        if (response.status === 409) {
          stateConflict = true;
          const conflict = await response.json().catch(() => ({}));
          showSyncConflict(conflict.error || "Há uma alteração simultânea que precisa ser conferida.");
          break;
        }
        if (response.status === 403) {
          const denied = await response.json().catch(() => ({}));
          if (denied.read_only) {
            authUser.readOnly = true;
            authUser.expired = true;
            if (typeof applyFeatureAccess === "function") applyFeatureAccess();
            document.querySelector("#saveStatus").textContent = "Somente consulta · alterações locais preservadas";
            break;
          }
          throw Error(denied.error || "Acesso negado para sincronizar as alterações.");
        }
        if (!response.ok) throw Error("Não foi possível sincronizar as alterações pendentes.");
        const saved = await response.json();
        stateUpdatedAt = saved.updated_at || stateUpdatedAt;
        const sameQueue = localStorage.getItem(queueKey) === queued;
        if (sameQueue) {
          localStorage.removeItem(queueKey);
          if (typeof dashboardSyncComplete === "function") dashboardSyncComplete();
        }
        // Keep a newer local queue on its original base version. Rebasing its
        // full JSON onto the new timestamp would make remote-only fields look
        // like local deletions on its next save.
        if (saved.merged && sameQueue && !hasActiveFinancialEdit()) {
          await readCloudState();
          render();
          const status = document.querySelector("#saveStatus");
          if (status) status.textContent = "Alterações combinadas e sincronizadas";
        }
      }
      if (stateConflict) return;
      document.querySelector("#saveStatus").textContent = authUser?.readOnly
        ? "Somente consulta · alterações locais preservadas"
        : navigator.onLine ? "Salvo online" : "Offline · alterações em fila";
    })
    .catch(() => {
      const status = document.querySelector("#saveStatus");
      if (!stateConflict && status) status.textContent = navigator.onLine ? "Erro ao salvar · alterações preservadas" : "Offline · alterações em fila";
    })
    .finally(() => {
      pendingSyncBusy = false;
    });
  return backendWrites;
}
function save() {
  queueFinancialState({ normalizeOrder: true });
}
function queueFinancialState({ normalizeOrder }) {
  if (authUser?.readOnly) {
    const status = document.querySelector("#saveStatus");
    if (status) status.textContent = "Somente consulta";
    toast("Seu período de acesso terminou. Consulte os planos para voltar a editar.");
    return;
  }
  if (!backendSyncEnabled || !authUser) {
    toast("Conecte-se para salvar.");
    return;
  }
  if (normalizeOrder && typeof normalizeItemOrder === "function") normalizeItemOrder();
  unsavedFormEdits = false;
  financeProfileStates[activeFinanceProfile] = db;
  let row = accountRow,
    queueKey = "cdm-pending-state-" + row,
    payload = serializeState(),
    updatedAt = new Date().toISOString();
  localStorage.setItem(KEY, JSON.stringify(db));
  localStorage.setItem(financeProfileMapKey(), JSON.stringify(financeProfileStates));
  localStorage.setItem(queueKey, JSON.stringify({ id: row, workspace_id: activeBusinessWorkspaceId, updated_at: updatedAt, expected_updated_at: stateUpdatedAt, json: JSON.stringify(payload) }));
  if (stateConflict) {
    showSyncConflict();
    return;
  }
  document.querySelector("#saveStatus").textContent = navigator.onLine ? "Salvando…" : "Offline · alterações em fila";
  if (navigator.onLine) flushPendingState();
}
function showSyncConflict(details = "Suas alterações foram preservadas neste aparelho.") {
  const status = document.querySelector("#saveStatus");
  if (!status) return;
  status.innerHTML = `${esc(details)} <button type="button" class="mini-btn" id="export-local-state">Baixar cópia local</button> <button type="button" class="mini-btn" id="discard-local-state">Descartar cópia e recarregar</button>`;
  status.setAttribute("role", "alert");
  status.querySelector("#export-local-state")?.addEventListener("click", () => {
    const queued = localStorage.getItem("cdm-pending-state-" + accountRow);
    if (!queued) return;
    const marker = JSON.parse(queued);
    const localState = marker.json ? JSON.parse(marker.json) : serializeState();
    const blob = new Blob([JSON.stringify(localState, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `meu-patrimonio-conflito-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  });
  status.querySelector("#discard-local-state")?.addEventListener("click", () => {
    if (!confirm("Descartar a cópia local preservada e recarregar a versão salva online?")) return;
    localStorage.removeItem("cdm-pending-state-" + accountRow);
    stateConflict = false;
    location.reload();
  });
}
async function switchFinanceProfile(profile) {
  if (!["PF", "PJ"].includes(profile) || profile === activeFinanceProfile) return;
  if (!authUser) return;
  save();
  financeProfileStates[activeFinanceProfile] = db;
  localStorage.setItem(financeProfileMapKey(), JSON.stringify(financeProfileStates));
  activeFinanceProfile = profile;
  localStorage.setItem("cdm-active-finance-profile-" + authUser.id, profile);
  KEY = financeProfileKey();
  db = convertState(financeProfileStates[profile] || emptyState(authUser.name));
  db.settings.ownerName = db.settings.ownerName || authUser.name;
  financeProfileStates[profile] = db;
  localStorage.setItem(KEY, JSON.stringify(db));
  applyTheme();
  render();
  toast(profile === "PJ" ? "Ambiente da empresa" : "Ambiente pessoal");
}
async function syncBackend() {
  await readCloudState();
  render();
}
function hasActiveFinancialEdit() {
  const active = document.activeElement;
  return Boolean(
    unsavedFormEdits ||
    document.querySelector("dialog[open]") ||
    active?.matches?.("input, textarea, select, [contenteditable='true']"),
  );
}
async function refreshFinancialStateFromOtherDevices() {
  if (!authUser || !backendSyncEnabled || !navigator.onLine || document.hidden || stateConflict || financialSyncBusy) return;
  financialSyncBusy = true;
  try {
    const response = await fetch("/api/public/financial-state?metadata=1", {
      headers: { Authorization: "Bearer " + (await cloudToken()), ...stateScopeHeaders() },
      cache: "no-store",
    });
    if (!response.ok) return;
    const { updated_at: remoteUpdatedAt } = await response.json();
    if (!remoteUpdatedAt || remoteUpdatedAt === stateUpdatedAt) return;
    const queueKey = "cdm-pending-state-" + accountRow;
    if (localStorage.getItem(queueKey)) return;
    if (hasActiveFinancialEdit()) {
      const status = document.querySelector("#saveStatus");
      if (status) status.textContent = "Há dados mais recentes em outro dispositivo · conclua sua edição para atualizar";
      return;
    }
    const previousUpdatedAt = stateUpdatedAt;
    await readCloudState();
    if (stateUpdatedAt !== previousUpdatedAt) {
      render();
      const status = document.querySelector("#saveStatus");
      if (status) status.textContent = "Dados sincronizados de outro dispositivo";
      toast("Atualização recebida de outro dispositivo.");
    }
  } catch {
    // A falha de uma checagem em segundo plano não interrompe o uso do aplicativo.
  } finally {
    financialSyncBusy = false;
  }
}
function trackFinancialFormEdit(event) {
  const target = event.target;
  if (!target?.closest?.("#content, #modal") || target.matches?.("[data-select-item], [data-select-all]")) return;
  const queueKey = "cdm-pending-state-" + accountRow;
  const queuedBefore = localStorage.getItem(queueKey);
  setTimeout(() => {
    if (localStorage.getItem(queueKey) !== queuedBefore) unsavedFormEdits = false;
    else unsavedFormEdits = true;
  }, 0);
}
document.addEventListener("input", trackFinancialFormEdit);
document.addEventListener("change", trackFinancialFormEdit);
document.addEventListener("submit", (event) => {
  if (event.target?.closest?.("#content, #modal")) unsavedFormEdits = false;
});
document.addEventListener("close", (event) => {
  if (event.target?.matches?.("dialog")) unsavedFormEdits = false;
}, true);
document.querySelector("#nav")?.addEventListener("click", (event) => {
  if (event.target.closest("[data-page]")) unsavedFormEdits = false;
});
async function verifyAccount() {
  let previous = authUser,
    response = await cloudFetch("/auth/v1/user"),
    user = await response.json();
  if (!response.ok) {
    if (user.error_code === "user_banned" || /banned/i.test(user.msg || "")) throw Error("suspenso");
    throw Error("Sua sessão expirou.");
  }
  let expiresAt = user.app_metadata?.expires_at;
  let roles = await cloudFetch("/rest/v1/rpc/has_role", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ _user_id: user.id, _role: "admin" }),
  });
  authUser = {
    id: user.id,
    email: user.email,
    name: user.user_metadata?.name || "Eu",
    role: roles.ok && (await roles.json()) === true ? "admin" : "access",
    expiresAt,
    expired: Boolean(expiresAt && new Date(expiresAt).getTime() <= Date.now()),
    readOnly: Boolean(expiresAt && new Date(expiresAt).getTime() <= Date.now()),
    accessLevel: previous?.accessLevel,
    features: previous?.features,
  };
  accountRow = user.id === OWNER_ID ? "main" : user.id;
  localStorage.setItem("cdm-user-cache", JSON.stringify(authUser));
}
function showAuthScreen(mode = "login", message = "") {
  lockApplication();
  let root = document.querySelector("#authScreen");
  document.querySelector("#content").innerHTML = "";
  if (mode === "suspended") {
    root.innerHTML =
      '<section class="auth-card auth-suspended"><h1>Acesso suspenso</h1><p>Regularize o pagamento e solicite ao administrador a renovação ou liberação do acesso. Seus dados continuam guardados.</p><button class="btn secondary" id="backToLogin">Voltar ao login</button></section>';
    root.querySelector("#backToLogin").onclick = () => {
      cloudSession = null;
      localStorage.removeItem("cdm-sessao");
      showAuthScreen();
    };
    return;
  }
  const registering = mode === "register";
  root.innerHTML = `<div class="auth-page-layout"><section class="auth-card auth-login"><img class="auth-logo" src="/icon-192.png" alt=""><div class="eyebrow">CONTROLE FINANCEIRO</div><h1>Meu Patrimônio</h1><p>${registering ? "Crie sua conta para começar a organizar suas finanças." : "Entre para acompanhar suas contas, faturas e patrimônio."}</p>${message ? `<div class="auth-error">${esc(message)}</div>` : ""}<form id="authForm"><div class="field"><label for="loginEmail">E-mail</label><input id="loginEmail" name="email" type="email" autocomplete="email" maxlength="255" required></div><div class="field"><label for="loginPassword">Senha</label><input id="loginPassword" name="password" type="password" autocomplete="${registering ? "new-password" : "current-password"}" minlength="${registering ? 8 : 1}" maxlength="72" required></div>${registering ? '<div class="field"><label for="confirmPassword">Confirmar senha</label><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="72" required></div>' : ""}<button class="btn primary">${registering ? "Criar conta" : "Entrar"}</button></form><button type="button" class="auth-switch" id="authModeToggle">${registering ? "Já tenho uma conta · Entrar" : "Criar minha conta"}</button></section><details class="public-plan-disclosure" id="publicPlanDisclosure"><summary><span><strong>Conheça os planos do Meu Patrimônio</strong><small>Compare recursos e valores sem entrar na conta</small></span></summary><div class="public-plan-content" id="publicPlanCatalog"><div class="public-plan-loading">Abra esta seção para carregar os planos.</div></div></details></div>`;
  const hubLink = document.createElement("a");
  hubLink.className = "hub-return-link";
  hubLink.href = "/";
  hubLink.textContent = "← Voltar ao Hub Centralizado";
  root.querySelector(".auth-login")?.append(hubLink);
  root.querySelector("#authModeToggle").onclick = () => showAuthScreen(registering ? "login" : "register");
  root.querySelector("#publicPlanDisclosure").addEventListener("toggle", (event) => {
    if (event.currentTarget.open && typeof mountPublicPlanCatalog === "function") void mountPublicPlanCatalog();
  });
  root.querySelector("#authForm").onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (registering) {
        if (values.password !== values.confirmPassword) throw Error("As senhas não conferem.");
        if (!passwordMeetsPolicy(String(values.password)))
          throw Error("A senha deve ter entre 8 e 72 caracteres, incluindo pelo menos uma letra e um número.");
        const response = await fetch("/api/public/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: values.email, password: values.password }),
          }),
          result = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(result.error || "Não foi possível criar a conta.");
        if (result.confirmationRequired) {
          showAuthScreen(
            "login",
            "Cadastro recebido. Confirme seu e-mail, se solicitado, e depois entre com sua conta.",
          );
          return;
        }
        const session = result.session;
        if (!session?.access_token)
          throw Error("Conta criada. Entre com seu e-mail e senha para continuar.");
        cloudSession = { at: session.access_token, exp: Date.now() + (session.expires_in - 60) * 1000 };
        localStorage.removeItem("cdm-sessao");
        await startAuthenticatedApp();
        return;
      }
      await cloudLogin({ email: values.email, password: values.password });
      await startAuthenticatedApp();
    } catch (error) {
      showAuthScreen(registering ? "register" : "login", error.message);
    }
  };
}
function startOfflineSession() {
  try {
    let cachedUser = JSON.parse(localStorage.getItem("cdm-user-cache") || "null");
    if (
      !cloudSession ||
      !cachedUser?.id ||
      (cachedUser.expiresAt && new Date(cachedUser.expiresAt).getTime() <= Date.now())
    )
      return false;
    authUser = cachedUser;
    accountRow = authUser.id === OWNER_ID ? "main" : authUser.id;
    activeFinanceProfile = localStorage.getItem("cdm-active-finance-profile-" + authUser.id) === "PJ" ? "PJ" : "PF";
    KEY = financeProfileKey();
    try {
      financeProfileStates = JSON.parse(localStorage.getItem(financeProfileMapKey()) || "{}");
    } catch {
      financeProfileStates = {};
    }
    let cached = localStorage.getItem(KEY);
    if (!cached && activeFinanceProfile === "PF") {
      cached = localStorage.getItem("meu-patrimonio-" + authUser.id);
      if (cached) localStorage.setItem(KEY, cached);
    }
    if (!cached && activeFinanceProfile === "PJ") {
      activeFinanceProfile = "PF";
      KEY = financeProfileKey();
      cached = localStorage.getItem(KEY);
    }
    if (!cached) return false;
    db = convertState(JSON.parse(cached));
    financeProfileStates[activeFinanceProfile] = db;
    originalState = null;
    backendSyncEnabled = true;
    monthInput.value = nextVisibleMonth(isoMonth(new Date()));
    document.body.classList.remove("auth-locked");
    document.querySelector("#authScreen").hidden = true;
    document.querySelector('[data-page="admin"]').style.display = authUser.role === "admin" ? "flex" : "none";
    document.querySelector("#logoutButton").textContent = ownerName().slice(0, 1).toUpperCase();
    applyTheme();
    render();
    document.querySelector("#saveStatus").textContent = "Offline · alterações serão sincronizadas";
    setupProfileMenu();
    return true;
  } catch {
    return false;
  }
}
async function initializeApplication() {
  lockApplication();
  let legacy = null;
  try {
    legacy = JSON.parse(localStorage.getItem("cdm-sessao") || "null");
    if (!legacy) {
      const key = Object.keys(localStorage).find((item) => /^sb-.*-auth-token$/.test(item));
      if (key) legacy = JSON.parse(localStorage.getItem(key) || "null");
    }
  } catch {}
  if (legacy?.at && legacy?.rt) legacy = { access_token: legacy.at, refresh_token: legacy.rt, expires_at: Math.floor(Number(legacy.exp) / 1000) };
  localStorage.removeItem("cdm-sessao");
  for (const key of Object.keys(localStorage)) if (/^sb-.*-auth-token$/.test(key)) localStorage.removeItem(key);
  try {
    if (legacy?.access_token && legacy?.refresh_token) {
      cloudSession = { at: legacy.access_token, exp: Date.now() + Math.max(0, (Number(legacy.expires_at) * 1000 || Date.now()) - Date.now() - 60000) };
      await refreshCloudSession(legacy.refresh_token);
    } else {
      cloudSession = null;
      await refreshCloudSession();
    }
    await startAuthenticatedApp();
  } catch (error) {
    if (legacy?.access_token && legacy?.expires_at * 1000 > Date.now()) {
      cloudSession = { at: legacy.access_token, exp: legacy.expires_at * 1000 - 60000 };
      if (startOfflineSession()) return;
    }
    cloudSession = null;
    if (error.message === "suspenso") await fetch("/api/public/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    showAuthScreen(error.message === "suspenso" ? "suspended" : "login", error.message);
  }
}
window.addEventListener("online", () => {
  if (authUser && backendSyncEnabled) {
    flushPendingState();
    refreshAccess();
    refreshFinancialStateFromOtherDevices();
  }
});
window.addEventListener("focus", refreshFinancialStateFromOtherDevices);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshFinancialStateFromOtherDevices();
});

function restoreBillingNavigation() {
  document.body.classList.remove("billing-only");
  document.querySelectorAll("#nav [data-page], .sidebar .side-label").forEach((item) => (item.hidden = false));
  for (const selector of ["#monthPicker", "#monthLockButton", "#privacyToggle", "#passwordButton", "#themeToggle"]) {
    const element = document.querySelector(selector);
    if (element) element.hidden = false;
  }
}
async function startAuthenticatedApp() {
  await verifyAccount();
  restoreBillingNavigation();
  await readCloudState();
  await loadFeatureAccess();
  monthInput.value = nextVisibleMonth(isoMonth(new Date()));
  document.body.classList.remove("auth-locked");
  document.querySelector("#authScreen").hidden = true;
  document.querySelector('[data-page="admin"]').style.display = authUser.role === "admin" ? "flex" : "none";
  document.querySelector("#logoutButton").textContent = ownerName().slice(0, 1).toUpperCase();
  applyTheme();
  render();
  await refreshAccess();
  clearInterval(authTimer);
  authTimer = setInterval(refreshAccess, 60000);
  clearInterval(financialSyncTimer);
  financialSyncTimer = setInterval(refreshFinancialStateFromOtherDevices, 15000);
  refreshFinancialStateFromOtherDevices();
  document.querySelector("#passwordButton").onclick = openChangePassword;
  document.querySelector("#themeToggle").onclick = toggleTheme;
  setupProfileMenu();
  window.doLogout = logoutPortalAccount;
}
async function logoutPortalAccount() {
  const menu = document.querySelector("#profileMenu");
  if (menu) menu.hidden = true;
  document.querySelector(".dash-config[open]")?.close();
  homeView.clear();
  await backendWrites;
  await fetch("/api/public/logout", { method: "POST", credentials: "same-origin", headers: { Authorization: "Bearer " + (cloudSession?.at || "") } }).catch(() => {});
  cloudSession = null;
  authUser = null;
  db = emptyState();
  originalState = null;
  localStorage.removeItem("cdm-sessao");
  localStorage.removeItem(KEY);
  for (let key of Object.keys(localStorage)) if (/^sb-.*-auth-token$/.test(key)) localStorage.removeItem(key);
  showAuthScreen();
}
function closeAccessNotifications(){const button=document.querySelector('#accessNotificationsButton'),panel=document.querySelector('#accessNotificationsPanel');if(!button||!panel)return;panel.hidden=true;button.setAttribute('aria-expanded','false')}
function setAccessNotificationError(){const wrap=document.querySelector('#accessNotifications'),button=document.querySelector('#accessNotificationsButton'),panel=document.querySelector('#accessNotificationsPanel');if(authUser?.role!=='admin'||!wrap||!button||!panel)return;wrap.hidden=false;panel.innerHTML='<h2>Acessos próximos do vencimento</h2><div class="access-notification-empty">Não foi possível carregar as notificações agora.</div><button type="button" class="access-notification-footer" data-open-admin-users>Gerenciar acessos</button>';panel.querySelector('[data-open-admin-users]').onclick=()=>{closeAccessNotifications();setPage('admin')};button.onclick=()=>{panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden))}}
function renderAccessNotifications(users, planRequests = [], indexIncidents = []) {
  const wrap = document.querySelector('#accessNotifications'), button = document.querySelector('#accessNotificationsButton'), panel = document.querySelector('#accessNotificationsPanel'), count = document.querySelector('#accessNotificationCount');
  if (!wrap || !button || !panel || !count) return;
  wrap.hidden = authUser?.role !== 'admin';
  if (wrap.hidden) return;
  const now = Date.now();
  const warnings = (users || []).filter(user => !user.admin && !user.suspended && user.expires_at && new Date(user.expires_at).getTime() > now && new Date(user.expires_at).getTime() - now <= 604800000).sort((a,b) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime());
  const requests = Array.isArray(planRequests) ? planRequests : [];
  const incidents = Array.isArray(indexIncidents) ? indexIncidents : [];
  const total = warnings.length + requests.length + incidents.length;
  count.hidden = total === 0;
  count.textContent = total > 99 ? '99+' : String(total);
  button.setAttribute('aria-label', total ? `Notificações administrativas (${total})` : 'Notificações administrativas sem pendências');
  const requestRows = requests.map(request => `<article class="access-notification-item plan-request-notification"><strong>${esc(request.name || request.email || 'Usuário')}</strong><span>${esc(request.planName)} · Nível ${Number(request.accessLevel) || 1} · ${esc(request.period)}</span><small>${esc(request.email)} · ${Number(request.durationDays) || 30} dias · ${money(Number(request.priceCents || 0) / 100)}${request.requestedAt ? ` · solicitado em ${esc(new Date(request.requestedAt).toLocaleString('pt-BR'))}` : ''}</small><button type="button" class="access-notification-dismiss" data-dismiss-plan-notification="${esc(request.notificationKey || '')}">Dispensar notificação</button></article>`).join('');
  const expiryRows = warnings.map(user => {
    const remaining = new Date(user.expires_at).getTime() - now, days = Math.floor(remaining / 86400000), hours = Math.floor((remaining % 86400000) / 3600000);
    const until = days > 0 ? `vence em ${days} dia(s) e ${hours} h` : remaining < 3600000 ? 'vence em menos de 1 hora' : `vence em ${hours} hora(s)`;
    return `<article class="access-notification-item"><strong>${esc(user.name || user.email || 'Usuário')}</strong><span>${esc(until)}</span><small>Data limite: ${esc(new Date(user.expires_at).toLocaleString('pt-BR'))}</small></article>`;
  }).join('');
  const indexWarnings = incidents.length ? `<section class="access-notification-group"><h3>Falhas em fontes oficiais (${incidents.length})</h3>
    <div class="access-notification-item"><span>${esc(incidents.map(index => index.label).join(', '))}</span>
    <a href="/calculadoras-juridicas/index.html#admin-integracoes">Ver integrações</a></div></section>` : '';
  panel.innerHTML = `<h2>Notificações administrativas</h2>${requests.length ? `<section class="access-notification-group"><h3>Solicitações de plano (${requests.length})</h3><div class="access-notification-list">${requestRows}</div></section>` : ''}${warnings.length ? `<section class="access-notification-group"><h3>Acessos próximos do vencimento (${warnings.length})</h3><div class="access-notification-list">${expiryRows}</div></section>` : ''}${indexWarnings}${total ? '' : '<div class="access-notification-empty">Nenhuma pendência administrativa.</div>'}<button type="button" class="access-notification-footer" data-open-admin-users>Gerenciar no Admin</button>`;
  panel.querySelector('[data-open-admin-users]').onclick = () => { closeAccessNotifications(); setPage('admin'); };
  button.onclick = () => { panel.hidden = !panel.hidden; button.setAttribute('aria-expanded', String(!panel.hidden)); };
}
document.addEventListener('click', async (event) => {
  const dismissButton = event.target instanceof Element ? event.target.closest('[data-dismiss-plan-notification]') : null;
  if (!dismissButton) return;
  const notificationKey = dismissButton.dataset.dismissPlanNotification || '';
  if (!notificationKey) return;
  dismissButton.disabled = true;
  try {
    await adminCall({ action: 'dismiss-plan-notification', notification_key: notificationKey });
    const result = await adminCall({ action: 'list' });
    renderAccessNotifications(result.users, result.planRequests, result.indexIncidents);
    toast('Notificação dispensada. O pedido continua disponível em Pagamentos e conciliação.');
  } catch (error) {
    toast(error.message || 'Não foi possível dispensar a notificação.');
    dismissButton.disabled = false;
  }
});
document.addEventListener('click',event=>{const wrap=document.querySelector('#accessNotifications');if(wrap&&!wrap.contains(event.target))closeAccessNotifications()});async function refreshAccess() {
  if (!authUser || accessBusy) return;
  accessBusy = true;
  try {
    await verifyAccount();
    await loadFeatureAccess();
    const target = document.querySelector("#accessNotice");
    if (authUser.role === "admin") {
      const result = await adminCall({ action: "list" });
      renderAccessNotifications(result.users, result.planRequests, result.indexIncidents);
      if (target) target.innerHTML = "";
    } else {
      const wrap = document.querySelector("#accessNotifications");
      if (wrap) wrap.hidden = true;
      const remaining = authUser.expiresAt ? Math.max(0, new Date(authUser.expiresAt).getTime() - Date.now()) : null;
      if (target && authUser.readOnly) {
        target.innerHTML = '<div class="access-read-only-alert"><div><strong>Período de acesso encerrado</strong><span>Seu acesso está somente para consulta. Você pode visualizar e exportar seus registros, mas não criar, editar, excluir ou registrar pagamentos.</span></div><button type="button" class="btn primary" data-open-subscription-plans>Ver planos</button></div>';
        target.querySelector("[data-open-subscription-plans]")?.addEventListener("click", () => setPage("plano"));
      } else if (target && remaining === null) {
        target.innerHTML = "Acesso liberado pelo administrador: sem prazo";
      } else if (target) {
        target.innerHTML = '<div class="access-warning">Tempo restante: ' + Math.ceil(remaining / 3600000) + ' hora(s) · até ' + esc(new Date(authUser.expiresAt).toLocaleString("pt-BR")) + (remaining <= 604800000 ? '<br>Regularize o pagamento antes do vencimento.' : '') + '</div>';
      }
    }
  } catch (error) {
    if (error.message === "suspenso") showAuthScreen("suspended", error.message);
    else if (error.message === "Sua sessão expirou.") showAuthScreen("login", error.message);
    else {
      const target = document.querySelector("#accessNotice");
      if (target) target.innerHTML = authUser?.role === "admin" ? "" : '<div class="access-warning">Não foi possível atualizar os avisos de acesso. Sua sessão continua ativa.</div>';
      if (authUser?.role === "admin") setAccessNotificationError();
      console.warn("Falha ao atualizar informações administrativas:", error);
    }
  } finally {
    accessBusy = false;
  }
}
  window.addEventListener("focus", () => refreshAccess());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshAccess();
});
async function adminCall(body) {
  let response = await fetch("/api/public/admin-users", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await cloudToken()) },
      body: JSON.stringify(body),
    }),
    result = await response.json();
  if (!response.ok) throw Error(result.error || "Acesso negado");
  return result;
}
async function accessRequest(url, method = "GET", body = {}) {
  if (method === "GET") {
    const params = new URL(url, window.location.origin).searchParams;
    let result = await adminCall({ action: "list", page: Number(params.get("page")) || 1, per_page: 50 });
    window.adminUsersHasMore = Boolean(result.pagination?.hasMore);
    return {
      accesses: result.users
        .filter((u) => !u.admin)
        .map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          createdAt: u.created_at,
          lastAccessAt: u.last_sign_in_at,
          accessLevel: u.access_level || 1,
          accessOrigin: u.access_origin || "origem não informada",
          planName: u.plan_name || "",
          subscriptionStatus: u.subscription_status || "",
          profileType: u.profile_type || "PF",
          nextExpiryAt: u.next_expiry_at || u.expires_at || null,
          recoveryId: u.recovery_id || null,
          recoveryExpiresAt: u.recovery_expires_at || null,
          legal_calculators_enabled: Boolean(u.legal_calculators_enabled),
          lastChangedAt: u.stats?.updated_at || u.created_at,
          monthCount: u.stats?.ativos || 0,
          totalCount: u.stats?.total || 0,
          // Prefer the normalized deadline so summaries and the term dialog agree.
          expiresAt: u.next_expiry_at || u.expires_at || null,
          suspended: u.suspended,
        })),
      pagination: result.pagination || { page: Number(params.get("page")) || 1, perPage: 50, hasMore: false },
    };
  }
  let match = url.match(/\/api\/accesses\/([^/]+)(?:\/(.*))?$/),
    id = match?.[1],
    action =
      method === "POST"
        ? "create"
        : method === "DELETE"
          ? "delete"
          : match?.[2] === "term"
            ? "expiry"
            : match?.[2] === "password"
              ? "password"
              : match?.[2] === "data"
                ? "wipe"
                : body.action === "name"
                  ? "rename"
                  : body.action === "resume"
                    ? "unsuspend"
                    : "suspend";
  return adminCall({
    ...body,
    id,
    action,
    amount: body.duration,
    unit: { none: "sem", hours: "horas", days: "dias", months: "meses", years: "anos" }[body.unit],
  });
}
function adminPage() {
  let html = sourceAdminPage()
    .replace(
      "Os dados de cada conta ficam em arquivos separados no backend local. Este servidor atende apenas neste computador; faça cópias de segurança periódicas.",
      "Os dados financeiros de cada perfil são salvos online e permanecem separados.",
    )
    .replace(
      '<button class="btn secondary" data-action="export-data">Baixar cópia JSON</button>',
      '<button class="btn secondary" data-action="export-data">Baixar cópia JSON</button> <button class="btn secondary" data-action="export-csv">Baixar CSV / Excel</button>',
    );
  const footer = html.lastIndexOf('<div class="notice">A autenticação usa sessão local');
  return footer >= 0 ? html.slice(0, footer) : html;
}
function openChangePassword() {
  showModal(
    "Alterar senha",
    `<div class="field"><label>Senha atual</label><input name="currentPassword" type="password" required autocomplete="current-password"></div><div class="field"><label>Nova senha</label><input name="newPassword" type="password" required minlength="8" autocomplete="new-password"></div><div class="field"><label>Confirme a nova senha</label><input name="confirmPassword" type="password" required autocomplete="new-password"></div>`,
    () => {
      let values = Object.fromEntries(new FormData(document.querySelector("#modalForm")));
      if (values.newPassword !== values.confirmPassword) {
        toast("As senhas não conferem");
        return false;
      }
      (async () => {
        try {
          await cloudLogin({ email: authUser.email, password: values.currentPassword });
          let response = await cloudFetch("/auth/v1/user", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: values.newPassword }),
          });
          if (!response.ok) throw Error("Senha recusada. Escolha uma senha forte e diferente da atual.");
          document.querySelector("#modal").close();
          toast("Senha alterada");
        } catch (error) {
          toast(error.message);
        }
      })();
      return false;
    },
  );
}
async function refreshUsdRate() {
  try {
    let response = await fetch("/api/public/dollar-rate", {
        headers: { Authorization: "Bearer " + (await cloudToken()) },
      }),
      quote = await response.json();
    if (!response.ok) throw Error(quote.error);
    db.settings.usd = quote.rate;
    db.settings.usdDate = quote.date;
    db.settings.usdSource = quote.source;
    save();
    render();
  } catch {
    toast("Cotação indisponível. A última referência foi mantida.");
  }
}
function monthStats(month) {
  let items = typeItems("expense", month),
    groups = {};
  for (let person of new Set([...db.people, ...items.map((x) => x.person || ownerName())]))
    groups[person] = { items: [], total: 0, received: 0, open: 0 };
  for (let item of items) {
    let group = groups[item.person || ownerName()];
    group.items.push(item);
    group.total += Number(item.amount) || 0;
    if (Array.isArray(item.reimbursements))
      group.received += item.reimbursements
        .filter((r) => (r.month || String(r.date || "").slice(0, 7)) === month)
        .reduce((s, r) => s + Number(r.amount || 0), 0);
    else if (!item.recurring) group.received += Number(item.reimbursed) || 0;
  }
  for (let r of db.reimbursements || [])
    if (r.month === month) {
      groups[r.person] ||= { items: [], total: 0, received: 0, open: 0 };
      groups[r.person].received += Number(r.unallocated ?? r.amount) || 0;
    }
  let open = 0,
    third = 0;
  for (let [person, g] of Object.entries(groups)) {
    g.open = Math.max(0, Math.round((g.total - g.received) * 100) / 100);
    if (person !== ownerName()) {
      open += g.open;
      third += g.total;
    }
  }
  let bills = db.bills.filter((b) => b.month === month),
    billTotal = bills.reduce((s, b) => s + Number(b.amount || 0), 0),
    embedded = items
      .filter((x) => x.person !== ownerName() && db.peopleInBill.includes(x.person))
      .reduce((s, x) => s + Number(x.amount || 0), 0);
  return {
    items,
    groups,
    open,
    third,
    bills,
    billTotal,
    physicalOwner: Math.max(
      0,
      bills.filter((b) => /f[ií]sico/i.test(b.name)).reduce((s, b) => s + Number(b.amount || 0), 0) - embedded,
    ),
  };
}
function sharedBillsPage() {
  let stats = monthStats(selected()),
    groups = Object.entries(stats.groups).filter(([person]) => person !== ownerName()),
    received = groups.reduce((sum, [, group]) => sum + group.received, 0),
    all = stats.items.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    paidBills = stats.bills.filter((b) => b.paid).reduce((sum, b) => sum + Number(b.amount || 0), 0);
  return `${welcome("Faturas e valores a receber", null, "")}<div class="grid stats">${statsCard("Compras do mês", money(all), "Itens e parcelas ativos", "▣")}${statsCard("Faturas pagas", money(paidBills), "Pagamentos confirmados", "✓", "positive")}${statsCard("Recebido de terceiros", money(received), "Reembolsos registrados", "↗", "positive")}${statsCard("Ainda a receber", money(stats.open), "Saldo em aberto por pessoa", "◷", "negative")}</div><section class="card"><div class="section-head"><div><h2>Consolidado por pessoa</h2><p>${monthLabel(selected())} · previsto, recebido e pendente</p></div><button class="btn secondary" data-action="print">Exportar PDF</button></div>${groups.length ? `<div class="table-wrap reimbursements-table"><table><thead><tr><th>Pessoa</th><th>Modelo de cobrança</th><th>Previsto</th><th>Recebido</th><th>Em aberto</th><th>Ações</th></tr></thead><tbody>${groups.map(([person, g]) => `<tr><td><strong>${esc(person)}</strong></td><td>${db.peopleInBill.includes(person) ? "Dentro da sua fatura" : "Paga por conta própria"}</td><td>${money(g.total)}</td><td>${money(g.received)}</td><td class="negative">${money(g.open)}</td><td><div class="row-actions reimbursement-actions">${g.open > 0 ? g.items.map((item) => `<button class="mini-btn" data-action="reimburse" data-id="${esc(item.id)}">Receber ${esc(item.name)}</button>`).join("") : ""}</div></td></tr>`).join("")}</tbody></table></div><div class="spacer"></div>${itemsTable(shareRows(selected()))}` : '<div class="empty">Nenhuma despesa atribuída a terceiros neste mês.</div>'}</section>`;
}

function openReimburse(id) {
  let item = db.items.find((x) => x.id === id);
  if (!item) return;
  let month = selected(),
    group = monthStats(month).groups[item.person];
  showModal(
    "Registrar recebimento",
    `<p>${esc(item.person)} · saldo do mês ${money(group.open)}</p><div class="field"><label>Valor recebido (R$)</label><input name="amount" required type="number" min="0.01" max="${group.open}" step="0.01"></div>`,
    () => {
      let amount = Number(new FormData(document.querySelector("#modalForm")).get("amount"));
      if (!Number.isFinite(amount) || amount <= 0 || amount > monthStats(month).groups[item.person].open) {
        toast("Valor acima do saldo do mês");
        return false;
      }
      db.reimbursements.push({ id: crypto.randomUUID(), person: item.person, month, amount, unallocated: amount });
      save();
      toast("Recebimento registrado");
    },
  );
}
function faturasPage() {
  let html = sourceFaturasPage();
  return html
    .replace("<h2>Faturas do sistema anterior</h2>", "<h2>Faturas</h2>")
    .replace(`<p>Registros importados de ${monthLabel(selected())}</p>`, `<p>${monthLabel(selected())}</p>`);
}

function openBill(id) {
  let bill = db.bills.find((b) => b.id === id);
  showModal(
    bill ? "Editar fatura" : "Adicionar fatura",
    `<div class="field"><label>Nome</label><input name="name" required value="${esc(bill?.name || "")}"></div><div class="field"><label>Valor (R$)</label><input name="amount" type="number" min="0" step="0.01" required value="${bill?.amount ?? ""}"></div><div class="field"><label>Mês</label><input name="month" type="month" required value="${bill?.month || selected()}"></div>`,
    () => {
      let fields = Object.fromEntries(new FormData(document.querySelector("#modalForm"))),
        value = {
          id: bill?.id || crypto.randomUUID(),
          name: fields.name,
          amount: Number(fields.amount),
          month: fields.month,
          paid: bill?.paid || false,
        };
      if (bill) Object.assign(bill, value);
      else db.bills.push(value);
      save();
    },
  );
}
function deleteBill(id) {
  if (confirm("Excluir esta fatura?")) {
    db.bills = db.bills.filter((b) => b.id !== id);
    save();
    render();
  }
}
function nextVisibleMonth(month) {
  let hidden = db.settings.hiddenMonths || [];
  for (let i = 0; i <= hidden.length; i++) {
    let candidate = monthsFrom(month, i + 1)[i];
    if (!hidden.includes(candidate)) return candidate;
  }
  return month;
}
function monthSettled(month) {
  let s = monthStats(month);
  return (
    s.bills.every((b) => b.paid) &&
    s.open <= 0.005 &&
    s.items
      .filter((x) => (x.person || ownerName()) === ownerName())
      .every((x) => s.bills.length || remaining(x, month) <= 0.005)
  );
}
function hideMonth() {
  let month = selected();
  if (!monthSettled(month)) {
    toast("Só é possível excluir um mês completamente quitado.");
    return;
  }
  openDeleteConfirm({
    title: "Excluir mês quitado?",
    description: monthLabel(month),
    name: month,
    meta: "Dados preservados",
    warning: "O mês poderá ser restaurado em Ajustes.",
    button: "Excluir mês",
    onConfirm: () => {
      if (!monthSettled(month)) {
        toast("Mês não quitado. Exclusão bloqueada.");
        return;
      }
      db.settings.hiddenMonths = [...new Set([...(db.settings.hiddenMonths || []), month])];
      monthInput.value = nextVisibleMonth(month);
      save();
      render();
    },
  });
}
function restoreMonth(month) {
  db.settings.hiddenMonths = (db.settings.hiddenMonths || []).filter((m) => m !== month);
  monthInput.value = month;
  save();
  render();
}
function movePerson(index, direction) {
  let other = index + direction;
  if (other < 0 || other >= db.people.length) return;
  [db.people[index], db.people[other]] = [db.people[other], db.people[index]];
  save();
  render();
}
function moveItem(id, direction) {
  let index = db.items.findIndex((x) => x.id === id),
    other = index + direction;
  if (index < 0 || other < 0 || other >= db.items.length) return;
  [db.items[index], db.items[other]] = [db.items[other], db.items[index]];
  save();
  render();
}
function settingsWithOwner() {
  if (authUser?.readOnly) return "";
  let html = sourceSettingsWithOwner();
  html = html.replace(/data-person-index="(\d+)"/g, (match, index) => match);
  for (let i = 0; i < db.people.length; i++)
    html = html.replace(
      `data-action="remove-person" data-index="${i}"`,
      `data-action="remove-person" data-index="${i}"`,
    );
  html += `<div class="spacer"></div><section class="card"><div class="section-head"><h2>Ordem das pessoas</h2></div>${db.people.map((p, i) => `<div class="settings-row"><span>${esc(p)}</span><div><button class="mini-btn" aria-label="Subir ${esc(p)}" data-action="move-person" data-index="${i}" data-id="-1">↑</button><button class="mini-btn" aria-label="Descer ${esc(p)}" data-action="move-person" data-index="${i}" data-id="1">↓</button></div></div>`).join("")}</section><div class="spacer"></div><section class="card"><h2>Meses</h2><button class="btn danger" data-action="month-hide">Excluir mês quitado</button>${safeHiddenMonths(db.settings.hiddenMonths).map((m) => `<div class="settings-row"><span>${esc(monthLabel(m))}</span><button class="btn secondary" data-action="month-restore" data-id="${esc(m)}">Restaurar</button></div>`).join("")}</section>`;
  return html;
}
function exportRows(state) {
  const rows = [["Seção", "Registro", "Campo", "Valor"]];
  Object.entries(state).forEach(([section, value]) => {
    if (Array.isArray(value))
      value.forEach((record, i) => {
        if (record && typeof record === "object")
          Object.entries(record).forEach(([key, v]) =>
            rows.push([section, i + 1, key, typeof v === "object" ? JSON.stringify(v) : v]),
          );
        else rows.push([section, i + 1, "valor", record]);
      });
    else if (value && typeof value === "object")
      Object.entries(value).forEach(([key, v]) =>
        rows.push([section, "", key, typeof v === "object" ? JSON.stringify(v) : v]),
      );
    else rows.push(["Perfil", "", section, value]);
  });
  return rows;
}
function csvCompleto(state = db) {
  const cell = (v) => {
    let text = String(v ?? "");
    if (/^[\s]*[=+@-]/.test(text) && typeof v !== "number") text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return (
    "\uFEFF" +
    exportRows(state)
      .map((row) => row.map(cell).join(";"))
      .join("\r\n")
  );
}
function downloadCsv() {
  let url = URL.createObjectURL(new Blob([csvCompleto()], { type: "text/csv;charset=utf-8" })),
    a = document.createElement("a");
  a.href = url;
  a.download = "meu-patrimonio-completo.csv";
  a.click();
  URL.revokeObjectURL(url);
}
function exportPage() {
  return `<div class="section-head"><h2>Exportação</h2></div><section class="card"><h2>Cópia completa do perfil</h2><button class="btn primary" data-action="export-data">⇩ Baixar JSON</button> <button class="btn secondary" data-action="export-csv">⇩ Baixar CSV / Excel</button><div class="field"><label>Restaurar backup JSON ou importar lançamentos CSV</label><input id="importFile" type="file" accept=".json,.csv"></div></section>`;
}
function resetData() {
  if (confirm("Apagar todos os dados financeiros deste perfil?")) {
    db = emptyState(ownerName());
    originalState = null;
    save();
    render();
  }
}
function importData(event) {
  let file = event.target.files?.[0];
  if (!file) return;
  file.text().then((text) => {
    try {
      if (file.name.endsWith(".csv")) {
        let count = importCsv(text);
        save();
        render();
        toast(count + " lançamento(s) importado(s)");
        return;
      }
      let data = JSON.parse(text);
      if (!Array.isArray(data.items) && !Array.isArray(data.purchases) && !data.patrimonioApp)
        throw Error("Backup incompatível");
      if (!confirm("Substituir os dados deste perfil pelo backup?")) return;
      db = convertState(data.patrimonioApp || data);
      originalState = Array.isArray(data.purchases) ? data : null;
      save();
      render();
      toast("Backup restaurado");
    } catch (error) {
      toast(error.message);
    }
  });
}
function setupProfileMenu() {
  let btn = document.querySelector("#logoutButton"),
    menu = document.querySelector("#profileMenu");
  if (!menu) {
    menu = document.createElement("div");
    menu.id = "profileMenu";
    menu.className = "profile-menu";
    menu.hidden = true;
    btn.parentNode.style.position = "relative";
    btn.after(menu);
  }
  btn.title = "Perfil";
  btn.setAttribute("aria-label", "Abrir menu do perfil");
  btn.setAttribute("aria-controls", "profileMenu");
  btn.setAttribute("aria-expanded", String(!menu.hidden));
  const closeProfile = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    if (!menu.hidden) return closeProfile();
    const entries = [
      ["plan", "Meu plano"],
      ...(document.querySelector("#businessWorkspacesNav")?.hidden === false ? [["business", "Empresas compartilhadas"]] : []),
      ["settings", "Ajustes"],
      ["tutorial", "Central de ajuda e tutorial"],
      ...(authUser?.role === "admin" ? [["admin", "Admin"]] : []),
      ["name", "Editar nome"],
      ["pass", "Alterar senha"],
      ["theme", document.body.dataset.theme === "dark" ? "Usar tema claro" : "Usar tema escuro"],
      ["hub", "Voltar ao Hub Centralizado"],
      ["out", "Sair"],
    ];
    menu.innerHTML = `<div class="profile-head"><strong>${esc(ownerName())}</strong><small>${esc(authUser?.email || "")}</small></div>` +
      entries.map(([key, label]) => `<button type="button" data-a="${key}" class="${key === "out" ? "out" : ""}">${financeIcon(key)}${label}</button>`).join("");
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    if (e.detail === 0) menu.querySelector("button").focus();
  };
  menu.onclick = async (e) => {
    let a = e.target.closest("button")?.dataset.a;
    if (!a) return;
    closeProfile();
    if (a === "plan") setPage("plano");
    if (a === "business") setPage("empresas");
    if (a === "settings") setPage("ajustes");
    if (a === "tutorial") setPage("tutorial");
    if (a === "admin") setPage("admin");
    if (a === "name") openEditName();
    if (a === "pass") openChangePassword();
    if (a === "theme") toggleTheme();
    if (a === "hub") {
      await backendWrites.catch(() => {});
      window.location.assign("/");
    }
    if (a === "out") window.doLogout();
  };
  if (!window._pmDoc) {
    window._pmDoc = 1;
    document.addEventListener("click", (e) => {
      if (!menu.contains(e.target)) closeProfile();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !menu.hidden) {
        closeProfile();
        btn.focus();
      }
    });
  }
}
function openEditName() {
  showModal(
    "Editar nome",
    `<div class="field"><label>Nome do perfil</label><input name="ownerName" required maxlength="60" value="${esc(ownerName())}"></div>`,
    () => {
      let n = String(new FormData(document.querySelector("#modalForm")).get("ownerName") || "").trim();
      if (!n) return false;
      db.settings.ownerName = n;
      save();
      document.querySelector("#logoutButton").textContent = n.slice(0, 1).toUpperCase();
      toast("Nome atualizado");
    },
  );
}

function billingMonth(date = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit" }).format(
    date,
  );
}
function resetItemPayment(item, month) {
  for (const invoicePayment of db.cardInvoicePayments || []) {
    if (!item.recurring || invoicePayment.month === month) {
      invoicePayment.allocations = (invoicePayment.allocations || []).filter(
        (allocation) => String(allocation.itemId) !== String(item.id),
      );
    }
  }
  if (item.recurring) {
    item.payments = (item.payments || []).filter((p) => (p.month || String(p.date || "").slice(0, 7)) !== month);
    item.paid = 0;
  } else {
    item.payments = [];
    item.paid = 0;
  }
}
function cardCommitment(items, cardId, month) {
  return (
    Math.round(
      items
        .filter((x) => x.kind === "expense" && x.cardId === cardId && !x.recurring && (x.due || x.month) >= month)
        .reduce((sum, x) => sum + Math.max(0, Number(x.amount || 0) - Number(x.paid || 0)), 0) * 100,
    ) / 100
  );
}
function collectionMessage(person, month, group, pix) {
  return (
    `Olá, ${person}! Segue o resumo de ${month}:\n` +
    group.items
      .map(
        (x) =>
          `• ${x.name}${x.installments > 1 ? " (parcela " + x.part + "/" + x.installments + ")" : ""}: ${money(x.amount)}`,
      )
      .join("\n") +
    `\nTotal do mês: ${money(group.total)}\nJá recebido: ${money(group.received)}\nAinda a receber: ${money(group.open)}\nPix: ${pix}\nObrigado!`
  );
}
function normalizeWhatsAppPhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("0055")) digits = digits.slice(2);
  if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
  return /^55[1-9]\d[2-9]\d{7,8}$/.test(digits) ? digits : "";
}
function formatWhatsAppPhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("0055")) digits = digits.slice(2);
  if (digits.startsWith("55") && digits.length > 11) digits = digits.slice(2);
  digits = digits.slice(0, 11);
  if (digits.length <= 2) return digits ? "(" + digits : "";
  let local = digits.slice(2),
    prefix = local.length > 8 ? 5 : 4;
  return (
    "(" + digits.slice(0, 2) + ") " + local.slice(0, prefix) + (local.length > prefix ? "-" + local.slice(prefix) : "")
  );
}
function whatsAppContactLink(phone) {
  let number = normalizeWhatsAppPhone(phone);
  return number ? `https://api.whatsapp.com/send/?phone=${number}&text&type=phone_number&app_absent=0` : "";
}
function openWhatsAppChat(phone, message) {
  let url = whatsAppContactLink(phone);
  if (!url) return false;
  showModal(
    "Compartilhar pelo WhatsApp",
    `<p>Copie a mensagem se quiser usá-la. O botão abaixo abre somente a conversa de ${esc(formatWhatsAppPhone(phone))}, sem preencher nem enviar texto.</p><div class="field"><label>Mensagem para copiar</label><textarea id="whatsAppMessage" rows="8" readonly>${esc(message)}</textarea></div><div class="person-ledger-actions"><button type="button" class="btn secondary" id="copyWhatsAppMessage">Copiar mensagem</button><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Abrir conversa sem mensagem ↗</a><button type="button" class="btn secondary" id="copyWhatsAppLink">Copiar link</button></div>`,
    () => {},
  );
  document.querySelector("#copyWhatsAppMessage").onclick = async () => {
    let field = document.querySelector("#whatsAppMessage");
    try {
      await navigator.clipboard.writeText(message);
    } catch {
      field.focus();
      field.select();
      document.execCommand("copy");
    }
    toast("Mensagem copiada");
  };
  document.querySelector("#copyWhatsAppLink").onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Link do WhatsApp copiado");
    } catch {
      window.prompt("Copie o link do WhatsApp:", url);
    }
  };
  return true;
}
function personPhoneField(person, index) {
  return `<label class="person-phone"><span>WhatsApp</span><input type="tel" inputmode="tel" autocomplete="tel-national" aria-label="WhatsApp de ${esc(person)}" data-person-phone="${index}" value="${esc(formatWhatsAppPhone(db.settings.peoplePhones?.[person] || ""))}" placeholder="(85) 99999-9999" maxlength="20"></label>`;
}
function collectionPage() {
  let groups = Object.entries(monthStats(selected()).groups).filter(
    ([person, g]) => person !== ownerName() && g.items.length,
  );
  return `<div class="spacer"></div><section><div class="section-head"><div><h2>Cobrança por pessoa</h2><p>${monthLabel(selected())}</p></div><button class="btn secondary" data-action="pix-settings">⚙ Chave Pix</button></div><div class="grid collection-person-grid">${groups.map(([person, g]) => `<article class="card"><div class="section-head"><h3>${esc(person)}</h3><button class="btn secondary" data-action="whatsapp" data-id="${esc(person)}" ${g.open <= 0 ? "disabled" : ""}>↗ WhatsApp</button></div>${g.items.map((x) => `<div class="settings-row"><span>${esc(x.name)}</span><strong>${money(x.amount)}</strong></div>`).join("")}<p>Total: ${money(g.total)} · Recebido: ${money(g.received)}</p><strong>A receber: ${money(g.open)}</strong></article>`).join("") || '<div class="empty">Sem despesas de terceiros neste mês.</div>'}</div></section>`;
}
function openPixSettings() {
  showModal(
    "Chave Pix para cobranças",
    `<div class="field"><label for="pixKey">Chave Pix ou código Copia e Cola</label><textarea id="pixKey" name="pix" required maxlength="2000">${esc(db.settings.pix || "")}</textarea></div>`,
    () => {
      db.settings.pix = String(new FormData(document.querySelector("#modalForm")).get("pix") || "").trim();
      save();
      toast("Pix salvo");
    },
  );
}
function chargeWhatsApp(person) {
  let group = monthStats(selected()).groups[person],
    pix = db.settings.pix;
  if (!pix) {
    toast("Cadastre sua chave Pix antes de cobrar.");
    openPixSettings();
    return;
  }
  if (!group || group.open <= 0) return;
  let message = collectionMessage(person, monthLabel(selected()), group, pix);
  if (!openWhatsAppChat(db.settings.peoplePhones?.[person], message)) {
    toast("Cadastre o WhatsApp de " + person + " em Ajustes → Pessoas.");
    setPage("ajustes");
    let index = db.people.indexOf(person);
    document.querySelector(`[data-person-phone="${index}"]`)?.focus();
  }
}
function cardSelect(item) {
  let cards = db.cards || [];
  return `<div class="field"><label>Cartão</label><select name="cardId"><option value="">Sem cartão / não vinculado</option>${cards.map((card) => `<option value="${esc(card.id)}" ${item?.cardId === card.id ? "selected" : ""}>${esc(card.name)}</option>`).join("")}</select></div>`;
}
function cardsPage() {
  let cards = db.cards || [],
    limit = cards.reduce((sum, card) => sum + Number(card.limit || 0), 0),
    used = cards.reduce((sum, card) => sum + cardCommitment(db.items, card.id, selected()), 0);
  const cardTiles = cards
    .map((card) => {
      const committed = cardCommitment(db.items, card.id, selected()),
        available = Math.max(0, Number(card.limit || 0) - committed),
        percent = card.limit ? Math.min(100, Math.max(0, (committed / Number(card.limit)) * 100)) : 0;
      const closed = (db.cardStatements || []).find(
        (statement) => statement.cardId === card.id && statement.month === selected(),
      );
      const invoiceItems = typeItems("expense", selected()).filter(
          (item) => item.cardId === card.id && (!closed?.itemIds || closed.itemIds.includes(item.id)),
        ),
        invoiceTotal = invoiceItems.reduce((sum, item) => sum + Number(item.amount || 0), 0),
        shownTotal = Number(closed?.total ?? invoiceTotal);
      const isSubscription = (item) => Boolean(item.recurring || /assinatura/i.test(item.category || ""));
      const isInstallment = (item) => !isSubscription(item) && Number(item.installments || 1) > 1;
      const groups = [
        { id: "installments", label: "Parcelas", items: invoiceItems.filter(isInstallment), color: "blue" },
        {
          id: "transactions",
          label: "Transações",
          items: invoiceItems.filter((item) => !isInstallment(item) && !isSubscription(item)),
          color: "lime",
        },
        { id: "subscriptions", label: "Assinaturas", items: invoiceItems.filter(isSubscription), color: "white" },
        { id: "refunds", label: "Estornos", items: [], color: "muted" },
      ].map((group) => ({ ...group, total: group.items.reduce((sum, item) => sum + Number(item.amount || 0), 0) }));
      const segments = groups
        .filter((group) => group.total > 0)
        .map(
          (group) =>
            `<i class="${group.color}" style="width:${shownTotal ? Math.min(100, (group.total / shownTotal) * 100) : 0}%" aria-hidden="true"></i>`,
        )
        .join("");
      const breakdown = groups
        .map(
          (group) =>
            `<div class="invoice-breakdown-row"><i class="${group.color}" aria-hidden="true"></i><span>${group.label}</span><strong class="privacy-sensitive">${money(group.total)}</strong></div>`,
        )
        .join("");
      const tabs = [
        ["all", "Todas", invoiceItems.length],
        ["transactions", "Transações", groups[1].items.length],
        ["installments", "Parcelas", groups[0].items.length],
        ["subscriptions", "Assinaturas", groups[2].items.length],
      ];
      const itemRows = invoiceItems
        .map((item) => {
          const type = isSubscription(item) ? "subscriptions" : isInstallment(item) ? "installments" : "transactions",
            category = item.category || "Despesa",
            part = isInstallment(item)
              ? `Parcela ${item.part || 1}/${item.installments}`
              : isSubscription(item)
                ? "Recorrente"
                : category;
          return `<article class="invoice-ledger-row" data-invoice-type="${type}"><span class="invoice-ledger-icon ${type}" aria-hidden="true">${esc(category.toLocaleUpperCase("pt-BR").slice(0, 1))}</span><span class="invoice-ledger-copy"><strong>${esc(item.name)}</strong><small>${esc(category)} · ${esc(part)}${item.person && item.person !== ownerName() ? ` · ${esc(item.person)}` : ""}</small></span><b class="privacy-sensitive">${money(item.amount)}</b></article>`;
        })
        .join("");
      return `<article class="card credit-card-tile"><div class="credit-card-header"><span class="credit-card-mark" aria-hidden="true">${esc(
        String(card.name || "C")
          .trim()
          .slice(0, 1)
          .toUpperCase(),
      )}</span><div class="credit-card-name"><h3>${esc(card.name)}</h3><small>Cartão de crédito</small></div><div class="row-actions"><button class="mini-btn" data-action="card-edit" data-id="${esc(card.id)}" aria-label="Editar ${esc(card.name)}">✎</button><button class="mini-btn" data-action="card-delete" data-id="${esc(card.id)}" aria-label="Excluir ${esc(card.name)}">🗑</button></div></div><div class="credit-card-invoice"><div><small>Fatura de ${esc(monthLabel(selected()))}</small><strong class="privacy-sensitive">${money(shownTotal)}</strong></div><span class="badge ${closed ? "paid" : "pending"}">${closed ? "Fechada" : "Em aberto"}</span></div><div class="invoice-composition"><div class="invoice-composition-bar" role="img" aria-label="Composição da fatura">${segments || '<i class="muted" style="width:100%"></i>'}</div><div class="invoice-breakdown">${breakdown}</div><p class="invoice-estimate-note">ⓘ Estimativa baseada nos lançamentos cadastrados. O valor pode diferir do aplicativo do banco.</p><div class="invoice-ledger-tabs" role="tablist" aria-label="Filtrar lançamentos da fatura">${tabs.map(([id, label, count], index) => `<button type="button" role="tab" aria-selected="${index === 0 ? "true" : "false"}" class="${index === 0 ? "active" : ""}" data-invoice-tab="${id}">${label}<small>${count}</small></button>`).join("")}</div><label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" data-invoice-search placeholder="Buscar nesta fatura" aria-label="Buscar lançamentos nesta fatura"></label><div class="invoice-ledger-list">${itemRows || '<div class="empty">Nenhum lançamento vinculado a este cartão no período.</div>'}<p class="invoice-ledger-empty" hidden>Nenhum lançamento encontrado.</p></div>${typeof cardInvoiceReconciliationCard === "function" ? cardInvoiceReconciliationCard(card, selected(), invoiceItems, shownTotal, Boolean(closed)) : ""}</div><div class="credit-card-limit"><div class="credit-card-limit-label"><span>Limite utilizado</span><strong class="privacy-sensitive">${money(committed)} <small>de ${money(card.limit)}</small></strong></div><div class="credit-card-progress" role="img" aria-label="${percent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% do limite utilizado"><i class="${percent >= 90 ? "near-limit" : ""}" style="width:${percent}%"></i></div><div class="credit-card-available"><span>Disponível estimado</span><strong class="privacy-sensitive">${money(available)}</strong></div></div><div class="credit-card-footer"><span>Fechamento dia ${esc(card.closingDay)}</span><span>Vencimento dia ${esc(card.dueDay)}</span></div></article>`;
    })
    .join("");
  return `<div class="spacer"></div><section class="registered-cards-section"><div class="section-head"><div><h2>Cartões e limites</h2><p>Faturas e limite estimado no período selecionado</p></div><button class="btn primary" data-action="card-add">＋ Cadastrar cartão</button></div><div class="grid stats credit-card-summary">${statsCard("Limite global", money(limit), "Soma dos limites cadastrados", "▣")}${statsCard("Comprometido", money(used), "Parcelas em aberto deste mês em diante", "◷")}${statsCard("Disponível estimado", money(Math.max(0, limit - used)), limit ? ((used / limit) * 100).toFixed(1) + "% comprometido" : "Sem limites cadastrados", "↗")}</div><div class="credit-card-grid">${cardTiles || '<div class="empty">Nenhum cartão cadastrado.</div>'}</div><p class="metric credit-card-note">O limite considera parcelas não pagas vinculadas ao cartão a partir do mês selecionado. Faturas não são somadas novamente; recorrências sem prazo não reservam limite futuro. O disponível real deve ser confirmado com o banco.</p></section>`;
}
function openCard(id) {
  let card = (db.cards || []).find((c) => c.id === id);
  showModal(
    card ? "Editar cartão" : "Cadastrar cartão",
    `<div class="field"><label>Nome do cartão</label><input name="name" required maxlength="60" value="${esc(card?.name || "")}"></div><div class="field"><label>Limite total (R$)</label><input name="limit" type="number" min="0.01" step="0.01" required value="${card?.limit || ""}"></div><div class="form-grid"><div class="field"><label>Dia de fechamento</label><input name="closingDay" type="number" min="1" max="31" step="1" required value="${card?.closingDay || ""}"></div><div class="field"><label>Dia de vencimento</label><input name="dueDay" type="number" min="1" max="31" step="1" required value="${card?.dueDay || ""}"></div></div>`,
    () => {
      let f = Object.fromEntries(new FormData(document.querySelector("#modalForm"))),
        value = {
          id: card?.id || crypto.randomUUID(),
          name: String(f.name).trim(),
          limit: Number(f.limit),
          closingDay: Number(f.closingDay),
          dueDay: Number(f.dueDay),
        };
      if (
        !value.name ||
        !Number.isFinite(value.limit) ||
        value.limit <= 0 ||
        ![value.closingDay, value.dueDay].every((d) => Number.isInteger(d) && d >= 1 && d <= 31)
      ) {
        toast("Confira limite e dias do cartão.");
        return false;
      }
      db.cards ||= [];
      if (card) Object.assign(card, value);
      else db.cards.push(value);
      save();
      toast("Cartão salvo");
    },
  );
}
function deleteCard(id) {
  if (!confirm("Excluir cartão? As compras serão preservadas, sem vínculo com este cartão.")) return;
  db.cards = (db.cards || []).filter((c) => c.id !== id);
  for (let item of db.items) if (item.cardId === id) item.cardId = "";
  save();
  render();
}
function safetyPage() {
  if (authUser?.readOnly)
    return `<div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Exportar seus dados</h2><p>Baixe uma cópia dos registros atualmente salvos na sua conta.</p></div></div><p class="notice">O período de acesso terminou. No modo somente para consulta, você pode visualizar e exportar os dados. A restauração de cópias e todas as alterações estão desativadas.</p><div class="toolbar"><button class="btn primary" data-action="export-data">⇩ Baixar cópia JSON</button><button class="btn secondary" data-action="export-csv">⇩ Baixar CSV / Excel</button></div></section>`;
  if (typeof hasFeature === "function" && !hasFeature("account.export"))
    return `<div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Histórico e cópias de segurança</h2><p>Acesso restrito ao nível autorizado.</p></div></div></section>`;
  return `<div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Histórico de segurança</h2><p>Últimas 7 versões anteriores · apenas desta conta</p></div><button class="btn secondary" data-action="history-refresh">↻ Atualizar</button></div><div id="historyRows" class="table-wrap"><p>Carregando versões…</p></div></section><div class="spacer"></div><section class="card"><div class="section-head"><div><h2>Cópias diárias</h2><p>O primeiro acesso do dia cria uma cópia · até 7 cópias disponíveis por até uma semana.</p></div><button class="btn secondary" data-action="backup-refresh">↻ Atualizar</button></div><p id="dailyBackupSummary" class="metric" role="status">Conferindo cópias…</p><div id="dailyBackupRows" class="table-wrap"><p>Carregando cópias…</p></div></section>`;
}
async function loadHistory() {
  const target = document.querySelector("#historyRows");
  if (!target) return;
  try {
    await backendWrites;
    const response = await cloudFetch("/rest/v1/app_state_history?select=id,saved_at&order=id.desc&limit=7");
    if (!response.ok) throw Error("Não foi possível carregar o histórico.");
    const rows = await response.json();
    const canRestore = !authUser?.readOnly;
    target.innerHTML = rows.length
      ? `<table><thead><tr><th>Estado salvo em (Fortaleza)</th>${canRestore ? "<th>Ação</th>" : ""}</tr></thead><tbody>${rows.map((row) => `<tr><td>${esc(new Date(row.saved_at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" }))}</td>${canRestore ? `<td><button class="btn secondary" data-action="history-restore" data-id="${esc(row.id)}">↶ Restaurar</button></td>` : ""}</tr>`).join("")}</tbody></table>`
      : '<div class="empty">O histórico começa na próxima alteração salva online.</div>';
    if (!canRestore && rows.length) target.insertAdjacentHTML("beforeend", '<p class="notice">Restauração indisponível durante o acesso somente para consulta.</p>');
    target.querySelectorAll("[data-action]").forEach((button) => (button.onclick = () => restoreHistory(button.dataset.id)));
  } catch (error) {
    target.textContent = error.message;
  }
}
async function loadDailyBackups() {
  const target = document.querySelector("#dailyBackupRows");
  if (!target) return;
  try {
    const response = await cloudFetch("/rest/v1/rpc/list_daily_financial_backups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw Error("Não foi possível carregar as cópias diárias.");
    const rows = await response.json();
    const summary = document.querySelector("#dailyBackupSummary");
    if (summary) summary.textContent = `${rows.length} de 7 cópias disponíveis · Mais recente: ${rows[0] ? new Date(`${rows[0].backup_date}T12:00:00-03:00`).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" }) : "nenhuma"} · Mais antiga: ${rows.length ? new Date(`${rows[rows.length - 1].backup_date}T12:00:00-03:00`).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" }) : "nenhuma"} · Sincronização: ${document.querySelector("#saveStatus")?.textContent || "indisponível"}`;
    const canRestore = !authUser?.readOnly;
    target.innerHTML = rows.length
      ? `<table><thead><tr><th>Data da cópia</th><th>Última atualização</th>${canRestore ? "<th>Ação</th>" : ""}</tr></thead><tbody>${rows.map(row => {
          const date = new Date(`${row.backup_date}T12:00:00-03:00`);
          const created = new Date(row.created_at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" });
          return `<tr><td>${esc(date.toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" }))}</td><td>${esc(created)}</td>${canRestore ? `<td><button class="btn secondary" data-action="backup-restore" data-id="${esc(row.backup_date)}">↶ Restaurar</button></td>` : ""}</tr>`;
        }).join("")}</tbody></table>`
      : '<div class="empty">A primeira cópia diária será criada no próximo ciclo de backup.</div>';
    if (!canRestore && rows.length) target.insertAdjacentHTML("beforeend", '<p class="notice">Restauração indisponível durante o acesso somente para consulta.</p>');
  } catch (error) {
    target.textContent = error.message;
    const summary = document.querySelector("#dailyBackupSummary");
    if (summary) summary.textContent = "Não foi possível verificar as cópias no servidor.";
  }
}
async function restoreHistory(id) {
  if (authUser?.readOnly) { toast("Restauração indisponível durante o acesso somente para consulta."); return; }
  if (
    !confirm(
      "Restaurar esta versão? Os dados atuais serão substituídos e guardados no histórico; a versão mais antiga pode sair do limite de 7.",
    )
  )
    return;
  try {
    await backendWrites;
    let response = await cloudFetch("/rest/v1/rpc/restore_financial_state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_history_id: Number(id) }),
    });
    if (!response.ok || (await response.json()) !== true) throw Error("Versão indisponível ou acesso expirado.");
    await readCloudState();
    applyTheme();
    render();
    toast("Estado restaurado");
  } catch (error) {
    toast(error.message);
  }
}
async function restoreDailyBackup(date) {
  if (authUser?.readOnly) { toast("Restauração indisponível durante o acesso somente para consulta."); return; }
  const label = new Date(`${date}T12:00:00-03:00`).toLocaleDateString("pt-BR", { timeZone: "America/Fortaleza" });
  const account = authUser?.email || "conta atual";
  const currentStatus = document.querySelector("#saveStatus")?.textContent || "desconhecido";
  if (!confirm(`Restaurar a cópia de ${label} na conta ${account}?\n\nEstado atual: ${currentStatus}. A restauração substitui os dados atuais. Uma versão anterior fica no histórico de segurança (limitado a 7).`)) return;
  if (confirm("Deseja baixar uma cópia JSON do estado atual antes da restauração?")) {
    exportData();
    if (!confirm("A cópia foi solicitada ao navegador. Confirme a restauração somente depois de verificar o download. Continuar?")) return;
  }
  try {
    await backendWrites;
    const response = await cloudFetch("/rest/v1/rpc/restore_daily_financial_backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_backup_date: date }),
    });
    if (!response.ok || (await response.json()) !== true) throw Error("Cópia indisponível ou acesso expirado.");
    await readCloudState();
    applyTheme();
    render();
    loadHistory();
    loadDailyBackups();
    toast("Cópia diária restaurada");
  } catch (error) {
    toast(error.message);
  }
}
