// CIOT na tela do frete (demandas 20 a 29 e U2): o que public.get_smartflow_ciot devolve e o que o
// operador pode fazer em cada situacao. A tela mostra so as acoes permitidas; o servidor e o banco
// conferem de novo (perfil, situacao, prazos e trava por frete).

export type CiotStatus =
  "pendente" | "processando" | "contingencia" | "gerado" | "rejeitado" | "cancelado" | "encerrado";

export const CIOT_STATUS_LABEL: Record<CiotStatus, string> = {
  pendente: "Não gerado",
  processando: "Aguardando a ANTT",
  contingencia: "Em contingência",
  gerado: "Gerado",
  rejeitado: "Rejeitado",
  cancelado: "Cancelado",
  encerrado: "Encerrado",
};

/** antt: declarado pelo FrotaK; ipef: gerado pela instituicao de pagamento; upload: registrado a mao. */
export type CiotProvider = "antt" | "ipef" | "upload";

export const CIOT_PROVIDER_LABEL: Record<CiotProvider, string> = {
  antt: "ANTT pelo FrotaK",
  ipef: "Instituição de pagamento (IPEF)",
  upload: "Registrado à mão",
};

export type CiotSyncSource = "emissao" | "agendada" | "operador";

export interface CiotValues {
  valorFrete: string | null;
  naturezaCarga: string | null;
  pesoCarga: string | null;
  tipoCarga: string | null;
}

export interface CiotContingency {
  situacao: "aguardando" | "transmitida" | "recusada" | "prazo_vencido";
  justificativa: string | null;
  registradaEm: string | null;
  porNome: string | null;
}

export interface CiotClosing {
  situacao: "agendado" | "enviando" | "encerrado" | "recusado" | "erro" | "aguardando";
  motivo: string | null;
  previstoPara: string | null;
  mensagem: string | null;
  tentativas: number | null;
  parado: boolean;
  manual: boolean;
  porNome: string | null;
}

export interface CiotCancelState {
  situacao: "enviando" | "recusado" | "erro" | "cancelado";
  motivo: string | null;
  mensagem: string | null;
  porNome: string | null;
}

export interface CiotManualInfo {
  arquivo: string | null;
  instituicao: string | null;
  responsavel: string | null;
  observacao: string | null;
  porNome: string | null;
}

export interface CiotPisoRecord {
  situacao: string;
  versao: string | null;
  tabela: string | null;
  piso: number | null;
  valorFrete: number | null;
  versaoTeste: boolean;
  confirmadoPor: string | null;
}

export interface CiotError {
  codigo: string;
  mensagem: string;
}

export interface CiotDocument {
  id: string;
  status: CiotStatus;
  provider: CiotProvider;
  environment: "homologacao" | "producao" | null;
  reference: string;
  code: string | null;
  verifier: string | null;
  protocol: string | null;
  notice: string | null;
  operationId: string | null;
  operationYear: number | null;
  operationType: string | null;
  tripStart: string | null;
  tripEnd: string | null;
  cancelDeadline: string | null;
  currentValues: CiotValues | null;
  issuedAt: string | null;
  generatedAt: string | null;
  cancelledAt: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  filePath: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorKind: "negocio" | "tecnico" | null;
  lastSyncedAt: string | null;
  lastSyncSource: CiotSyncSource | null;
  syncDueAt: string | null;
  syncAttempts: number;
  replacesDocumentId: string | null;
  sentPayload: Record<string, unknown> | null;
  errors: CiotError[];
  contingency: CiotContingency | null;
  closing: CiotClosing | null;
  cancel: CiotCancelState | null;
  manual: CiotManualInfo | null;
  piso: CiotPisoRecord | null;
  /** Recuperado pela consulta: a ANTT nao devolve o AvisoTransportador nela. */
  noticeLost: boolean;
  previousOperations: Array<{ id: string; situacao: string | null; erro: string | null }>;
  createdAt: string;
  updatedAt: string;
}

export interface CiotAttempt {
  id: string;
  documentId: string | null;
  operation: string;
  environment: string | null;
  outcome: "sucesso" | "pendente" | "erro_negocio" | "erro_tecnico";
  status: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  startedAt: string;
  finishedAt: string | null;
  actorLabel: string | null;
  endpoint: string | null;
  request: unknown;
  response: unknown;
}

export interface CiotValidation {
  id: string;
  environment: string;
  outcome: "liberado" | "bloqueado" | "indisponivel";
  plates: string[];
  reasons: string[];
  warnings: string[];
  protocol: string | null;
  message: string | null;
  checkedBy: string | null;
  checkedAt: string;
}

export interface CiotRectification {
  id: string;
  documentId: string;
  status: "processando" | "retificada" | "recusada" | "erro";
  reason: string;
  before: Partial<CiotValues>;
  after: Partial<CiotValues>;
  codes: string[];
  message: string | null;
  protocol: string | null;
  requestedBy: string | null;
  requestedAt: string;
  finishedAt: string | null;
}

export interface CiotSnapshot {
  freightId: string;
  currentId: string | null;
  canAudit: boolean;
  active: boolean;
  lifecycleStatus: string | null;
  required: boolean;
  fleetType: string | null;
  tripFinished: boolean;
  stage: string | null;
  mdfeOpen: boolean;
  /** Ultima chamada a ANTT foi falha tecnica nos ultimos 30 minutos: contingencia liberada. */
  contingencySince: string | null;
  antt: {
    status: string | null;
    environment: string | null;
    ready: boolean;
    eligible: boolean;
  } | null;
  documents: CiotDocument[];
  attempts: CiotAttempt[];
  validations: CiotValidation[];
  rectifications: CiotRectification[];
}

export const CIOT_OPERATION_LABEL: Record<string, string> = {
  validacao_transportador: "Validação do transportador",
  validacao_frota: "Validação da frota",
  declaracao: "Declaração",
  consulta: "Consulta",
  cancelamento: "Cancelamento",
  encerramento: "Encerramento",
  retificacao: "Retificação",
};

export const CIOT_VALIDATION_HOURS = 12;
export const CIOT_CONSULT_COOLDOWN_MS = 15_000;
export const CIOT_CONTINGENCY_WINDOW_MS = 30 * 60 * 1000;

export function currentCiot(snapshot: CiotSnapshot | null): CiotDocument | null {
  if (!snapshot?.currentId) return null;
  return snapshot.documents.find((doc) => doc.id === snapshot.currentId) ?? null;
}

/** Versoes anteriores (canceladas ou substituidas), da mais nova para a mais antiga. */
export function previousCiots(snapshot: CiotSnapshot | null): CiotDocument[] {
  if (!snapshot) return [];
  return snapshot.documents.filter((doc) => doc.id !== snapshot.currentId).reverse();
}

/** Validacao liberada que ainda vale (12 horas, mesmo ambiente, mesmas placas). */
export function validValidation(
  snapshot: CiotSnapshot | null,
  input: { environment: string | null; plates: string[]; now?: number },
): CiotValidation | null {
  if (!snapshot || !input.environment) return null;
  const now = input.now ?? Date.now();
  const latest = snapshot.validations.find((item) => item.environment === input.environment);
  if (!latest || latest.outcome !== "liberado") return null;
  if (now - Date.parse(latest.checkedAt) > CIOT_VALIDATION_HOURS * 60 * 60 * 1000) return null;
  const same =
    latest.plates.length === input.plates.length &&
    latest.plates.every((plate, index) => plate === input.plates[index]);
  return same ? latest : null;
}

export interface CiotPermissions {
  issue: boolean;
  cancel: boolean;
  correct: boolean;
  close: boolean;
  audit: boolean;
}

export interface CiotActions {
  /** Validar transportador e frota na ANTT (20). */
  validate: boolean;
  /** Conferir e declarar: sem CIOT, rejeitado, nao gerado ou o ultimo cancelado. */
  declare: boolean;
  /** Declarar em contingencia: so depois de falha tecnica recente da ANTT (29). */
  contingency: boolean;
  consult: boolean;
  cancel: boolean;
  close: boolean;
  rectify: boolean;
  /** Registrar o CIOT a mao (terceiro pela IPEF, ou gerado fora do FrotaK). */
  registerManual: boolean;
  /** Trocar o CIOT registrado a mao (pede a permissao de cancelar). */
  replaceManual: boolean;
  cancelManual: boolean;
  closeManual: boolean;
  blockedReason: string | null;
}

const NONE: CiotActions = {
  validate: false,
  declare: false,
  contingency: false,
  consult: false,
  cancel: false,
  close: false,
  rectify: false,
  registerManual: false,
  replaceManual: false,
  cancelManual: false,
  closeManual: false,
  blockedReason: null,
};

/** Acoes de acordo com a rota (direta ou manual), a situacao do CIOT e o perfil. */
export function ciotActions(
  snapshot: CiotSnapshot | null,
  permissions: CiotPermissions,
  options: { direct: boolean; now?: number },
): CiotActions {
  if (!snapshot) return NONE;
  if (!snapshot.required) return { ...NONE, blockedReason: "Este frete não exige CIOT." };
  const now = options.now ?? Date.now();
  const doc = currentCiot(snapshot);
  const status = doc?.status ?? null;
  const manualDoc = !!doc && doc.provider !== "antt";
  const busy =
    doc?.cancel?.situacao === "enviando" ||
    doc?.closing?.situacao === "enviando" ||
    snapshot.rectifications.some((item) => item.status === "processando");
  const open = !doc || status === "cancelado";
  const retry = status === "pendente" || status === "rejeitado";
  const active = snapshot.active;
  const recentConsult =
    !!doc?.lastSyncedAt &&
    doc.lastSyncSource === "operador" &&
    now - Date.parse(doc.lastSyncedAt) < CIOT_CONSULT_COOLDOWN_MS;
  const contingencyOpen =
    !!snapshot.contingencySince &&
    now - Date.parse(snapshot.contingencySince) < CIOT_CONTINGENCY_WINDOW_MS;
  const beforeDeadline = !!doc?.cancelDeadline && now < Date.parse(doc.cancelDeadline);
  const result: CiotActions = { ...NONE };

  if (options.direct) {
    result.validate = permissions.issue && active && (open || retry);
    result.declare = permissions.issue && active && (open || retry);
    result.contingency =
      permissions.issue &&
      active &&
      contingencyOpen &&
      (open || status === "pendente" || status === "processando");
    result.consult =
      permissions.issue &&
      !!doc &&
      doc.provider === "antt" &&
      (status === "processando" || status === "contingencia" || status === "gerado") &&
      !recentConsult;
    result.cancel =
      permissions.cancel &&
      doc?.provider === "antt" &&
      status === "gerado" &&
      beforeDeadline &&
      !snapshot.mdfeOpen &&
      !busy;
    result.close =
      permissions.close &&
      doc?.provider === "antt" &&
      status === "gerado" &&
      snapshot.tripFinished &&
      !busy;
    result.rectify =
      permissions.correct &&
      doc?.provider === "antt" &&
      status === "gerado" &&
      doc.operationType === "2" &&
      !busy;
  }
  // Registro a mao: rota manual (terceiro, ANTT sem configurar) ou CIOT feito fora do FrotaK.
  result.registerManual =
    permissions.issue && active && (open || retry) && status !== "processando";
  result.replaceManual =
    permissions.issue && permissions.cancel && active && manualDoc && status === "gerado";
  result.cancelManual =
    permissions.cancel && manualDoc && status === "gerado" && !snapshot.mdfeOpen;
  result.closeManual =
    permissions.close && manualDoc && status === "gerado" && snapshot.tripFinished;

  if (!permissions.issue) {
    result.blockedReason = "Seu perfil acompanha o CIOT, mas não declara nem registra.";
  } else if (!active) {
    result.blockedReason = "Frete encerrado.";
  }
  return result;
}

/** Texto curto do que aconteceu por ultimo com o CIOT (cartao de situacao). */
export function ciotSummary(doc: CiotDocument): string {
  if (doc.provider !== "antt") {
    if (doc.status === "gerado") {
      return doc.provider === "ipef"
        ? "CIOT da instituição de pagamento registrado. Encerre na instituição quando a viagem terminar."
        : "CIOT registrado à mão. Encerre onde ele foi gerado quando a viagem terminar.";
    }
    if (doc.status === "encerrado") return "CIOT encerrado.";
    return "CIOT registrado à mão foi cancelado.";
  }
  switch (doc.status) {
    case "processando":
      return doc.lastErrorMessage
        ? "A ANTT não respondeu ao envio. O FrotaK consulta sozinho; se a ANTT continuar fora, use a contingência."
        : "Declaração enviada. O FrotaK consulta a ANTT sozinho; você não precisa enviar de novo.";
    case "contingencia":
      return doc.contingency?.situacao === "prazo_vencido"
        ? "A contingência passou de 168 horas sem a ANTT receber a declaração. Regularize na ANTT."
        : "Declarado em contingência. O FrotaK transmite para a ANTT assim que ela voltar (até 168 horas).";
    case "gerado":
      if (doc.cancel?.situacao === "enviando") return "Cancelamento pedido; aguardando a ANTT.";
      if (doc.closing?.situacao === "enviando") return "Encerramento enviado; aguardando a ANTT.";
      if (doc.closing?.situacao === "agendado")
        return "Viagem concluída: o encerramento na ANTT está agendado.";
      return "CIOT gerado na ANTT.";
    case "rejeitado":
      return "A ANTT recusou a declaração. Corrija os dados e declare de novo; o histórico guarda cada tentativa.";
    case "cancelado":
      return "CIOT cancelado. Se o frete continua, declare um novo CIOT.";
    case "encerrado":
      return "CIOT encerrado na ANTT.";
    default:
      return doc.lastErrorMessage
        ? "A ANTT não registrou a declaração. Confira e declare de novo."
        : "Pronto para conferir e declarar.";
  }
}

/**
 * Aviso do "Encerrar frete" na Central (28): arquivar o frete agenda o encerramento do CIOT que
 * esta valendo. Frete cancelado pede o cancelamento do CIOT antes, dentro do prazo da ANTT.
 */
export function ciotArchiveWarning(
  ciotStatus: string | null | undefined,
  reason: string,
): string | null {
  if (ciotStatus !== "gerado" && ciotStatus !== "contingencia") return null;
  if (reason === "cancelado_pela_expedicao") {
    return "Este frete tem CIOT valendo. Se a viagem não aconteceu, cancele o CIOT no detalhe do frete antes de arquivar (a ANTT aceita até 24 horas depois do início da viagem); arquivado, o FrotaK encerra o CIOT.";
  }
  return "Este frete tem CIOT valendo: ao arquivar, o FrotaK encerra o CIOT na ANTT sozinho em alguns minutos. CIOT registrado à mão se encerra na instituição.";
}

/** Codigo completo para a fiscalizacao: CIOT (12) e codigo verificador (4). */
export function formatCiotCode(code: string | null, verifier: string | null) {
  if (!code) return "—";
  const blocks = code.replace(/(.{4})(?=.)/g, "$1.");
  return verifier ? `${blocks}-${verifier}` : blocks;
}
