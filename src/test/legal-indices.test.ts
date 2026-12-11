import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLegalIndex, validLegalIndexIds } from "@/lib/legal-indices.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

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
});
