import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const deadline = new Function(readFileSync("src/assets/legal/deadline-engine.js", "utf8") + "\nreturn legalDeadline;")();
const inss = new Function(readFileSync("src/assets/legal/inss-engine.js", "utf8") + "\nreturn legalInss;")();

describe("Prazos processuais", () => {
  it("separa a disponibilização, a publicação e o início do prazo cível", () => {
    const result = deadline.calculate({ start: "2026-12-04", days: 2, origin: "availability" });
    expect(result.due).toBe("2026-12-09");
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: "2026-12-07", count: null, note: expect.stringContaining("Publicação legal") }),
      expect.objectContaining({ date: "2026-12-08", count: 1 }),
    ]));
  });

  it("conta fim de semana em prazo penal e prorroga o vencimento sem expediente", () => {
    const result = deadline.calculate({ start: "2026-12-04", days: 2, penal: true });
    expect(result).toMatchObject({ originalDue: "2026-12-06", due: "2026-12-07" });
    expect(result.rows).toContainEqual(expect.objectContaining({ date: "2026-12-05", count: 1 }));
  });

  it("aplica recesso, calendário local e indisponibilidade no vencimento eletrônico", () => {
    const result = deadline.calculate({
      start: "2026-12-18", days: 1, outages: "2027-01-22",
      calendar: { localHoliday: (date: string) => date === "2027-01-21" ? "Feriado local simulado" : "" },
    });
    expect(result).toMatchObject({ originalDue: "2027-01-22", due: "2027-01-25" });
  });

  it("rejeita datas inexistentes, intervalos invertidos e disponibilização em papel", () => {
    expect(() => deadline.calculate({ start: "2026-02-30", days: 1 })).toThrow(/datas/);
    expect(() => deadline.calculate({ start: "2026-12-01", days: 1, closed: "2026-12-08 a 2026-12-07" })).toThrow(/intervalo/);
    expect(() => deadline.calculate({ start: "2026-12-01", days: 1, origin: "availability", electronic: false })).toThrow(/marco inicial/);
  });
});

describe("Simulação de aposentadoria e contribuição INSS", () => {
  const input = {
    birth: "1961-12-01", reference: "2026-12", rule: "male", affiliation: "through-reform",
    plan: "individual-20", floor: 1621, ceiling: 8475.55, contributionBase: 4000,
    time: 180, carencia: 180, salaryMonths: 180, salaryAverage: 4000, target: null,
  };

  it("usa o histórico informado e calcula o recolhimento do plano de 20%", () => {
    expect(inss.project(input)).toMatchObject({
      yearsRequired: 15, code: "1007", contribution: 800, futureMonths: 0,
      retirementMonth: "2026-12", benefit: 2400,
    });
  });

  it("separa requisitos de tempo e carência na filiação posterior à reforma", () => {
    expect(inss.project({ ...input, affiliation: "after-reform", carencia: 174 })).toMatchObject({
      yearsRequired: 20, timeMissing: 60, carenciaMissing: 6, retirementMonth: "2031-12",
    });
  });

  it("mantém o salário mínimo como base do plano simplificado de 11%", () => {
    expect(inss.project({ ...input, plan: "optional-11" })).toMatchObject({ base: 1621, code: "1473", contribution: 178.31 });
  });

  it("aplica o divisor mínimo quando o histórico da filiação anterior a julho de 1994 é menor", () => {
    expect(inss.project({ ...input, affiliation: "before-jul-1994", salaryMonths: 90 })).toMatchObject({
      divisor: 108, countedSalaries: 90, benefit: 2000,
    });
  });

  it("recusa base acima do teto e meta fora dos limites configurados", () => {
    expect(() => inss.project({ ...input, contributionBase: 9000 })).toThrow(/salário de contribuição/);
    expect(() => inss.project({ ...input, target: 9000 })).toThrow(/meta de benefício/);
  });
});
