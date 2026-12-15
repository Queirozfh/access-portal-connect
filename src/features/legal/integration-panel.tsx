import { useEffect, useState } from "react";
import { adminRequest, when } from "./legal-admin-request";

type IndexStatus = {
  id: string; label: string; code: string; publisher: string; source: string;
  checkedAt: string | null; ok: boolean | null; lastSuccessAt: string | null; lastCompetence: string | null; channel: string | null;
};
type Report = { indices: IndexStatus[]; ok?: boolean; lastCompetence?: string; lastRate?: number; details?: string[] };
const formatCompetence = (value: string | null | undefined) => value?.split("-").reverse().join("/") ?? "—";
const rateFormat = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 8 });
const channelNames: Record<string, string> = {
  "ibge-agregados": "API de Agregados", "ibge-sidra": "APISIDRA",
  "ibge-agregados-banco": "API de Agregados via servidor de contingência",
  "bcb-bcdata": "BCData", "bcb-soap": "SGS por SOAP", "bcb-odata": "SGS por OData",
};

export function IntegrationPanel({ checkSession }: { checkSession: () => void }) {
  const [report, setReport] = useState<Report>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest<Report>("integrations", { signal: controller.signal }, checkSession)
      .then(data => { if (!controller.signal.aborted) setReport(data); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError((cause as Error).message); });
    return () => controller.abort();
  }, [checkSession]);

  async function read(index?: IndexStatus) {
    setPending(index?.id || "list");
    setError("");
    setNotice("");
    try {
      const report = index
        ? await adminRequest<Report>(`integrations&index=${encodeURIComponent(index.id)}`, { method: "POST" }, checkSession)
        : await adminRequest<Report>("integrations", {}, checkSession);
      setReport(report);
      if (index) {
        if (report.ok) {
          const rate = typeof report.lastRate === "number" ? ` · ${rateFormat.format(report.lastRate)}%` : "";
          setNotice(`${index.label}: fonte oficial respondeu. Última competência ${formatCompetence(report.lastCompetence)}${rate}.`);
        }
        else {
          const details = report.details?.join(" · ");
          setNotice(`${index.label}: fontes oficiais indisponíveis nesta consulta.${details ? ` ${details}.` : ""}`);
        }
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally { setPending(""); }
  }

  return (
    <div className="hub-admin-panel" aria-busy={Boolean(pending || (!report && !error))}>
      <div className="legal-admin-head">
        <p>Consultas registradas ao usar a calculadora ou executar um teste.</p>
        <button type="button" className="btn secondary" onClick={() => void read()} disabled={Boolean(pending || (!report && !error))}>Atualizar painel</button>
      </div>
      {error && <p className="legal-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!report && !error && <p role="status">Carregando integrações…</p>}
      {report && <ul className="legal-admin-users" aria-label="Fontes oficiais de índices">
        {report.indices.map(index => (
          <li className="legal-admin-user" key={index.id} id={`index-health-${index.id}`}>
            <div className="legal-admin-identity">
              <strong>{index.label}</strong>
              <span>{index.publisher} · {index.code}{index.channel && ` · ${channelNames[index.channel] || index.channel}`}</span>
              <span>Último teste {when(index.checkedAt)} · Último sucesso {when(index.lastSuccessAt)}</span>
              <span>Última competência {formatCompetence(index.lastCompetence)}</span>
              <a href={index.source} target="_blank" rel="noopener noreferrer">Fonte oficial</a>
            </div>
            <span className="legal-admin-status" data-enabled={index.ok === true} data-failed={index.ok === false}>
              {index.ok === null ? "Sem consulta" : index.ok ? "Respondendo" : "Falha na consulta"}
            </span>
            <button type="button" className="btn secondary" aria-label={`Testar conexão de ${index.label}`}
              disabled={Boolean(pending)} onClick={() => void read(index)}>{pending === index.id ? "Testando…" : "Testar conexão"}</button>
          </li>
        ))}
      </ul>}
    </div>
  );
}
