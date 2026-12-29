import type {
  CteAttempt,
  CteCancelState,
  CteCorrection,
  CteDocument,
  CteSnapshot,
  CteStatus,
  CteSyncSource,
} from "@/modules/smartflow-docs/domain/cte";
import type { CteSefazError } from "@/modules/smartflow-docs/domain/cteFocus";

// Retrato do CT-e (public.get_smartflow_cte) para os tipos da tela.

type Row = Record<string, unknown>;

const STATUSES: readonly CteStatus[] = [
  "pendente",
  "processando",
  "autorizado",
  "rejeitado",
  "denegado",
  "cancelado",
];
const SOURCES: readonly CteSyncSource[] = [
  "emissao",
  "aviso",
  "agendada",
  "operador",
  "cancelamento",
];
const OUTCOMES = ["sucesso", "pendente", "erro_negocio", "erro_tecnico"] as const;
const CANCEL_STATES = ["enviando", "recusado", "erro", "cancelado"] as const;
const CORRECTION_STATES = ["processando", "autorizada", "rejeitada"] as const;

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function oneOf<T extends string>(options: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function errorsOf(value: unknown): CteSefazError[] {
  return list(value)
    .map((item) => record(item))
    .map((item) => ({ codigo: str(item.codigo) ?? "", mensagem: str(item.mensagem) ?? "" }))
    .filter((item) => item.codigo || item.mensagem);
}

function cancelOf(value: unknown): CteCancelState | null {
  const data = record(value);
  const situacao = oneOf(CANCEL_STATES, data.situacao);
  if (!situacao) return null;
  const state: CteCancelState = { situacao };
  const motivo = str(data.motivo);
  if (motivo) state.motivo = motivo;
  const porNome = str(data.porNome);
  if (porNome) state.porNome = porNome;
  const em = str(data.em);
  if (em) state.em = em;
  const statusSefaz = str(data.statusSefaz);
  if (statusSefaz) state.statusSefaz = statusSefaz;
  const mensagem = str(data.mensagem);
  if (mensagem) state.mensagem = mensagem;
  return state;
}

export function cteDocumentFromJson(value: unknown): CteDocument | null {
  const row = record(value);
  const id = str(row.id);
  const status = oneOf(STATUSES, row.status);
  if (!id || !status) return null;
  const metadata = record(row.metadata);
  const focus = record(metadata.focus);
  const payload = row.sentPayload;
  return {
    id,
    status,
    environment: oneOf(["homologacao", "producao"] as const, row.environment),
    reference: str(row.reference) ?? "",
    accessKey: str(row.accessKey),
    number: str(row.number),
    series: str(row.series),
    protocol: str(row.protocol),
    issuerCnpj: str(row.issuerCnpj),
    issuedAt: str(row.issuedAt),
    authorizedAt: str(row.authorizedAt),
    cancelledAt: str(row.cancelledAt),
    cancelReason: str(row.cancelReason),
    xmlPath: str(row.xmlPath),
    pdfPath: str(row.pdfPath),
    cancelXmlPath: str(row.cancelXmlPath),
    lastErrorCode: str(row.lastErrorCode),
    lastErrorMessage: str(row.lastErrorMessage),
    lastErrorKind: oneOf(["negocio", "tecnico"] as const, row.lastErrorKind),
    lastSyncedAt: str(row.lastSyncedAt),
    lastSyncSource: oneOf(SOURCES, row.lastSyncSource),
    syncDueAt: str(row.syncDueAt),
    syncAttempts: num(row.syncAttempts) ?? 0,
    replacesDocumentId: str(row.replacesDocumentId),
    sentPayload:
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null,
    errors: errorsOf(metadata.erros),
    sefazStatus: str(focus.statusSefaz),
    sefazMessage: str(focus.mensagemSefaz),
    cancel: cancelOf(metadata.cancelamento),
    fingerprint: str(metadata.impressao),
    filesError: str(record(metadata.arquivosErro).mensagem),
    createdAt: str(row.createdAt) ?? "",
    updatedAt: str(row.updatedAt) ?? "",
  };
}

function attemptFromJson(value: unknown): CteAttempt | null {
  const row = record(value);
  const id = str(row.id);
  const outcome = oneOf(OUTCOMES, row.outcome);
  if (!id || !outcome) return null;
  return {
    id,
    documentId: str(row.documentId) ?? "",
    operation: str(row.operation) ?? "",
    environment: str(row.environment),
    outcome,
    status: num(row.status),
    errorCode: str(row.errorCode),
    errorMessage: str(row.errorMessage),
    latencyMs: num(row.latencyMs),
    startedAt: str(row.startedAt) ?? "",
    finishedAt: str(row.finishedAt),
    actorLabel: str(row.actorLabel),
    endpoint: str(row.endpoint),
    request: row.request ?? null,
    response: row.response ?? null,
  };
}

function correctionFromJson(value: unknown): CteCorrection | null {
  const row = record(value);
  const id = str(row.id);
  const status = oneOf(CORRECTION_STATES, row.status);
  if (!id || !status) return null;
  return {
    id,
    documentId: str(row.documentId) ?? "",
    field: str(row.field) ?? "",
    label: str(row.label) ?? str(row.field) ?? "",
    value: typeof row.value === "string" ? row.value : "",
    status,
    sequence: num(row.sequence),
    sefazStatus: str(row.sefazStatus),
    message: str(row.message),
    xmlPath: str(row.xmlPath),
    requestedBy: str(row.requestedBy),
    requestedAt: str(row.requestedAt) ?? "",
    finishedAt: str(row.finishedAt),
  };
}

export function cteSnapshotFromRpc(value: unknown, freightId: string): CteSnapshot {
  const data = record(value);
  return {
    freightId: str(data.freightId) ?? freightId,
    currentId: str(data.currentId),
    canAudit: data.canAudit === true,
    active: data.active !== false,
    required: data.required !== false,
    nfeReady: data.nfeReady === true,
    documents: list(data.documents)
      .map(cteDocumentFromJson)
      .filter((doc): doc is CteDocument => !!doc),
    attempts: list(data.attempts)
      .map(attemptFromJson)
      .filter((item): item is CteAttempt => !!item),
    corrections: list(data.corrections)
      .map(correctionFromJson)
      .filter((item): item is CteCorrection => !!item),
  };
}
