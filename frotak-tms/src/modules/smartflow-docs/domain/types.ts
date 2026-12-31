import type {
  DocStatusCode,
  DocSummary,
  DocType,
} from "@/modules/smartflow-docs/domain/microstatus";
import type { FleetType, FleetTypeSource } from "@/modules/smartflow-docs/domain/fleetType";

// Registros do SmartFlow como a tela os usa (tabelas da migration 202612280002).

export type DocRequirements = Record<"nfe" | "cte" | "ciot" | "mdfe" | "motorista", boolean>;

/** public.freight_smartflow: um por frete, com o tipo de frota e o microstatus. */
export interface FreightSmartflowState {
  freightId: string;
  tenantId: string;
  fleetType: FleetType;
  fleetTypeSource: FleetTypeSource;
  fleetTypeLocked: boolean;
  fleetTypeReason: string | null;
  fleetTypeChangedAt: string | null;
  docStatus: DocStatusCode | null;
  docSummary: DocSummary;
  requirements: DocRequirements;
  docStatusUpdatedAt: string | null;
  driverPackageSentAt: string | null;
  driverConfirmedAt: string | null;
  /** Em andamento quando o SmartFlow foi ligado (D83): termina no fluxo antigo. */
  legacyFlow: boolean;
  legacyFlowAt: string | null;
  updatedAt: string;
}

export type FiscalProvider = "upload" | "focus_nfe" | "antt" | "ipef";
export type FiscalEnvironment = "homologacao" | "producao";
export type FiscalErrorKind = "negocio" | "tecnico";

/** public.freight_fiscal_documents: NF-e, CT-e, CIOT e MDF-e do frete (demanda 04). */
export interface FiscalDocument {
  id: string;
  freightId: string;
  docType: DocType;
  status: string;
  provider: FiscalProvider;
  environment: FiscalEnvironment | null;
  reference: string;
  accessKey: string | null;
  number: string | null;
  series: string | null;
  protocol: string | null;
  ciotCode: string | null;
  issuerCnpj: string | null;
  issuedAt: string | null;
  authorizedAt: string | null;
  cancelledAt: string | null;
  closedAt: string | null;
  hasXml: boolean;
  hasPdf: boolean;
  sourceDocumentId: string | null;
  replacesDocumentId: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorKind: FiscalErrorKind | null;
  fileName: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DocEventActor = "usuario" | "sistema" | "integracao" | "motorista";

/** public.freight_document_events: timeline documental, somente inclusao (demanda 43). */
export interface DocEvent {
  id: string;
  freightId: string;
  documentId: string | null;
  docType: DocType | null;
  eventType: string;
  actorKind: DocEventActor;
  actorLabel: string;
  fromStatus: string | null;
  toStatus: string | null;
  message: string | null;
  integration: string | null;
  correlationId: string | null;
  details: Record<string, unknown>;
  occurredAt: string;
  createdAt: string;
}
