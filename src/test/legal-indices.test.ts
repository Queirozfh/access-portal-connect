import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLegalIndex, validLegalIndexIds } from "@/lib/legal-indices.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function soapResponse(series: number, observations: [string, string, boolean][]) {
  const rows = observations.map(([month, value, blocked]) => `&lt;ITEM&gt;
    &lt;DATA&gt;${month}&lt;/DATA&gt;&lt;VALOR&gt;${value}&lt;/VALOR&gt;&lt;BLOQUEADO&gt;${blocked}&lt;/BLOQUEADO&gt;
    &lt;/ITEM&gt;`).join("\n");
  return new Response(`<soapenv:Envelope><soapenv:Body><getValoresSeriesXMLReturn xsi:type="soapenc:string">
    &lt;SERIES&gt;&lt;SERIE ID='${series}'&gt;${rows}&lt;/SERIE&gt;&lt;/SERIES&gt;
    </getValoresSeriesXMLReturn></soapenv:Body></soapenv:Envelope>`, { headers: { "Content-Type": "text/xml" } });
}

function aggregateResponse(variable: string, months: Record<string, string | null>, localId = "1") {
  return Response.json([{
    id: variable, resultados: [{ series: [{ localidade: { id: localId, nivel: { id: "N1" } }, serie: months }] }],
  }]);
}

function odataResponse(series: number, values: [string, number][]) {
  return Response.json({
    "@odata.count": values.length,
    value: values.map(([Data, Valor]) => ({ CodigoSerie: series, Data, Valor })),
  });
}

describe("séries oficiais de atualização judicial", () => {
  it("aceita apenas as séries cadastradas e limita as consultas simultâneas", () => {
    expect(validLegalIndexIds(["ipca", "taxa-legal"])).toBe(true);
    expect(validLegalIndexIds(["ipca", "taxa-legal", "selic"])).toBe(true);
    expect(validLegalIndexIds(["ipca", "ipca"])).toBe(false);
    expect(validLegalIndexIds(["ipca", "inpc", "igpm"])).toBe(false);
    expect(validLegalIndexIds(["origem-arbitraria"])).toBe(false);
  });

  it("preserva as competências disponíveis no IBGE e renova o cache em 15 minutos", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(aggregateResponse("63", { "202609": "0.41", "202610": "-", "202611": "0.00" }))
      .mockResolvedValueOnce(aggregateResponse("63", { "202611": "0.00", "202612": "0.20" }));
    vi.stubGlobal("fetch", fetchStub);
    const [first, concurrent] = await Promise.all([loadLegalIndex("ipca"), loadLegalIndex("ipca")]);
    expect(first).toEqual(concurrent);
    expect(first.values).toEqual([["2026-09", 0.41], ["2026-11", 0]]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(fetchStub.mock.calls[0]?.[0]).toContain("/agregados/1737/periodos/all/variaveis/63?localidades=N1%5B1%5D");
    vi.setSystemTime(new Date("2026-12-11T13:15:00Z"));
    expect((await loadLegalIndex("ipca")).last).toBe("2026-12");
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it("consulta a mesma tabela e variável no APISIDRA quando a API de Agregados falha", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(new Response("Serviço indisponível", { status: 503 }))
      .mockResolvedValueOnce(Response.json([
        { D3C: "Mês (Código)", V: "Valor" },
        { D3C: "202610", V: "0.20" },
        { D3C: "202611", V: "0.41" },
      ]))
      .mockResolvedValueOnce(aggregateResponse("44", { "202611": "99.99" }, "33"))
      .mockResolvedValueOnce(new Response("Serviço indisponível", { status: 503 }));
    vi.stubGlobal("fetch", fetchStub);

    expect((await loadLegalIndex("inpc")).values).toEqual([["2026-10", 0.20], ["2026-11", 0.41]]);
    expect(fetchStub.mock.calls[1]?.[0]).toContain("/t/1736/n1/1/v/44/p/all");
    vi.setSystemTime(new Date("2026-12-14T13:15:00Z"));
    await expect(loadLegalIndex("inpc")).rejects.toThrow("Canais oficiais do IBGE indisponíveis");
  });

  it("atualiza a competência fechada da Selic automaticamente na virada do mês de Brasília", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(odataResponse(4390, [["2026-11-01", 0.97], ["2026-12-01", 0.33]]))
      .mockResolvedValueOnce(odataResponse(4390, [["2026-12-01", 0.87], ["2027-01-01", 0.1]]));
    vi.stubGlobal("fetch", fetchStub);
    expect((await loadLegalIndex("selic")).last).toBe("2026-11");
    expect(fetchStub.mock.calls[0]?.[0]).toContain("CodigoSerie%20eq%204390");
    vi.setSystemTime(new Date("2027-01-01T03:10:00Z"));
    expect(await loadLegalIndex("selic")).toMatchObject({ last: "2026-12", values: [["2026-12", 0.87]], channel: "bcb-odata" });
  });

  it("consulta o IPCA nacional no SGS 433 quando ambos os canais do IBGE falham", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(Response.json([{ data: "01/11/2026", valor: "0.36" }]));
    vi.stubGlobal("fetch", fetchStub);
    const observe = vi.fn();

    const feed = await loadLegalIndex("ipca", { force: true, observe });

    expect(fetchStub.mock.calls[2]?.[0]).toContain("bcdata.sgs.433");
    expect(feed.values).toEqual([["2026-11", 0.36]]);
    expect(observe).toHaveBeenCalledWith({ id: "ipca", last: "2026-11", channel: "bcb-bcdata", asOf: feed.asOf });
  });

  it("consulta a mesma série do SGS por SOAP quando o BCData está indisponível", async () => {
    vi.useFakeTimers();
    // Ainda é dezembro em São Paulo, embora o servidor já esteja em janeiro UTC.
    vi.setSystemTime(new Date("2027-01-01T02:30:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response("Application is not available", { status: 503 }))
      .mockResolvedValueOnce(soapResponse(189, [
        ["10/2026", "0.00", false], ["11/2026", "1.24", false],
        ["12/2026", "-0.15", false], ["1/2027", "0.50", false],
        ["9/2026", "8.00", true],
      ]));
    vi.stubGlobal("fetch", fetchStub);

    const feed = await loadLegalIndex("igpm");
    expect(feed.values).toEqual([["2026-10", 0], ["2026-11", 1.24], ["2026-12", -0.15]]);
    expect(await loadLegalIndex("igpm")).toEqual(feed);
    expect(fetchStub).toHaveBeenCalledTimes(3);
    expect(fetchStub.mock.calls[2]?.[0]).toBe("https://www3.bcb.gov.br/wssgs/services/FachadaWSSGS");
    expect(fetchStub.mock.calls[2]?.[1].body).toContain('xsi:type="xsd:long">189</item>');
    expect(fetchStub.mock.calls[2]?.[1].body).toContain("31/12/2026");
  });

  it.each([["ipca", "63", 0.36], ["inpc", "44", 0.41]] as const)("consulta %s pelo banco quando as conexões diretas falham", async (index, variable, rate) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T13:00:00Z"));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const payload = await aggregateResponse(variable, { "202611": String(rate) }).json();
    const readIbgeFallback = vi.fn().mockResolvedValue(payload);

    const feed = await loadLegalIndex(index, { force: true, readIbgeFallback });
    expect(feed).toMatchObject({ last: "2026-11", channel: "ibge-agregados-banco", values: [["2026-11", rate]] });
    expect(readIbgeFallback).toHaveBeenCalledExactlyOnceWith(index);
  });

  it("rejeita outra série na contingência e permite uma nova consulta", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(odataResponse(189, [["2026-11-01", 1.24]]))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(soapResponse(189, [["11/2026", "1.24", false]]))
      .mockResolvedValueOnce(odataResponse(29543, [["2026-12-01", 0.747751]]));
    vi.stubGlobal("fetch", fetchStub);

    await expect(loadLegalIndex("taxa-legal")).rejects.toThrow("Canais oficiais");
    expect((await loadLegalIndex("taxa-legal")).values).toEqual([["2026-12", 0.747751]]);
    expect(fetchStub).toHaveBeenCalledTimes(4);
  });

  it("usa BCData no banco se o OData incompleto falhar, sem SOAP depois do prazo", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-15T03:30:00Z"));
    const fetchStub = vi.fn().mockImplementation(() => Promise.resolve(new Response("", { status: 503 })));
    vi.stubGlobal("fetch", fetchStub);
    const readSgsThroughDatabase = vi.fn()
      .mockResolvedValueOnce({ "@odata.count": 2, value: [{ CodigoSerie: 225, Data: "2019-09-01", Valor: 0.69 }] })
      .mockResolvedValueOnce([{ data: "01/09/2019", valor: "0.68" }]);
    const feed = await loadLegalIndex("ipadi", { force: true, readSgsThroughDatabase });
    expect(feed).toMatchObject({ channel: "bcb-bcdata", values: [["2019-09", 0.69]] });
    expect(readSgsThroughDatabase.mock.calls).toEqual([[225, "odata"], [225, "bcdata"]]);
    await expect(loadLegalIndex("cdi", { force: true })).rejects.toThrow("Canais oficiais");
    expect(fetchStub.mock.calls.every(([url]) => !url.includes("wssgs"))).toBe(true);
  });
});
