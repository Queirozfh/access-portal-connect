import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_ACCESS_FEATURES } from "@/lib/access-control";

const root = "public/meu-patrimonio/";
const html = readFileSync(root + "index.html", "utf8");
const scripts = Array.from(html.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"><\/script>/g),
  match => readFileSync(root + match[1], "utf8")).join("\n;\n");
const fetchFixture = vi.fn(async () => Response.json({ error: "Sessão expirada." }, { status: 401 }));
let ui: {
  initialize: () => Promise<void>;
  enter: (profile: string, role: string, features: string[]) => void;
  open: (page: string) => void;
  seed: (data: Record<string, unknown>, month?: string) => void;
  invoice: (id: string) => unknown;
  report: (start: string, end: string, client?: string) => unknown;
};

beforeAll(() => {
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => {
      dialog.open = false;
      dialog.dispatchEvent(new Event("close"));
    };
  }
  vi.stubGlobal("fetch", fetchFixture);
  localStorage.clear();
  ui = new Function(scripts + `
    return {
      initialize: initializeApplication,
      enter(profile, role, features) {
        cloudSession = { at: "test-token", exp: Date.now() + 600000 };
        authUser = { id: "ui-fixture", role, features, accessLevel: 5, name: "Conta de teste" };
        activeFinanceProfile = profile;
        db = emptyState();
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
  `)();
});

afterAll(() => {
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
    ["admin", /administração|painel|usuários/i],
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
    ui.seed({ categories: ["Casa"], items: [{
      id: "original", name: "Internet", month: "2026-12", kind: "expense",
      amount: 89.9, category: "Casa", installments: 1, paid: 0,
    }] });
    ui.open("despesas");
    const duplicate = Array.from(document.querySelectorAll<HTMLButtonElement>("#content button"))
      .find(button => button.textContent?.trim() === "Duplicar" || button.getAttribute("aria-label") === "Duplicar");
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
      categories: ["Mercado"], settings: { monthlyBudgets: { "2026-12": { Mercado: 200 } } },
      items: [{ id: "food", kind: "expense", month: "2026-12", category: "Mercado", amount: 120, paid: 40 }],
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
        { id: "purchase", kind: "expense", cardId: "card", month: "2026-12", amount: 120, paid: 40 },
        { id: "extra", kind: "expense", cardId: "card", month: "2026-12", amount: 30, paid: 10 },
        { id: "next", kind: "expense", cardId: "card", month: "2027-01", amount: 250 },
      ],
      cardInvoicePayments: [
        { cardId: "card", month: "2026-12", amount: 40 },
        { cardId: "card", month: "2026-12", amount: 10 },
        { cardId: "other", month: "2026-12", amount: 200 },
      ],
    });

    expect(ui.invoice("card")).toMatchObject({ totalCents: 15000, paidCents: 5000, remainingCents: 10000, creditCents: 0 });
  });

  it("separa o previsto do realizado e aplica o filtro de cliente no relatório PJ", () => {
    ui.enter("PJ", "member", ALL_ACCESS_FEATURES);
    ui.seed({ items: [
      { id: "a", kind: "income", name: "A", counterparty: "Alfa", month: "2026-12", dueDate: "2026-12-05", amount: 500,
        payments: [{ date: "2026-12-10", amount: 150 }, { date: "2027-01-02", amount: 350 }] },
      { id: "b", kind: "income", name: "B", counterparty: "Beta", month: "2026-12", dueDate: "2026-12-06", amount: 200 },
      { id: "tax", kind: "expense", name: "Tributo", businessExpenseType: "tax", category: "ISS",
        month: "2026-12", dueDate: "2026-12-09", amount: 100, payments: [{ date: "2026-12-12", amount: 40 }] },
    ] });

    expect(ui.report("2026-12-01", "2026-12-31")).toMatchObject({
      forecastIncome: 700, forecastExpense: 100, realizedIncome: 150, realizedExpense: 40,
      taxGroups: [{ category: "ISS", forecast: 100, paid: 40, open: 60 }],
    });
    expect(ui.report("2026-12-01", "2026-12-31", "Alfa")).toMatchObject({
      forecastIncome: 500, realizedIncome: 150, forecastExpense: 0,
    });
  });
});
