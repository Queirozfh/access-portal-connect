import { createFileRoute } from "@tanstack/react-router";
import { Building2, ChartNoAxesCombined, Scale, Wallet } from "lucide-react";

const systems = [
  { title: "Meu Patrimônio", description: "Gestão financeira e patrimonial", href: "/meu-patrimonio/index.html", Icon: Wallet },
  { title: "Calculadoras Jurídicas", description: "Precisão em cálculos processuais", href: "/calculadoras-juridicas/index.html", Icon: Scale },
  { title: "Gestão Empresarial", description: "Controle financeiro para empresas", href: "/meu-patrimonio/index.html?shortcut=business-profile", Icon: Building2 },
  { title: "Inteligência Financeira", description: "Simulações e planejamento", href: "/meu-patrimonio/index.html?shortcut=financial-calculators", Icon: ChartNoAxesCombined },
];

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Hub Centralizado — Escolha um sistema" },
      { name: "description", content: "Seu universo de soluções financeiras, patrimoniais e jurídicas." },
      { property: "og:title", content: "Hub Centralizado" },
      { property: "og:description", content: "Múltiplas soluções. Um único lugar." },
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
          <img className="hub-mark" src="/hub-icon.svg" alt="" width="78" height="78" />
          <h1 id="hub-title">Hub Centralizado</h1>
          <p>Múltiplas soluções. Um único lugar.</p>
        </header>
        <nav className="hub-workspace" aria-label="Sistemas do Hub">
          <p>Seu universo de soluções financeiras, patrimoniais e jurídicas.</p>
          <div className="hub-modules">
            {systems.map(({ title, description, href, Icon }) => (
              <a key={title} className="hub-module" href={href}>
                <Icon size={22} strokeWidth={1.9} aria-hidden="true" />
                <h2>{title}</h2>
                <p>{description}</p>
              </a>
            ))}
          </div>
        </nav>
        <footer className="hub-footer">Integração · Precisão · Inteligência</footer>
      </section>
    </main>
  );
}
