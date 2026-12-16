import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { legalIndexCatalog } from "@/lib/legal-indices.server";

const read = (file: string) => readFileSync("src/assets/legal/" + file, "utf8");
const engine = new Function(read("debt-engine.js") + "\nreturn legalDebt;")();
const feed = (id: string, values: [string, number][]) => ({
  ...legalIndexCatalog.find(index => index.id === id)!,
  feed: { id, values, asOf: "2026-12-11T14:00:00Z", first: values[0]![0], last: values.at(-1)![0] },
});
const portalScript = "const legalIndices = " + JSON.stringify(legalIndexCatalog) + ";\n" +
  read("debt-engine.js") + read("debt-calculator.js") + read("workbench.js");
const scenario = {
  end: "2026-03-02", method: "none", interestRate: "1", interestStart: "2026-01-01",
  paymentOrder: "interest", include523: true, deadline: "2026-02-20",
  credits: [{ date: "2026-01-01", value: "R$ 1.000,00", kind: "principal" }],
  payments: [
    { date: "2026-02-25", value: "100,00", note: "Pagamento após o prazo" },
    { date: "2026-01-31", value: "410,00", note: "Pagamento no prazo" },
  ],
};

describe("atualização de débitos judiciais", () => {
  it("calcula juros e abatimentos por data e preserva a base do art. 523 após o prazo", () => {
    const result = engine.calculate(scenario);
    expect(result.balance).toBe(62664);
    expect(result.outstanding).toEqual({ capital: 50500, interest: 84, penalty: 6040, attorneyFee: 6040 });
    expect(result.totals).toEqual({
      correction: 0, interest: 1584, payments: 51000, excess: 0, penalty: 6040, attorneyFee: 6040,
    });
    expect(result.rows.at(-1)?.balance).toBe(result.balance);
  });

  it("considera o pagamento no último dia e aguarda o término do prazo", () => {
    const payments = [{ date: "2026-02-20", value: "300,00" }];
    const base = { ...scenario, interestRate: "0", payments };
    expect(engine.calculate({ ...base, end: "2026-02-20" }).balance).toBe(70000);
    expect(engine.calculate({ ...base, end: "2026-02-21" }).totals.penalty).toBe(7000);
    const settled = engine.calculate({
      ...base, payments: [{ date: "2026-02-20", value: "1.010,00" }],
    });
    expect(settled.balance).toBe(0);
    expect(settled.totals.excess).toBe(1000);
  });

  it("compõe índices mensais, aceita zero explícito e exige cobertura das competências", () => {
    const data = {
      end: "2024-03-01", method: "series", source: "Tabela do processo", interestRate: "0", include523: false,
      credits: [{ date: "2024-01-01", value: "1000.00", kind: "principal" }], payments: [],
    };
    expect(engine.calculate({ ...data, series: "2024-01;10\n2024-02;2" }).balance).toBe(112200);
    expect(engine.calculate({ ...data, series: "2024-01;0\n2024-02;-2" }).balance).toBe(98000);
    expect(() => engine.calculate({ ...data, series: "2024-01;0" })).toThrow("2024-02");
    expect(() => engine.calculate({ ...data, series: "2024-01;0\n2024-01;2" })).toThrow("repetida");
  });

  it("aplica a taxa mensal fixa e os juros simples sobre o capital corrigido", () => {
    const result = engine.calculate({
      ...scenario, end: "2026-01-31", method: "fixed", fixedRate: "3", include523: false, payments: [],
    });
    const reference = Array.from({ length: 30 }, (_, offset) => 100_000 * 1.03 ** (offset / 30) / 3000)
      .reduce((total, value) => total + value, 0);
    expect(result.totals.correction).toBe(3000);
    expect(result.totals.interest).toBe(Math.round(reference));
  });

  it("aplica os índices oficiais por competência e exige dados se o mês final for apropriado", () => {
    const data = {
      ...scenario, end: "2026-03-11", method: "official", interestRate: "0", include523: false, payments: [],
      index: feed("ipca", [["2026-01", 2], ["2026-02", 1]]),
    };
    const closed = engine.calculate({ ...data, monthlyBasis: "closed" });
    expect(closed.balance).toBe(103020);
    expect(engine.csv(closed)).toContain("SIDRA 1737 / 63");
    expect(engine.csv(closed)).toContain("https://sidra.ibge.gov.br/tabela/1737");
    expect(() => engine.calculate({ ...data, monthlyBasis: "pro-rata" })).toThrow("não publicou a competência 2026-03");
  });

  it("calcula a Taxa Legal por dias corridos e aplica juros sobre o valor corrigido", () => {
    const legalInterest = feed("taxa-legal", [["2026-01", 1], ["2026-02", 1]]);
    const base = { ...scenario, legalInterest, include523: false, payments: [] };
    expect(engine.calculate({ ...base, end: "2026-01-16" }).totals.interest).toBe(484);
    const corrected = engine.calculate({
      ...base, end: "2026-03-01", method: "official", monthlyBasis: "closed",
      index: feed("ipca", [["2026-01", 10], ["2026-02", 20]]),
    });
    expect(corrected.outstanding).toMatchObject({ capital: 132000, interest: 2640 });
    expect(engine.csv(corrected)).toContain('"Taxa Legal mensal (%)"');
    expect(() => engine.calculate({
      ...base, interestStart: "2024-01-01",
      credits: [{ date: "2024-01-01", value: "1000,00", kind: "principal" }],
    })).toThrow("30/08/2024");
    expect(() => engine.calculate({
      ...base, method: "official", index: feed("selic", [["2026-01", 1]]),
    })).toThrow("Selic como fator único");
  });

  it("reproduz o cálculo mensal de referência com o IPCA e registra o critério no CSV", () => {
    const index = feed("ipca", [0.33, 0.7, 0.88, 0.67, 0.58, 0.16, 0.07, -0.32, 0.82, 0.14, 0.36]
      .map((rate, offset) => ["2026-" + String(offset + 1).padStart(2, "0"), rate]));
    const input = {
      ...scenario, end: "2026-11-30", referenceMonth: "2026-11", method: "official", monthlyBasis: "closed",
      interestRate: "2", index, include523: false, payments: [],
      credits: [{ date: "2026-01-01", value: "10.000,00", kind: "principal" }],
    };
    const result = engine.calculate({ ...input, calculationMode: "monthly" });
    expect(result.outstanding).toMatchObject({ capital: 1040968, interest: 208194 });
    expect(result.balance).toBe(1249162);
    expect(result.rows.at(-1)?.balance).toBe(1249162);
    expect([...result.appliedRates.keys()]).toEqual(index.feed.values.slice(0, 10).map(([month]) => month));
    expect(engine.csv(result)).toContain('"Saldo atualizado";12491,62');
    expect(engine.csv(result)).toContain('"Critério de cálculo";"Mensal, sem pró-rata."');
    expect(engine.calculate(input).balance).toBe(1268441);
    expect(() => engine.calculate({ ...input, calculationMode: "monthly", payments: scenario.payments }))
      .toThrow("para abatimentos");
  });

  const monthly = {
    calculationMode: "monthly", referenceMonth: "2026-03", method: "none", interestRate: "0",
    credits: [{ date: "2026-01-01", value: "1000,00", kind: "principal" }],
    payments: [],
  };
  const configuredRates = {
    compensatory: { type: "simple", rate: "2" },
    moratory: { type: "compound", rate: "12", period: "annual", start: "2026-02-15", prorata: true },
  };

  it("calcula juros independentes, incidência sobre compensatórios, multa, parcelas futuras e honorários", () => {
    const result = engine.calculate({
      ...monthly,
      credits: [...monthly.credits, { date: "2026-04-01", value: "500,00", kind: "principal" }],
      monthlyCharges: { ...configuredRates, moratoryOnCompensatory: true, fineRate: "10",
        fineOnCompensatory: true, fineOnMoratory: true, fineOnUpcoming: true,
        feeMode: "percent", feeValue: "5", feeOnFine: true },
    });
    expect(result.temporal).toMatchObject({
      compensatoryTotal: 4000, moratoryTotal: 492, upcoming: 50000, fineBase: 154492,
      fine: 15449, feeBase: 119941, fee: 5997,
    });
    expect(result.balance).toBe(125938);
    expect(result.rows.at(-1)?.balance).toBe(result.balance);
    expect(engine.csv(result)).toContain('"Juros moratórios";4,92');
  });

  it("preserva a referência do print com o formulário ampliado e aplica somente a multa do art. 523 quando selecionada", () => {
    const index = feed("ipca", [0.33, 0.7, 0.88, 0.67, 0.58, 0.16, 0.07, -0.32, 0.82, 0.14]
      .map((rate, offset) => ["2026-" + String(offset + 1).padStart(2, "0"), rate]));
    const input = { ...monthly, referenceMonth: "2026-11", method: "official", index,
      credits: [{ date: "2026-01-01", value: "10000,00", kind: "principal" }],
      monthlyCharges: { ...configuredRates, moratory: { type: "simple", rate: "0" } },
    };
    expect(engine.calculate(input).balance).toBe(1249162);
    const fine = engine.calculate({ ...input, article523: "fine", deadline: "2026-01-10" });
    expect(fine.totals).toMatchObject({ penalty: 100000, attorneyFee: 0 });
    expect(fine.balance).toBe(1349162);
    expect(engine.calculate({ ...input, article523: "both", deadline: "2026-11-01" }).assessed).toBe(false);
    expect(engine.calculate({ ...input, monthlyCharges: { ...input.monthlyCharges, feeMode: "fixed", feeValue: "100,00" } }).balance)
      .toBe(1259162);
  });

  it("separa Selic anterior do IPCA e da Taxa Legal no Tema 1368 e distingue a opção histórica", () => {
    const base = { ...monthly, referenceMonth: "2024-09",
      credits: [{ date: "2024-08-01", value: "1000,00", kind: "principal" }],
      statutoryIndex: feed("taxa-legal", [["2024-08", 1.55]]),
    };
    const result = engine.calculate({ ...base, method: "official", index: feed("ipca", [["2024-08", 0.31]]),
      historicalSelic: feed("selic", [["2024-08", 3.1]]),
      monthlyCharges: { compensatory: { type: "simple" }, moratory: { type: "stj" } },
    });
    expect(result.outstanding.capital).toBe(Math.round(100000 * 1.031 ** (29 / 31) * 1.0031 ** (2 / 31)));
    expect(result.temporal.moratoryTotal).toBe(Math.round(result.outstanding.capital * 0.0155 * 2 / 31));
    expect(engine.csv(result)).toContain("Selic anterior à Taxa Legal");
    const historical = engine.calculate({ ...base,
      monthlyCharges: { compensatory: { type: "simple" }, moratory: { type: "historical" } },
    });
    expect(historical.temporal.moratoryTotal).toBe(1035);
    expect(() => engine.calculate({ ...base,
      monthlyCharges: { compensatory: { type: "simple" }, moratory: { type: "stj" } },
    })).toThrow("selecione IPCA");
  });

  it("exporta os totais, o histórico e os parâmetros com valores em formato pt-BR", () => {
    const result = engine.calculate({ ...scenario, claimant: "=1+1", caseId: "Caso; exemplo" });
    const csv: string = engine.csv(result);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"Saldo atualizado";626,64');
    expect(csv).toContain('"Caso; exemplo"');
    expect(csv).toContain("\"'=1+1\"");
    expect(csv).toContain('"Abatido em capital"');
    expect(csv).toContain('"Abatimentos aplicados";-510,00');
  });

  it("abre a ferramenta no portal e bloqueia exportação desatualizada", async () => {
    new Function(portalScript)();
    document.body.innerHTML = '<main class="legal-portal" data-theme="dark"><div id="test"></div></main>';
    const root = document.querySelector<HTMLElement>("#test")!;
    const mount = (window as typeof window & {
      mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void;
    }).mountLegalWorkbench;
    const dispose = mount(root, "debt-test", async () => {});
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    try {
      const tool = root.querySelector<HTMLButtonElement>('button[data-legal-tool="debt"]')!;
      expect(tool.disabled).toBe(false);
      tool.click();
      await Promise.resolve();
      const submit = root.querySelector<HTMLButtonElement>('.legal-debt-form [type="submit"]')!;
      submit.click();
      expect(root.querySelector("[data-debt-error]")?.textContent).toContain("data do crédito");
      root.querySelector<HTMLInputElement>('[name="end"]')!.value = "2026-12-11";
      root.querySelector<HTMLInputElement>("[data-entry-date]")!.value = "2026-12-01";
      const amount = root.querySelector<HTMLInputElement>("[data-entry-value]")!;
      amount.value = "1.500,00";
      root.querySelector<HTMLInputElement>('[name="caseId"]')!.value = "A & B <referência>";
      submit.click();
      expect(root.querySelector(".legal-debt-total")?.textContent).toContain("1.500,00");
      expect(root.querySelector(".legal-debt-criteria")?.textContent).toContain("A & B <referência>");
      const pdf = root.querySelector<HTMLButtonElement>("[data-debt-pdf]")!;
      expect(pdf.disabled).toBe(false);
      pdf.click();
      expect(print).toHaveBeenCalledTimes(1);
      amount.value = "2000,00";
      amount.dispatchEvent(new Event("input", { bubbles: true }));
      expect(pdf.disabled).toBe(true);
      expect(root.querySelector("[data-debt-fresh]")).toBeNull();
      submit.click();
      expect(root.querySelector(".legal-debt-total")?.textContent).toContain("2.000,00");
      expect(pdf.disabled).toBe(false);
    } finally {
      print.mockRestore();
      dispose();
    }
  });

  it("permite comparar a tabela mensal com o SGS e atualiza a memória para impressão", async () => {
    const panel = new Function("legalIndices", read("debt-engine.js") + read("debt-calculator.js") +
      "\nreturn createDebtCalculator();")(legalIndexCatalog) as HTMLElement;
    const original = feed("cdi", [["2026-01", 1.16]]).feed;
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(Response.json({ series: [{ ...original, reference: { "2026-01": 1.164156 } }] }))
      .mockResolvedValueOnce(Response.json({ series: [original] }));
    vi.stubGlobal("fetch", fetchStub);
    document.body.append(panel);
    try {
      const set = (selector: string, value: string) => {
        const field = panel.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      };
      set("[name=method]", "cdi");
      const reference = panel.querySelector<HTMLSelectElement>("[name=referenceSource]")!;
      expect(reference.disabled).toBe(true);
      set("[name=calculationMode]", "monthly");
      expect(reference.disabled).toBe(false);
      set("[name=referenceMonth]", "2026-02");
      set("[data-entry-date]", "2026-01-01");
      set("[data-entry-value]", "10.000,00");
      const button = panel.querySelector<HTMLButtonElement>("[type=submit]")!;
      button.click();
      await vi.waitFor(() => expect(panel.querySelector(".legal-debt-total")?.textContent).toContain("10.116,42"));
      expect(fetchStub.mock.calls[0]?.[0]).toContain("&monthlyReference=cdi");
      expect(panel.querySelector("[data-debt-fresh]")?.textContent).toContain("1,164156%1,16%");
      set("[name=referenceSource]", "official");
      expect(panel.querySelector("[data-debt-fresh]")).toBeNull();
      button.click();
      await vi.waitFor(() => expect(panel.querySelector(".legal-debt-total")?.textContent).toContain("10.116,00"));
      expect(fetchStub.mock.calls[1]?.[0]).toBe("/api/public/legal?resource=indices&index=cdi");
      expect(panel.querySelector("[data-debt-fresh]")?.textContent).not.toContain("1,164156%");
    } finally {
      panel.remove();
      vi.unstubAllGlobals();
    }
  });

  it("consulta somente a série selecionada e registra a fonte na memória", async () => {
    new Function(portalScript)();
    document.body.innerHTML = '<main class="legal-portal" data-theme="dark"><div id="auto-test"></div></main>';
    const root = document.querySelector<HTMLElement>("#auto-test")!;
    const mount = (window as typeof window & {
      mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void;
    }).mountLegalWorkbench;
    const dispose = mount(root, "debt-test", async () => {});
    const fetchStub = vi.fn().mockResolvedValue(Response.json({
      series: [feed("ipca", [["2026-10", 2], ["2026-11", 1]]).feed],
    }));
    vi.stubGlobal("fetch", fetchStub);
    try {
      root.querySelector<HTMLButtonElement>('[data-legal-tool="debt"]')!.click();
      await Promise.resolve();
      root.querySelector<HTMLInputElement>('[name="end"]')!.value = "2026-12-11";
      root.querySelector<HTMLInputElement>("[data-entry-date]")!.value = "2026-10-01";
      root.querySelector<HTMLInputElement>("[data-entry-value]")!.value = "1.000,00";
      root.querySelector<HTMLInputElement>('[name="claimant"]')!.value = "Exequente de teste";
      const method = root.querySelector<HTMLSelectElement>('[name="method"]')!;
      method.value = "ipca";
      method.dispatchEvent(new Event("change", { bubbles: true }));
      root.querySelector<HTMLButtonElement>('.legal-debt-form [type="submit"]')!.click();
      await vi.waitFor(() => expect(root.querySelector(".legal-debt-total")?.textContent).toContain("1.030,20"));
      expect(fetchStub).toHaveBeenCalledExactlyOnceWith("/api/public/legal?resource=indices&index=ipca",
        expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
      expect(root.querySelector(".legal-debt-criteria")?.textContent).toContain("Última competência disponível: 2026-11");
      expect(root.querySelector(".legal-debt-report-footer a[href*='sidra']")?.textContent).toContain("IPCA");
    } finally {
      vi.unstubAllGlobals();
      dispose();
    }
  });
});
