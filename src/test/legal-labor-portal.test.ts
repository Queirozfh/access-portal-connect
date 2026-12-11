import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("calculadora trabalhista no portal jurídico", () => {
  it("permanece na página do portal e acompanha a altura do conteúdo", async () => {
    new Function(readFileSync("src/assets/legal/workbench.js", "utf8"))();
    document.body.innerHTML = '<div class="legal-portal" data-theme="dark"><div id="workbench"></div></div>';
    const root = document.querySelector<HTMLElement>("#workbench")!;
    const dispose = (window as typeof window & { mountLegalWorkbench: (root: HTMLElement, id: string, verify: () => Promise<void>) => () => void })
      .mountLegalWorkbench(root, "user-test", async () => {});
    const before = window.location.href;
    root.querySelector<HTMLButtonElement>('[data-legal-tool="labor"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const frame = root.querySelector<HTMLIFrameElement>('[data-labor-calculator-frame]')!;
    expect(frame).not.toBeNull();
    expect(root.closest<HTMLElement>(".legal-portal")?.dataset["legalTool"]).toBe("labor");
    expect(frame.getAttribute("src")).toBe("/api/public/legal?resource=labor&embed=1");
    expect(window.location.href).toBe(before);
    window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "hub-legal-labor-height", height: 1500 } }));
    expect(frame.style.height).toBe("1504px");
    root.querySelector<HTMLButtonElement>("[data-legal-back]")!.click();
    expect(root.querySelector('[data-legal-tool="labor"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-legal-tool="labor"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    window.dispatchEvent(new Event("hub-legal-show-all"));
    expect(root.querySelector('[data-legal-tool="labor"]')).not.toBeNull();
    expect(root.closest<HTMLElement>(".legal-portal")?.dataset["legalTool"]).toBe("dashboard");
    dispose();
    expect(root.closest<HTMLElement>(".legal-portal")?.dataset["legalTool"]).toBeUndefined();
  });
});
