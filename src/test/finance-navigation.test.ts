import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_ACCESS_FEATURES } from "@/lib/access-control";

const root = "public/meu-patrimonio/";
const html = readFileSync(root + "index.html", "utf8");
const scripts = Array.from(
  html.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"><\/script>/g),
  (match) => readFileSync(root + match[1], "utf8"),
).join("\n;\n");
const fetchFixture = vi.fn(async () =>
  Response.json({ error: "Sessão expirada." }, { status: 401 }),
);
let ui: {
  initialize: () => Promise<void>;
  connect: (workspace?: string, readOnly?: boolean) => void;
  enter: (profile: string, role: string, features: string[]) => void;
  open: (page: string) => void;
  seed: (data: Record<string, unknown>, month?: string) => void;
  invoice: (id: string) => unknown;
  report: (start: string, end: string, client?: string) => unknown;
};

beforeAll(() => {
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  const original = document.createElement.bind(document);
  function prepareDialog(dialog: HTMLDialogElement) {
    dialog.showModal = () => {
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.open = false;
      dialog.dispatchEvent(new Event("close"));
    };
  }
  for (const dialog of document.querySelectorAll("dialog")) prepareDialog(dialog);
  vi.spyOn(document, "createElement").mockImplementation((tag, options) => {
    const node = original(tag, options);
    if (node instanceof HTMLDialogElement) prepareDialog(node);
    return node;
  });
  vi.stubGlobal("fetch", fetchFixture);
  localStorage.clear();
  ui = new Function(
    scripts +
      `
    return {
      initialize: initializeApplication,
      connect(workspace = null, readOnly = false) {
        accountRow = "ui-fixture";
        activeBusinessWorkspaceId = workspace;
        authUser.readOnly = readOnly;
        backendSyncEnabled = true;
      },
      enter(profile, role, features) {
        adminGateReady = false;
        cloudSession = { at: "test-token", exp: Date.now() + 600000 };
        authUser = { id: "ui-fixture", role, features, accessLevel: 5, name: "Conta de teste" };
        activeFinanceProfile = profile;
        activeBusinessWorkspaceId = null;
        backendSyncEnabled = false;
        accountRow = "";
        db = emptyState();
        homeView.clear();
        setupProfileMenu();
        document.querySelector("#authScreen").hidden = true;
        businessReportFilters = { start: "", end: "", client: "", supplier: "", costCenter: "", category: "", status: "all", comparison: "month" };
      },
      open(name) {
        page = name;
        render();
      },
      seed(data, month = "2026-12") {
        db = { ...db, ...data, settings: { ...db.settings, ...data.settings } };
        monthInput.value = month;
      },
      invoice(id) {
        return cardInvoicePaymentSummary(db.cards.find(card => card.id === id));
      },
      report(start, end, client = "") {
        Object.assign(businessReportFilters, { start, end, client });
        return businessReportModel();
      }
    };
  `,
  )();
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  localStorage.clear();
});

function visibleContent() {
  return document.querySelector("#content")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

describe("Navegação integrada do Meu Patrimônio", () => {
  it("exibe login e cadastro quando não há sessão", async () => {
    await ui.initialize();
    const screen = document.querySelector("#authScreen");
    expect(screen).not.toHaveAttribute("hidden");
    expect(screen).toHaveTextContent(/entrar/i);
    expect(screen).toHaveTextContent(/criar minha conta/i);
  });

  it.each([
    ["inicio", /saldo|visão financeira/i],
    ["orcamento", /orçamento/i],
    ["receber", /a receber|receitas/i],
    ["cobrancas", /cobrança/i],
    ["despesas", /despesas/i],
    ["assinaturas", /assinaturas/i],
    ["faturas", /faturas|consolidado/i],
    ["compras", /compras|parcelas/i],
    ["timeline", /linha do tempo|evolução|meses/i],
    ["patrimonio", /patrimônio/i],
    ["calculadoras", /calculadora|juros/i],
    ["relatorios", /relatório/i],
    ["tutorial", /tutorial|guia/i],
    ["plano", /plano/i],
    ["ajustes", /configura|ajustes|preferências/i],
    ["admin", /admin protegido/i],
  ] as const)("renderiza a aba %s com as extensões reais do aplicativo", (name, marker) => {
    ui.enter("PF", name === "admin" ? "admin" : "member", ALL_ACCESS_FEATURES);
    ui.open(name);
    expect(visibleContent()).toMatch(marker);
  });

  it("renderiza as áreas de relatórios e empresas no perfil PJ", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.open("relatorios");
    expect(visibleContent()).toMatch(/gerencial|faturamento/i);
    ui.open("empresas");
    expect(visibleContent()).toMatch(/empresas compartilhadas|seus espaços/i);
  });

  it("abre o formulário pelo botão + da barra móvel e protege competências fechadas", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({});
    ui.open("despesas");
    const button = document.querySelector<HTMLButtonElement>("#mobileNavAdd")!;
    const dialog = document.querySelector<HTMLDialogElement>("#modal")!;
    button.click();
    expect(dialog.open).toBe(true);
    expect(document.querySelector("#modalTitle")).toHaveTextContent("Lançamento rápido");
    expect(dialog.querySelector('input[name="amount"]')).not.toBeNull();
    dialog.close();

    ui.seed({ settings: { closedMonths: ["2026-12"] } });
    button.click();
    expect(document.querySelector("#modalTitle")).toHaveTextContent("Este mês está fechado");
    dialog.close();
  });

  it("preenche a duplicação de despesa com os dados do lançamento selecionado", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      categories: ["Casa"],
      items: [
        {
          id: "original",
          name: "Internet",
          month: "2026-12",
          kind: "expense",
          amount: 89.9,
          category: "Casa",
          installments: 1,
          paid: 0,
        },
      ],
    });
    ui.open("despesas");
    const duplicate = Array.from(
      document.querySelectorAll<HTMLButtonElement>("#content button"),
    ).find(
      (button) =>
        button.textContent?.trim() === "Duplicar" ||
        button.getAttribute("aria-label") === "Duplicar",
    );
    expect(duplicate).toBeDefined();
    duplicate!.click();
    expect(document.querySelector("#modalTitle")).toHaveTextContent("Duplicar lançamento");
    expect(document.querySelector('#modal input[name="name"]')).toHaveValue("Internet");
    expect(document.querySelector('#modal input[name="amount"]')).toHaveValue(89.9);
    document.querySelector<HTMLDialogElement>("#modal")!.close();
  });

  it("alterna a base do orçamento entre valor comprometido e valor pago", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      categories: ["Mercado"],
      settings: { monthlyBudgets: { "2026-12": { Mercado: 200 } } },
      items: [
        {
          id: "food",
          kind: "expense",
          month: "2026-12",
          category: "Mercado",
          amount: 120,
          paid: 40,
        },
      ],
    });
    ui.open("orcamento");
    expect(document.querySelector(".budget-percent")).toHaveTextContent("60%");
    const basis = document.querySelector<HTMLSelectElement>("#budgetBasis")!;
    basis.value = "paid";
    basis.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.querySelector(".budget-percent")).toHaveTextContent("20%");
  });

  it("soma pagamentos parciais da fatura sem contar novamente os pagamentos dos itens", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      cards: [{ id: "card" }],
      items: [
        {
          id: "purchase",
          kind: "expense",
          cardId: "card",
          month: "2026-12",
          amount: 120,
          paid: 40,
        },
        { id: "extra", kind: "expense", cardId: "card", month: "2026-12", amount: 30, paid: 10 },
        { id: "next", kind: "expense", cardId: "card", month: "2027-01", amount: 250 },
      ],
      cardInvoicePayments: [
        { cardId: "card", month: "2026-12", amount: 40 },
        { cardId: "card", month: "2026-12", amount: 10 },
        { cardId: "other", month: "2026-12", amount: 200 },
      ],
    });

    expect(ui.invoice("card")).toMatchObject({
      totalCents: 15000,
      paidCents: 5000,
      remainingCents: 10000,
      creditCents: 0,
    });
  });

  it("separa o previsto do realizado e aplica o filtro de cliente no relatório PJ", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      items: [
        {
          id: "a",
          kind: "income",
          name: "A",
          counterparty: "Alfa",
          month: "2026-12",
          dueDate: "2026-12-05",
          amount: 500,
          payments: [
            { date: "2026-12-10", amount: 150 },
            { date: "2027-01-02", amount: 350 },
          ],
        },
        {
          id: "b",
          kind: "income",
          name: "B",
          counterparty: "Beta",
          month: "2026-12",
          dueDate: "2026-12-06",
          amount: 200,
        },
        {
          id: "tax",
          kind: "expense",
          name: "Tributo",
          businessExpenseType: "tax",
          category: "ISS",
          month: "2026-12",
          dueDate: "2026-12-09",
          amount: 100,
          payments: [{ date: "2026-12-12", amount: 40 }],
        },
      ],
    });

    expect(ui.report("2026-12-01", "2026-12-31")).toMatchObject({
      forecastIncome: 700,
      forecastExpense: 100,
      realizedIncome: 150,
      realizedExpense: 40,
      taxGroups: [{ category: "ISS", forecast: 100, paid: 40, open: 60 }],
    });
    expect(ui.report("2026-12-01", "2026-12-31", "Alfa")).toMatchObject({
      forecastIncome: 500,
      realizedIncome: 150,
      forecastExpense: 0,
    });
  });
});

describe("Painel e navegação por área", () => {
  function click(selector: string) {
    const node = document.querySelector<HTMLElement>(selector);
    expect(node, selector).not.toBeNull();
    node!.click();
  }
  const amount = () => document.querySelector(".dash-amount");
  const own = {
    id: "1",
    name: "Mercado",
    amount: 110,
    paid: 40,
    kind: "expense",
    category: "Casa",
    month: "2026-12",
    cardId: "cx",
  };
  const other = { ...own, id: "2", name: "Compra da Ana", amount: 80, person: "Ana", paid: 20 };
  const income = {
    id: "3",
    name: "Salário",
    kind: "income",
    month: "2026-12",
    amount: 500,
    paid: 230,
  };

  it("mostra cinco áreas, abre guias internas e mantém a busca e o atalho móvel", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({});
    ui.open("inicio");
    expect(document.querySelectorAll("#nav .nav-group-toggle")).toHaveLength(5);
    expect(document.querySelector("#contextNav")).toHaveAttribute("hidden");
    for (const [area, title] of [
      ["assets", "Patrimônio"],
      ["cards", "Faturas"],
      ["reports", "Relatórios"],
      ["home", "Início"],
      ["movements", "Despesas"],
    ] as const) {
      click(`[data-nav-group="${area}"] .nav-group-toggle`);
      expect(document.querySelector("#pageTitle")).toHaveTextContent(title);
    }
    click('[data-nav-group="movements"] .nav-group-toggle');
    expect(document.querySelectorAll("#contextNav button")).toHaveLength(3);
    click('[data-context-page="orcamento"]');
    expect(document.querySelector(".budget-view-controls")).toBeTruthy();
    click('[data-mobile-page="faturas"]');
    expect(document.querySelectorAll("#contextNav button")).toHaveLength(5);
    click('[data-context-page="timeline"]');
    expect(document.querySelector('[data-context-page="timeline"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    click("#navSearchTrigger");
    const input = document.querySelector<HTMLInputElement>("#navSearchInput")!;
    input.value = "simulador";
    input.dispatchEvent(new Event("input"));
    click("#navSearchResults button");
    expect(document.querySelector('[data-context-page="calculadoras"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("respeita o bloqueio de recursos e o papel de administrador no perfil", () => {
    ui.enter("PF", "member", ["home.view", "receivable.view"]);
    ui.open("inicio");
    click('[data-nav-group="movements"] .nav-group-toggle');
    expect(document.querySelector('[data-context-page="receber"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    click('[data-context-page="despesas"]');
    expect(document.querySelector('[data-context-page="receber"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    click("#logoutButton");
    expect(document.querySelector('[data-a="admin"]')).toBeNull();
    for (const key of [
      "theme",
      "plan",
      "business",
      "tutorial",
      "name",
      "pass",
      "settings",
      "hub",
      "out",
    ]) {
      expect(document.querySelector(`#profileMenu [data-a="${key}"]`)).not.toBeNull();
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector("#profileMenu")).toHaveAttribute("hidden");
    ui.enter("PF", "admin", ALL_ACCESS_FEATURES);
    ui.open("inicio");
    click("#logoutButton");
    expect(document.querySelector('[data-a="admin"]')).toBeTruthy();
    click("#logoutButton");
  });

  it("mantém saldo, categorias e orçamento coerentes nos quatro modos, inclusive com fatura e pagamentos parciais", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      peopleInBill: ["Ana"],
      items: [own, other, income],
      cards: [{ id: "cx", name: "Cartão" }],
      bills: [{ amount: 190, month: "2026-12", paid: false }],
      cardInvoicePayments: [{ cardId: "cx", month: "2026-12", amount: 60 }],
      settings: { monthlyBudgets: { "2026-12": { Casa: 200 } } },
    });
    ui.open("inicio");
    expect(amount()).toHaveTextContent("390,00");
    expect(document.querySelector(".dash-category")).toHaveTextContent("110,00");
    expect(document.querySelector('[data-dash-widget="invoices"]')).toHaveTextContent(
      "130,00 em aberto",
    );
    click('[data-dash-choice="everyone"][data-value="1"]');
    expect(amount()).toHaveTextContent("310,00");
    expect(document.querySelector(".dash-category")).toHaveTextContent("190,00");
    expect(document.querySelector(".dash-attention")).toHaveTextContent("90%");
    click('[data-dash-choice="paidOnly"][data-value="1"]');
    expect(amount()).toHaveTextContent("170,00");
    expect(document.querySelector(".dash-category")).toHaveTextContent("60,00");
    click('[data-dash-choice="everyone"][data-value="0"]');
    expect(amount()).toHaveTextContent("190,00");
    click('[data-dash-widget="budget"] [data-dash-budget]');
    expect(document.querySelector(".budget-percent")).toHaveTextContent("20%");
  });

  it("leva a categoria à lista de despesas, inclusive para a pessoa sem nome explícito", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({ items: [own, other, { ...own, id: "4", name: "Outra", category: "Lazer" }] });
    ui.open("inicio");
    click('[data-dash-category="Casa"]');
    expect(
      document.querySelector('[data-expense-filter="category"][data-value="Casa"]'),
    ).toHaveClass("active");
    expect(document.querySelector('[data-expense-filter="person"][data-value="Eu"]')).toHaveClass(
      "active",
    );
    // The all-period merchants chart above the filtered table keeps its independent range.
    const list = document.querySelector("#listTable")!;
    expect(document.activeElement).toHaveClass("expense-search");
    expect(list).toHaveTextContent("Mercado");
    expect(list).not.toHaveTextContent("Compra da Ana");
    expect(list).not.toHaveTextContent("Outra");
    click('[data-expense-filter="person"][data-value="Eu"]');
    click('[data-expense-filter="category"][data-value="Casa"]');
  });

  it("oculta meses excluídos e protege lançamentos ao clicar em uma coluna de mês fechado", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      settings: { hiddenMonths: ["2027-01"], closedMonths: ["2027-02"] },
      items: [{ ...own, month: "2027-02" }],
    });
    ui.open("inicio");
    expect(document.querySelector('[data-dash-month="2027-01"]')).toBeNull();
    expect(document.querySelector('[data-dash-month="2027-02"] .below')).toBeTruthy();
    click('[data-dash-month="2027-02"]');
    expect(amount()).toHaveTextContent("-R$ 110,00");
    expect(document.querySelector("#monthLockButton")).toHaveTextContent("Fechado");
    click('.dash-toolbar [data-action="add-expense"]');
    expect(document.querySelector("#modal")).not.toHaveAttribute("open");
  });

  it("respeita privacidade em textos e rótulos dos gráficos ao trocar de mês", async () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({ items: [income, own] });
    ui.open("inicio");
    click("#privacyToggle");
    expect(amount()).not.toHaveTextContent("390,00");
    expect(
      document.querySelector('[data-dash-month="2026-12"]')?.getAttribute("aria-label"),
    ).not.toContain("390,00");
    click('[data-dash-month="2027-01"]');
    await Promise.resolve();
    expect(amount()).not.toHaveTextContent("0,00");
    click("#privacyToggle");
    expect(amount()).toHaveTextContent("0,00");
  });

  it("permite ocultar, reordenar e restaurar os painéis sem mudar lançamentos", () => {
    ui.enter("PF", "member", ALL_ACCESS_FEATURES);
    ui.seed({ items: [own, income], settings: { monthlyBudgets: { "2026-12": { Casa: 200 } } } });
    ui.open("inicio");
    click("[data-dash-settings]");
    click('.dash-config [name="compact"]');
    click('.dash-config [data-widget="history"]');
    click('.dash-config [data-order="budget"] [data-move="up"]');
    click('.dash-config [type="submit"]');
    ui.open("inicio");
    expect(document.querySelector(".finance-dashboard")).toHaveClass("dash-compact");
    expect(document.querySelector(".dash-grid > :first-child")).toHaveAttribute(
      "data-dash-widget",
      "budget",
    );
    expect(document.querySelector('[data-dash-widget="history"]')).toBeNull();
    click("[data-dash-settings]");
    click(".dash-config [data-reset]");
    click('.dash-config [type="submit"]');
    expect(document.querySelector(".finance-dashboard")).not.toHaveClass("dash-compact");
    expect(document.querySelector('[data-dash-widget="history"]')).toBeTruthy();
    expect(amount()).toHaveTextContent("390,00");
  });

  it("enfileira a preferência do perfil pessoal sem alterar a ordem ou os valores das compras", () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const key = "cdm-pending-state-ui-fixture";
    try {
      ui.enter("PF", "member", ["home.view", "expenses.view"]);
      ui.connect();
      ui.seed({ items: [own] });
      ui.open("inicio");
      click("[data-dash-settings]");
      click('.dash-config [name="compact"]');
      click('.dash-config [type="submit"]');
      const payload = JSON.parse(JSON.parse(localStorage.getItem(key)!).json);
      expect(payload.financeProfiles.PF.settings.homeDashboard.compact).toBe(true);
      expect(payload.financeProfiles.PF.items).toEqual([own]);
      expect(payload.financeProfiles.PJ).toBeUndefined();
    } finally {
      localStorage.removeItem(key);
      online.mockRestore();
    }
  });

  it("isola o painel compartilhado por usuário e empresa e não grava no estado da equipe", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.connect("company-a", true);
    ui.seed({});
    ui.open("inicio");
    click("[data-dash-settings]");
    click('.dash-config [name="compact"]');
    click('.dash-config [type="submit"]');
    expect(document.querySelector(".finance-dashboard")).toHaveClass("dash-compact");
    expect(localStorage.getItem("cdm-pending-state-ui-fixture")).toBeNull();
    ui.connect("company-b", true);
    ui.open("inicio");
    expect(document.querySelector(".finance-dashboard")).not.toHaveClass("dash-compact");
  });

  it("mostra avisos de fechamento e vencimento no dia certo e evita avisos vazios", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 11, 12, 12));
      ui.enter("PF", "member", ALL_ACCESS_FEATURES);
      ui.seed({});
      ui.open("inicio");
      expect(document.querySelector(".dash-attention")).toBeNull();
      ui.seed({ cards: [{ id: "cx", name: "Cartão", closingDay: 15, dueDay: 18 }], items: [own] });
      ui.open("inicio");
      expect(document.querySelector(".dash-attention")).toHaveTextContent("fecha em 3 dias");
      expect(document.querySelector(".dash-attention")).toHaveTextContent("vence em 6 dias");
      expect(document.querySelector(".dash-attention")).not.toHaveTextContent("despesa vencida");
    } finally {
      vi.useRealTimers();
    }
  });

  it("aplica a categoria da empresa ao abrir despesas e permite limpar o filtro", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.seed({ items: [own, { ...own, id: "other", name: "Outra", category: "Imposto" }] });
    ui.open("inicio");
    click('[data-dash-category="Casa"]');
    const filter = document.querySelector<HTMLSelectElement>("#categoryFilter")!;
    expect(filter).toHaveValue("Casa");
    expect(document.querySelector("#listTable")).not.toHaveTextContent("Outra");
    filter.value = "";
    filter.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.querySelector("#listTable")).toHaveTextContent("Outra");
  });

  it("preserva os indicadores de empresa e separa a competência do pagamento no PJ", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.seed({
      items: [
        {
          ...income,
          invoiceStatus: "no",
          payments: [
            { amount: 200, date: "2026-12-10" },
            { amount: 30, date: "2027-01-05" },
          ],
        },
        own,
      ],
    });
    ui.open("inicio");
    expect(document.querySelector("[data-dash-choice=everyone]")).toBeNull();
    expect(visibleContent()).toContain("Notas fiscais pendentes");
    expect(visibleContent()).toContain("Movimentações do período");
    expect(amount()).toHaveTextContent("390,00");
    click('[data-dash-choice="paidOnly"][data-value="1"]');
    expect(amount()).toHaveTextContent("160,00");
  });
});
