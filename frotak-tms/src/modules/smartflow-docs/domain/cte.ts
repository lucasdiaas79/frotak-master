import type { CteSefazError } from "@/modules/smartflow-docs/domain/cteFocus";

// CT-e na tela do frete (demandas 13 a 19): o que public.get_smartflow_cte devolve e o que o
// operador pode fazer em cada situacao. A tela mostra so as acoes permitidas; o servidor e o banco
// conferem de novo (perfil, situacao e trava por frete).

export type CteStatus =
  "pendente" | "processando" | "autorizado" | "rejeitado" | "denegado" | "cancelado";

export const CTE_STATUS_LABEL: Record<CteStatus, string> = {
  pendente: "Não enviado",
  processando: "Processando na SEFAZ",
  autorizado: "Autorizado",
  rejeitado: "Rejeitado",
  denegado: "Denegado",
  cancelado: "Cancelado",
};

export type CteSyncSource = "emissao" | "aviso" | "agendada" | "operador" | "cancelamento";

export const CTE_SYNC_SOURCE_LABEL: Record<CteSyncSource, string> = {
  emissao: "resposta do envio",
  aviso: "aviso da Focus NF",
  agendada: "consulta automática",
  operador: "consulta pedida na tela",
  cancelamento: "cancelamento",
};

export interface CteCancelState {
  situacao: "enviando" | "recusado" | "erro" | "cancelado";
  motivo?: string;
  porNome?: string;
  em?: string;
  statusSefaz?: string;
  mensagem?: string;
}

export interface CteDocument {
  id: string;
  status: CteStatus;
  environment: "homologacao" | "producao" | null;
  reference: string;
  accessKey: string | null;
  number: string | null;
  series: string | null;
  protocol: string | null;
  issuerCnpj: string | null;
  issuedAt: string | null;
  authorizedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  xmlPath: string | null;
  pdfPath: string | null;
  cancelXmlPath: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorKind: "negocio" | "tecnico" | null;
  lastSyncedAt: string | null;
  lastSyncSource: CteSyncSource | null;
  syncDueAt: string | null;
  syncAttempts: number;
  replacesDocumentId: string | null;
  sentPayload: Record<string, unknown> | null;
  errors: CteSefazError[];
  sefazStatus: string | null;
  sefazMessage: string | null;
  cancel: CteCancelState | null;
  fingerprint: string | null;
  filesError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CteAttempt {
  id: string;
  documentId: string;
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

export interface CteCorrection {
  id: string;
  documentId: string;
  field: string;
  label: string;
  value: string;
  status: "processando" | "autorizada" | "rejeitada";
  sequence: number | null;
  sefazStatus: string | null;
  message: string | null;
  xmlPath: string | null;
  requestedBy: string | null;
  requestedAt: string;
  finishedAt: string | null;
}

export interface CteSnapshot {
  freightId: string;
  currentId: string | null;
  canAudit: boolean;
  /** Frete em andamento (encerrado nao emite). */
  active: boolean;
  /** O CT-e foi exigido neste frete. */
  required: boolean;
  /** NF-e aprovada (ou dispensada): a regra do banco para liberar o envio. */
  nfeReady: boolean;
  documents: CteDocument[];
  attempts: CteAttempt[];
  corrections: CteCorrection[];
}

export const CTE_OPERATION_LABEL: Record<string, string> = {
  emissao: "Envio",
  consulta: "Consulta",
  cancelamento: "Cancelamento",
  carta_correcao: "Carta de correção",
  arquivos: "Arquivos",
  aviso: "Cadastro do aviso",
};

export function currentCte(snapshot: CteSnapshot | null): CteDocument | null {
  if (!snapshot?.currentId) return null;
  return snapshot.documents.find((doc) => doc.id === snapshot.currentId) ?? null;
}

/** Versoes anteriores (canceladas, denegadas), da mais nova para a mais antiga. */
export function previousCtes(snapshot: CteSnapshot | null): CteDocument[] {
  if (!snapshot) return [];
  return snapshot.documents.filter((doc) => doc.id !== snapshot.currentId).reverse();
}

export interface CtePermissions {
  issue: boolean;
  cancel: boolean;
  correct: boolean;
  audit: boolean;
}

export interface CteActions {
  /** Conferir e emitir: sem CT-e ou com o ultimo cancelado/denegado. */
  emit: boolean;
  /** Conferir e enviar de novo o mesmo CT-e (rejeitado ou nao enviado), mesma referencia. */
  retry: boolean;
  consult: boolean;
  cancel: boolean;
  correct: boolean;
  /** Por que o botao principal nao aparece (aguardando NF-e, sem permissao...). */
  blockedReason: string | null;
}

export const CTE_CONSULT_COOLDOWN_MS = 15_000;

/** Acoes de acordo com a situacao do CT-e atual e o perfil (a tela esconde o que nao pode). */
export function cteActions(
  doc: CteDocument | null,
  permissions: CtePermissions,
  options: { nfeApproved: boolean; active: boolean; now?: number },
): CteActions {
  const none: CteActions = {
    emit: false,
    retry: false,
    consult: false,
    cancel: false,
    correct: false,
    blockedReason: null,
  };
  if (!options.active) return { ...none, blockedReason: "Frete encerrado." };
  const status = doc?.status ?? null;
  const canEmitNew = !doc || status === "cancelado" || status === "denegado";
  const cancelling = doc?.cancel?.situacao === "enviando";
  const recentConsult =
    !!doc?.lastSyncedAt &&
    doc.lastSyncSource === "operador" &&
    (options.now ?? Date.now()) - Date.parse(doc.lastSyncedAt) < CTE_CONSULT_COOLDOWN_MS;
  const result: CteActions = {
    ...none,
    emit: permissions.issue && canEmitNew && options.nfeApproved,
    retry:
      permissions.issue && (status === "rejeitado" || status === "pendente") && options.nfeApproved,
    consult:
      permissions.issue &&
      !!doc &&
      (status === "processando" || status === "autorizado" || cancelling) &&
      !recentConsult,
    cancel: permissions.cancel && status === "autorizado" && !cancelling,
    correct: permissions.correct && status === "autorizado" && !cancelling,
  };
  if (!permissions.issue) {
    result.blockedReason = "Seu perfil acompanha o CT-e, mas não emite.";
  } else if (
    (canEmitNew || status === "rejeitado" || status === "pendente") &&
    !options.nfeApproved
  ) {
    result.blockedReason = "O CT-e sai depois da NF-e aprovada na conferência.";
  }
  return result;
}

/** Texto curto do que aconteceu por ultimo com o CT-e (cartao de situacao). */
export function cteSummary(doc: CteDocument): string {
  switch (doc.status) {
    case "processando":
      return "Enviado para a SEFAZ. O FrotaK consulta a situação sozinho; você não precisa enviar de novo.";
    case "autorizado":
      return doc.cancel?.situacao === "enviando"
        ? "Cancelamento pedido; aguardando a SEFAZ."
        : "Autorizado pela SEFAZ.";
    case "rejeitado":
      return "A SEFAZ rejeitou o CT-e. Corrija os dados e envie de novo; o histórico guarda cada tentativa.";
    case "denegado":
      return "Uso denegado pela SEFAZ. Este número não pode mais ser usado; resolva a pendência fiscal e emita um novo CT-e.";
    case "cancelado":
      return "CT-e cancelado. Se o frete continua, emita um novo CT-e.";
    default:
      return doc.lastErrorMessage
        ? "O envio não saiu. Confira o motivo e tente de novo."
        : "Pronto para conferir e emitir.";
  }
}
