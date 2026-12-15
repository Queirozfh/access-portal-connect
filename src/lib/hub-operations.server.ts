import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { brasiliaDate, hubDefaults, hubSettingsSchema, type AdminHubSettings, type HubSettings } from "./hub-settings";
import { ipcaSgsSource, legalIndexCatalog, type IbgeIndex, type IndexObservation, type SgsChannel } from "./legal-indices.server";

type SettingsRow = {
  id: number; previous_version: number; settings: unknown; uad_effective_on: string | null;
  created_by: string; actor_email: string; restored_from: number | null; created_at: string;
};
type HealthRow = {
  index_id: string; checked_at: string; ok: boolean; last_success_at: string | null;
  last_competence: string | null; last_channel: string | null;
};
type AccountRow = {
  id: string; email: string; name: string; banned_until: string | null;
  has_grant: boolean; grant_details: unknown;
};
type OfficialFeedResponse = { state: "pending" | "failed" } | { state: "ready"; payload: unknown };
type HubDatabase = { public: {
  Tables: {
    hub_settings_versions: {
      Row: SettingsRow; Insert: Omit<SettingsRow, "id" | "created_at">; Update: never; Relationships: [];
    };
    hub_index_health: { Row: HealthRow; Insert: never; Update: never; Relationships: [] };
  };
  Views: Record<never, never>;
  Functions: {
    read_official_ibge: {
      Args: { p_index: IbgeIndex; p_force: boolean };
      Returns: OfficialFeedResponse;
    };
    read_official_sgs: {
      Args: { p_series: number; p_channel: SgsChannel; p_force: boolean };
      Returns: OfficialFeedResponse;
    };
    record_hub_index_check: {
      Args: { p_index_id: string; p_checked_at: string; p_competence: string | null; p_channel: string | null };
      Returns: undefined;
    };
    search_legal_admin_accounts: { Args: { p_query: string; p_offset: number }; Returns: AccountRow[] };
  };
  Enums: Record<never, never>;
  CompositeTypes: Record<never, never>;
} };

const db = supabaseAdmin as unknown as SupabaseClient<HubDatabase>;

async function latestSettings() {
  return db.from("hub_settings_versions").select("id,settings").order("id", { ascending: false }).limit(1).maybeSingle();
}

async function effectiveFees(settings: HubSettings) {
  const today = brasiliaDate();
  if (!settings.fees.effectiveFrom || settings.fees.effectiveFrom <= today) return settings.fees;
  const { data, error } = await db.from("hub_settings_versions").select("settings")
    .or(`uad_effective_on.is.null,uad_effective_on.lte.${today}`)
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("Não foi possível consultar a UAD em vigor.");
  return data ? hubSettingsSchema.parse(data.settings).fees : hubDefaults.fees;
}

export async function readHubSettings(): Promise<HubSettings> {
  const { data, error } = await latestSettings();
  if (error && error.code !== "PGRST205" && error.code !== "42P01") {
    throw new Error("Não foi possível consultar as configurações do Hub.");
  }
  if (!data) return hubDefaults;
  const settings = hubSettingsSchema.parse(data.settings);
  return { ...settings, fees: await effectiveFees(settings) };
}

export async function readAdminHubSettings(): Promise<AdminHubSettings> {
  const [latest, history] = await Promise.all([
    latestSettings(),
    db.from("hub_settings_versions").select("id,actor_email,created_at,restored_from")
      .order("id", { ascending: false }).limit(20),
  ]);
  if (latest.error || history.error) throw new Error("Não foi possível consultar o histórico de configurações.");
  const settings = latest.data ? hubSettingsSchema.parse(latest.data.settings) : hubDefaults;
  return {
    version: latest.data?.id ?? 0, settings, activeFees: await effectiveFees(settings),
    history: (history.data ?? []).map(row => ({
      id: row.id, createdBy: row.actor_email, createdAt: row.created_at, restoredFrom: row.restored_from,
    })),
  };
}

export async function saveHubSettings(
  actor: { id: string; email?: string }, version: number, settings: HubSettings | null, restoreId: number | null,
) {
  const latest = await latestSettings();
  if (latest.error) throw new Error("Não foi possível conferir a versão atual.");
  if ((latest.data?.id ?? 0) !== version) return { status: 409, error: "As configurações mudaram. Atualize e confira a nova versão." } as const;
  if (restoreId !== null) {
    const previous = await db.from("hub_settings_versions").select("settings").eq("id", restoreId).maybeSingle();
    if (previous.error) throw new Error("Não foi possível consultar a versão selecionada.");
    if (!previous.data) return { status: 404, error: "Versão não encontrada." } as const;
    settings = hubSettingsSchema.parse(previous.data.settings);
  }
  if (!settings) return { status: 400, error: "Informe as configurações para publicar." } as const;
  const { error } = await db.from("hub_settings_versions").insert({
    previous_version: version, settings, uad_effective_on: settings.fees.effectiveFrom,
    created_by: actor.id, actor_email: actor.email || "", restored_from: restoreId,
  });
  if (error?.code === "23505") return { status: 409, error: "As configurações mudaram. Atualize e confira a nova versão." } as const;
  if (error) throw new Error("Não foi possível aplicar as configurações do Hub.");
  return { status: 200, data: await readAdminHubSettings() } as const;
}

export function searchLegalAccounts(query: string, offset: number) {
  return db.rpc("search_legal_admin_accounts", { p_query: query, p_offset: offset });
}

export async function recordIndexObservation(observation: IndexObservation) {
  try {
    const { error } = await db.rpc("record_hub_index_check", {
      p_index_id: observation.id, p_checked_at: observation.asOf,
      p_competence: observation.last, p_channel: observation.channel,
    });
    if (error) throw error;
  } catch {
    console.warn("[hub] Failed to record index check", observation.id);
  }
}

async function readOfficialFeed(read: (force: boolean) => PromiseLike<{ data: OfficialFeedResponse | null; error: unknown }>, force: boolean): Promise<unknown> {
  for (const delay of [0, 400, 800, 1500, 2000, 2500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const { data, error } = await read(force && delay === 0);
    if (error || !data || data.state === "failed") throw new Error("Consulta oficial pelo banco indisponível");
    if (data.state === "ready") return data.payload;
  }
  const error = new Error("Tempo limite na consulta oficial pelo banco");
  error.name = "TimeoutError";
  throw error;
}

export function readIbgeThroughDatabase(p_index: IbgeIndex, force = false) {
  return readOfficialFeed(p_force => db.rpc("read_official_ibge", { p_index, p_force }), force);
}

export function readSgsThroughDatabase(p_series: number, p_channel: SgsChannel, force = false) {
  return readOfficialFeed(p_force => db.rpc("read_official_sgs", { p_series, p_channel, p_force }), force);
}

export async function listIndexHealth() {
  const { data, error } = await db.from("hub_index_health")
    .select("index_id,checked_at,ok,last_success_at,last_competence,last_channel");
  if (error) throw new Error("Histórico de integrações indisponível.");
  const byId = new Map(data.map(row => [row.index_id, row]));
  return legalIndexCatalog.map(index => {
    const health = byId.get(index.id);
    const source = index.id === "ipca" && health?.last_channel === "bcb-bcdata" ? ipcaSgsSource : {};
    return { ...index, ...source, checkedAt: health?.checked_at ?? null, ok: health?.ok ?? null,
      lastSuccessAt: health?.last_success_at ?? null, lastCompetence: health?.last_competence ?? null, channel: health?.last_channel ?? null };
  });
}

export async function listIndexIncidents() {
  const { data, error } = await db.from("hub_index_health").select("index_id").eq("ok", false);
  if (error) return [];
  return legalIndexCatalog.filter(index => data.some(row => row.index_id === index.id))
    .map(({ id, label }) => ({ id, label }));
}
