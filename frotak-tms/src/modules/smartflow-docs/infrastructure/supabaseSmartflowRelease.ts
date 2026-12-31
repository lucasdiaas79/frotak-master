import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  PackageDeliveryReply,
  PackageSendReply,
  SmartflowReleaseRepository,
} from "@/modules/smartflow-docs/application/ports";
import type {
  DeliveryChannel,
  ReconcileStep,
  ReleaseOverride,
} from "@/modules/smartflow-docs/domain/release";
import { tripFromRpc } from "@/modules/smartflow-docs/infrastructure/releaseRows";

// Liberacao da viagem no navegador (Onda 7). Leitura e acoes pelas funcoes do banco com a sessao
// do usuario (RLS e permissao do SmartFlow); o anexo da conciliacao sobe para freight-documents,
// na pasta smartflow/conciliacao do frete, a unica que o banco aceita.

type Row = Record<string, unknown>;

const BUCKET = "freight-documents";

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0) || 0;
}

export class SupabaseSmartflowReleaseRepository implements SmartflowReleaseRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async getTrip(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_trip", {
      p_freight_id: freightId,
    });
    if (error) throw new Error(error.message);
    return tripFromRpc(data, freightId);
  }

  async sendPackage(input: { freightId: string; note: string | null }): Promise<PackageSendReply> {
    const { data, error } = await this.supabase.rpc("smartflow_send_driver_package", {
      p_freight_id: input.freightId,
      p_note: input.note,
    });
    if (error) throw new Error(error.message);
    const row = record(data);
    return {
      packageId: str(row.packageId),
      version: num(row.version),
      channel: row.channel === "app" ? "app" : "expedicao",
      items: num(row.items),
    };
  }

  async registerDelivery(input: {
    freightId: string;
    channel: DeliveryChannel;
    reason: string;
    occurredAt: string | null;
  }): Promise<PackageDeliveryReply> {
    const { data, error } = await this.supabase.rpc("smartflow_register_package_delivery", {
      p_freight_id: input.freightId,
      p_channel: input.channel,
      p_reason: input.reason,
      p_occurred_at: input.occurredAt,
    });
    if (error) throw new Error(error.message);
    const row = record(data);
    return {
      packageId: str(row.packageId),
      version: num(row.version),
      confirmedAt: str(row.confirmedAt),
    };
  }

  async authorizeOverride(input: { freightId: string; reason: string }): Promise<ReleaseOverride> {
    const { data, error } = await this.supabase.rpc("smartflow_release_override", {
      p_freight_id: input.freightId,
      p_reason: input.reason,
    });
    if (error) throw new Error(error.message);
    const row = record(data);
    return {
      at: str(row.at),
      byLabel: str(row.byLabel) || null,
      reason: str(row.reason),
      codes: Array.isArray(row.codes)
        ? row.codes.filter((c): c is string => typeof c === "string")
        : [],
      blockers: [],
      expiresAt: str(row.expiresAt),
    };
  }

  async reconcile(input: {
    freightId: string;
    step: ReconcileStep;
    input: Record<string, unknown>;
  }) {
    const { data, error } = await this.supabase.rpc("smartflow_reconcile", {
      p_freight_id: input.freightId,
      p_step: input.step,
      p_input: input.input,
    });
    if (error) throw new Error(error.message);
    return { id: str(record(data).id) };
  }

  async uploadFile(input: { path: string; file: Blob; contentType: string }) {
    const { error } = await this.supabase.storage.from(BUCKET).upload(input.path, input.file, {
      contentType: input.contentType,
      upsert: false,
    });
    if (error) throw new Error(error.message);
  }

  async removeFile(path: string) {
    const { error } = await this.supabase.storage.from(BUCKET).remove([path]);
    if (error) throw new Error(error.message);
  }

  async fileUrl(bucket: string, path: string) {
    const { data, error } = await this.supabase.storage.from(bucket).createSignedUrl(path, 60 * 10);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? "SMARTFLOW_FILE_UNAVAILABLE");
    return data.signedUrl;
  }
}
