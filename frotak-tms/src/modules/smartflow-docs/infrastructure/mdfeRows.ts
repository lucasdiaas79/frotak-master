import type { CteSefazError } from "@/modules/smartflow-docs/domain/cteFocus";
import type {
  MdfeAttempt,
  MdfeCancelState,
  MdfeCloseSituation,
  MdfeCloseState,
  MdfeDocument,
  MdfePlace,
  MdfeSnapshot,
  MdfeStatus,
  MdfeSyncSource,
} from "@/modules/smartflow-docs/domain/mdfe";

// Retrato do MDF-e (public.get_smartflow_mdfe) para os tipos da tela.

type Row = Record<string, unknown>;

const STATUSES: readonly MdfeStatus[] = [
  "pendente",
  "processando",
  "autorizado",
  "rejeitado",
  "cancelado",
  "encerrado",
];
const SOURCES: readonly MdfeSyncSource[] = [
  "emissao",
  "aviso",
  "agendada",
  "operador",
  "cancelamento",
  "encerramento",
];
const OUTCOMES = ["sucesso", "pendente", "erro_negocio", "erro_tecnico"] as const;
const CANCEL_STATES = ["enviando", "recusado", "erro", "cancelado"] as const;
const CLOSE_STATES: readonly MdfeCloseSituation[] = [
  "aguardando",
  "agendado",
  "enviando",
  "recusado",
  "erro",
  "encerrado",
];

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

export function mdfePlaceFromJson(value: unknown): MdfePlace | null {
  const data = record(value);
  const codigo = str(data.codigo);
  const uf = str(data.uf);
  if (!codigo || !/^\d{7}$/.test(codigo) || !uf) return null;
  return { codigo, nome: str(data.nome) ?? codigo, uf: uf.toUpperCase() };
}

function cancelOf(value: unknown): MdfeCancelState | null {
  const data = record(value);
  const situacao = oneOf(CANCEL_STATES, data.situacao);
  if (!situacao) return null;
  const state: MdfeCancelState = { situacao };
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

function closeOf(value: unknown): MdfeCloseState | null {
  const data = record(value);
  const situacao = oneOf(CLOSE_STATES, data.situacao);
  if (!situacao) return null;
  return {
    situacao,
    local: mdfePlaceFromJson(data.local),
    data: str(data.data),
    origem: oneOf(["operador", "agendada"] as const, data.origem),
    porNome: str(data.porNome),
    em: str(data.em),
    motivo: str(data.motivo),
    tentativas: num(data.tentativas) ?? 0,
    statusSefaz: str(data.statusSefaz),
    mensagem: str(data.mensagem),
    proximaEm: str(data.proximaEm),
    concluidoEm: str(data.concluidoEm),
  };
}

export function mdfeDocumentFromJson(value: unknown): MdfeDocument | null {
  const row = record(value);
  const id = str(row.id);
  const status = oneOf(STATUSES, row.status);
  if (!id || !status) return null;
  const metadata = record(row.metadata);
  const focus = record(metadata.focus);
  const payload = row.sentPayload;
  const sent =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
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
    closedAt: str(row.closedAt),
    cancelDeadline: str(row.cancelDeadline),
    unloadPlace: mdfePlaceFromJson(row.unloadPlace),
    xmlPath: str(row.xmlPath),
    pdfPath: str(row.pdfPath),
    cancelXmlPath: str(row.cancelXmlPath),
    closeXmlPath: str(row.closeXmlPath),
    lastErrorCode: str(row.lastErrorCode),
    lastErrorMessage: str(row.lastErrorMessage),
    lastErrorKind: oneOf(["negocio", "tecnico"] as const, row.lastErrorKind),
    lastSyncedAt: str(row.lastSyncedAt),
    lastSyncSource: oneOf(SOURCES, row.lastSyncSource),
    syncDueAt: str(row.syncDueAt),
    syncAttempts: num(row.syncAttempts) ?? 0,
    replacesDocumentId: str(row.replacesDocumentId),
    sentPayload: sent,
    errors: errorsOf(metadata.erros),
    sefazStatus: str(focus.statusSefaz),
    sefazMessage: str(focus.mensagemSefaz),
    cancel: cancelOf(metadata.cancelamento),
    close: closeOf(metadata.encerramento),
    fingerprint: str(metadata.impressao),
    filesError: str(record(metadata.arquivosErro).mensagem),
    plate: str(record(sent?.modal_rodoviario).placa_veiculo),
    ufFim: str(sent?.uf_fim),
    createdAt: str(row.createdAt) ?? "",
    updatedAt: str(row.updatedAt) ?? "",
  };
}

function attemptFromJson(value: unknown): MdfeAttempt | null {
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

export function mdfeSnapshotFromRpc(value: unknown, freightId: string): MdfeSnapshot {
  const data = record(value);
  return {
    freightId: str(data.freightId) ?? freightId,
    currentId: str(data.currentId),
    canAudit: data.canAudit === true,
    active: data.active !== false,
    required: data.required !== false,
    nfeReady: data.nfeReady === true,
    cteReady: data.cteReady === true,
    ciotReady: data.ciotReady === true,
    canClose: data.canClose === true,
    today: str(data.today) ?? new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10),
    documents: list(data.documents)
      .map(mdfeDocumentFromJson)
      .filter((doc): doc is MdfeDocument => !!doc),
    attempts: list(data.attempts)
      .map(attemptFromJson)
      .filter((item): item is MdfeAttempt => !!item),
  };
}
