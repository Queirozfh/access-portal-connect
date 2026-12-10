import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("remição por estudo com diploma", () => {
  it("bonifica somente as horas de diploma já incluídas no total", async () => {
    const source = readFileSync("src/assets/legal/workbench.js", "utf8");
    new Function(source)();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "user-test", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="remission"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const form = root.querySelector<HTMLFormElement>('[data-legal-form="remission"]')!;
    const set = (name: string, value: string) => { (form.querySelector<HTMLInputElement>(`[name="${name}"]`)!).value = value; };
    set("year", "2026");
    set("studyHours", "1200");
    set("diplomaHours", "800");
    set("today", "2026-12-10");
    set("progression", "2027-12-10");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const result = root.querySelector('[data-legal-result="remission"]')!.textContent!;
    expect(result).toContain("Estudo pelas horas totais100 dia(s)");
    expect(result).toContain("Bônus de 1/3 apenas pelas horas de diploma22 dia(s)");
    expect(result).toContain("Total estimado a remir122 dia(s)");

    set("diplomaHours", "1201");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(root.querySelector('[data-legal-error]')!.textContent).toContain("não podem superar");
    dispose();
  });
});
