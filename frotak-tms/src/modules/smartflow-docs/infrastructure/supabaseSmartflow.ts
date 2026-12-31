import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  SmartflowChangeFeed,
  SmartflowChangeStatus,
  SmartflowRepository,
  SmartflowStateChange,
} from "@/modules/smartflow-docs/application/ports";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type { FiscalDocument } from "@/modules/smartflow-docs/domain/types";
import {
  DOCUMENT_COLUMNS,
  EVENT_COLUMNS,
  STATE_COLUMNS,
  accessFromRpc,
  documentFromRow,
  eventFromRow,
  stateFromRow,
  tripSequenceFromRpc,
} from "@/modules/smartflow-docs/infrastructure/rows";

// No navegador, com a sessao do usuario: o RLS so entrega o SmartFlow de clientes com o modulo
// ligado, e documentos e timeline so para quem tem smartflow.documents.read.

type Row = Record<string, unknown>;

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export class SupabaseSmartflowRepository implements SmartflowRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async getAccess(workspaceId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_access", {
      p_workspace_id: workspaceId,
    });
    fail(error);
    return accessFromRpc(data, workspaceId);
  }

  async listStates(tenantId: string) {
    const { data, error } = await this.supabase
      .from("freight_smartflow")
      .select(STATE_COLUMNS)
      .eq("tenant_id", tenantId);
    fail(error);
    return ((data ?? []) as unknown as Row[]).map(stateFromRow);
  }

  async listDocuments(freightId: string) {
    const { data, error } = await this.supabase
      .from("freight_fiscal_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("freight_id", freightId)
      .order("created_at", { ascending: true });
    fail(error);
    return ((data ?? []) as unknown as Row[])
      .map(documentFromRow)
      .filter((document): document is FiscalDocument => document !== null);
  }

  async listEvents(freightId: string, limit: number) {
    const { data, error } = await this.supabase
      .from("freight_document_events")
      .select(EVENT_COLUMNS)
      .eq("freight_id", freightId)
      .order("occurred_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit);
    fail(error);
    return ((data ?? []) as unknown as Row[]).map(eventFromRow);
  }

  async getTripSequence(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_trip_sequence", {
      p_freight_id: freightId,
    });
    fail(error);
    return tripSequenceFromRpc(data, freightId);
  }

  async reclassify(input: { freightId: string; fleetType: FleetType; reason: string }) {
    const { data, error } = await this.supabase.rpc("smartflow_reclassify_freight", {
      p_freight_id: input.freightId,
      p_fleet_type: input.fleetType,
      p_reason: input.reason,
    });
    fail(error);
    const row = (data ?? {}) as Row;
    return {
      fleetType: (row.fleetType === "terceiro" ? "terceiro" : "propria") as FleetType,
      previousFleetType: (row.previousFleetType === "terceiro"
        ? "terceiro"
        : "propria") as FleetType,
    };
  }
}

type Payload = { eventType: string; new: unknown; old: unknown };

export class SupabaseSmartflowChangeFeed implements SmartflowChangeFeed {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  watchStates(
    tenantId: string,
    handlers: {
      onChange(change: SmartflowStateChange): void;
      onStatus?(status: SmartflowChangeStatus): void;
    },
  ) {
    let subscribedOnce = false;
    const channel = this.supabase
      .channel(`smartflow-states:${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "freight_smartflow",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload: Payload) => {
          if (payload.eventType === "DELETE") {
            const old = payload.old as Row | undefined;
            if (old?.freight_id)
              handlers.onChange({ type: "removed", freightId: String(old.freight_id) });
            return;
          }
          const row = payload.new as Row | undefined;
          if (row?.freight_id) handlers.onChange({ type: "saved", state: stateFromRow(row) });
        },
      )
      .subscribe((status) => {
        const ready = status === "SUBSCRIBED";
        const reconnected = ready && subscribedOnce;
        if (ready) subscribedOnce = true;
        handlers.onStatus?.({
          ready,
          reconnected,
          lost: status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED",
        });
      });
    return () => {
      void this.supabase.removeChannel(channel);
    };
  }

  watchFreight(freightId: string, onChange: () => void) {
    const filter = `freight_id=eq.${freightId}`;
    const channel = this.supabase
      .channel(`smartflow-freight:${freightId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "freight_fiscal_documents", filter },
        () => onChange(),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "freight_document_events", filter },
        () => onChange(),
      )
      .subscribe();
    return () => {
      void this.supabase.removeChannel(channel);
    };
  }
}
