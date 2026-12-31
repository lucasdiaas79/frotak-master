import type {
  ContextDocument,
  ContextNfe,
  DocumentContext,
  DraftDocType,
  DraftValue,
  MdfeHistory,
  OpenMdfe,
  StoredDraft,
  StoredDraftEntry,
} from "@/modules/smartflow-docs/domain/documentDraft";
import type {
  NfeCheck,
  NfeData,
  NfeFileFormat,
  NfeFileRef,
  NfeList,
  NfeParty,
  NfeRecord,
  NfeStatus,
} from "@/modules/smartflow-docs/domain/nfe";
import { pisoContextFromJson } from "@/modules/smartflow-docs/infrastructure/ciotRows";
import { readinessFromRpc } from "@/modules/smartflow-docs/infrastructure/readinessRows";

// Retratos de public.get_smartflow_nfes e public.get_smartflow_document_context (migration
// 202612290003) para os tipos do dominio. Sem dependencia do cliente Supabase, para os testes.

type Row = Record<string, unknown>;

function record(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
}

function str(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const NFE_STATUSES: readonly NfeStatus[] = [
  "recebida",
  "em_conferencia",
  "aprovada",
  "reprovada",
  "cancelada",
];

function nfeStatus(value: unknown): NfeStatus {
  return NFE_STATUSES.includes(value as NfeStatus) ? (value as NfeStatus) : "em_conferencia";
}

function environment(value: unknown): "producao" | "homologacao" | null {
  return value === "producao" || value === "homologacao" ? value : null;
}

function partyFromJson(value: unknown): NfeParty | null {
  const raw = record(value);
  if (!raw) return null;
  return {
    taxId: str(raw.taxId),
    name: str(raw.name),
    stateRegistration: str(raw.stateRegistration),
    street: str(raw.street),
    number: str(raw.number),
    district: str(raw.district),
    municipalityCode: str(raw.municipalityCode),
    municipalityName: str(raw.municipalityName),
    uf: str(raw.uf),
    postalCode: str(raw.postalCode),
  };
}

export function nfeDataFromJson(value: unknown): NfeData | null {
  const raw = record(value);
  if (!raw) return null;
  const volumes = record(raw.volumes);
  const totals = record(raw.totals);
  const items = record(raw.items);
  const main = record(items?.main);
  const protocol = record(raw.protocol);
  return {
    source: raw.source === "key" ? "key" : "xml",
    key: str(raw.key),
    series: str(raw.series),
    number: str(raw.number),
    issuedAt: str(raw.issuedAt),
    nature: str(raw.nature),
    environment: environment(raw.environment),
    emitter: partyFromJson(raw.emitter),
    recipient: partyFromJson(raw.recipient),
    carrier: partyFromJson(raw.carrier),
    freightMode: str(raw.freightMode),
    volumes: volumes
      ? {
          quantity: num(volumes.quantity),
          grossKg: num(volumes.grossKg),
          netKg: num(volumes.netKg),
        }
      : null,
    totals: totals ? { value: num(totals.value), products: num(totals.products) } : null,
    items: items
      ? {
          count: num(items.count),
          main: main
            ? {
                description: str(main.description),
                ncm: str(main.ncm),
                cfop: str(main.cfop),
                value: num(main.value),
              }
            : null,
        }
      : null,
    protocol: protocol
      ? {
          number: str(protocol.number),
          status: str(protocol.status),
          message: str(protocol.message),
          receivedAt: str(protocol.receivedAt),
        }
      : null,
  };
}

function checkFromJson(value: unknown): NfeCheck | null {
  const raw = record(value);
  const code = str(raw?.code);
  if (!raw || !code) return null;
  return {
    code,
    level: raw.level === "erro" ? "erro" : "aviso",
    message: str(raw.message) ?? code,
  };
}

function fileFromJson(value: unknown): NfeFileRef | null {
  const raw = record(value);
  const path = str(raw?.path);
  if (!raw || !path) return null;
  return {
    bucket: str(raw.bucket) ?? "freight-documents",
    path,
    name: str(raw.name) ?? path.split("/").pop() ?? path,
    mime: str(raw.mime),
    size: num(raw.size),
    source: str(raw.source),
  };
}

function nfeFormat(value: unknown): NfeFileFormat | "arquivo" {
  return value === "xml" || value === "pdf" || value === "imagem" ? value : "arquivo";
}

export function nfeRecordFromJson(value: unknown): NfeRecord | null {
  const raw = record(value);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  return {
    id,
    status: nfeStatus(raw.status),
    live: raw.live === true,
    accessKey: str(raw.accessKey),
    number: str(raw.number),
    series: str(raw.series),
    issuerTaxId: str(raw.issuerTaxId),
    issuedAt: str(raw.issuedAt),
    environment: environment(raw.environment),
    protocol: str(raw.protocol),
    reference: str(raw.reference) ?? id,
    format: nfeFormat(raw.format),
    keySource: raw.keySource === "xml" || raw.keySource === "digitada" ? raw.keySource : null,
    xmlSha256: str(raw.xmlSha256),
    nfe: nfeDataFromJson(raw.nfe),
    replacesDocumentId: str(raw.replacesDocumentId),
    replacedById: str(raw.replacedById),
    reviewedAt: str(raw.reviewedAt),
    reviewedBy: str(raw.reviewedBy),
    reviewReason: str(raw.reviewReason),
    confirmedWarnings: list(raw.confirmedWarnings)
      .map((item) => str(item))
      .filter((item): item is string => item !== null),
    createdAt: str(raw.createdAt) ?? "",
    createdBy: str(raw.createdBy),
    file: fileFromJson(raw.file),
    checks: list(raw.checks)
      .map(checkFromJson)
      .filter((item): item is NfeCheck => item !== null),
  };
}

export function nfeListFromRpc(value: unknown, freightId: string): NfeList {
  const raw = record(value) ?? {};
  return {
    freightId: str(raw.freightId) ?? freightId,
    active: raw.active === true,
    locked: raw.locked === true,
    stream: str(raw.stream) ?? "pendente",
    documents: list(raw.documents)
      .map(nfeRecordFromJson)
      .filter((item): item is NfeRecord => item !== null),
  };
}

// Rascunho -------------------------------------------------------------------------------------

/** Valor gravado no rascunho: o banco so aceita texto, numero, lista e municipio. */
export function draftValueFromJson(value: unknown): DraftValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => String(item));
  const raw = record(value);
  const code = str(raw?.code);
  if (raw && code) return { code, name: str(raw.name) ?? code, uf: str(raw.uf) ?? "" };
  return null;
}

function draftEntryFromJson(value: unknown): StoredDraftEntry | null {
  const raw = record(value);
  if (!raw || (raw.origin !== "manual" && raw.origin !== "override")) return null;
  return {
    value: draftValueFromJson(raw.value),
    origin: raw.origin,
    autoValue: "autoValue" in raw ? draftValueFromJson(raw.autoValue) : null,
    label: str(raw.label),
    by: str(raw.by),
    byLabel: str(raw.byLabel),
    at: str(raw.at),
  };
}

export function storedDraftFromJson(value: unknown): StoredDraft {
  const raw = record(value) ?? {};
  const draft: StoredDraft = {};
  for (const [key, entry] of Object.entries(raw)) {
    const parsed = draftEntryFromJson(entry);
    if (parsed) draft[key] = parsed;
  }
  return draft;
}

const DRAFT_TYPES: readonly DraftDocType[] = ["cte", "ciot", "mdfe"];

function contextDocumentFromJson(value: unknown): ContextDocument | null {
  const raw = record(value);
  const id = str(raw?.id);
  const docType = raw?.docType;
  if (!raw || !id || (docType !== "cte" && docType !== "ciot" && docType !== "mdfe")) return null;
  return {
    id,
    docType,
    status: str(raw.status) ?? "pendente",
    accessKey: str(raw.accessKey),
    number: str(raw.number),
    series: str(raw.series),
    ciotCode: str(raw.ciotCode),
    protocol: str(raw.protocol),
    ciotVerifier: str(raw.ciotVerifier),
    anttNotice: str(raw.anttNotice),
    provider: str(raw.provider),
    ciotResponsible: str(raw.ciotResponsible),
    value: num(raw.value),
  };
}

function openMdfeFromJson(value: unknown): OpenMdfe | null {
  const raw = record(value);
  const freightId = str(raw?.freightId);
  // Sem placa nao ha o que conferir (rejeicao 611 e por placa e UF de fim).
  if (!raw || !freightId || !str(raw.plate)) return null;
  return {
    freightId,
    reference: str(raw.reference) ?? "",
    number: str(raw.number),
    status: str(raw.status) ?? "autorizado",
    plate: str(raw.plate),
    ufFim: str(raw.ufFim),
    authorizedAt: str(raw.authorizedAt),
  };
}

/** Ultimo seguro e pagamento e os MDF-e abertos de outros fretes (Onda 6). */
export function mdfeHistoryFromJson(value: unknown): MdfeHistory {
  const raw = record(value) ?? {};
  const last = record(raw.last);
  const documentId = str(last?.documentId);
  const lastPayment = record(raw.lastPayment);
  const paymentDocumentId = str(lastPayment?.documentId);
  return {
    lastPayment:
      lastPayment && paymentDocumentId
        ? {
            documentId: paymentDocumentId,
            number: str(lastPayment.number),
            authorizedAt: str(lastPayment.authorizedAt),
            pagamento: record(lastPayment.pagamento),
          }
        : null,
    last:
      last && documentId
        ? {
            documentId,
            number: str(last.number),
            authorizedAt: str(last.authorizedAt),
            seguro: record(last.seguro),
            pagamento: record(last.pagamento),
          }
        : null,
    open: list(raw.open)
      .map(openMdfeFromJson)
      .filter((item): item is OpenMdfe => item !== null),
  };
}

function contextNfeFromJson(value: unknown): ContextNfe | null {
  const raw = record(value);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  return {
    id,
    status: str(raw.status) ?? "em_conferencia",
    accessKey: str(raw.accessKey),
    number: str(raw.number),
    series: str(raw.series),
    nfe: nfeDataFromJson(raw.nfe),
  };
}

export function documentContextFromRpc(value: unknown): DocumentContext {
  const raw = record(value) ?? {};
  const operation = record(raw.operation) ?? {};
  const drafts = record(raw.drafts) ?? {};
  const editable = record(raw.editable) ?? {};
  const storedDrafts: Partial<Record<DraftDocType, StoredDraft>> = {};
  for (const type of DRAFT_TYPES) {
    if (drafts[type]) storedDrafts[type] = storedDraftFromJson(drafts[type]);
  }
  return {
    ...readinessFromRpc(raw),
    operation: {
      originUf: str(operation.originUf),
      destinationUf: str(operation.destinationUf),
      taxRate: num(operation.taxRate),
      taxRuleSource: str(operation.taxRuleSource),
      paymentTermDays: num(operation.paymentTermDays),
      startedAt: str(operation.startedAt),
      loadedAt: str(operation.loadedAt),
      active: operation.active === true,
    },
    nfes: list(raw.nfes)
      .map(contextNfeFromJson)
      .filter((item): item is ContextNfe => item !== null),
    documents: list(raw.documents)
      .map(contextDocumentFromJson)
      .filter((item): item is ContextDocument => item !== null),
    drafts: storedDrafts,
    editable: {
      cte: editable.cte === true,
      ciot: editable.ciot === true,
      mdfe: editable.mdfe === true,
    },
    piso: pisoContextFromJson(raw.piso),
    mdfeHistory: mdfeHistoryFromJson(raw.mdfeHistory),
  };
}
