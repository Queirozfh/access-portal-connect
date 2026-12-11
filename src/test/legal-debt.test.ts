import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const read = (file: string) => readFileSync("src/assets/legal/" + file, "utf8");
const engine = new Function(read("debt-engine.js") + "\nreturn legalDebt;")();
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

  it("abre a ferramenta no portal, exibe os cartões planejados e bloqueia exportação desatualizada", async () => {
    new Function(read("debt-engine.js") + read("debt-calculator.js") + read("workbench.js"))();
    document.body.innerHTML = '<main class="legal-portal" data-theme="dark"><div id="test"></div></main>';
    const root = document.querySelector<HTMLElement>("#test")!;
    const mount = (window as typeof window & {
      mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void;
    }).mountLegalWorkbench;
    const dispose = mount(root, "debt-test", async () => {});
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    try {
      expect(root.querySelectorAll(".legal-tool-upcoming button:disabled")).toHaveLength(5);
      root.querySelector<HTMLButtonElement>('[data-legal-tool="debt"]')!.click();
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
});
