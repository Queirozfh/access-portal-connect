(() => {
  function wrapCalculatorContent() {
    const content = document.querySelector("#content");
    if (!content) return;
    if (page !== "calculadoras" || content.querySelector(".calculator-tabs")) return;
    const old = [...content.children];
    const welcome = old.find(el => el.classList.contains("welcome"));
    const planning = old.find(el => el.classList.contains("grid"));
    const compound = old.find(el => el.classList.contains("compound-card"));
    const shell = document.createElement("div"); shell.className = "calculator-hub";
    shell.innerHTML = `<div class="calculator-tabs" role="tablist" aria-label="Calculadoras financeiras"><button type="button" role="tab" data-calculator-tab="planning" aria-selected="true">Planejamento</button><button type="button" role="tab" data-calculator-tab="compound" aria-selected="false">Juros compostos</button></div><div class="calculator-panels"><section data-calculator-panel="planning" role="tabpanel"></section><section data-calculator-panel="compound" role="tabpanel" hidden></section></div>`;
    content.replaceChildren(shell);
    const panel = name => shell.querySelector(`[data-calculator-panel="${name}"]`);
    if (welcome) panel("planning").append(welcome);
    if (planning) panel("planning").append(planning);
    if (compound) panel("compound").append(compound);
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
