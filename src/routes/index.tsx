import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Hub Centralizado — Escolha um sistema" },
      { name: "description", content: "Acesse Meu Patrimônio e Calculadoras Jurídicas pelo Hub Centralizado." },
      { property: "og:title", content: "Hub Centralizado" },
      { property: "og:description", content: "Seu patrimônio e seus cálculos jurídicos em um só lugar." },
    ],
    links: [{ rel: "stylesheet", href: "/hub.css" }],
  }),
  component: HubHome,
});

function HubHome() {
  return (
    <main className="hub-page">
      <section className="hub-shell" aria-labelledby="hub-title">
        <header className="hub-hero">
          <div className="hub-mark">
            <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M6 6l8 8m12-8-8 8m8 12-8-8M6 26l8-8" />
              <circle cx="16" cy="16" r="4" />
              <path d="M4 4h4v4H4zm20 0h4v4h-4zM4 24h4v4H4zm20 0h4v4h-4z" />
            </svg>
            <h1 id="hub-title">Hub Centralizado</h1>
          </div>
          <span className="hub-rule" aria-hidden="true" />
          <p>Seu patrimônio e seus cálculos jurídicos em um só lugar.</p>
        </header>
        <div className="hub-workspace">
          <h2>Escolha um sistema</h2>
          <div className="hub-modules">
            <a className="hub-module" href="/meu-patrimonio/index.html">
              <span className="hub-area">Financeiro</span>
              <h3>Meu Patrimônio</h3>
              <p>Controle despesas, acompanhe seu patrimônio e use simuladores financeiros.</p>
              <span className="hub-access">Acessar Meu Patrimônio <span aria-hidden="true">→</span></span>
            </a>
            <a className="hub-module" href="/calculadoras-juridicas">
              <span className="hub-area">Jurídico</span>
              <h3>Calculadoras Jurídicas</h3>
              <p>Acesse cálculos trabalhistas, dosimetria, remição e referências de honorários OAB-CE.</p>
              <span className="hub-access">Acessar Calculadoras Jurídicas <span aria-hidden="true">→</span></span>
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
