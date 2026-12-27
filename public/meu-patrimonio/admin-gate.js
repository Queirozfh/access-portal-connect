/* UI convenience only: every administrative operation is also gated on the server. */
let adminGateReady = false;
let adminGateTimer = null;
const adminGatePreviousSetPage = setPage;
const adminGatePreviousRender = render;
async function adminGateRequest(method = 'GET', body) {
  const response = await fetch('/api/public/admin-gate', {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + await cloudToken(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || 'Não foi possível conferir a proteção do Admin.');
  return result;
}
function lockAdminLocally() {
  adminGateReady = false;
  if (adminGateTimer) clearTimeout(adminGateTimer);
  const notifications = document.querySelector('#accessNotifications');
  if (notifications) notifications.hidden = true;
}
function finishAdminUnlock() {
  adminGateReady = true;
  adminGateTimer = setTimeout(() => {
    lockAdminLocally();
    if (page === 'admin') void showAdminPasswordScreen();
  }, 15 * 60 * 1000);
  adminGatePreviousSetPage('admin');
  void refreshAccess();
}
async function showAdminPasswordScreen(recovering = false) {
  if (authUser?.role !== 'admin') return;
  lockAdminLocally();
  page = 'admin';
  document.querySelector('#pageTitle').textContent = 'Admin';
  document.querySelector('.sidebar').classList.remove('open');
  const root = document.querySelector('#content');
  root.innerHTML = '<section class="card"><h2>Admin protegido</h2><p role="status">Conferindo a proteção adicional…</p></section>';
  try {
    await adminGateRequest('DELETE');
    const status = await adminGateRequest();
    if (page !== 'admin') return;
    const creating = !status.configured;
    root.innerHTML = `<section class="card admin-password-card"><div class="eyebrow">PROTEÇÃO ADICIONAL</div><h2>${recovering ? 'Recuperar proteção do Admin' : creating ? 'Definir segunda senha do Admin' : 'Admin protegido'}</h2><p>A conta administrativa não basta: confirme sua segunda senha para acessar usuários, planos e auditoria. O desbloqueio dura até 15 minutos e fica vinculado à sua sessão.</p><form id="adminPasswordForm">${recovering ? '<div class="field"><label for="adminRecoveryCode">Código de recuperação</label><input id="adminRecoveryCode" name="recoveryCode" required maxlength="48" autocomplete="off"></div>' : ''}<div class="field"><label for="adminExtraPassword">${creating || recovering ? 'Nova segunda senha' : 'Segunda senha do Admin'}</label><input id="adminExtraPassword" name="password" type="password" minlength="12" maxlength="128" required autocomplete="${creating || recovering ? 'new-password' : 'current-password'}"></div>${creating || recovering ? '<div class="field"><label for="adminExtraConfirmation">Confirmar segunda senha</label><input id="adminExtraConfirmation" name="confirmation" type="password" minlength="12" maxlength="128" required autocomplete="new-password"></div>' : ''}<p>Use pelo menos 12 caracteres e uma senha diferente da senha de login. Não compartilhe esta senha.</p><div id="adminGateError" class="auth-error" role="alert" hidden></div><button class="btn primary" type="submit">${recovering ? 'Confirmar recuperação' : creating ? 'Definir senha e continuar' : 'Desbloquear Admin'}</button>${!creating ? `<button class="btn secondary" type="button" id="adminRecoverToggle">${recovering ? 'Voltar à senha' : 'Esqueci a segunda senha'}</button>` : ''}<button class="btn secondary" type="button" id="adminGateBack">Voltar ao início</button></form></section>`;
    root.querySelector('#adminGateBack').onclick = () => setPage('inicio');
    root.querySelector('#adminRecoverToggle')?.addEventListener('click', () => void showAdminPasswordScreen(!recovering));
    root.querySelector('#adminExtraPassword').focus();
    root.querySelector('#adminPasswordForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      const password = String(fields.get('password') || '');
      const errorBox = root.querySelector('#adminGateError');
      const button = form.querySelector('button[type="submit"]');
      errorBox.hidden = true;
      if ((creating || recovering) && password !== fields.get('confirmation')) { errorBox.textContent = 'As senhas precisam ser iguais.'; errorBox.hidden = false; return; }
      button.disabled = true;
      try {
        const result = await adminGateRequest('POST', { action: recovering ? 'recover' : creating ? 'setup' : 'unlock', password, ...(recovering ? { recoveryCode: fields.get('recoveryCode') } : {}) });
        form.reset();
        if (page !== 'admin') return;
        if (result.recoveryCode) {
          root.innerHTML = '<section class="card admin-password-card"><h2>Guarde seu código de recuperação</h2><p>Este código aparece uma única vez. Guarde-o fora deste aparelho, separado da senha. Para recuperar o Admin, você precisará dele e do login administrativo.</p><code id="adminRecoveryDisplay" style="display:block;overflow-wrap:anywhere;margin:20px 0"></code><button class="btn primary" type="button" id="adminRecoverySaved">Guardei o código · Abrir Admin</button></section>';
          root.querySelector('#adminRecoveryDisplay').textContent = result.recoveryCode;
          root.querySelector('#adminRecoverySaved').onclick = finishAdminUnlock;
        } else finishAdminUnlock();
      } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; button.disabled = false; }
    };
  } catch (error) {
    if (page !== "admin") return;
    root.innerHTML = '<section class="card"><h2>Admin protegido</h2><p class="auth-error" role="alert"></p><button class="btn secondary" type="button">Voltar ao início</button></section>';
    root.querySelector('[role="alert"]').textContent = error.message;
    root.querySelector('button').onclick = () => setPage('inicio');
  }
}
setPage = function(target) {
  if (target === 'admin' && !adminGateReady) { void showAdminPasswordScreen(); return; }
  if (target !== 'admin' && page === 'admin') { lockAdminLocally(); void adminGateRequest('DELETE').catch(() => {}); }
  return adminGatePreviousSetPage(target);
};
render = function() {
  if (page === 'admin' && !adminGateReady) {
    if (!document.querySelector('#adminPasswordForm, #adminRecoveryDisplay')) void showAdminPasswordScreen();
    return;
  }
  return adminGatePreviousRender();
};
const adminGatePreviousLogout = logoutPortalAccount;
logoutPortalAccount = async function() { lockAdminLocally(); await adminGateRequest('DELETE').catch(() => {}); return adminGatePreviousLogout(); };
