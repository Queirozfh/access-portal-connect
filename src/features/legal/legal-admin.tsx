import { useEffect, useState } from "react";

const ADMIN_API = "/api/public/legal?resource=admin";

type LegalUser = {
  id: string;
  email: string;
  name: string;
  enabled: boolean;
  isAdmin: boolean;
  suspended: boolean;
};

type UsersPage = { page: number; nextPage: number | null; users: LegalUser[] };

async function adminRequest<T>(url: string, options: RequestInit, checkSession: () => void): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
  const result = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) checkSession();
  if (!response.ok || !result) throw new Error(result?.error || "Não foi possível concluir a operação.");
  return result as T;
}

export function LegalAdmin({ checkSession }: { checkSession: () => void }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<UsersPage>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest<UsersPage>(`${ADMIN_API}&page=${page}`, { signal: controller.signal }, checkSession)
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Não foi possível carregar as contas.");
      });
    return () => controller.abort();
  }, [checkSession, page, revision]);

  function load(nextPage: number) {
    setError("");
    setNotice("");
    setData(undefined);
    setPage(nextPage);
    setRevision((value) => value + 1);
  }

  async function changeGrant(user: LegalUser) {
    setPending(user.id);
    setError("");
    setNotice("");
    try {
      const { enabled } = await adminRequest<{ enabled: boolean }>(ADMIN_API, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: user.id, enabled: !user.enabled }),
      }, checkSession);
      setData((current) => current && ({
        ...current,
        users: current.users.map((row) => row.id === user.id ? { ...row, enabled } : row),
      }));
      setNotice(`Acesso ${enabled ? "liberado" : "revogado"} para ${user.name || user.email}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível atualizar a permissão.");
    } finally {
      setPending("");
    }
  }

  return (
    <section className="card legal-admin" aria-labelledby="legal-admin-title" aria-busy={Boolean(pending || (!data && !error))}>
      <div className="legal-admin-head">
        <div>
          <h2 id="legal-admin-title">Admin Jurídico</h2>
          <p>Libere ou revogue o acesso individual às Calculadoras Jurídicas.</p>
        </div>
        <button type="button" className="btn secondary" disabled={Boolean(pending || (!data && !error))} onClick={() => load(page)}>Atualizar</button>
      </div>
      {error && <p className="legal-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data && !error && <p role="status">Carregando contas…</p>}
      {data && (
        <>
          {data.users.length ? (
            <ul className="legal-admin-users" aria-label="Contas cadastradas">
              {data.users.map((user) => (
                <li key={user.id} className="legal-admin-user">
                  <div className="legal-admin-identity">
                    <strong>{user.name || user.email || "Conta sem e-mail"}</strong>
                    {user.name && user.email && <span>{user.email}</span>}
                  </div>
                  <span className="legal-admin-status" data-enabled={Boolean(!user.suspended && (user.isAdmin || user.enabled))}>
                    {user.suspended ? "Conta suspensa" : user.isAdmin ? "Administrador" : user.enabled ? "Liberado" : "Sem acesso"}
                  </span>
                  {!user.isAdmin && (!user.suspended || user.enabled) && (
                    <button type="button" className={`btn ${user.enabled ? "secondary" : "primary"}`}
                      aria-label={`${user.enabled ? "Revogar" : "Liberar"} acesso de ${user.email || user.name || "conta sem e-mail"}`}
                      disabled={Boolean(pending)} onClick={() => void changeGrant(user)}>
                      {pending === user.id ? "Salvando…" : user.enabled ? "Revogar acesso" : "Liberar acesso"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p>Nenhuma conta nesta página.</p>}
          <nav className="legal-admin-pagination" aria-label="Páginas de contas">
            <button type="button" className="btn secondary" disabled={page === 1 || Boolean(pending)} onClick={() => load(page - 1)}>Anterior</button>
            <span>Página {page}</span>
            <button type="button" className="btn secondary" disabled={!data.nextPage || Boolean(pending)} onClick={() => load(page + 1)}>Próxima</button>
          </nav>
        </>
      )}
    </section>
  );
}
