import type { CteSefazError } from "@/modules/smartflow-docs/domain/cteFocus";

// MDF-e na tela do frete (demandas 30 a 36): o que public.get_smartflow_mdfe devolve e o que o
// operador pode fazer em cada situacao. A tela mostra so as acoes permitidas; o servidor e o banco
// conferem de novo (perfil, situacao, prazo do cancelamento e trava por frete).

export type MdfeStatus =
  "pendente" | "processando" | "autorizado" | "rejeitado" | "cancelado" | "encerrado";

export const MDFE_STATUS_LABEL: Record<MdfeStatus, string> = {
  pendente: "Não enviado",
  processando: "Processando na SEFAZ",
  autorizado: "Autorizado",
  rejeitado: "Rejeitado",
  cancelado: "Cancelado",
  encerrado: "Encerrado",
};

export type MdfeSyncSource =
  "emissao" | "aviso" | "agendada" | "operador" | "cancelamento" | "encerramento";

export const MDFE_SYNC_SOURCE_LABEL: Record<MdfeSyncSource, string> = {
  emissao: "resposta do envio",
  aviso: "aviso da Focus NF",
  agendada: "consulta automática",
  operador: "consulta pedida na tela",
  cancelamento: "cancelamento",
  encerramento: "encerramento",
};

export interface MdfeCancelState {
  situacao: "enviando" | "recusado" | "erro" | "cancelado";
  motivo?: string;
  porNome?: string;
  em?: string;
  statusSefaz?: string;
  mensagem?: string;
}

export interface MdfePlace {
  codigo: string;
  nome: string;
  uf: string;
}

/**
 * Encerramento (36). aguardando: viagem em Rota finalizada, falta o operador confirmar; agendado:
 * frete concluido, o FrotaK encerra sozinho; enviando: pedido na SEFAZ; recusado: a SEFAZ recusou
 * (fica pendente com o motivo); erro: falha tecnica, nova tentativa automatica.
 */
export type MdfeCloseSituation =
  "aguardando" | "agendado" | "enviando" | "recusado" | "erro" | "encerrado";

export interface MdfeCloseState {
  situacao: MdfeCloseSituation;
  local?: MdfePlace | null;
  data?: string | null;
  origem?: "operador" | "agendada" | null;
  porNome?: string | null;
  em?: string | null;
  motivo?: string | null;
  tentativas?: number;
  statusSefaz?: string | null;
  mensagem?: string | null;
  proximaEm?: string | null;
  concluidoEm?: string | null;
}

export interface MdfeDocument {
  id: string;
  status: MdfeStatus;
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
  closedAt: string | null;
  /** Ate quando a SEFAZ aceita o cancelamento (24 horas depois da autorizacao). */
  cancelDeadline: string | null;
  /** Municipio de descarregamento declarado (padrao do encerramento). */
  unloadPlace: MdfePlace | null;
  xmlPath: string | null;
  pdfPath: string | null;
  cancelXmlPath: string | null;
  closeXmlPath: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorKind: "negocio" | "tecnico" | null;
  lastSyncedAt: string | null;
  lastSyncSource: MdfeSyncSource | null;
  syncDueAt: string | null;
  syncAttempts: number;
  replacesDocumentId: string | null;
  sentPayload: Record<string, unknown> | null;
  errors: CteSefazError[];
  sefazStatus: string | null;
  sefazMessage: string | null;
  cancel: MdfeCancelState | null;
  close: MdfeCloseState | null;
  fingerprint: string | null;
  filesError: string | null;
  /** Placa do cavalo e UF de fim enviadas (a SEFAZ recusa outro aberto com as duas). */
  plate: string | null;
  ufFim: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MdfeAttempt {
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

export interface MdfeSnapshot {
  freightId: string;
  currentId: string | null;
  canAudit: boolean;
  /** Frete em andamento (encerrado nao emite). */
  active: boolean;
  /** O MDF-e foi exigido neste frete. */
  required: boolean;
  /** NF-e, CT-e e CIOT prontos (ou dispensados): a regra do banco para liberar o envio. */
  nfeReady: boolean;
  cteReady: boolean;
  ciotReady: boolean;
  /** Viagem concluida (Rota finalizada ou frete concluido) ou frete cancelado: pode encerrar. */
  canClose: boolean;
  /** Hoje em Brasilia (AAAA-MM-DD), limite da data do encerramento. */
  today: string;
  documents: MdfeDocument[];
  attempts: MdfeAttempt[];
}

export const MDFE_OPERATION_LABEL: Record<string, string> = {
  emissao: "Envio",
  consulta: "Consulta",
  cancelamento: "Cancelamento",
  encerramento: "Encerramento",
  arquivos: "Arquivos",
  aviso: "Cadastro do aviso",
};

export const MDFE_CONSULT_COOLDOWN_MS = 15_000;

/** Pedido de cancelamento ou encerramento "enviando" ha menos de 2 minutos (igual ao banco). */
const BUSY_WINDOW_MS = 2 * 60 * 1000;

export function currentMdfe(snapshot: MdfeSnapshot | null): MdfeDocument | null {
  if (!snapshot?.currentId) return null;
  return snapshot.documents.find((doc) => doc.id === snapshot.currentId) ?? null;
}

/** Versoes anteriores (canceladas), da mais nova para a mais antiga. */
export function previousMdfes(snapshot: MdfeSnapshot | null): MdfeDocument[] {
  if (!snapshot) return [];
  return snapshot.documents.filter((doc) => doc.id !== snapshot.currentId).reverse();
}

function busy(state: { situacao?: string; em?: string | null } | null | undefined, now: number) {
  if (state?.situacao !== "enviando") return false;
  const at = state.em ? Date.parse(state.em) : Number.NaN;
  return Number.isNaN(at) || now - at < BUSY_WINDOW_MS;
}

export interface MdfePermissions {
  issue: boolean;
  cancel: boolean;
  close: boolean;
  audit: boolean;
}

export interface MdfeActions {
  /** Conferir e emitir: sem MDF-e ou com o ultimo cancelado. */
  emit: boolean;
  /** Conferir e enviar de novo o mesmo MDF-e (rejeitado ou nao enviado), mesma referencia. */
  retry: boolean;
  consult: boolean;
  /** Dentro das 24 horas depois da autorizacao. */
  cancel: boolean;
  /** Viagem concluida: escolher municipio, UF e data e encerrar. */
  close: boolean;
  /** Por que o botao principal nao aparece (aguardando CT-e, sem permissao...). */
  blockedReason: string | null;
  /** Por que o cancelamento nao aparece num MDF-e autorizado (prazo vencido). */
  cancelBlockedReason: string | null;
}

/** Acoes de acordo com a situacao do MDF-e atual e o perfil (a tela esconde o que nao pode). */
export function mdfeActions(
  snapshot: MdfeSnapshot | null,
  permissions: MdfePermissions,
  options: { now?: number } = {},
): MdfeActions {
  const none: MdfeActions = {
    emit: false,
    retry: false,
    consult: false,
    cancel: false,
    close: false,
    blockedReason: null,
    cancelBlockedReason: null,
  };
  if (!snapshot) return none;
  if (!snapshot.required) return { ...none, blockedReason: "Este frete não exige MDF-e." };
  const now = options.now ?? Date.now();
  const doc = currentMdfe(snapshot);
  const status = doc?.status ?? null;
  const ready = snapshot.nfeReady && snapshot.cteReady && snapshot.ciotReady;
  const canEmitNew = !doc || status === "cancelado";
  const cancelling = busy(doc?.cancel, now);
  const closing = busy(doc?.close, now);
  const recentConsult =
    !!doc?.lastSyncedAt &&
    doc.lastSyncSource === "operador" &&
    now - Date.parse(doc.lastSyncedAt) < MDFE_CONSULT_COOLDOWN_MS;
  const withinDeadline = !!doc?.cancelDeadline && now < Date.parse(doc.cancelDeadline);
  const result: MdfeActions = {
    ...none,
    emit: permissions.issue && snapshot.active && canEmitNew && ready,
    retry:
      permissions.issue &&
      snapshot.active &&
      (status === "rejeitado" || status === "pendente") &&
      ready,
    consult:
      permissions.issue &&
      !!doc &&
      (status === "processando" || status === "autorizado" || cancelling || closing) &&
      !recentConsult,
    cancel:
      permissions.cancel && status === "autorizado" && withinDeadline && !cancelling && !closing,
    close:
      permissions.close && status === "autorizado" && snapshot.canClose && !cancelling && !closing,
  };
  if (status === "autorizado" && permissions.cancel && !withinDeadline && doc?.cancelDeadline) {
    result.cancelBlockedReason =
      "Passaram as 24 horas da autorização: a SEFAZ não aceita mais o cancelamento. Encerre o MDF-e quando a viagem terminar.";
  }
  if (!permissions.issue) {
    result.blockedReason = "Seu perfil acompanha o MDF-e, mas não emite.";
  } else if (!snapshot.active && (canEmitNew || status === "rejeitado" || status === "pendente")) {
    result.blockedReason = "Frete encerrado.";
  } else if ((canEmitNew || status === "rejeitado" || status === "pendente") && !ready) {
    result.blockedReason = !snapshot.nfeReady
      ? "O MDF-e sai depois da NF-e aprovada na conferência."
      : !snapshot.cteReady
        ? "O MDF-e sai depois do CT-e autorizado."
        : "O MDF-e leva o CIOT: ele sai depois do CIOT gerado.";
  }
  return result;
}

/** Texto do encerramento para o cartao (aguardando, agendado, recusado...). */
export function mdfeCloseSummary(close: MdfeCloseState | null): string | null {
  if (!close) return null;
  const place = close.local ? `${close.local.nome}/${close.local.uf}` : null;
  switch (close.situacao) {
    case "aguardando":
      return `Viagem finalizada: confirme o encerramento${place ? ` em ${place}` : ""}.`;
    case "agendado":
      return `Frete concluído: o FrotaK encerra o MDF-e${place ? ` em ${place}` : ""} em alguns minutos.`;
    case "enviando":
      return `Encerramento enviado${place ? ` (${place})` : ""}; aguardando a SEFAZ.`;
    case "recusado":
      return `A SEFAZ recusou o encerramento${close.mensagem ? `: ${close.mensagem}` : "."} Confira o município e a data e encerre de novo.`;
    case "erro":
      return close.proximaEm
        ? "A Focus NF não respondeu ao encerramento. O FrotaK tenta de novo sozinho."
        : "O encerramento não saiu depois de várias tentativas. Encerre de novo na tela.";
    case "encerrado":
      return place ? `Encerrado em ${place}.` : "MDF-e encerrado.";
    default:
      return null;
  }
}

/** Texto curto do que aconteceu por ultimo com o MDF-e (cartao de situacao). */
export function mdfeSummary(doc: MdfeDocument): string {
  switch (doc.status) {
    case "processando":
      return "Enviado para a SEFAZ. O FrotaK consulta a situação sozinho; você não precisa enviar de novo.";
    case "autorizado": {
      if (doc.cancel?.situacao === "enviando") return "Cancelamento pedido; aguardando a SEFAZ.";
      const close = mdfeCloseSummary(doc.close);
      return close ?? "Autorizado pela SEFAZ. Encerre o MDF-e quando a viagem terminar.";
    }
    case "rejeitado":
      return "A SEFAZ rejeitou o MDF-e. Corrija os dados e envie de novo; o histórico guarda cada tentativa.";
    case "cancelado":
      return "MDF-e cancelado. Se a viagem continua, emita um novo MDF-e.";
    case "encerrado":
      return mdfeCloseSummary(doc.close) ?? "MDF-e encerrado.";
    default:
      return doc.lastErrorMessage
        ? "O envio não saiu. Confira o motivo e tente de novo."
        : "Pronto para conferir e emitir.";
  }
}

/** Data que o encerramento sugere: hoje (Brasilia), nunca antes da autorizacao. */
export function mdfeCloseDefaultDate(doc: MdfeDocument, today: string) {
  const authorized = doc.authorizedAt ? brasiliaDate(doc.authorizedAt) : null;
  return authorized && authorized > today ? authorized : today;
}

/** AAAA-MM-DD em Brasilia (UTC-3) de um instante. */
export function brasiliaDate(value: string) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Date(time - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export type MdfeCloseProblem = "local" | "data_futura" | "data_anterior";

/** Confere municipio e data antes de chamar o servidor (o banco repete a conferencia). */
export function mdfeCloseProblem(
  doc: MdfeDocument,
  input: { place: MdfePlace | null; date: string },
  today: string,
): MdfeCloseProblem | null {
  if (!input.place || !/^\d{7}$/.test(input.place.codigo) || !input.place.uf) return "local";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || input.date > today) return "data_futura";
  const authorized = doc.authorizedAt ? brasiliaDate(doc.authorizedAt) : null;
  if (authorized && input.date < authorized) return "data_anterior";
  return null;
}

/**
 * Aviso do "Encerrar frete" na Central: arquivar o frete com o MDF-e aberto agenda o encerramento no
 * municipio de descarregamento; frete cancelado pede o cancelamento (24 horas) ou o encerramento.
 */
export function mdfeArchiveWarning(
  mdfeStatus: string | null | undefined,
  reason: string,
): string | null {
  if (mdfeStatus !== "autorizado") return null;
  if (reason === "cancelado_pela_expedicao") {
    return "Este frete tem MDF-e autorizado. Se a viagem não aconteceu, cancele o MDF-e no detalhe do frete (a SEFAZ aceita até 24 horas depois da autorização); passado o prazo, encerre o MDF-e.";
  }
  return "Este frete tem MDF-e aberto: ao arquivar, o FrotaK encerra o MDF-e no município de descarregamento sozinho em alguns minutos.";
}

/** "MDF-e nº 12/1" quando ja tem numero; so "MDF-e" antes da autorizacao. */
export function mdfeDisplayName(doc: Pick<MdfeDocument, "number" | "series"> | null) {
  if (!doc) return "MDF-e";
  return doc.number ? `MDF-e nº ${doc.number}${doc.series ? `/${doc.series}` : ""}` : "MDF-e";
}
