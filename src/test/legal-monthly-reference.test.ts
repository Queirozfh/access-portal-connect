import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { legalIndexCatalog, withMonthlyReference } from "@/lib/legal-indices.server";

const engine = new Function(readFileSync("src/assets/legal/debt-engine.js", "utf8") + "\nreturn legalDebt;")();
const scenario = {
  method: "official", calculationMode: "monthly", referenceSource: "reference", referenceMonth: "2026-11",
  credits: [{ date: "2026-01-01", value: "10000,00", kind: "principal" }], payments: [],
  monthlyCharges: { compensatory: {}, moratory: {} },
};

async function indexFor(id: string, values: [string, number][]) {
  const feed = await withMonthlyReference({
    id, values, first: values[0]![0], last: values.at(-1)![0],
    asOf: "2026-12-16T12:00:00Z", channel: "bcb-odata",
  });
  return { ...legalIndexCatalog.find(index => index.id === id)!, feed };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("tabela mensal de referência", () => {
  // Entrada: percentuais mensais oficiais. Saída: R$ 10 mil acumulados de janeiro
  // a outubro de 2026, em centavos, com os fatores da consulta de 16/12/2026.
  it.each<[string, number[], number]>([
    ["igpm", [0.41, -0.73, 0.52, 2.73, 0.84, -0.5, -1.16, -0.22, 1.57, 1.47], 1049736],
    ["igpdi", [0.2, -0.84, 1.14, 2.41, 0.87, -0.79, -0.86, 0.06, 1.5, 1.15], 1048886],
    ["inccdi", [0.72, 0.28, 0.54, 1, 0.88, 0.78, 0.61, 0.66, 0.22, 0.37], 1062248],
    ["ipadi", [0, -1.21, 1.38, 3.09, 0.95, -1.36, -1.31, 0.1, 1.95, 1.52], 1051205],
    ["tr", [0.1718, 0.1207, 0.1735, 0.1679, 0.1687, 0.1709, 0.1729, 0.1693, 0.169, 0.1616], 1016585],
    ["selic", [1.16, 1, 1.21, 1.09, 1.07, 1.12, 1.22, 1.09, 1.08, 1.07], 1116911],
    ["cdi", [1.16, 1, 1.21, 1.09, 1.07, 1.12, 1.22, 1.09, 1.08, 1.07], 1116911],
    ["ipca", [0.33, 0.7, 0.88, 0.67, 0.58, 0.16, 0.07, -0.32, 0.82, 0.14], 1040968],
    ["inpc", [0.39, 0.56, 0.91, 0.81, 0.65, 0.14, -0.01, -0.32, 0.82, 0.22], 1042415],
    ["ipca15", [0.2, 0.84, 0.44, 0.89, 0.62, 0.41, 0.06, -0.4, 0.7, 0.32], 1041486],
    ["ipcdi", [0.59, -0.14, 0.67, 0.88, 0.6, 0.36, -0.08, -0.37, 0.67, 0.32], 1035477],
    ["ipcfipe", [0.21, 0.25, 0.59, 0.4, 0.45, 0.18, -0.03, 0.01, 0.51, 0.44], 1030491],
  ])("confere o acumulado de %s sem incluir o mês de referência", async (id, rates, expected) => {
    const index = await indexFor(id, rates.map((rate, i) => ["2026-" + String(i + 1).padStart(2, "0"), rate]));
    const result = engine.calculate({ ...scenario, index });
    expect(result.appliedRates.size).toBe(10);
    expect(result.balance).toBe(expected);
    expect(result.rows.at(-1).balance).toBe(expected);
    expect(engine.csv(result)).toContain('"Saldo atualizado";' + (expected / 100).toFixed(2).replace(".", ","));
  });

  it("confere a Taxa Legal como juros simples no mesmo intervalo", async () => {
    const rates = [0.96751, 0.962232, 0.155714, 0.768672, 0.198293, 0.450641, 0.706607, 1.154527, 1.499119, 0.37902];
    const statutoryIndex = await indexFor("taxa-legal", rates.map((rate, i) => ["2026-" + String(i + 1).padStart(2, "0"), rate]));
    const result = engine.calculate({ ...scenario, method: "none", statutoryIndex,
      monthlyCharges: { compensatory: {}, moratory: { type: "historical" } } });
    expect(result.balance).toBe(1072423);
    expect(result.appliedLegalRates.size).toBe(10);
  });

  it.each<[string, string, number, number]>([
    ["igpm", "1994-07", 4.33, 40], ["igpm", "1994-08", 3.94, 7.56],
    ["igpdi", "1994-07", 5.47, 24.71], ["inccdi", "2016-12", 0.34, 0.35],
    ["ipadi", "2006-03", -0.81, -0.82], ["ipadi", "2022-08", -0.64, -0.63],
    ["tr", "1994-07", 5.03, 5.026152], ["selic", "1995-03", 4.26, 2.6],
    ["selic", "2008-12", 1.12, 1.01124093], ["cdi", "2018-01", 0.58, 0.556795],
  ])("separa referência e série oficial de %s em %s na memória e no CSV", async (id, month, base, expected) => {
    const index = await indexFor(id, [[month, base]]);
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10);
    const input = { ...scenario, index, end, referenceMonth: end.slice(0, 7), monthlyBasis: "closed", interestRate: "0",
      credits: [{ ...scenario.credits[0], date: month + "-01" }] };
    const result = engine.calculate(input);
    expect(result.appliedRates.get(month)).toBeCloseTo(expected / 100, 12);
    expect(engine.csv(result)).toContain('"' + month + '";' + String(expected).replace(".", ",") + ";" + String(base).replace(".", ","));
    expect(engine.calculate({ ...input, referenceSource: "official" }).appliedRates.get(month)).toBe(base / 100);
    expect(engine.calculate({ ...input, calculationMode: "daily" }).appliedRates.get(month)).toBe(base / 100);
    expect(index.feed.values).toEqual([[month, base]]);
  });

  it("não sobrescreve revisões nem inventa taxas sem observação oficial", async () => {
    const index = await indexFor("igpm", [["1994-07", 4.34]]);
    expect(index.feed).toMatchObject({ reference: { "1994-07": null } });
    const input = { ...scenario, index, referenceMonth: "1994-09",
      credits: [{ ...scenario.credits[0], date: "1994-07-01" }] };
    expect(() => engine.calculate(input)).toThrow("Sem referência mensal validada para 1994-07");
    expect(() => engine.calculate({ ...input, referenceSource: "official" })).toThrow("não publicou a competência 1994-08");
  });

  it.each([["selic", 11], ["cdi", 12]] as const)("acumula %s em novas competências fechadas", async (id, code) => {
    const value = Array.from({ length: 19 }, (_, i) => ({
      CodigoSerie: code, Data: "2026-12-" + String(i + 1).padStart(2, "0"), Valor: 0.050788,
    }));
    const fetchStub = vi.fn().mockResolvedValue(Response.json({ "@odata.count": value.length, value }));
    vi.stubGlobal("fetch", fetchStub);
    const feed: Parameters<typeof withMonthlyReference>[0] = { id, first: "2026-12", last: "2026-12",
      values: [["2026-12", 0.97]], channel: "bcb-odata", asOf: "2027-01-02T12:00:00Z" };
    const [first, concurrent] = await Promise.all([withMonthlyReference(feed), withMonthlyReference(feed)]);
    expect(fetchStub.mock.calls[0]?.[0]).toContain("CodigoSerie%20eq%20" + code);
    expect(first).toMatchObject({ reference: { "2026-12": 0.969396 } });
    expect(concurrent).toEqual(first);
    expect(await withMonthlyReference(feed)).toEqual(first);
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });

  it("não estende a referência da Selic ao período anterior a fevereiro de 1995", async () => {
    const index = await indexFor("selic", [["1995-01", 3.37], ["1995-02", 3.25]]);
    const input = { ...scenario, index, referenceMonth: "1995-03", credits: [{ ...scenario.credits[0], date: "1995-01-01" }] };
    expect(() => engine.calculate(input)).toThrow("Sem referência mensal validada para 1995-01");
    expect(engine.calculate({ ...input, referenceSource: "official" }).balance).toBe(1067295);
  });

  it("isola a falha diária sem alterar as competências anteriores ou o dado mensal oficial", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ "@odata.count": 20, value: [] })));
    const index = await indexFor("cdi", [["2026-11", 0.97], ["2026-12", 1]]);
    expect(index.feed).toMatchObject({ reference: { "2026-11": 0.969396, "2026-12": null } });
    const input = { ...scenario, index, referenceMonth: "2027-01", credits: [{ ...scenario.credits[0], date: "2026-12-01" }] };
    expect(() => engine.calculate(input)).toThrow("Sem referência mensal validada");
    expect(engine.calculate({ ...input, referenceSource: "official" }).balance).toBe(1010000);
  });
});
