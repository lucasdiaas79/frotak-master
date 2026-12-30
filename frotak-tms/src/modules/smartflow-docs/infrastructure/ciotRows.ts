import type {
  CiotAttempt,
  CiotCancelState,
  CiotClosing,
  CiotContingency,
  CiotDocument,
  CiotError,
  CiotManualInfo,
  CiotPisoRecord,
  CiotProvider,
  CiotRectification,
  CiotSnapshot,
  CiotStatus,
  CiotSyncSource,
  CiotValidation,
  CiotValues,
} from "@/modules/smartflow-docs/domain/ciot";
import type { PisoContext, PisoVersion } from "@/modules/smartflow-docs/domain/piso";

// Retrato do CIOT (public.get_smartflow_ciot) e do piso minimo para os tipos da tela.

type Row = Record<string, unknown>;

const STATUSES: readonly CiotStatus[] = [
  "pendente",
  "processando",
  "contingencia",
  "gerado",
  "rejeitado",
  "cancelado",
  "encerrado",
];
const PROVIDERS: readonly CiotProvider[] = ["antt", "ipef", "upload"];
const SOURCES: readonly CiotSyncSource[] = ["emissao", "agendada", "operador"];
const OUTCOMES = ["sucesso", "pendente", "erro_negocio", "erro_tecnico"] as const;
const CONTINGENCY = ["aguardando", "transmitida", "recusada", "prazo_vencido"] as const;
const CLOSING = ["agendado", "enviando", "encerrado", "recusado", "erro", "aguardando"] as const;
const CANCEL = ["enviando", "recusado", "erro", "cancelado"] as const;
const VALIDATION = ["liberado", "bloqueado", "indisponivel"] as const;
const RECTIFICATION = ["processando", "retificada", "recusada", "erro"] as const;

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

function strings(value: unknown): string[] {
  return list(value)
    .map((item) => str(item))
    .filter((item): item is string => item !== null);
}

function oneOf<T extends string>(options: readonly T[], value: unknown): T | null {
  return typeof value === "string" && (options as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

function valuesOf(value: unknown): CiotValues | null {
  const data = record(value);
  if (!Object.keys(data).length) return null;
  return {
    valorFrete: str(data.valorFrete),
    naturezaCarga: str(data.naturezaCarga),
    pesoCarga: str(data.pesoCarga),
    tipoCarga: str(data.tipoCarga),
  };
}

function partialValues(value: unknown): Partial<CiotValues> {
  const data = record(value);
  const out: Partial<CiotValues> = {};
  for (const key of ["valorFrete", "naturezaCarga", "pesoCarga", "tipoCarga"] as const) {
    const item = str(data[key]);
    if (item) out[key] = item;
  }
  return out;
}

function errorsOf(value: unknown): CiotError[] {
  return list(value)
    .map((item) => record(item))
    .map((item) => ({ codigo: str(item.codigo) ?? "", mensagem: str(item.mensagem) ?? "" }))
    .filter((item) => item.codigo || item.mensagem);
}

function contingencyOf(value: unknown): CiotContingency | null {
  const data = record(value);
  const situacao = oneOf(CONTINGENCY, data.situacao);
  if (!situacao) return null;
  return {
    situacao,
    justificativa: str(data.justificativa),
    registradaEm: str(data.registradaEm),
    porNome: str(data.porNome),
  };
}

function closingOf(value: unknown): CiotClosing | null {
  const data = record(value);
  const situacao = oneOf(CLOSING, data.situacao);
  if (!situacao) return null;
  return {
    situacao,
    motivo: str(data.motivo),
    previstoPara: str(data.previstoPara),
    mensagem: str(data.mensagem),
    tentativas: num(data.tentativas),
    parado: data.parado === true,
    manual: data.manual === true,
    porNome: str(data.porNome),
  };
}

function cancelOf(value: unknown): CiotCancelState | null {
  const data = record(value);
  const situacao = oneOf(CANCEL, data.situacao);
  if (!situacao) return null;
  return {
    situacao,
    motivo: str(data.motivo),
    mensagem: str(data.mensagem),
    porNome: str(data.porNome),
  };
}

function manualOf(metadata: Row, provider: CiotProvider): CiotManualInfo | null {
  if (provider === "antt") return null;
  return {
    arquivo: str(metadata.arquivo),
    instituicao: str(metadata.instituicao),
    responsavel: str(metadata.responsavel),
    observacao: str(metadata.observacao),
    porNome: str(record(metadata.registro).porNome),
  };
}

function pisoOf(value: unknown): CiotPisoRecord | null {
  const data = record(value);
  const situacao = str(data.situacao);
  if (!situacao) return null;
  return {
    situacao,
    versao: str(data.versao),
    tabela: str(data.tabela),
    piso: num(data.piso),
    valorFrete: num(data.valorFrete),
    versaoTeste: data.versaoTeste === true,
    confirmadoPor: str(record(data.confirmacao).porNome),
  };
}

function documentOf(value: unknown): CiotDocument | null {
  const raw = record(value);
  const id = str(raw.id);
  const status = oneOf(STATUSES, raw.status);
  if (!id || !status) return null;
  const metadata = record(raw.metadata);
  const provider = oneOf(PROVIDERS, raw.provider) ?? "antt";
  const environment =
    raw.environment === "producao" || raw.environment === "homologacao" ? raw.environment : null;
  const kind =
    raw.lastErrorKind === "negocio" || raw.lastErrorKind === "tecnico" ? raw.lastErrorKind : null;
  return {
    id,
    status,
    provider,
    environment,
    reference: str(raw.reference) ?? "",
    code: str(raw.code),
    verifier: str(raw.verifier),
    protocol: str(raw.protocol),
    notice: str(raw.notice),
    operationId: str(raw.operationId),
    operationYear: num(raw.operationYear),
    operationType: str(raw.operationType),
    tripStart: str(raw.tripStart),
    tripEnd: str(raw.tripEnd),
    cancelDeadline: str(raw.cancelDeadline),
    currentValues: valuesOf(raw.currentValues),
    issuedAt: str(raw.issuedAt),
    generatedAt: str(raw.generatedAt),
    cancelledAt: str(raw.cancelledAt),
    closedAt: str(raw.closedAt),
    cancelReason: str(raw.cancelReason),
    filePath: str(raw.filePath),
    lastErrorCode: str(raw.lastErrorCode),
    lastErrorMessage: str(raw.lastErrorMessage),
    lastErrorKind: kind,
    lastSyncedAt: str(raw.lastSyncedAt),
    lastSyncSource: oneOf(SOURCES, raw.lastSyncSource),
    syncDueAt: str(raw.syncDueAt),
    syncAttempts: num(raw.syncAttempts) ?? 0,
    replacesDocumentId: str(raw.replacesDocumentId),
    sentPayload:
      raw.sentPayload && typeof raw.sentPayload === "object" ? (raw.sentPayload as Row) : null,
    errors: errorsOf(metadata.erros),
    contingency: contingencyOf(metadata.contingencia),
    closing: closingOf(metadata.encerramento),
    cancel: cancelOf(metadata.cancelamento),
    manual: manualOf(metadata, provider),
    piso: pisoOf(metadata.piso),
    noticeLost: metadata.avisoNaoRecuperado === true,
    previousOperations: list(metadata.operacoesAnteriores)
      .map((item) => record(item))
      .map((item) => ({
        id: str(item.id) ?? "",
        situacao: str(item.situacao),
        erro: str(item.erro),
      }))
      .filter((item) => item.id),
    createdAt: str(raw.createdAt) ?? "",
    updatedAt: str(raw.updatedAt) ?? "",
  };
}

function attemptOf(value: unknown): CiotAttempt | null {
  const raw = record(value);
  const id = str(raw.id);
  const outcome = oneOf(OUTCOMES, raw.outcome);
  if (!id || !outcome) return null;
  return {
    id,
    documentId: str(raw.documentId),
    operation: str(raw.operation) ?? "consulta",
    environment: str(raw.environment),
    outcome,
    status: num(raw.status),
    errorCode: str(raw.errorCode),
    errorMessage: str(raw.errorMessage),
    latencyMs: num(raw.latencyMs),
    startedAt: str(raw.startedAt) ?? "",
    finishedAt: str(raw.finishedAt),
    actorLabel: str(raw.actorLabel),
    endpoint: str(raw.endpoint),
    request: raw.request ?? null,
    response: raw.response ?? null,
  };
}

function validationOf(value: unknown): CiotValidation | null {
  const raw = record(value);
  const id = str(raw.id);
  const outcome = oneOf(VALIDATION, raw.outcome);
  if (!id || !outcome) return null;
  return {
    id,
    environment: str(raw.environment) ?? "",
    outcome,
    plates: strings(raw.plates),
    reasons: strings(raw.reasons),
    warnings: strings(raw.warnings),
    protocol: str(raw.protocol),
    message: str(raw.message),
    checkedBy: str(raw.checkedBy),
    checkedAt: str(raw.checkedAt) ?? "",
  };
}

function rectificationOf(value: unknown): CiotRectification | null {
  const raw = record(value);
  const id = str(raw.id);
  const status = oneOf(RECTIFICATION, raw.status);
  if (!id || !status) return null;
  return {
    id,
    documentId: str(raw.documentId) ?? "",
    status,
    reason: str(raw.reason) ?? "",
    before: partialValues(raw.before),
    after: partialValues(raw.after),
    codes: strings(raw.codes),
    message: str(raw.message),
    protocol: str(raw.protocol),
    requestedBy: str(raw.requestedBy),
    requestedAt: str(raw.requestedAt) ?? "",
    finishedAt: str(raw.finishedAt),
  };
}

export function ciotSnapshotFromRpc(value: unknown, freightId: string): CiotSnapshot {
  const raw = record(value);
  const antt = record(raw.antt);
  return {
    freightId: str(raw.freightId) ?? freightId,
    currentId: str(raw.currentId),
    canAudit: raw.canAudit === true,
    active: raw.active === true,
    lifecycleStatus: str(raw.lifecycleStatus),
    required: raw.required !== false,
    fleetType: str(raw.fleetType),
    tripFinished: raw.tripFinished === true,
    stage: str(raw.stage),
    mdfeOpen: raw.mdfeOpen === true,
    contingencySince: str(raw.contingencySince),
    antt: Object.keys(antt).length
      ? {
          status: str(antt.status),
          environment: str(antt.environment),
          ready: antt.ready === true,
          eligible: antt.eligible === true,
        }
      : null,
    documents: list(raw.documents)
      .map(documentOf)
      .filter((item): item is CiotDocument => item !== null),
    attempts: list(raw.attempts)
      .map(attemptOf)
      .filter((item): item is CiotAttempt => item !== null),
    validations: list(raw.validations)
      .map(validationOf)
      .filter((item): item is CiotValidation => item !== null),
    rectifications: list(raw.rectifications)
      .map(rectificationOf)
      .filter((item): item is CiotRectification => item !== null),
  };
}

function versionOf(value: unknown): PisoVersion | null {
  const raw = record(value);
  const id = str(raw.id);
  const start = str(raw.vigenciaInicio);
  if (!id || !start) return null;
  return {
    id,
    norma: str(raw.norma) ?? "",
    situacao: raw.situacao === "oficial" ? "oficial" : "teste",
    vigenciaInicio: start.slice(0, 10),
    vigenciaFim: str(raw.vigenciaFim)?.slice(0, 10) ?? null,
    fonte: str(raw.fonte) ?? "",
    publicadoEm: str(raw.publicadoEm),
    parametros: record(raw.parametros),
    observacao: str(raw.observacao),
    coeficientes: list(raw.coeficientes)
      .map((item) => record(item))
      .map((item) => ({
        tabela: str(item.tabela) ?? "",
        tipoCarga: num(item.tipoCarga) ?? 0,
        eixos: num(item.eixos) ?? 0,
        ccd: num(item.ccd) ?? 0,
        cc: num(item.cc) ?? 0,
      }))
      .filter((item) => item.tabela && item.tipoCarga && item.eixos),
  };
}

export function pisoContextFromJson(value: unknown): PisoContext | undefined {
  const raw = record(value);
  const today = str(raw.today);
  if (!today) return undefined;
  return {
    today: today.slice(0, 10),
    versions: list(raw.versions)
      .map(versionOf)
      .filter((item): item is PisoVersion => item !== null),
  };
}
