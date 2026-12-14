import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { hubDefaults, type LegalWorkbenchSettings } from "@/lib/hub-settings";

describe("seletor de serviços OAB-CE", () => {
  it("aplica a referência administrada e respeita a mudança para manutenção", async () => {
    new Function(readFileSync("src/assets/legal/workbench.js", "utf8"))();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const settings: LegalWorkbenchSettings = {
      tools: hubDefaults.tools, isAdmin: false, fees: { ...hubDefaults.fees, amountCents: 18500, effectiveFrom: "2026-12-01" },
    };
    const mount = (window as typeof window & {
      mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>, settings: LegalWorkbenchSettings) => () => void;
    }).mountLegalWorkbench;
    const dispose = mount(root, "settings-test", async () => {}, settings);
    try {
      root.querySelector<HTMLButtonElement>('button[data-legal-tool="fees"]')!.click();
      await Promise.resolve();
      expect(root.querySelector<HTMLInputElement>('input[name="uad"]')?.value).toBe("185.00");
      expect(root.textContent?.replace(/\s/g, " ")).toContain("R$ 185,00");
      root.querySelector<HTMLButtonElement>('[data-legal-form="fees"] button[type="submit"]')!.click();
      expect(root.querySelector('[data-legal-result="fees"]')?.textContent?.replace(/\s/g, " ")).toContain("R$ 925,00");

      window.dispatchEvent(new CustomEvent("hub-legal-settings", {
        detail: { ...settings, tools: { ...settings.tools, fees: "maintenance" } },
      }));
      expect(root.querySelector('button[data-legal-tool="fees"]')).toBeNull();
      expect(root.textContent).toContain("Em manutenção");
    } finally {
      dispose();
      sessionStorage.removeItem("meu-patrimonio-legal-calculator-settings-test-fee-draft");
    }
  });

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
    const verify = vi.fn(async () => {});
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "test-user", verify);
    root.querySelector<HTMLButtonElement>('[data-legal-tool="fees"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(root.querySelector(".legal-workbench-head h2"));
    root.querySelector<HTMLButtonElement>("[data-fee-toggle]")!.click();
    root.querySelector<HTMLButtonElement>('[data-fee-option="13.22"]')!.click();
    expect(document.activeElement).toBe(root.querySelector("[data-fee-toggle]"));
    const discount = root.querySelector<HTMLInputElement>('[name="discount"]')!;
    discount.focus();
    discount.click();
    await Promise.resolve();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(discount);
    discount.value = "12,5";
    discount.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
    expect(root.querySelector("[data-fee-selection]")?.textContent).toContain("Habeas corpus");
    root.querySelector<HTMLButtonElement>('[data-legal-form="fees"] button[type="submit"]')!.click();
    await Promise.resolve();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (12.5%)");
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent?.replace(/\s/g, " ")).toContain("R$ 24.332,00");
    for (const value of ["1", "15", "15,", "15,5"]) {
      discount.value = value;
      discount.dispatchEvent(new Event("input", { bubbles: true }));
      expect(document.activeElement).toBe(discount);
      expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
      expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (12.5%)");
    }
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    discount.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(discount);
    root.querySelector<HTMLButtonElement>('[data-legal-form="fees"] button[type="submit"]')!.click();
    expect(root.querySelector('[data-legal-result="fees"]')?.textContent).toContain("Desconto simulado (15.5%)");
    dispose();
    const remount = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "test-user", async () => {});
    root.querySelector<HTMLButtonElement>('[data-legal-tool="fees"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(root.querySelector<HTMLInputElement>('[name="service"]')?.value).toBe("13.22");
    expect(root.querySelector<HTMLInputElement>('[name="discount"]')?.value).toBe("15,5");
    remount();
    sessionStorage.removeItem("meu-patrimonio-legal-calculator-test-user-fee-draft");
  });
});
