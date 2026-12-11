type IndexPurpose = "correction" | "legal-interest";
type IndexGroup = "Preços e custos" | "Taxas financeiras" | "Juros legais";

const sgs = (id: string, label: string, code: number, publisher: string,
  group: IndexGroup = "Preços e custos", purpose: IndexPurpose = "correction") => ({
  id, label, group, purpose, publisher, code: "SGS " + code,
  source: "https://www3.bcb.gov.br/sgspub/consultarvalores/consultarValoresSeries.do?method=consultarSeries&series=" + code,
  endpoint: "https://api.bcb.gov.br/dados/serie/bcdata.sgs." + code + "/dados?formato=json&dataInicial=01/07/1994",
  provider: "sgs" as const, closedOnly: code === 4390 || code === 4391,
});

const sidra = (id: string, label: string, table: number, variable: number) => ({
  id, label, group: "Preços e custos" as const, purpose: "correction" as const, publisher: "IBGE / SIDRA",
  code: "SIDRA " + table + " / " + variable, source: "https://sidra.ibge.gov.br/tabela/" + table,
  endpoint: "https://apisidra.ibge.gov.br/values/t/" + table + "/n1/1/v/" + variable + "/p/all",
  provider: "sidra" as const, closedOnly: false,
});

const definitions = [
  sidra("ipca", "IPCA", 1737, 63),
  sidra("inpc", "INPC", 1736, 44),
  sgs("ipca15", "IPCA-15", 7478, "IBGE via Banco Central"),
  sgs("igpm", "IGP-M", 189, "FGV via Banco Central"),
  sgs("igpdi", "IGP-DI", 190, "FGV via Banco Central"),
  sgs("ipcdi", "IPC-DI (IPC-Br)", 191, "FGV via Banco Central"),
  sgs("inccdi", "INCC-DI", 192, "FGV via Banco Central"),
  sgs("ipadi", "IPA-DI", 225, "FGV via Banco Central"),
  sgs("ipcfipe", "IPC-FIPE", 193, "FIPE via Banco Central"),
  sgs("tr", "TR (1º dia do mês)", 7811, "Banco Central", "Taxas financeiras"),
  sgs("selic", "Selic acumulada no mês", 4390, "Banco Central", "Taxas financeiras"),
  sgs("cdi", "CDI acumulado no mês", 4391, "B3 via Banco Central", "Taxas financeiras"),
  sgs("taxa-legal", "Taxa Legal do art. 406 do CC", 29543, "Banco Central", "Juros legais", "legal-interest"),
];
type Definition = (typeof definitions)[number];
const byId = new Map(definitions.map(definition => [definition.id, definition]));
export const legalIndexCatalog = definitions.map(({ id, label, group, purpose, publisher, code, source }) =>
  ({ id, label, group, purpose, publisher, code, source }));

const freshnessMs = 15 * 60_000;
const earliestMonth = "1994-07";
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" });

type MonthlyFeed = {
  id: string;
  asOf: string;
  first: string;
  last: string;
  values: [month: string, ratePercent: number][];
};
const cached = new Map<string, MonthlyFeed>();
const inFlight = new Map<string, Promise<MonthlyFeed>>();

export function validLegalIndexIds(ids: string[]) {
  return ids.length > 0 && ids.length <= 2 && new Set(ids).size === ids.length && ids.every(id => byId.has(id));
}

function previousMonth(month: string) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, number! - 2, 1)).toISOString().slice(0, 7);
}

function normalize(payload: unknown, definition: Definition, now: Date): MonthlyFeed {
  if (!Array.isArray(payload) || payload.length > 2000) throw new Error("Resposta de série inválida");
  const currentMonth = calendar.format(now);
  const newest = definition.closedOnly ? previousMonth(currentMonth) : currentMonth;
  const rows = definition.provider === "sidra" ? payload.slice(1) : payload;
  const values = new Map<string, number>();
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new Error("Linha da série inválida");
    const rawDate = definition.provider === "sidra" ? row.D3C : row.data;
    const match = typeof rawDate === "string" && rawDate.match(definition.provider === "sidra"
      ? /^(\d{4})(0[1-9]|1[0-2])$/
      : /^(?:0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(\d{4})$/);
    if (!match) throw new Error("Competência inválida na fonte");
    const month = definition.provider === "sidra" ? match[1] + "-" + match[2] : match[2] + "-" + match[1];
    if (month < earliestMonth || month > newest) continue;
    const rawValue = definition.provider === "sidra" ? row.V : row.valor;
    // A fonte pode indicar ausência com marcador, não com percentual zero.
    if (rawValue === null || ["-", "...", "X", ""].includes(rawValue)) continue;
    if (typeof rawValue !== "string" || !/^-?\d+(?:[.,]\d{1,8})?$/.test(rawValue)) {
      throw new Error("Percentual inválido na fonte");
    }
    const rate = Number(rawValue.replace(",", "."));
    if (!(rate > -100 && rate <= 100) || (definition.purpose === "legal-interest" && rate < 0)) {
      throw new Error("Percentual fora da unidade esperada");
    }
    if (values.has(month)) throw new Error("Competência duplicada na fonte");
    values.set(month, rate);
  }
  const sorted = Array.from(values, ([month, rate]): [string, number] => [month, rate]).sort(([a], [b]) => a.localeCompare(b));
  if (sorted.length === 0) throw new Error("Fonte sem competências");
  return { id: definition.id, asOf: now.toISOString(), first: sorted[0]![0], last: sorted.at(-1)![0], values: sorted };
}

export async function loadLegalIndex(id: string): Promise<MonthlyFeed> {
  const definition = byId.get(id);
  if (!definition) throw new Error("Série desconhecida");
  const now = new Date();
  const previous = cached.get(id);
  if (previous && now.getTime() - Date.parse(previous.asOf) < freshnessMs) return previous;
  const pending = inFlight.get(id);
  if (pending) return pending;

  const request = (async () => {
    const response = await fetch(definition.endpoint, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Fonte temporariamente indisponível");
    const feed = normalize(await response.json(), definition, now);
    cached.set(id, feed);
    return feed;
  })();
  inFlight.set(id, request);
  try {
    return await request;
  } finally {
    inFlight.delete(id);
  }
}
