import {
  isSmartflowPermission,
  type SmartflowAccess,
} from "@/modules/smartflow-docs/domain/access";
import { isFleetType } from "@/modules/smartflow-docs/domain/fleetType";
import { isDocStatusCode, parseDocSummary } from "@/modules/smartflow-docs/domain/microstatus";
import type { DocType } from "@/modules/smartflow-docs/domain/microstatus";
import type {
  DocEvent,
  DocEventActor,
  DocRequirements,
  FiscalDocument,
  FiscalEnvironment,
  FiscalErrorKind,
  FiscalProvider,
  FreightSmartflowState,
} from "@/modules/smartflow-docs/domain/types";

// Linhas do banco (migration 202612280002) para os tipos da tela. Sem dependencia do cliente
// Supabase, para os testes rodarem no Node.

type Row = Record<string, unknown>;

export const STATE_COLUMNS =
  "freight_id, tenant_id, fleet_type, fleet_type_source, fleet_type_locked, fleet_type_reason, " +
  "fleet_type_changed_at, doc_status, doc_summary, doc_requirements, doc_status_updated_at, " +
  "driver_package_sent_at, driver_confirmed_at, updated_at";

export const DOCUMENT_COLUMNS =
  "id, freight_id, doc_type, status, provider, environment, reference, access_key, number, " +
  "series, protocol, ciot_code, issuer_cnpj, issued_at, authorized_at, cancelled_at, closed_at, " +
  "xml_storage_path, pdf_storage_path, source_document_id, replaces_document_id, last_error_code, " +
  "last_error_message, last_error_kind, metadata, created_at, updated_at";

export const EVENT_COLUMNS =
  "id, freight_id, document_id, doc_type, event_type, actor_kind, actor_label, from_status, " +
  "to_status, message, integration, correlation_id, details, occurred_at, created_at";

function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const DOC_TYPES: readonly DocType[] = ["nfe", "cte", "ciot", "mdfe"];

function docType(value: unknown): DocType | null {
  return DOC_TYPES.includes(value as DocType) ? (value as DocType) : null;
}

function requirements(value: unknown): DocRequirements {
  const raw = record(value);
  const flag = (key: string) => raw[key] !== false;
  return {
    nfe: flag("nfe"),
    cte: flag("cte"),
    ciot: flag("ciot"),
    mdfe: flag("mdfe"),
    motorista: flag("motorista"),
  };
}

export function stateFromRow(row: Row): FreightSmartflowState {
  return {
    freightId: String(row.freight_id),
    tenantId: String(row.tenant_id),
    fleetType: isFleetType(row.fleet_type) ? row.fleet_type : "propria",
    fleetTypeSource: row.fleet_type_source === "manual" ? "manual" : "auto",
    fleetTypeLocked: row.fleet_type_locked === true,
    fleetTypeReason: str(row.fleet_type_reason),
    fleetTypeChangedAt: str(row.fleet_type_changed_at),
    docStatus: isDocStatusCode(row.doc_status) ? row.doc_status : null,
    docSummary: parseDocSummary(row.doc_summary),
    requirements: requirements(row.doc_requirements),
    docStatusUpdatedAt: str(row.doc_status_updated_at),
    driverPackageSentAt: str(row.driver_package_sent_at),
    driverConfirmedAt: str(row.driver_confirmed_at),
    updatedAt: str(row.updated_at) ?? new Date(0).toISOString(),
  };
}

const PROVIDERS: readonly FiscalProvider[] = ["upload", "focus_nfe", "antt", "ipef"];

export function documentFromRow(row: Row): FiscalDocument | null {
  const type = docType(row.doc_type);
  if (!type) return null;
  const metadata = record(row.metadata);
  return {
    id: String(row.id),
    freightId: String(row.freight_id),
    docType: type,
    status: String(row.status ?? ""),
    provider: PROVIDERS.includes(row.provider as FiscalProvider)
      ? (row.provider as FiscalProvider)
      : "upload",
    environment:
      row.environment === "homologacao" || row.environment === "producao"
        ? (row.environment as FiscalEnvironment)
        : null,
    reference: String(row.reference ?? ""),
    accessKey: str(row.access_key),
    number: str(row.number),
    series: str(row.series),
    protocol: str(row.protocol),
    ciotCode: str(row.ciot_code),
    issuerCnpj: str(row.issuer_cnpj),
    issuedAt: str(row.issued_at),
    authorizedAt: str(row.authorized_at),
    cancelledAt: str(row.cancelled_at),
    closedAt: str(row.closed_at),
    hasXml: !!str(row.xml_storage_path),
    hasPdf: !!str(row.pdf_storage_path),
    sourceDocumentId: str(row.source_document_id),
    replacesDocumentId: str(row.replaces_document_id),
    lastErrorCode: str(row.last_error_code),
    lastErrorMessage: str(row.last_error_message),
    lastErrorKind:
      row.last_error_kind === "negocio" || row.last_error_kind === "tecnico"
        ? (row.last_error_kind as FiscalErrorKind)
        : null,
    fileName: str(metadata.arquivo),
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? row.created_at ?? ""),
  };
}

const ACTORS: readonly DocEventActor[] = ["usuario", "sistema", "integracao", "motorista"];

export function eventFromRow(row: Row): DocEvent {
  return {
    id: String(row.id),
    freightId: String(row.freight_id),
    documentId: str(row.document_id),
    docType: docType(row.doc_type),
    eventType: String(row.event_type ?? ""),
    actorKind: ACTORS.includes(row.actor_kind as DocEventActor)
      ? (row.actor_kind as DocEventActor)
      : "sistema",
    actorLabel: str(row.actor_label) ?? "FrotaK",
    fromStatus: str(row.from_status),
    toStatus: str(row.to_status),
    message: str(row.message),
    integration: str(row.integration),
    correlationId: str(row.correlation_id),
    details: record(row.details),
    occurredAt: String(row.occurred_at ?? row.created_at ?? ""),
    createdAt: String(row.created_at ?? row.occurred_at ?? ""),
  };
}

export function accessFromRpc(value: unknown, workspaceId: string): SmartflowAccess {
  const raw = record(value);
  const permissions = Array.isArray(raw.permissions)
    ? raw.permissions.filter(isSmartflowPermission)
    : [];
  return {
    workspaceId: str(raw.workspaceId) ?? workspaceId,
    tenantId: str(raw.tenantId) ?? "",
    moduleEnabled: raw.moduleEnabled === true,
    permissions,
  };
}
