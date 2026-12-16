import { historicalRates } from "./legal-reference-history";

type IndexPurpose = "correction" | "legal-interest";
type IndexGroup = "Preços e custos" | "Taxas financeiras" | "Juros legais";

const sgs = (id: string, label: string, code: number, publisher: string,
  group: IndexGroup = "Preços e custos", purpose: IndexPurpose = "correction") => ({
  id, label, group, purpose, publisher, code: "SGS " + code, seriesNumber: code,
  source: "https://www3.bcb.gov.br/sgspub/consultarvalores/consultarValoresSeries.do?method=consultarSeries&series=" + code,
  endpoint: "https://api.bcb.gov.br/dados/serie/bcdata.sgs." + code + "/dados?formato=json&dataInicial=01/07/1994",
  provider: "sgs" as const, closedOnly: code === 4390 || code === 4391,
});

const sidra = (id: string, label: string, table: number, variable: number) => ({
  id, label, group: "Preços e custos" as const, purpose: "correction" as const, publisher: "IBGE / SIDRA",
  code: "SIDRA " + table + " / " + variable, source: "https://sidra.ibge.gov.br/tabela/" + table,
  endpoint: "https://apisidra.ibge.gov.br/values/t/" + table + "/n1/1/v/" + variable + "/p/all",
  aggregateEndpoint: `https://servicodados.ibge.gov.br/api/v3/agregados/${table}/periodos/all/variaveis/${variable}?localidades=N1%5B1%5D`,
  variable,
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
const ipcaSgs = sgs("ipca", "IPCA", 433, "IBGE via Banco Central");
export const ipcaSgsSource = { code: ipcaSgs.code, publisher: ipcaSgs.publisher, source: ipcaSgs.source };
export const legalIndexCatalog = definitions.map(({ id, label, group, purpose, publisher, code, source }) =>
  ({ id, label, group, purpose, publisher, code, source, hasReference: Object.hasOwn(historicalRates, id) }));

const freshnessMs = 15 * 60_000;
const earliestMonth = "1994-07";
const firstSgsDate = "01/07/1994";
const sgsSoapUrl = "https://www3.bcb.gov.br/wssgs/services/FachadaWSSGS";
const sgsODataUrl = "https://www3.bcb.gov.br/sgspub/rest/odata/Valores";
const sgsSoapEnd = "2027-01-15";
const calendar = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

type MonthlyFeed = {
  id: string;
  asOf: string;
  first: string;
  last: string;
  values: [month: string, ratePercent: number][];
  channel: "ibge-agregados" | "ibge-sidra" | "bcb-bcdata" | "bcb-soap" | "bcb-odata" | "ibge-agregados-banco";
};
export type SgsChannel = "odata" | "bcdata";
export type IbgeIndex = "ipca" | "inpc";
type IndexReaders = {
  readIbgeFallback?: (index: IbgeIndex) => Promise<unknown>;
  readSgsThroughDatabase?: (series: number, channel: SgsChannel) => Promise<unknown>;
};
export type IndexObservation = { id: string; asOf: string; last: string | null; channel: MonthlyFeed["channel"] | null };
const cached = new Map<string, MonthlyFeed>();
const inFlight = new Map<string, Promise<MonthlyFeed>>();

export function validLegalIndexIds(ids: string[]) {
  const transition = ids.length === 3 && ["ipca", "selic", "taxa-legal"].every(id => ids.includes(id));
  return ids.length > 0 && (ids.length <= 2 || transition) && new Set(ids).size === ids.length && ids.every(id => byId.has(id));
}

function previousMonth(month: string) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, number! - 2, 1)).toISOString().slice(0, 7);
}

function normalize(payload: unknown, definition: Definition, now: Date, currentMonth: string, channel: MonthlyFeed["channel"]): MonthlyFeed {
  if (!Array.isArray(payload) || payload.length > 2000) throw new Error("Resposta de série inválida");
  const newest = definition.closedOnly ? previousMonth(currentMonth) : currentMonth;
  const values = new Map<string, number>();
  for (const row of payload) {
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
    // O FGV IBRE e o OData confirmam 0,69%. Os canais legados do SGS 225 trazem 0,68%.
    values.set(month, definition.id === "ipadi" && month === "2019-09" && rate === 0.68 ? 0.69 : rate);
  }
  const sorted = Array.from(values, ([month, rate]): [string, number] => [month, rate]).sort(([a], [b]) => a.localeCompare(b));
  if (sorted.length === 0) throw new Error("Fonte sem competências");
  return { id: definition.id, asOf: now.toISOString(), first: sorted[0]![0], last: sorted.at(-1)![0], values: sorted, channel };
}

class IndexHttpError extends Error {
  constructor(readonly status: number) { super(`API HTTP ${status}`); }
}

async function readJson(endpoint: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new IndexHttpError(response.status);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export function indexFailureDetails(error: unknown): string[] {
  if (!(error instanceof AggregateError)) return [];
  return error.errors.map(cause => {
    if (cause instanceof IndexHttpError) return `HTTP ${cause.status}`;
    if (cause instanceof Error && (cause.name === "AbortError" || cause.name === "TimeoutError")) return "tempo limite excedido";
    if (cause instanceof TypeError) return "falha de conexão";
    return "resposta inválida ou indisponível";
  });
}

function parseIbgeAggregate(payload: unknown, variable: number) {
  if (!Array.isArray(payload) || payload.length !== 1 || payload[0]?.id !== String(variable)) {
    throw new Error("Variável divergente na API de Agregados do IBGE");
  }
  const results = payload[0].resultados;
  const series = Array.isArray(results) && results.length === 1 ? results[0]?.series : null;
  const national = series?.[0];
  if (!Array.isArray(series) || series.length !== 1 || national?.localidade?.id !== "1" ||
      national.localidade.nivel?.id !== "N1" || !national.serie ||
      typeof national.serie !== "object" || Array.isArray(national.serie)) {
    throw new Error("Série nacional inválida na API de Agregados do IBGE");
  }
  return Object.entries(national.serie).map(([month, value]) => ({ D3C: month, V: value }));
}

function parseSgsOData(payload: unknown, series: number) {
  if (!payload || typeof payload !== "object" || !("value" in payload) ||
      !Array.isArray(payload.value) || !("@odata.count" in payload) ||
      payload["@odata.count"] !== payload.value.length || "@odata.nextLink" in payload) {
    throw new Error("Série OData incompleta");
  }
  return payload.value.map(row => {
    if (!row || row.CodigoSerie !== series || typeof row.Data !== "string" ||
        !/^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(row.Data) ||
        typeof row.Valor !== "number" || !Number.isFinite(row.Valor)) {
      throw new Error("Competência ou série divergente no OData");
    }
    const [year, month] = row.Data.split("-");
    return { data: `01/${month}/${year}`, valor: String(row.Valor) };
  });
}

function seriesEndpoint(series: number, start: string, end: string) {
  const filter = `CodigoSerie eq ${series} and Data ge ${start} and Data le ${end}`;
  return `${sgsODataUrl}?%24filter=${encodeURIComponent(filter)}&%24orderby=Data%20asc&%24top=2000&%24count=true`;
}

// Nova consulta somente quando a série mensal é renovada. Não altera o cache
// oficial, usado também pelo Admin, pelo cálculo por data e pelos juros legais.
const referenceCache = new WeakMap<MonthlyFeed, Promise<Record<string, number | null>>>();
const firstDailyMonth = "2026-12";

async function dailyFactors(series: number, last: string) {
  const factors = new Map<string, { product: number; count: number }>();
  // Janelas de cinco anos ficam abaixo do limite de 2.000 observações.
  for (let year = 2026; year <= Number(last.slice(0, 4)); year += 5) {
    const start = year === 2026 ? firstDailyMonth + "-01" : year + "-01-01";
    const end = last.slice(0, 4) > String(year + 4) ? (year + 4) + "-12-31"
      : new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5)), 0)).toISOString().slice(0, 10);
    const payload = await readJson(seriesEndpoint(series, start, end));
    if (!payload || typeof payload !== "object" || !("value" in payload) || !Array.isArray(payload.value)
      || !("@odata.count" in payload) || payload["@odata.count"] !== payload.value.length
      || "@odata.nextLink" in payload) throw new Error("Série diária incompleta");
    let previous = "";
    for (const row of payload.value) {
      if (row?.CodigoSerie !== series || typeof row.Data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.Data)
        || row.Data <= previous || row.Data < start || row.Data > end
        || new Date(row.Data).toISOString().slice(0, 10) !== row.Data
        || !Number.isFinite(row.Valor) || row.Valor < 0 || row.Valor > 100) throw new Error("Taxa diária inválida");
      previous = row.Data;
      const month = previous.slice(0, 7);
      const value = factors.get(month) ?? { product: 1, count: 0 };
      value.product *= 1 + row.Valor / 100;
      value.count++;
      factors.set(month, value);
    }
  }
  return factors;
}

async function buildReference(feed: MonthlyFeed) {
  const history = historicalRates[feed.id]!;
  const changes: Record<string, number | null> = {};
  const daily = feed.id === "selic" ? 11 : feed.id === "cdi" ? 12 : null;
  const factors = daily && feed.last >= firstDailyMonth
    ? await dailyFactors(daily, feed.last).catch(() => null) : null;
  for (const [month, rate] of feed.values) {
    const pair = history[month];
    if (pair && rate !== pair[1]) changes[month] = rate === pair[0] ? pair[1] : null;
    if (feed.id === "selic" && month < "1995-02") changes[month] = null;
    if (!daily || month < firstDailyMonth) continue;
    const factor = factors?.get(month);
    const percent = factor && factor.count >= 15 ? (factor.product - 1) * 100 : NaN;
    // Nunca completar um mês parcial com zeros ou com a taxa mensal arredondada.
    if (Number(percent.toFixed(2)) !== rate) changes[month] = null;
    else if (Number(percent.toFixed(6)) !== rate) changes[month] = Number(percent.toFixed(6));
  }
  return changes;
}

export async function withMonthlyReference(feed: MonthlyFeed) {
  if (!Object.hasOwn(historicalRates, feed.id)) return feed;
  const task = referenceCache.get(feed) ?? buildReference(feed);
  referenceCache.set(feed, task);
  return { ...feed, reference: await task };
}

async function readSgsSoap(seriesNumber: number, endDate: string) {
  // Canal oficial de contingência durante a transição anunciada pelo BCB no Comunicado 46.468.
  const response = await fetch(sgsSoapUrl, {
    method: "POST",
    headers: { Accept: "text/xml", "Content-Type": "text/xml; charset=utf-8", SOAPAction: '""' },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    body: `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
      xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:enc="http://schemas.xmlsoap.org/soap/encoding/">
      <soap:Body><sgs:getValoresSeriesXML xmlns:sgs="${sgsSoapUrl}" soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
        <in0 xsi:type="enc:Array" enc:arrayType="xsd:long[1]"><item xsi:type="xsd:long">${seriesNumber}</item></in0>
        <in1 xsi:type="xsd:string">${firstSgsDate}</in1><in2 xsi:type="xsd:string">${endDate}</in2>
      </sgs:getValoresSeriesXML></soap:Body></soap:Envelope>`,
  });
  if (!response.ok) throw new Error("SGS SOAP HTTP " + response.status);
  const text = await response.text();
  if (text.length > 500_000) throw new Error("Resposta SGS SOAP longa demais");

  // O serviço encapsula o XML da série como texto escapado dentro do envelope SOAP.
  const result = text.match(/<getValoresSeriesXMLReturn\b[^>]*>([\s\S]*?)<\/getValoresSeriesXMLReturn>/)?.[1];
  const series = result?.match(/&lt;SERIES&gt;\s*&lt;SERIE ID='(\d+)'&gt;([\s\S]*?)&lt;\/SERIE&gt;\s*&lt;\/SERIES&gt;/);
  if (!series || series[1] !== String(seriesNumber)) throw new Error("Série divergente na resposta SGS SOAP");
  const items = series[2]!.trim().split(/\s*&lt;\/ITEM&gt;\s*/);
  if (items.pop() !== "") throw new Error("Resposta SGS SOAP incompleta");
  return items.flatMap(item => {
    const observation = item.match(/^&lt;ITEM&gt;\s*&lt;DATA&gt;(\d{1,2})\/(\d{4})&lt;\/DATA&gt;\s*&lt;VALOR&gt;([^&]*)&lt;\/VALOR&gt;\s*&lt;BLOQUEADO&gt;(true|false)&lt;\/BLOQUEADO&gt;$/);
    if (!observation) throw new Error("Competência inválida na resposta SGS SOAP");
    const [, month, year, value, blocked] = observation;
    return blocked === "true" ? [] : [{ data: "01/" + month!.padStart(2, "0") + "/" + year, valor: value }];
  });
}

async function refreshIndex(definition: Definition, now: Date, readers?: IndexReaders) {
  const parts = calendar.formatToParts(now);
  const year = parts.find(part => part.type === "year")!.value;
  const month = parts.find(part => part.type === "month")!.value;
  const day = parts.find(part => part.type === "day")!.value;
  const currentMonth = year + "-" + month;
  if (definition.provider === "sidra") {
    try {
      const payload = await readJson(definition.aggregateEndpoint);
      return normalize(parseIbgeAggregate(payload, definition.variable), definition, now, currentMonth, "ibge-agregados");
    } catch (primaryFailure) {
      try {
        const rows = await readJson(definition.endpoint);
        if (!Array.isArray(rows)) throw new Error("Resposta APISIDRA inválida");
        return normalize(rows.slice(1), definition, now, currentMonth, "ibge-sidra");
      } catch (fallbackFailure) {
        const failures = [primaryFailure, fallbackFailure];
        if (definition.id === "ipca") {
          try {
            return normalize(await readJson(ipcaSgs.endpoint), ipcaSgs, now, currentMonth, "bcb-bcdata");
          } catch (sgsFailure) {
            failures.push(sgsFailure);
          }
        }
        if (readers?.readIbgeFallback && (definition.id === "ipca" || definition.id === "inpc")) {
          try {
            const payload = await readers.readIbgeFallback(definition.id);
            return normalize(parseIbgeAggregate(payload, definition.variable), definition, now, currentMonth, "ibge-agregados-banco");
          } catch (databaseFailure) {
            failures.push(databaseFailure);
          }
        }
        throw new AggregateError(failures, "Canais oficiais do IBGE indisponíveis");
      }
    }
  }

  const today = `${currentMonth}-${day}`;
  const series = definition.seriesNumber;
  const channels: [MonthlyFeed["channel"], () => Promise<unknown>][] = [];
  if (readers?.readSgsThroughDatabase) {
    const read = readers.readSgsThroughDatabase;
    channels.push(["bcb-odata", async () => parseSgsOData(await read(series, "odata"), series)]);
  }
  channels.push(["bcb-odata", async () => parseSgsOData(await readJson(seriesEndpoint(series, "1994-07-01", today)), series)]);
  if (readers?.readSgsThroughDatabase) {
    const read = readers.readSgsThroughDatabase;
    channels.push(["bcb-bcdata", () => read(series, "bcdata")]);
  }
  channels.push(["bcb-bcdata", () => readJson(definition.endpoint)]);
  if (today < sgsSoapEnd) {
    channels.push(["bcb-soap", () => readSgsSoap(series, [day, month, year].join("/"))]);
  }
  const failures: unknown[] = [];
  for (const [channel, read] of channels) {
    try {
      return normalize(await read(), definition, now, currentMonth, channel);
    } catch (failure) {
      failures.push(failure);
    }
  }
  throw new AggregateError(failures, "Canais oficiais do SGS indisponíveis");
}

export async function loadLegalIndex(id: string, options?: IndexReaders & {
  force?: boolean;
  observe?: (observation: IndexObservation) => Promise<void>;
}): Promise<MonthlyFeed> {
  const definition = byId.get(id);
  if (!definition) throw new Error("Série desconhecida");
  const now = new Date();
  const previous = cached.get(id);
  if (!options?.force && previous && now.getTime() - Date.parse(previous.asOf) < freshnessMs) return previous;
  const pending = inFlight.get(id);
  if (pending) return pending;

  const request = refreshIndex(definition, now, options).then(async (feed) => {
    cached.set(id, feed);
    await options?.observe?.({ id, asOf: feed.asOf, last: feed.last, channel: feed.channel });
    return feed;
  }, async error => {
    // Uma verificação que falhou deve impedir o reaproveitamento de uma resposta anterior.
    cached.delete(id);
    await options?.observe?.({ id, asOf: now.toISOString(), last: null, channel: null });
    throw error;
  });
  inFlight.set(id, request);
  try {
    return await request;
  } finally {
    inFlight.delete(id);
  }
}
