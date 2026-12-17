import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { LegalAdmin } from "@/features/legal/legal-admin";
import type { LegalWorkbenchSettings } from "@/lib/hub-settings";

const API = "/api/public/legal";
const THEME_KEY = "hub-legal-theme";
type Theme = "dark" | "light";
type LegalSession = { userId: string; isAdmin: boolean; workbench?: LegalWorkbenchSettings };
type Workbench = (element: HTMLElement, userId: string, verify: () => Promise<LegalSession>, settings?: LegalWorkbenchSettings) => () => void;

declare global {
  interface Window {
    mountLegalWorkbench?: Workbench;
  }
}

class LegalAccessError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function legalRequest(url: string, options: RequestInit = {}): Promise<LegalSession> {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...options,
    headers: { Accept: "application/json", ...options.headers },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || typeof data?.userId !== "string") {
    throw new LegalAccessError(data?.error || "Não foi possível acessar as Calculadoras Jurídicas. Tente novamente.", response.status);
  }
  return { userId: data.userId as string, isAdmin: data.isAdmin === true, workbench: data.workbench };
}

function loadWorkbench(): Promise<Workbench> {
  const available = window.mountLegalWorkbench;
  if (available) return Promise.resolve(available);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${API}?resource=tools&v=20261216-indices`;
    script.onload = () => {
      script.remove();
      const mount = window.mountLegalWorkbench;
      if (mount) resolve(mount);
      else reject(new Error("Não foi possível carregar as calculadoras."));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Não foi possível carregar as calculadoras."));
    };
    document.head.append(script);
  });
}

export const Route = createFileRoute("/calculadoras-juridicas_/index.html")({
  head: () => ({
    meta: [
      { title: "Calculadoras Jurídicas • Hub Centralizado" },
      { name: "description", content: "Área de acesso às Calculadoras Jurídicas do Hub Centralizado." },
    ],
    links: [{ rel: "stylesheet", href: "/legal-portal.css?v=20261216-pdf" }, { rel: "stylesheet", href: "/hub.css" }],
  }),
  component: LegalPortal,
});

function LegalPortal() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [session, setSession] = useState<LegalSession>();
  const [showAdmin, setShowAdmin] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState(false);
  const [notice, setNotice] = useState("");
  const [workbenchLoading, setWorkbenchLoading] = useState(false);
  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const mountPoint = useRef<HTMLDivElement>(null);
  const sessionCheck = useRef<Promise<LegalSession> | undefined>(undefined);
  const userId = session?.userId;
  const isAdmin = session?.isAdmin === true;

  useEffect(() => {
    try {
      if (localStorage.getItem(THEME_KEY) === "light") setTheme("light");
    } catch { /* As preferências são opcionais. */ }
    const controller = new AbortController();
    void legalRequest(API, { signal: controller.signal })
      .then((current) => { if (!controller.signal.aborted) setSession(current); })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof LegalAccessError) {
          if (cause.status === 401) return;
          if (cause.status === 403) setAccessDenied(true);
        }
        setError(cause instanceof Error ? cause.message : "Não foi possível consultar sua sessão jurídica.");
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  const verify = useCallback(async () => {
    sessionCheck.current ??= legalRequest(API).finally(() => { sessionCheck.current = undefined; });
    try {
      const current = await sessionCheck.current;
      if (current.userId !== userId) throw new LegalAccessError("Entre novamente para continuar.", 401);
      setSession(current);
      if (!current.isAdmin) setShowAdmin(false);
      return current;
    } catch (cause) {
      if (cause instanceof LegalAccessError && [401, 403].includes(cause.status)) {
        setSession(undefined);
        setAccessDenied(cause.status === 403);
        setShowAdmin(false);
        setError(cause.message);
      }
      throw cause;
    }
  }, [userId]);

  const checkSession = useCallback(() => { void verify().catch(() => {}); }, [verify]);

  useEffect(() => {
    if (isAdmin && /^#admin(?:-integracoes)?$/.test(window.location.hash)) setShowAdmin(true);
  }, [isAdmin]);
  useEffect(() => {
    if (session?.workbench) window.dispatchEvent(new CustomEvent("hub-legal-settings", { detail: session.workbench }));
  }, [session?.workbench]);

  useEffect(() => {
    if (!userId || isAdmin || workbenchLoading) return;
    function checkVisible() {
      if (!document.hidden && navigator.onLine) checkSession();
    }
    const timer = window.setInterval(checkVisible, 60_000);
    window.addEventListener("focus", checkVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", checkVisible);
    };
  }, [checkSession, isAdmin, userId, workbenchLoading]);

  useEffect(() => {
    const element = mountPoint.current;
    if (!userId || !element) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;

    setWorkbenchLoading(true);
    void loadWorkbench()
      .then(async (mount) => {
        if (cancelled) return;
        const current = await verify();
        if (!cancelled) dispose = mount(element, userId, verify, current.workbench);
      })
      .catch(async (cause: unknown) => {
        if (cancelled) return;
        try {
          await verify();
          if (!cancelled) setError(cause instanceof Error ? cause.message : "As calculadoras estão indisponíveis.");
        } catch (verificationError) {
          if (!cancelled) setError(verificationError instanceof Error ? verificationError.message : "As calculadoras estão indisponíveis.");
        }
      })
      .finally(() => { if (!cancelled) setWorkbenchLoading(false); });
    return () => { cancelled = true; dispose?.(); };
  }, [userId, verify]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* Aplicar o tema nesta sessão. */ }
  }

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (signup && fields.get("password") !== fields.get("confirmPassword")) {
        throw new Error("As senhas informadas não coincidem.");
      }
      if (signup) {
        const response = await fetch("/api/public/register", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "signup", audience: "legal", email: fields.get("email"), password: fields.get("password") }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) throw new Error(result?.error || "Não foi possível criar a conta.");
        form.reset();
        setSignup(false);
        setNotice(result.confirmationRequired
          ? "Conta criada. Confirme seu e-mail para entrar. O uso das calculadoras depende de liberação do administrador ou pagamento."
          : "Conta criada. Você já pode entrar com este e-mail e senha. O uso das calculadoras depende de liberação do administrador ou pagamento.");
        return;
      }
      const current = await legalRequest("/api/public/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "login",
          audience: "legal",
          email: fields.get("email"),
          password: fields.get("password"),
        }),
      });
      form.reset();
      setSession(current);
    } catch (cause) {
      const password = form.elements.namedItem("password");
      if (password instanceof HTMLInputElement) password.value = "";
      setError(cause instanceof Error ? cause.message : "Não foi possível entrar.");
    } finally { setBusy(false); }
  }

  async function leave() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(API, { method: "POST", credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível encerrar a sessão jurídica. Tente novamente.");
      setSession(undefined);
      setAccessDenied(false);
      setShowAdmin(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível encerrar a sessão.");
    } finally { setBusy(false); }
  }

  return (
    <main className="legal-portal" data-theme={theme}>
      <header className="legal-topbar">
        <nav className="legal-breadcrumb" aria-label="Navegação">
          <a href="/" className="legal-hub-link">‹ &nbsp;Hub Centralizado</a>
          <span aria-hidden="true">/</span>
          <span>Calculadoras Jurídicas</span>
        </nav>
        <div className="legal-topbar-actions">
          {isAdmin && (
            <button type="button" className="btn secondary" aria-pressed={showAdmin} disabled={workbenchLoading || busy}
              onClick={() => {
                if (showAdmin) checkSession();
                setShowAdmin(!showAdmin);
              }}>⚙ &nbsp;Admin</button>
          )}
          <button type="button" className="btn secondary" onClick={toggleTheme}>
            ☼ &nbsp;{theme === "dark" ? "Tema claro" : "Tema escuro"}
          </button>
          {userId && <button type="button" className="btn secondary legal-signout" disabled={busy} onClick={() => void leave()}>↪ &nbsp;Sair</button>}
        </div>
      </header>
      {userId ? (
        <section className="legal-portal-content" aria-labelledby="legal-title">
          <div className="legal-portal-heading">
            <span className="legal-brand-mark" aria-hidden="true">⚖</span>
            <div><h1 id="legal-title">Calculadoras Jurídicas</h1><p>Selecione uma ferramenta para começar.</p></div>
            <button type="button" className="btn secondary legal-all-tools" onClick={() => {
              setShowAdmin(false);
              if (showAdmin) checkSession();
              window.dispatchEvent(new Event("hub-legal-show-all"));
            }}>▦ &nbsp;Todas as calculadoras</button>
          </div>
          {error && <p className="legal-error" role="alert">{error}</p>}
          {showAdmin && isAdmin && <LegalAdmin checkSession={checkSession}
            initialSection={window.location.hash === "#admin-integracoes" ? "integrations" : "access"} />}
          {!showAdmin && workbenchLoading && <p role="status">Carregando calculadoras…</p>}
          <div className="legal-calculator-page" ref={mountPoint} hidden={showAdmin && isAdmin} />
        </section>
      ) : (
        <section className="legal-login" aria-labelledby="legal-title">
          <span className="legal-brand-mark" aria-hidden="true">⚖</span>
          <h1 id="legal-title">Calculadoras Jurídicas</h1>
          <p>Use sua conta do Hub Centralizado. O acesso às calculadoras depende de liberação do administrador ou pagamento.</p>
          {checking ? <p role="status">Conferindo sua sessão…</p> : accessDenied ? (
            <>
              <p className="legal-error" role="alert">{error}</p>
              <button type="button" className="btn secondary" disabled={busy} onClick={() => void leave()}>Trocar de conta no Hub</button>
            </>
          ) : (
            <form method="post" onSubmit={(event) => void enter(event)}>
              {error && <p className="legal-error" role="alert">{error}</p>}
              {notice && <p className="notice" role="status">{notice}</p>}
              <label className="field">E-mail<input name="email" type="email" autoComplete="username" maxLength={255} required /></label>
              <label className="field">Senha<input name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 8 : undefined} maxLength={72} required /></label>
              {signup && <label className="field">Confirmar senha<input name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={72} required /></label>}
              {signup && <p className="legal-signup-hint">Use pelo menos 8 caracteres, com letras e números. A conta também poderá ser usada no Meu Patrimônio.</p>}
              <button className="btn primary" type="submit" disabled={busy}>{busy ? "Aguarde…" : signup ? "Criar conta" : "Entrar nas Calculadoras Jurídicas"}</button>
              <button className="btn secondary" type="button" disabled={busy} onClick={() => { setSignup(!signup); setError(""); setNotice(""); }}>
                {signup ? "Já tenho uma conta · Entrar" : "Criar minha conta"}
              </button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
