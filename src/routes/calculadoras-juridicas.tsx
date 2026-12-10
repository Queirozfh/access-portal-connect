import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";

const API = "/api/public/legal";
const THEME_KEY = "hub-legal-theme";
type Theme = "dark" | "light";
type Workbench = (element: HTMLElement, userId: string, verify: () => Promise<void>) => () => void;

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

async function legalRequest(url: string, options: RequestInit = {}) {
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
  return data.userId as string;
}

function loadWorkbench(): Promise<Workbench> {
  const available = window.mountLegalWorkbench;
  if (available) return Promise.resolve(available);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${API}?resource=tools`;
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

export const Route = createFileRoute("/calculadoras-juridicas")({
  head: () => ({
    meta: [
      { title: "Calculadoras Jurídicas • Hub Centralizado" },
      { name: "description", content: "Área de acesso às Calculadoras Jurídicas do Hub Centralizado." },
    ],
    links: [{ rel: "stylesheet", href: "/legal-portal.css" }],
  }),
  component: LegalPortal,
});

function LegalPortal() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [userId, setUserId] = useState("");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [workbenchLoading, setWorkbenchLoading] = useState(false);
  const [error, setError] = useState("");
  const mountPoint = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(THEME_KEY) === "light") setTheme("light");
    } catch { /* As preferências são opcionais. */ }
    const controller = new AbortController();
    void legalRequest(API, { signal: controller.signal })
      .then((id) => { if (!controller.signal.aborted) setUserId(id); })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof LegalAccessError && cause.status === 401) return;
        setError(cause instanceof Error ? cause.message : "Não foi possível consultar sua sessão jurídica.");
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const element = mountPoint.current;
    if (!userId || !element) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;

    async function verify() {
      try {
        const currentUser = await legalRequest(API);
        if (currentUser !== userId) throw new LegalAccessError("Entre novamente para continuar.", 401);
      } catch (cause) {
        if (!cancelled && cause instanceof LegalAccessError && [401, 403].includes(cause.status)) {
          setUserId("");
          setError(cause.message);
        }
        throw cause;
      }
    }

    setWorkbenchLoading(true);
    void loadWorkbench()
      .then((mount) => { if (!cancelled) dispose = mount(element, userId, verify); })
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
  }, [userId]);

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
    try {
      const id = await legalRequest("/api/public/register", {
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
      setUserId(id);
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
      setUserId("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível encerrar a sessão.");
    } finally { setBusy(false); }
  }

  return (
    <main className="legal-portal" data-theme={theme}>
      <header className="legal-topbar">
        <a href="/" className="legal-hub-link">← Voltar ao Hub Centralizado</a>
        <div className="legal-topbar-actions">
          <button type="button" className="btn secondary" onClick={toggleTheme}>
            {theme === "dark" ? "Tema claro" : "Tema escuro"}
          </button>
          {userId && <button type="button" className="btn secondary" disabled={busy} onClick={() => void leave()}>Sair</button>}
        </div>
      </header>
      {userId ? (
        <section className="legal-portal-content" aria-labelledby="legal-title">
          <div className="legal-portal-heading">
            <span className="legal-brand-mark" aria-hidden="true">⚖</span>
            <div><h1 id="legal-title">Calculadoras Jurídicas</h1><p>Selecione uma ferramenta para começar.</p></div>
          </div>
          {error && <p className="legal-error" role="alert">{error}</p>}
          {workbenchLoading && <p role="status">Carregando calculadoras…</p>}
          <div className="legal-calculator-page" ref={mountPoint} />
        </section>
      ) : (
        <section className="legal-login" aria-labelledby="legal-title">
          <span className="legal-brand-mark" aria-hidden="true">⚖</span>
          <h1 id="legal-title">Calculadoras Jurídicas</h1>
          <p>Entre com o e-mail da sua conta no Hub Centralizado. O acesso depende de liberação do administrador.</p>
          {checking ? <p role="status">Conferindo sua sessão…</p> : (
            <form method="post" onSubmit={(event) => void enter(event)}>
              {error && <p className="legal-error" role="alert">{error}</p>}
              <label className="field">E-mail<input name="email" type="email" autoComplete="username" maxLength={255} required /></label>
              <label className="field">Senha<input name="password" type="password" autoComplete="current-password" maxLength={72} required /></label>
              <button className="btn primary" type="submit" disabled={busy}>{busy ? "Entrando…" : "Entrar nas Calculadoras Jurídicas"}</button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
