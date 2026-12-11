(() => {
  function wrapCalculatorContent() {
    const content = document.querySelector("#content");
    if (!content) return;
    if (page !== "calculadoras" || content.querySelector(".calculator-tabs")) return;
    const old = [...content.children];
    const welcome = old.find(el => el.classList.contains("welcome"));
    const planning = old.find(el => el.classList.contains("grid"));
    const compound = old.find(el => el.classList.contains("compound-card"));
    const financing = content.querySelector("#finForm")?.closest("section.card");
    const trade = old.find(el => el.classList.contains("vehicle-trade-card"));
    const shell = document.createElement("div");
    shell.className = "calculator-hub";
    shell.innerHTML = `<div class="calculator-tabs" role="tablist" aria-label="Calculadoras financeiras"><button type="button" role="tab" data-calculator-tab="planning" aria-selected="true">Planejamento</button><button type="button" role="tab" data-calculator-tab="compound" aria-selected="false">Juros compostos</button><button type="button" role="tab" data-calculator-tab="vehicle" aria-selected="false">Veículos</button></div><div class="calculator-panels"><section data-calculator-panel="planning" role="tabpanel"></section><section data-calculator-panel="compound" role="tabpanel" hidden></section><section data-calculator-panel="vehicle" role="tabpanel" hidden></section></div>`;
    const panel = name => shell.querySelector(`[data-calculator-panel="${name}"]`);
    if (welcome) panel("planning").append(welcome);
    if (planning) panel("planning").append(planning);
    if (compound) panel("compound").append(compound);
    if (financing) panel("vehicle").append(financing);
    if (trade) panel("vehicle").append(trade);
    content.replaceChildren(shell);
    shell.querySelectorAll("[data-calculator-tab]").forEach(button => {
      button.addEventListener("click", () => {
        const tab = button.dataset.calculatorTab;
        shell.querySelectorAll("[data-calculator-tab]").forEach(item => item.setAttribute("aria-selected",String(item===button)));
        shell.querySelectorAll("[data-calculator-panel]").forEach(item => item.hidden=item.dataset.calculatorPanel!==tab);
      });
    });
  }
  const previousRender = render;
  render = function () {
    const result = previousRender();
    wrapCalculatorContent();
    return result;
  };
})();
