import { useEffect, useState, type FormEvent, type ReactNode } from 'react';

export function AdminPasswordGate({ children }: { children: ReactNode }) {
  const [configured, setConfigured] = useState<boolean>();
  const [unlocked, setUnlocked] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/public/admin-gate', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Não foi possível conferir a proteção.'); setConfigured(data.configured === true); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Não foi possível conferir a proteção.'); });
    return () => {
      controller.abort();
      void fetch('/api/public/admin-gate', { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
    };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    if (password.length < 12 || password.length > 128) { setError('Use uma senha de 12 a 128 caracteres.'); return; }
    if ((!configured || recovering) && password !== form.get('confirmation')) { setError('As senhas precisam ser iguais.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/public/admin-gate', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: recovering ? 'recover' : configured ? 'unlock' : 'setup', password, ...(recovering ? { recoveryCode: String(form.get('recoveryCode') || '') } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível desbloquear.');
      if (data.recoveryCode) setRecoveryCode(data.recoveryCode); else setUnlocked(true);
      setConfigured(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível desbloquear.'); }
    finally { setBusy(false); }
  }
  if (unlocked) return <>{children}</>;
  if (recoveryCode) return <section className="card legal-admin"><h2>Guarde seu código de recuperação</h2><p>Este código aparece uma única vez. Guarde-o fora deste aparelho e separado da senha. Ele e o login administrativo serão exigidos para redefinir a segunda senha.</p><code style={{ overflowWrap: 'anywhere', display: 'block', marginBlock: 16 }}>{recoveryCode}</code><button type="button" className="btn primary" onClick={() => { setRecoveryCode(''); setUnlocked(true); }}>Guardei o código · Abrir Admin</button></section>;
  return <section className="card legal-admin"><h2>{recovering ? 'Recuperar proteção do Admin' : configured === false ? 'Definir segunda senha do Admin' : 'Admin protegido'}</h2><p>Mesmo com o login administrativo, confirme sua segunda senha. O desbloqueio dura até 15 minutos e fica vinculado à sua sessão.</p>
    {error && <p role="alert" className="legal-error">{error}</p>}
    {configured !== undefined && <form onSubmit={event => void submit(event)}>
      {recovering && <label className="field">Código de recuperação<input name="recoveryCode" required autoComplete="off" maxLength={48} /></label>}
      <label className="field">{recovering || !configured ? 'Nova segunda senha' : 'Segunda senha do Admin'}<input name="password" type="password" required minLength={12} maxLength={128} autoComplete={recovering || !configured ? 'new-password' : 'current-password'} /></label>
      {(recovering || !configured) && <label className="field">Confirmar segunda senha<input name="confirmation" type="password" required minLength={12} maxLength={128} autoComplete="new-password" /></label>}
      <button className="btn primary" disabled={busy}>{busy ? 'Conferindo…' : recovering ? 'Confirmar recuperação' : configured ? 'Desbloquear Admin' : 'Definir senha e continuar'}</button>
      {configured && <button type="button" className="btn secondary" onClick={() => { setRecovering(!recovering); setError(''); }}>{recovering ? 'Voltar à senha' : 'Esqueci a segunda senha'}</button>}
    </form>}
  </section>;
}
