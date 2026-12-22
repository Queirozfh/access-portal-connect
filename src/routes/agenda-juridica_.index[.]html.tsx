import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { LegalAdmin } from "@/features/legal/legal-admin";
import agendaMarkup from "@/assets/agenda/agenda.html?raw";
import agendaStyles from "@/assets/agenda/agenda.css?url";
import { mountAgenda } from "@/assets/agenda/agenda.js";

const workspaceMarkup = { __html: agendaMarkup };

export const Route = createFileRoute("/agenda-juridica_/index.html")({
  head: () => ({
    meta: [{ title: "Agenda Jurídica | Hub Centralizado" }],
    links: [{ rel: "stylesheet", href: agendaStyles }, { rel: "stylesheet", href: "/legal-portal.css?v=20261216-pdf" }, { rel: "stylesheet", href: "/hub.css" }],
  }),
  component: AgendaPage,
});

function AgendaPage() {
  const workspace = useRef<HTMLDivElement>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  useEffect(() => {
    return workspace.current ? mountAgenda(workspace.current, setAdminOpen) : undefined;
  }, []);

  function closeAdmin() {
    setAdminOpen(false);
    requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>("#agenda-admin")?.focus());
  }

  return (
    <>
      <div ref={workspace} className="agenda-workspace" hidden={adminOpen} dangerouslySetInnerHTML={workspaceMarkup} />
      {adminOpen && <AgendaAdmin onClose={closeAdmin} />}
    </>
  );
}

function AgendaAdmin({ onClose }: { onClose: () => void }) {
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
          <span>Agenda Jurídica</span>
          <span aria-hidden="true">/</span>
          <span>Admin</span>
        </nav>
      </header>
      <section className="legal-portal-content" aria-labelledby="agenda-admin-page-title">
        <div className="legal-portal-heading">
          <span className="legal-brand-mark" aria-hidden="true">⚖</span>
          <div><h1 id="agenda-admin-page-title">Agenda Jurídica</h1><p>Casos, prazos e honorários.</p></div>
          <button className="btn secondary legal-all-tools" type="button" onClick={onClose} autoFocus>Voltar à Agenda</button>
        </div>
        {status === "checking" && <p role="status">Conferindo sua sessão…</p>}
        {status === "denied" && <p className="legal-error" role="alert">Entre com uma conta de administrador para acessar este painel.</p>}
        {status === "unavailable" && <p className="legal-error" role="alert">Não foi possível conferir sua sessão. Recarregue a página para tentar novamente.</p>}
        {status === "allowed" && <LegalAdmin scope="agenda" checkSession={recheck} />}
      </section>
    </main>
  );
}
