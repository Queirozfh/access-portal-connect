import { Building2, ChartNoAxesCombined, Scale, Wallet } from "lucide-react";
import { hubSystems, type HubSettings } from "@/lib/hub-settings";

export type LandingSettings = Pick<HubSettings, "homeTitle" | "tagline" | "introduction" | "notice" | "supportUrl" | "descriptions">;
const icons = { finance: Wallet, legal: Scale, business: Building2, intelligence: ChartNoAxesCombined };
const systemIds = Object.keys(hubSystems) as (keyof typeof hubSystems)[];

export function HubLanding({ settings, preview = false }: { settings: LandingSettings; preview?: boolean }) {
  const Shell = preview ? "div" : "main";
  return (
    <Shell className={preview ? "hub-page hub-preview" : "hub-page"}>
      <section className="hub-shell" aria-label={settings.homeTitle}>
        <header className="hub-hero">
          <img className="hub-mark" src="/hub-icon.svg" alt="" width="78" height="78" />
          {preview ? <h3>{settings.homeTitle}</h3> : <h1>{settings.homeTitle}</h1>}
          <p>{settings.tagline}</p>
        </header>
        <div className="hub-workspace">
          {settings.notice && <p className="hub-notice">{settings.notice}</p>}
          <p>{settings.introduction}</p>
          <nav className="hub-modules" aria-label="Sistemas do Hub">
            {systemIds.map(id => {
              const { title, href } = hubSystems[id];
              const Icon = icons[id];
              const content = <><Icon size={22} strokeWidth={1.9} aria-hidden="true" /><h2>{title}</h2><p>{settings.descriptions[id]}</p></>;
              return preview ? <div className="hub-module" key={id}>{content}</div>
                : <a className="hub-module" key={id} href={href}>{content}</a>;
            })}
          </nav>
        </div>
        <footer className="hub-footer">
          {settings.supportUrl && (preview ? <p>Fale com o suporte</p>
            : <p><a href={settings.supportUrl} rel="noopener noreferrer">Fale com o suporte</a></p>)}
          Integração · Precisão · Inteligência
        </footer>
      </section>
    </Shell>
  );
}
