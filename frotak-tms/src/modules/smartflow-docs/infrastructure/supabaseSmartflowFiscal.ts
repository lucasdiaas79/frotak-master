import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CadastroCorrection,
  FiscalRecord,
  Municipality,
  SmartflowFiscalRepository,
  SmartflowReadinessFeed,
} from "@/modules/smartflow-docs/application/ports";
import type { CadastroKind } from "@/modules/smartflow-docs/domain/cadastroFields";
import { nameKey } from "@/modules/smartflow-docs/domain/fiscal";
import type {
  MunicipalitySnapshot,
  OwnerSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";
import {
  OWNER_COLUMNS,
  PARTY_FISCAL_COLUMNS,
  UNIT_FISCAL_COLUMNS,
  ownerFromRow,
  partyFromRow,
  readinessFromRpc,
  unitFromRow,
} from "@/modules/smartflow-docs/infrastructure/readinessRows";

// Prontidao e correcao de cadastro no navegador, com a sessao do usuario. Ler cadastro segue o RLS
// de hoje; gravar dado fiscal so por public.smartflow_correct_cadastro, que confere permissao,
// formato e digito e registra na timeline.

type Row = Record<string, unknown>;

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

function municipalityFromRow(row: Row | null): Municipality | null {
  if (!row?.code) return null;
  return { code: String(row.code), name: String(row.name ?? ""), uf: String(row.uf ?? "") };
}

export class SupabaseSmartflowFiscalRepository implements SmartflowFiscalRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async getReadiness(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_readiness", {
      p_freight_id: freightId,
    });
    fail(error);
    return readinessFromRpc(data);
  }

  async correctCadastro(input: CadastroCorrection) {
    const { data, error } = await this.supabase.rpc("smartflow_correct_cadastro", {
      p_kind: input.kind,
      p_id: input.id,
      p_patch: input.patch,
      p_freight_id: input.freightId ?? null,
      p_tenant_id: input.tenantId ?? null,
    });
    fail(error);
    const row = (data ?? {}) as Row;
    return {
      id: String(row.id ?? input.id ?? ""),
      created: row.created === true,
      changed: Array.isArray(row.changed) ? row.changed.map(String) : [],
    };
  }

  async searchMunicipalities(query: string, uf: string | null, limit: number) {
    const trimmed = query.trim();
    let request = this.supabase.from("ibge_municipalities").select("code, name, uf");
    if (/^\d{7}$/.test(trimmed)) {
      request = request.eq("code", trimmed);
    } else {
      const key = nameKey(trimmed);
      if (!key) return [];
      // A chave so tem letras, numeros e espacos: nada escapa do ilike.
      request = request.ilike("name_key", `${key}%`);
    }
    if (uf) request = request.eq("uf", uf);
    const { data, error } = await request.order("name").limit(limit);
    fail(error);
    return ((data ?? []) as Row[])
      .map(municipalityFromRow)
      .filter((item): item is Municipality => item !== null);
  }

  async findMunicipality(code: string) {
    const { data, error } = await this.supabase
      .from("ibge_municipalities")
      .select("code, name, uf")
      .eq("code", code)
      .maybeSingle();
    fail(error);
    return municipalityFromRow((data ?? null) as Row | null);
  }

  private async municipalityOf(row: Row): Promise<MunicipalitySnapshot | null> {
    const code = typeof row.ibge_city_code === "string" ? row.ibge_city_code : null;
    if (code) {
      const found = await this.findMunicipality(code);
      return found ? { ...found, by: "code" } : null;
    }
    const key = nameKey(typeof row.city === "string" ? row.city : "");
    const uf = typeof row.state === "string" ? row.state.toUpperCase() : "";
    if (!key || !uf) return null;
    const { data, error } = await this.supabase
      .from("ibge_municipalities")
      .select("code, name, uf")
      .eq("uf", uf)
      .eq("name_key", key)
      .maybeSingle();
    fail(error);
    const found = municipalityFromRow((data ?? null) as Row | null);
    return found ? { ...found, by: "name" } : null;
  }

  private async owner(id: unknown): Promise<OwnerSnapshot | null> {
    if (typeof id !== "string" || !id) return null;
    const { data, error } = await this.supabase
      .from("fleet_owners")
      .select(OWNER_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    fail(error);
    return data ? ownerFromRow(data as unknown as Row) : null;
  }

  async loadFiscalRecord(kind: CadastroKind, id: string): Promise<FiscalRecord | null> {
    if (kind === "sender" || kind === "recipient") {
      const { data, error } = await this.supabase
        .from(kind === "sender" ? "senders" : "recipients")
        .select(PARTY_FISCAL_COLUMNS)
        .eq("id", id)
        .maybeSingle();
      fail(error);
      if (!data) return null;
      const row = data as unknown as Row;
      return { kind, party: partyFromRow(kind, row, await this.municipalityOf(row)) };
    }
    if (kind === "driver") {
      const { data, error } = await this.supabase
        .from("drivers")
        .select("id, name, cpf")
        .eq("id", id)
        .maybeSingle();
      fail(error);
      if (!data) return null;
      const row = data as unknown as Row;
      return {
        kind,
        driver: {
          id: String(row.id),
          name: typeof row.name === "string" ? row.name : null,
          cpf: typeof row.cpf === "string" ? row.cpf : null,
        },
      };
    }
    if (kind === "vehicle" || kind === "trailer") {
      const vehicle = kind === "vehicle";
      const { data, error } = await this.supabase
        .from(vehicle ? "vehicles" : "trailers")
        .select(`${UNIT_FISCAL_COLUMNS}, ${vehicle ? "plate, wheel_type" : "identifier"}`)
        .eq("id", id)
        .maybeSingle();
      fail(error);
      if (!data) return null;
      const row = data as unknown as Row;
      const plate = String((vehicle ? row.plate : row.identifier) ?? "") || null;
      return { kind, unit: unitFromRow(row, plate, await this.owner(row.owner_id), vehicle) };
    }
    const owner = await this.owner(id);
    return owner ? { kind: "owner", owner } : null;
  }

  async listOwners(tenantId: string) {
    const { data, error } = await this.supabase
      .from("fleet_owners")
      .select(OWNER_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("active", true)
      .order("name");
    fail(error);
    return ((data ?? []) as unknown as Row[]).map(ownerFromRow);
  }
}

// Tabelas que mudam o checklist. Os cadastros entram pelo cliente inteiro (o frete aponta para
// eles); documentos e estado, so do frete.
const TENANT_TABLES = [
  "senders",
  "recipients",
  "drivers",
  "vehicles",
  "trailers",
  "fleet_owners",
  "smartflow_fiscal_settings",
] as const;

let channelSequence = 0;

export class SupabaseSmartflowReadinessFeed implements SmartflowReadinessFeed {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  watchReadiness(input: { freightId: string; tenantId: string }, onChange: () => void) {
    const byFreight = `freight_id=eq.${input.freightId}`;
    const byTenant = `tenant_id=eq.${input.tenantId}`;
    // Checklist, NF-e e rascunho assinam o mesmo frete: cada um com o seu canal.
    channelSequence += 1;
    let channel = this.supabase
      .channel(`smartflow-readiness:${input.freightId}:${channelSequence}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_smartflow", filter: byFreight },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_fiscal_documents", filter: byFreight },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_document_drafts", filter: byFreight },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_fiscal_corrections", filter: byFreight },
        () => onChange(),
      )
      // Onda 7: anexos do frete mudam o pacote; o motorista abre e confirma; a expedicao concilia.
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_documents", filter: byFreight },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_driver_packages", filter: byFreight },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "freight_smartflow_reconciliations",
          filter: byFreight,
        },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "freights",
          filter: `id=eq.${input.freightId}`,
        },
        () => onChange(),
      );
    for (const table of TENANT_TABLES) {
      channel = channel.on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: byTenant },
        () => onChange(),
      );
    }
    channel.subscribe();
    return () => {
      void this.supabase.removeChannel(channel);
    };
  }
}
