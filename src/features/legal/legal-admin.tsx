import { AdminPasswordGate } from './admin-password-gate';
import { useEffect, useState, type FormEvent } from "react";
import { brasiliaDate } from "@/lib/hub-settings";
import type { legalAccountEntitlement } from "@/lib/legal-entitlement";
import { adminRequest, day, patchBody, when } from "./legal-admin-request";
import { HubSettingsPanel } from "./hub-settings-panel";
import { IntegrationPanel } from "./integration-panel";

type LegalGrant = ReturnType<typeof legalAccountEntitlement>;
type LegalUser = { id: string; email: string; name: string; grant: LegalGrant; isAdmin: boolean; suspended: boolean };
type UsersPage = { page: number; nextPage: number | null; users: LegalUser[] };
type Section = "access" | "settings" | "integrations";

const statusLabels = { active: "Liberado", expired: "Vencido", revoked: "Revogado", none: "Sem liberação" };

export function LegalAdmin(props: { checkSession: () => void; initialSection?: Section; scope?: "calculators" | "agenda" }) {
  return <AdminPasswordGate><LegalAdminContents {...props} /></AdminPasswordGate>;
}

function LegalAdminContents({
  checkSession, initialSection = "access", scope = "calculators",
}: { checkSession: () => void; initialSection?: Section; scope?: "calculators" | "agenda" }) {
  const [section, setSection] = useState<Section>(initialSection);
  return (
    <section className="card legal-admin" aria-labelledby="legal-admin-title">
      <header className="legal-admin-head">
        <h2 id="legal-admin-title">Admin Jurídico</h2>
        <nav aria-label="Áreas do Admin" className="hub-admin-actions">
          {([["access", "Acessos"], ["settings", "Configurações"], ["integrations", "Integrações"]] as const).map(([id, label]) => (
            <button type="button" className={section === id ? "btn primary" : "btn secondary"} key={id}
              aria-pressed={section === id} onClick={() => setSection(id)}>{label}</button>
          ))}
        </nav>
      </header>
      {section === "access" && <AccessPanel checkSession={checkSession} resource={scope === "agenda" ? "agenda-admin" : "admin"} />}
      {section === "settings" && <HubSettingsPanel checkSession={checkSession} />}
      {section === "integrations" && <IntegrationPanel checkSession={checkSession} />}
    </section>
  );
}

function AccessPanel({ checkSession, resource }: { checkSession: () => void; resource: string }) {
  const [search, setSearch] = useState("");
  const [{ page, query, revision }, setRequest] = useState({ page: 1, query: "", revision: 0 });
  const [data, setData] = useState<UsersPage>();
  const [editing, setEditing] = useState<{ id: string; revoke: boolean }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), q: query });
    void adminRequest<UsersPage>(`${resource}&${params}`, { signal: controller.signal }, checkSession)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(String((cause as Error).message)); });
    return () => controller.abort();
  }, [page, query, revision, checkSession, resource]);

  function load(nextPage: number, nextQuery = query) {
    setError("");
    setNotice("");
    setEditing(undefined);
    setData(undefined);
    setRequest(current => ({ page: nextPage, query: nextQuery, revision: current.revision + 1 }));
  }

  async function saveGrant(event: FormEvent<HTMLFormElement>, user: LegalUser, revoke: boolean) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError("");
    setNotice("");
    setPending(true);
    try {
      const { grant } = await adminRequest<{ grant: LegalGrant }>(resource, patchBody({
        id: user.id, enabled: !revoke, validUntil: fields.get("validUntil") || null, reason: fields.get("reason"),
      }), checkSession);
      setData(current => current && ({ ...current, users: current.users.map(row => row.id === user.id ? { ...row, grant } : row) }));
      setEditing(undefined);
      setNotice(`Acesso ${revoke ? "revogado" : "atualizado"} para ${user.name || user.email}.`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally { setPending(false); }
  }

  return (
    <div className="hub-admin-panel" aria-busy={pending || (!data && !error)}>
      <form className="hub-admin-actions" onSubmit={event => { event.preventDefault(); load(1, search.trim()); }}>
        <input type="search" aria-label="Nome ou e-mail" placeholder="Nome ou e-mail" value={search}
          maxLength={120} onChange={event => setSearch(event.target.value)} />
        <button type="submit" className="btn primary" disabled={pending}>Buscar</button>
        <button type="button" className="btn secondary" disabled={pending} onClick={() => load(page)}>Atualizar</button>
      </form>
      {error && <p className="legal-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data && !error && <p role="status">Carregando contas…</p>}
      {data && <>
        {data.users.length ? <ul className="legal-admin-users" aria-label="Contas cadastradas">
          {data.users.map(user => (
            <li key={user.id} className="legal-admin-user">
              <div className="legal-admin-identity">
                <strong>{user.name || user.email || "Conta sem e-mail"}</strong>
                {user.name && user.email && <span>{user.email}</span>}
                {user.grant.validUntil && <span>Válido até {day(user.grant.validUntil)}, inclusive</span>}
                {(user.grant.reason || user.grant.enabled) && <span>
                  {user.grant.reason || "Concessão administrativa anterior"}{user.grant.changedAt ? ` · ${when(user.grant.changedAt)}` : ""}
                </span>}
              </div>
              <span className="legal-admin-status" data-enabled={!user.suspended && (user.isAdmin || user.grant.enabled)}>
                {user.suspended ? "Conta suspensa" : user.isAdmin ? "Administrador" : statusLabels[user.grant.status]}
              </span>
              {!user.isAdmin && <div className="hub-admin-actions">
                {!user.suspended && <button type="button" className="btn secondary" disabled={pending}
                  onClick={() => setEditing({ id: user.id, revoke: false })}>{user.grant.enabled ? "Alterar acesso" : "Liberar acesso"}</button>}
                {["active", "expired"].includes(user.grant.status) && <button type="button" className="btn secondary" disabled={pending}
                  onClick={() => setEditing({ id: user.id, revoke: true })}>Revogar</button>}
              </div>}
              {editing?.id === user.id && <form key={String(editing.revoke)} className="hub-admin-inline hub-admin-panel"
                onSubmit={event => void saveGrant(event, user, editing.revoke)}>
                <fieldset className="hub-admin-fields" disabled={pending}>
                  {!editing.revoke && <label className="field">Válido até<input type="date" name="validUntil" min={brasiliaDate()}
                    defaultValue={user.grant.enabled ? user.grant.validUntil ?? "" : ""} /><small>Em branco, o acesso fica sem prazo.</small></label>}
                  <label className="field">Motivo<input type="text" name="reason" required maxLength={400} /></label>
                </fieldset>
                <div className="hub-admin-actions">
                  <button type="submit" className="btn primary" disabled={pending}>{editing.revoke ? "Confirmar revogação" : "Salvar acesso jurídico"}</button>
                  <button type="button" className="btn secondary" disabled={pending} onClick={() => setEditing(undefined)}>Cancelar</button>
                </div>
              </form>}
            </li>
          ))}
        </ul> : <p>Nenhuma conta encontrada.</p>}
        {(page > 1 || data.nextPage) && <nav className="legal-admin-pagination" aria-label="Páginas de contas">
          <button type="button" className="btn secondary" disabled={page === 1 || pending} onClick={() => load(page - 1)}>Anterior</button>
          <span>Página {page}</span>
          <button type="button" className="btn secondary" disabled={!data.nextPage || pending} onClick={() => load(data.nextPage!)}>Próxima</button>
        </nav>}
      </>}
    </div>
  );
}
