import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("seletor de serviços OAB-CE", () => {
  it("permanece aberto durante a busca e aplica o serviço escolhido", async () => {
    new Function(readFileSync("src/assets/legal/workbench.js", "utf8"))();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "test-user", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="fees"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));

    const toggle = root.querySelector<HTMLButtonElement>("[data-fee-toggle]")!;
    const menu = root.querySelector<HTMLElement>(".legal-fee-menu")!;
    toggle.click();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(menu.hidden).toBe(false);
    const search = root.querySelector<HTMLInputElement>("[data-fee-search]")!;
    search.value = "habeas corpus";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    expect(menu.hidden).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-fee-option="13.22"]')?.hidden).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-fee-option="1.1"]')?.hidden).toBe(true);

    root.querySelector<HTMLButtonElement>('[data-fee-option="13.22"]')!.click();
    expect(menu.hidden).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
    expect(root.querySelector("[data-fee-selection]")?.textContent).toContain("Habeas corpus");
    dispose();
  });
  it("mantém o serviço escolhido e só calcula o desconto após o envio", async () => {
    new Function(readFileSync("src/assets/legal/workbench.js", "utf8"))();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "test-user", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="fees"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    root.querySelector<HTMLButtonElement>("[data-fee-toggle]")!.click();
    root.querySelector<HTMLButtonElement>('[data-fee-option="13.22"]')!.click();
    const discount = root.querySelector<HTMLInputElement>('[name="discount"]')!;
    discount.value = "12,5";
    discount.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
    expect(root.querySelector("[data-fee-selection]")?.textContent).toContain("Habeas corpus");
    root.querySelector<HTMLButtonElement>('[data-legal-form="fees"] button[type="submit"]')!.click();
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (12.5%)");
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent?.replace(/\s/g, " ")).toContain("R$ 24.332,00");
    discount.value = "15";
    discount.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (12.5%)");
    root.querySelector<HTMLButtonElement>('[data-legal-form="fees"] button[type="submit"]')!.click();
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (15%)");
    dispose();
    const remount = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "test-user", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="fees"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
    expect(root.querySelector<HTMLInputElement>('[name="discount"]')?.value).toBe("15");
    remount();
    sessionStorage.removeItem("meu-patrimonio-legal-calculator-test-user-fee-draft");
  });
});
