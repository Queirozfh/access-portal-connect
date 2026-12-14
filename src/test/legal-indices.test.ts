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

describe("séries oficiais de atualização judicial", () => {
  it("aceita apenas as séries cadastradas e limita as consultas simultâneas", () => {
    expect(validLegalIndexIds(["ipca", "taxa-legal"])).toBe(true);
    expect(validLegalIndexIds(["ipca", "ipca"])).toBe(false);
    expect(validLegalIndexIds(["ipca", "inpc", "igpm"])).toBe(false);
    expect(validLegalIndexIds(["origem-arbitraria"])).toBe(false);
  });

  it("preserva as competências disponíveis no SIDRA e renova o cache em 15 minutos", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(Response.json([
        { "D3C": "Mês (Código)", "V": "Valor" },
        { "D3C": "202609", "V": "0.41" },
        { "D3C": "202610", "V": "-" },
        { "D3C": "202611", "V": "0.00" },
      ]))
      .mockResolvedValueOnce(Response.json([
        { "D3C": "Mês (Código)", "V": "Valor" },
        { "D3C": "202611", "V": "0.00" },
        { "D3C": "202612", "V": "0.20" },
      ]));
    vi.stubGlobal("fetch", fetchStub);
    const [first, concurrent] = await Promise.all([loadLegalIndex("ipca"), loadLegalIndex("ipca")]);
    expect(first).toEqual(concurrent);
    expect(first.values).toEqual([["2026-09", 0.41], ["2026-11", 0]]);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(fetchStub.mock.calls[0]?.[0]).toContain("/t/1737/n1/1/v/63/");
    vi.setSystemTime(new Date("2026-12-11T13:15:00Z"));
    expect((await loadLegalIndex("ipca")).last).toBe("2026-12");
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it("exclui a Selic mensal ainda em formação e não trata registros duplicados como válidos", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T13:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(Response.json([
        { data: "01/11/2026", valor: "0.97" }, { data: "01/12/2026", valor: "0.33" },
      ]))
      .mockResolvedValueOnce(Response.json([
        { data: "01/11/2026", valor: "0.97" }, { data: "02/11/2026", valor: "0.50" },
      ]));
    vi.stubGlobal("fetch", fetchStub);
    expect((await loadLegalIndex("selic")).last).toBe("2026-11");
    expect(fetchStub.mock.calls[0]?.[0]).toContain("sgs.4390");
    await expect(loadLegalIndex("cdi")).rejects.toThrow("duplicada");
  });

  it("consulta a mesma série do SGS por SOAP quando o BCData está indisponível", async () => {
    vi.useFakeTimers();
    // Ainda é dezembro em São Paulo, embora o servidor já esteja em janeiro UTC.
    vi.setSystemTime(new Date("2027-01-01T02:30:00Z"));
    const fetchStub = vi.fn()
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
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(fetchStub.mock.calls[1]?.[0]).toBe("https://www3.bcb.gov.br/wssgs/services/FachadaWSSGS");
    expect(fetchStub.mock.calls[1]?.[1].body).toContain('xsi:type="xsd:long">189</item>');
    expect(fetchStub.mock.calls[1]?.[1].body).toContain("31/12/2026");
  });

  it("rejeita outra série na contingência e permite uma nova consulta", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T12:00:00Z"));
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(soapResponse(189, [["11/2026", "1.24", false]]))
      .mockResolvedValueOnce(Response.json([{ data: "01/12/2026", valor: "0.747751" }]));
    vi.stubGlobal("fetch", fetchStub);

    await expect(loadLegalIndex("taxa-legal")).rejects.toThrow("Canais oficiais");
    expect((await loadLegalIndex("taxa-legal")).values).toEqual([["2026-12", 0.747751]]);
    expect(fetchStub).toHaveBeenCalledTimes(3);
  });
});
