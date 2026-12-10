import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("dosimetria em três fases", () => {
  it("usa a pena da fase anterior e exibe anos e meses", async () => {
    new Function(readFileSync("src/assets/legal/workbench.js", "utf8"))();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "user-test", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="dosimetry"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const form = root.querySelector<HTMLFormElement>('[data-legal-form="dosimetry"]')!;
    const set = (name: string, value: string) => { form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = value; };
    set("minimum_years", "2");
    set("maximum_years", "8");
    form.querySelector<HTMLInputElement>('[name="judicial"]')!.checked = true;
    form.querySelector<HTMLInputElement>('[name="aggravating"]')!.checked = true;
    set("factors", "+1/3");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const result = root.querySelector('[data-legal-result="dosimetry"]')!.textContent!;
    expect(result).toContain("1ª fase · 1 circunstância(s) × 1/8 do intervalo2 ano(s), 9 mês(es) e 0 dia(s)");
    expect(result).toContain("2ª fase · 1 agravante(s) e 0 atenuante(s) × 1/6 da pena-base3 ano(s), 2 mês(es) e 15 dia(s)");
    expect(result).toContain("3ª fase · após causas legais4 ano(s), 3 mês(es) e 10 dia(s)");
    dispose();
  });
});
