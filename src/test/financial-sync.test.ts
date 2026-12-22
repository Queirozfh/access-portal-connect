import { describe, expect, it } from "vitest";
import { featuresForWorkspaceRole } from "@/lib/business-workspaces.server";
import {
  requiredStateFeatures,
  sanitizeFinancialState,
  validateFinancialState,
} from "@/lib/financial-state-access.server";
import { mergeFinancialStates, summarizeFinancialChanges } from "@/lib/financial-state-merge";

const expense = { id: "expense", kind: "expense", desc: "Mercado", amount: 100, paid: false };

describe("Sincronização de lançamentos", () => {
  it("combina edições independentes e mantém os dois novos lançamentos", () => {
    const base = { items: [expense] };
    const local = {
      items: [
        { ...expense, amount: 120 },
        { ...expense, id: "local" },
      ],
    };
    const remote = {
      items: [
        { ...expense, paid: true },
        { ...expense, id: "remote" },
      ],
    };

    expect(mergeFinancialStates(base, local, remote)).toEqual({
      state: { items: [{ ...expense, amount: 120, paid: true }, remote.items[1], local.items[1]] },
      conflicts: [],
    });
  });

  it.each([
    { field: "amount", local: 120, remote: 130 },
    { field: "desc", local: "Feira", remote: "Padaria" },
  ])("sinaliza edições concorrentes no campo $field", ({ field, local, remote }) => {
    const remoteState = { items: [{ ...expense, [field]: remote }] };
    const result = mergeFinancialStates(
      { items: [expense] },
      { items: [{ ...expense, [field]: local }] },
      remoteState,
    );

    expect(result).toEqual({ state: remoteState, conflicts: [`items[expense].${field}`] });
  });

  it("sinaliza conflito quando um dispositivo exclui um item que o outro alterou", () => {
    const remote = { items: [{ ...expense, paid: true }] };
    const result = mergeFinancialStates({ items: [expense] }, { items: [] }, remote);

    expect(result).toEqual({ state: remote, conflicts: ["items[expense]"] });
  });

  it("identifica quais campos mudaram no histórico", () => {
    expect(
      summarizeFinancialChanges({ items: [expense] }, { items: [{ ...expense, paid: true }] }),
    ).toEqual([
      { collection: "lançamento", record: "Mercado", action: "alterado", fields: ["paid"] },
    ]);
  });
});

describe("Permissões e validação dos perfis financeiros", () => {
  it("salva apenas a apresentação do painel com a permissão de início", () => {
    const state = (extra = {}) => ({ settings: { homeDashboard: { compact: true }, ...extra } });
    expect(requiredStateFeatures({ settings: {} }, state())).toEqual(["home.view"]);
    expect(requiredStateFeatures(state(), state({ redAlert: 35 }))).toEqual(["settings.criteria"]);
    expect(requiredStateFeatures(state(), state({ monthlyBudgets: {} }))).toEqual([
      "budgets.manage",
    ]);
    expect(
      requiredStateFeatures({ financeProfiles: { PJ: {} } }, { financeProfiles: { PJ: state() } }),
    ).toEqual(expect.arrayContaining(["profile.pj", "home.view"]));
  });

  it("omite o perfil PJ e categorias de dados cuja leitura está bloqueada", () => {
    const income = { id: "income", kind: "income" };
    const pf = {
      items: [expense, income],
      assets: [{ id: "asset" }],
      settings: { monthlyBudgets: { market: 300 } },
    };
    const source = { financeProfiles: { PF: pf, PJ: { items: [{ id: "company" }] } } };

    const result = sanitizeFinancialState(source, new Set(["expenses.view"]));

    expect(result.financeProfiles).not.toHaveProperty("PJ");
    expect(result.patrimonioApp).toMatchObject({ items: [expense], assets: [], settings: {} });
    expect(result.patrimonioApp.settings).not.toHaveProperty("monthlyBudgets");
    expect(pf.items).toEqual([expense, income]);
  });

  it("exige acesso PJ e permissão de pagamento para quitar uma despesa da empresa", () => {
    const before = { financeProfiles: { PJ: { items: [expense] } } };
    const after = { financeProfiles: { PJ: { items: [{ ...expense, paid: true }] } } };
    const required = requiredStateFeatures(before, after);

    expect(required).toEqual(["profile.pj", "expenses.pay"]);
    for (const role of ["accountant", "collaborator"] as const) {
      expect(featuresForWorkspaceRole(role)).not.toContain("expenses.pay");
    }
    expect(featuresForWorkspaceRole("finance")).toEqual(expect.arrayContaining(required));
  });

  it("rejeita um lançamento que pertence a outra fatura", () => {
    const after = {
      cards: [{ id: "current" }, { id: "other" }],
      items: [{ ...expense, cardId: "other", month: "2026-12" }],
      settings: {
        invoiceReconciliation: {
          "current::2026-12": { bankTotalCents: 10000, checkedIds: [expense.id] },
        },
      },
    };

    expect(validateFinancialState({}, after)).toMatch(/não pertence a esta fatura/);
  });
});
