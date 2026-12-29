import type { SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type {
  DocEvent,
  FiscalDocument,
  FreightSmartflowState,
} from "@/modules/smartflow-docs/domain/types";

/** Leitura e acoes do SmartFlow no banco do cliente, com a sessao do usuario (RLS). */
export interface SmartflowRepository {
  /** Modulo ligado e permissoes do usuario no workspace aberto. */
  getAccess(workspaceId: string): Promise<SmartflowAccess>;
  listStates(tenantId: string): Promise<FreightSmartflowState[]>;
  listDocuments(freightId: string): Promise<FiscalDocument[]>;
  listEvents(freightId: string, limit: number): Promise<DocEvent[]>;
  reclassify(input: {
    freightId: string;
    fleetType: FleetType;
    reason: string;
  }): Promise<{ fleetType: FleetType; previousFleetType: FleetType }>;
}

export type SmartflowStateChange =
  { type: "saved"; state: FreightSmartflowState } | { type: "removed"; freightId: string };

export interface SmartflowChangeStatus {
  ready: boolean;
  reconnected: boolean;
  lost: boolean;
}

/** Tempo real: o Kanban e o detalhe acompanham sem recarregar. Devolve a funcao que para. */
export interface SmartflowChangeFeed {
  watchStates(
    tenantId: string,
    handlers: {
      onChange(change: SmartflowStateChange): void;
      onStatus?(status: SmartflowChangeStatus): void;
    },
  ): () => void;
  watchFreight(freightId: string, onChange: () => void): () => void;
}

/** Workspace aberto no TMS e se o Master liberou o modulo para ele. */
export interface SmartflowSession {
  workspaceId(): Promise<string | null>;
  moduleEnabled(workspaceId: string): Promise<boolean>;
}
