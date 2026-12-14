const API = "/api/public/legal";

export async function adminRequest<T>(resource: string, options: RequestInit, checkSession: () => void): Promise<T> {
  const response = await fetch(`${API}?resource=${resource}`, { credentials: "same-origin", cache: "no-store", ...options });
  const result = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) checkSession();
  if (!response.ok || !result) throw new Error(result?.error || "Não foi possível concluir a operação.");
  return result as T;
}

export function patchBody(data: unknown): RequestInit {
  return { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});
export const when = (value: string | null) => value ? dateTime.format(new Date(value)) : "—";
export const day = (value: string) => value.split("-").reverse().join("/");
export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
