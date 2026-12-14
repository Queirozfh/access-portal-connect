import { z } from "zod";

export const hubSystems = {
  finance: { title: "Meu Patrimônio", description: "Gestão financeira e patrimonial", href: "/meu-patrimonio/index.html" },
  legal: { title: "Calculadoras Jurídicas", description: "Precisão em cálculos processuais", href: "/calculadoras-juridicas/index.html" },
  business: { title: "Gestão Empresarial", description: "Controle financeiro para empresas", href: "/meu-patrimonio/index.html?shortcut=business-profile" },
  intelligence: { title: "Inteligência Financeira", description: "Simulações e planejamento", href: "/meu-patrimonio/index.html?shortcut=financial-calculators" },
} as const;

export const legalTools = {
  inss: "Aposentadoria do INSS",
  deadline: "Prazos processuais",
  debt: "Atualização de débitos judiciais",
  vehicle: "Financiamento e troca de veículos",
  labor: "Calculadora trabalhista",
  dosimetry: "Dosimetria da pena",
  remission: "Remição da pena",
  fees: "Honorários OAB-CE",
} as const;
export type LegalTool = keyof typeof legalTools;
export const toolState = z.enum(["available", "pilot", "maintenance"]);

const calendar = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function brasiliaDate(now = new Date()) {
  const parts = calendar.formatToParts(now);
  return ["year", "month", "day"].map(kind => parts.find(part => part.type === kind)?.value).join("-");
}

export const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
});

const link = z.string().trim().max(500).url().refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
});
const text = (max: number) => z.string().trim().min(1).max(max);
const description = text(140);
const fees = z.object({
  amountCents: z.number().int().min(1).max(100_000_000),
  effectiveFrom: dateField.nullable(),
  source: link,
});

export const hubSettingsSchema = z.object({
  homeTitle: text(60),
  tagline: text(140),
  introduction: text(220),
  notice: z.string().trim().max(400),
  supportUrl: z.union([z.literal(""), link]),
  descriptions: z.object({ finance: description, legal: description, business: description, intelligence: description }),
  tools: z.object({
    inss: toolState, deadline: toolState, debt: toolState, vehicle: toolState,
    labor: toolState, dosimetry: toolState, remission: toolState, fees: toolState,
  }),
  fees,
});
export type HubSettings = z.infer<typeof hubSettingsSchema>;
export type FeeReference = HubSettings["fees"];
export type ToolState = z.infer<typeof toolState>;

export const hubDefaults: HubSettings = {
  homeTitle: "Hub Centralizado",
  tagline: "Múltiplas soluções. Um único lugar.",
  introduction: "Seu universo de soluções financeiras, patrimoniais e jurídicas.",
  notice: "",
  supportUrl: "",
  descriptions: {
    finance: hubSystems.finance.description, legal: hubSystems.legal.description,
    business: hubSystems.business.description, intelligence: hubSystems.intelligence.description,
  },
  tools: {
    inss: "available", deadline: "available", debt: "available", vehicle: "available",
    labor: "available", dosimetry: "available", remission: "available", fees: "available",
  },
  fees: {
    amountCents: 17_380, effectiveFrom: null,
    source: "https://oabce.org.br/wp-content/uploads/2024/05/TABELA-DE-HONORARIOS-23032023.pdf",
  },
};

export function mayOpenTool(state: ToolState, isAdmin: boolean) {
  return state === "available" || (state === "pilot" && isAdmin);
}

export type HubSettingsVersion = {
  id: number;
  createdAt: string;
  createdBy: string;
  restoredFrom: number | null;
};

export type AdminHubSettings = {
  version: number;
  settings: HubSettings;
  activeFees: FeeReference;
  history: HubSettingsVersion[];
};

export type LegalWorkbenchSettings = Pick<HubSettings, "tools" | "fees"> & { isAdmin: boolean };
