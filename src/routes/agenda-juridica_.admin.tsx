import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { LegalAdmin } from "@/features/legal/legal-admin";

export const Route = createFileRoute("/agenda-juridica_/admin")({
  head: () => ({
    meta: [{ title: "Admin da Agenda Jurídica | Hub Centralizado" }],
    links: [{ rel: "stylesheet", href: "/legal-portal.css?v=20261216-pdf" }, { rel: "stylesheet", href: "/hub.css" }],
  }),
  component: AgendaAdmin,
});

function AgendaAdmin() {
  const [status, setStatus] = useState("checking");
  const checkSession = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/public/legal?resource=agenda-admin-session", {
        credentials: "same-origin", cache: "no-store", ...(signal && { signal }),
      });
      if (!signal?.aborted) setStatus(response.ok ? "allowed" :
        response.status === 401 || response.status === 403 ? "denied" : "unavailable");
    } catch {
      if (!signal?.aborted) setStatus("unavailable");
    }
  }, []);

  const recheck = useCallback(() => { void checkSession(); }, [checkSession]);
  useEffect(() => {
    const controller = new AbortController();
    void checkSession(controller.signal);
    return () => controller.abort();
  }, [checkSession]);

  return (
    <main className="legal-portal" data-theme="dark">
      <header className="legal-topbar">
        <nav className="legal-breadcrumb" aria-label="Navegação">
          <a href="/" className="legal-hub-link">‹ &nbsp;Hub Centralizado</a>
          <span aria-hidden="true">/</span>
          <a href="/agenda-juridica/index.html">Agenda Jurídica</a>
          <span aria-hidden="true">/</span>
          <span>Admin</span>
        </nav>
      </header>
      <section className="legal-portal-content" aria-labelledby="agenda-admin-page-title">
        <div className="legal-portal-heading">
          <span className="legal-brand-mark" aria-hidden="true">⚖</span>
          <div><h1 id="agenda-admin-page-title">Agenda Jurídica</h1><p>Casos, prazos e honorários.</p></div>
          <a className="btn secondary legal-all-tools" href="/agenda-juridica/index.html">Voltar à Agenda</a>
        </div>
        {status === "checking" && <p role="status">Conferindo sua sessão…</p>}
        {status === "denied" && <p className="legal-error" role="alert">Entre com uma conta de administrador para acessar este painel.</p>}
        {status === "unavailable" && <p className="legal-error" role="alert">Não foi possível conferir sua sessão. Recarregue a página para tentar novamente.</p>}
        {status === "allowed" && <LegalAdmin scope="agenda" checkSession={recheck} />}
      </section>
    </main>
  );
}
