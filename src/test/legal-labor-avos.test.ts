import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync("src/assets/legal/labor-calculator.html", "utf8");
const start = html.indexOf("function contarAvosCalendario(");
const end = html.indexOf("const diffD =", start);
const helpers = new Function(
  "toYMD",
  `${html.slice(start, end)}; return { calcAvos, calcAvosCalendario, contarAvosAquisitivo, contarAvosCalendario, fimAvisoProjetado };`,
)((value: string) => value) as {
  calcAvos: (start: string, end: string) => number;
  calcAvosCalendario: (start: string, end: string) => number;
  contarAvosAquisitivo: (start: string, end: string) => number;
  contarAvosCalendario: (start: string, end: string) => number;
  fimAvisoProjetado: (date: string, days: number) => string;
};

describe("avos de férias e décimo terceiro", () => {
  it("conta no 13º somente meses civis com pelo menos 15 dias", () => {
    expect(helpers.calcAvosCalendario("2026-01-18", "2026-01-31")).toBe(0);
    expect(helpers.calcAvosCalendario("2026-01-17", "2026-01-31")).toBe(1);
    expect(helpers.calcAvosCalendario("2026-01-20", "2026-02-03")).toBe(0);
  });

  it("conta férias pelo mês aquisitivo da admissão", () => {
    expect(helpers.calcAvos("2026-01-20", "2026-02-02")).toBe(0);
    expect(helpers.calcAvos("2026-01-20", "2026-02-03")).toBe(1);
    expect(helpers.calcAvos("2026-01-20", "2026-02-19")).toBe(1);
  });

  it("atribui ao aviso apenas os avos novos da projeção", () => {
    const admission = "2026-12-10";
    const dismissal = "2026-12-10";
    const projected = helpers.fimAvisoProjetado(dismissal, 30);
    expect(projected).toBe("2027-01-09");
    expect(helpers.contarAvosAquisitivo(admission, projected) - helpers.contarAvosAquisitivo(admission, dismissal)).toBe(1);
    expect(helpers.contarAvosCalendario(admission, projected) - helpers.contarAvosCalendario(admission, dismissal)).toBe(1);
  });

  it("admite dois avos civis em uma projeção de 30 dias quando ambos os meses atingem 15 dias", () => {
    const projected = helpers.fimAvisoProjetado("2028-02-14", 30);
    expect(projected).toBe("2028-03-15");
    expect(helpers.contarAvosCalendario("2028-02-14", projected) - helpers.contarAvosCalendario("2028-02-14", "2028-02-14")).toBe(2);
  });
});
