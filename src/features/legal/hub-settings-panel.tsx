import { useEffect, useState, type FormEvent } from "react";
import { HubLanding } from "@/features/hub/hub-landing";
import { hubSettingsSchema, hubSystems, legalTools, type AdminHubSettings, type HubSettings, type LegalTool, type ToolState } from "@/lib/hub-settings";
import { adminRequest, brl, day, patchBody, when } from "./legal-admin-request";

const sections = { content: "Página inicial", tools: "Calculadoras", history: "Histórico" } as const;
const labels: Record<ToolState, string> = { available: "Disponível", pilot: "Em teste", maintenance: "Em manutenção" };
const systemIds = Object.keys(hubSystems) as (keyof typeof hubSystems)[];
const textFields = { homeTitle: "Título", tagline: "Subtítulo", introduction: "Apresentação", notice: "Aviso", supportUrl: "Link de suporte" } as const;
const textIds = Object.keys(textFields) as (keyof typeof textFields)[];
const limits = { homeTitle: 60, tagline: 140, introduction: 220, notice: 400, supportUrl: 500 };

export function HubSettingsPanel({ checkSession }: { checkSession: () => void }) {
  const [section, setSection] = useState<keyof typeof sections>("content");
  const [saved, setSaved] = useState<AdminHubSettings>();
  const [draft, setDraft] = useState<HubSettings>();
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState(false);
  const [restore, setRestore] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pendingFeesCents = /^\d+(?:[.,]\d{1,2})?$/.test(amount.trim())
    ? Math.round(Number(amount.replace(",", ".")) * 100) : 0;

  function accept(data: AdminHubSettings) {
    setSaved(data);
    setDraft(data.settings);
    setAmount((data.settings.fees.amountCents / 100).toFixed(2).replace(".", ","));
    setRestore(undefined);
    setPreview(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest<AdminHubSettings>("hub-settings", { signal: controller.signal }, checkSession)
      .then(data => { if (!controller.signal.aborted) accept(data); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError((cause as Error).message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [checkSession, revision]);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved || !draft) return;
    const change = hubSettingsSchema.safeParse({ ...draft, fees: { ...draft.fees, amountCents: pendingFeesCents } });
    if (restore === undefined && !change.success) {
      setError("Confira os textos obrigatórios, os links HTTPS e o valor e a vigência da UAD.");
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const body = restore === undefined ? { version: saved.version, settings: change.data } : { version: saved.version, restoreId: restore };
      accept(await adminRequest<AdminHubSettings>("hub-settings", patchBody(body), checkSession));
      setNotice(restore === undefined ? "Configurações aplicadas ao Hub." : "Versão restaurada e registrada no histórico.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const changed = draft && saved && (JSON.stringify(draft) !== JSON.stringify(saved.settings) || pendingFeesCents !== saved.settings.fees.amountCents);
  return (
    <div className="hub-admin-panel" aria-busy={loading}>
      <div className="hub-admin-actions">
        {(Object.keys(sections) as (keyof typeof sections)[]).map(id =>
          <button key={id} type="button" className="btn secondary" aria-pressed={id === section}
            onClick={() => { setSection(id); setRestore(undefined); setNotice(""); }}>{sections[id]}</button>)}
        <button type="button" className="btn secondary" disabled={loading} onClick={() => {
          setLoading(true); setError(""); setNotice(""); setRevision(value => value + 1);
        }}>Recarregar versão</button>
      </div>
      {error && <p className="legal-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {loading && !saved && <p role="status">Carregando configurações…</p>}
      {saved && draft && (
        <form onSubmit={event => void apply(event)} className="hub-admin-panel">
          <fieldset disabled={loading} className="hub-admin-panel">
            {section === "content" && <>
              <div className="hub-admin-fields">
                {textIds.map(id => <label key={id} className="field">{textFields[id]}
                  <input type={id === "supportUrl" ? "url" : "text"} maxLength={limits[id]}
                    value={draft[id]} required={id !== "notice" && id !== "supportUrl"}
                    onChange={event => setDraft({ ...draft, [id]: event.target.value })} />
                </label>)}
                {systemIds.map(id => <label key={id} className="field">Descrição de {hubSystems[id].title}
                  <input required maxLength={140} value={draft.descriptions[id]}
                    onChange={event => setDraft({ ...draft, descriptions: { ...draft.descriptions, [id]: event.target.value } })} />
                </label>)}
              </div>
              <div><button type="button" className="btn secondary" aria-expanded={preview}
                onClick={() => setPreview(!preview)}>{preview ? "Fechar prévia" : "Ver prévia da página"}</button></div>
              {preview && <HubLanding settings={draft} preview />}
            </>}
            {section === "tools" && <>
              <div className="hub-admin-fields">
                {(Object.keys(legalTools) as LegalTool[]).map(id => <label key={id} className="field">{legalTools[id]}
                  <select value={draft.tools[id]} onChange={event => setDraft({ ...draft, tools: { ...draft.tools, [id]: event.target.value as ToolState } })}>
                    {(Object.keys(labels) as ToolState[]).map(state => <option key={state} value={state}>{labels[state]}</option>)}
                  </select>
                </label>)}
              </div>
              <p className="legal-intro">Em teste, a calculadora só abre para administradores.</p>
              <div className="hub-admin-panel hub-admin-inline">
                <h3>Referência da UAD</h3>
                <div className="hub-admin-fields">
                  <label className="field">Valor da UAD (R$)<input inputMode="decimal" maxLength={12}
                    value={amount} onChange={event => setAmount(event.target.value)} /></label>
                  <label className="field">Início da vigência<input type="date" value={draft.fees.effectiveFrom || ""}
                    onChange={event => setDraft({ ...draft, fees: { ...draft.fees, effectiveFrom: event.target.value || null } })} /></label>
                  <label className="field">Fonte da referência<input type="url" required maxLength={500} value={draft.fees.source}
                    onChange={event => setDraft({ ...draft, fees: { ...draft.fees, source: event.target.value } })} /></label>
                </div>
                <p className="legal-intro">Valor em vigor {brl(saved.activeFees.amountCents)}
                  {saved.activeFees.effectiveFrom ? ` desde ${day(saved.activeFees.effectiveFrom)}` : ""}.{" "}
                  {pendingFeesCents > 0 ? `Simulação de 5 UAD com o valor informado: ${brl(5 * pendingFeesCents)}.` : "Preencha o valor para simular."}</p>
              </div>
            </>}
            {section === "history" && <>
              {saved.history.length ? <ul className="legal-admin-users">
                {saved.history.map(row => <li key={row.id} className="hub-admin-history">
                  <span><strong>Versão {row.id}</strong>{row.id === saved.version ? " · Em uso" : ""}
                    {row.restoredFrom ? ` · Restaurada da versão ${row.restoredFrom}` : ""}<br />{when(row.createdAt)}{row.createdBy && ` · ${row.createdBy}`}</span>
                  {row.id !== saved.version && <button type="button" className="btn secondary" onClick={() => setRestore(row.id)}>Restaurar</button>}
                </li>)}
              </ul> : <p>As versões aparecerão aqui após a primeira alteração.</p>}
              {restore !== undefined && <div className="hub-admin-inline hub-admin-actions">
                <span>Aplicar novamente a versão {restore}?</span>
                <button type="submit" className="btn primary">Confirmar restauração</button>
                <button type="button" className="btn secondary" onClick={() => setRestore(undefined)}>Cancelar</button>
              </div>}
            </>}
            {section !== "history" && <div><button type="submit" disabled={!changed} className="btn primary">Aplicar configurações</button></div>}
          </fieldset>
        </form>
      )}
    </div>
  );
}
