// Ativação conferida e monitoramento do SmartFlow (Onda 8, demandas 44 e 46, D81 a D83). O
// banco do cliente confere e grava; aqui ficam os tipos, os textos e as regras da tela.

export type ActivationIssue = { code: string; message: string };

export type PendingLegacyFreight = {
  freightId: string;
  plate: string | null;
  stage: string | null;
};

export type ActivationReport = {
  moduleEnabled: boolean;
  ready: boolean;
  problems: ActivationIssue[];
  warnings: ActivationIssue[];
  alertRecipients: number;
  legacyFreights: number;
  pendingLegacy: PendingLegacyFreight[];
};

export type ActivationOutcome = ActivationReport & {
  activated?: boolean;
  deactivated?: boolean;
  legacyMarked?: number;
  /** Fretes em andamento que receberam o aviso na timeline ao desligar (D82). */
  freightsNotified?: number;
};

export type MonitorProvider = "focus_nfe" | "antt";

export type MonitorStats = {
  provider: string;
  docType: string | null;
  operation: string | null;
  total: number;
  success: number;
  pending: number;
  business: number;
  technical: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
  lastAt: string | null;
};

export type AlertCode =
  "integracao_falhando" | "documento_parado" | "encerramento_parado" | "ciot_contingencia";

export type SmartflowAlert = {
  id: string;
  code: AlertCode | string;
  severity: "critico" | "aviso";
  provider: string | null;
  message: string;
  occurrences: number;
  notified: number;
  openedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolution: "automatico" | "manual" | null;
  plate: string | null;
};

export type AttemptOutcome = "sucesso" | "pendente" | "erro_negocio" | "erro_tecnico";

export type MonitorAttempt = {
  id: string;
  startedAt: string;
  provider: string;
  operation: string;
  environment: string | null;
  outcome: AttemptOutcome | string;
  httpStatus: number | null;
  method: string | null;
  endpoint: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  correlationId: string | null;
  freightId: string | null;
  documentId: string | null;
  plate: string | null;
  docType: string | null;
  reference: string | null;
};

export type MonitorSnapshot = {
  hours: number;
  since: string;
  generatedAt: string;
  moduleEnabled: boolean;
  providers: MonitorStats[];
  operations: MonitorStats[];
  alerts: SmartflowAlert[];
  failures: MonitorAttempt[];
};

export type TraceDocument = {
  id: string;
  docType: string;
  status: string;
  number: string | null;
  accessKey: string | null;
  ciotCode: string | null;
  reference: string | null;
};

export type TraceFreight = {
  freightId: string;
  plate: string | null;
  lifecycle: string | null;
  createdAt: string | null;
  documents: TraceDocument[];
};

export type TraceResult = { query: string; freights: TraceFreight[]; attempts: MonitorAttempt[] };

/**
 * Quem ligou ou desligou, como o cliente vê no histórico dos fretes. O e-mail de quem da equipe
 * fez fica só na auditoria do Central.
 */
export const CLIENT_FACING_ACTOR = "Equipe FrotaK";

/** Janelas do monitoramento: 24 horas e 7 dias (D81). */
export const MONITOR_WINDOWS = [
  { hours: 24, label: "24 horas" },
  { hours: 168, label: "7 dias" },
] as const;

export function isMonitorWindow(value: unknown): value is 24 | 168 {
  return value === 24 || value === 168;
}

export const TRACE_QUERY_MIN = 3;
export const TRACE_QUERY_MAX = 120;

/** Texto da busca do suporte; null quando não dá para buscar. */
export function normalizeTraceQuery(value: string): string | null {
  const query = value.trim();
  if (query.length < TRACE_QUERY_MIN || query.length > TRACE_QUERY_MAX) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(query)) return null;
  return query;
}

export const PROVIDER_NAME: Record<string, string> = {
  focus_nfe: "Focus NF",
  antt: "ANTT",
};

/** Operações que o TMS grava em freight_fiscal_attempts (Ondas 4 a 6). */
export const OPERATION_LABEL: Record<string, string> = {
  emissao: "Emissão",
  consulta: "Consulta",
  cancelamento: "Cancelamento",
  carta_correcao: "Carta de correção",
  arquivos: "Arquivos (XML e PDF)",
  aviso: "Aviso da Focus NF",
  encerramento: "Encerramento",
  validacao_transportador: "Validação do transportador",
  validacao_frota: "Validação da frota",
  declaracao: "Declaração do CIOT",
  retificacao: "Retificação",
};

const DOC_LABEL: Record<string, string> = {
  nfe: "NF-e",
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
};

export function providerName(value: string | null | undefined) {
  return value ? (PROVIDER_NAME[value] ?? value) : "-";
}

export function docLabel(value: string | null | undefined) {
  return value ? (DOC_LABEL[value] ?? value) : null;
}

/** "CT-e · Emissão"; sem documento (validação na ANTT), só a operação. */
export function operationLabel(value: string | null | undefined, docType?: string | null) {
  if (!value) return "-";
  const operation = OPERATION_LABEL[value] ?? value.replace(/_/g, " ");
  const doc = docLabel(docType);
  return doc ? `${doc} · ${operation}` : operation;
}

export const OUTCOME_LABEL: Record<AttemptOutcome, string> = {
  sucesso: "Sucesso",
  pendente: "Pendente",
  erro_negocio: "Recusa",
  erro_tecnico: "Erro técnico",
};

export function outcomeLabel(value: string) {
  return OUTCOME_LABEL[value as AttemptOutcome] ?? value;
}

export const ALERT_LABEL: Record<AlertCode, string> = {
  integracao_falhando: "Integração falhando",
  documento_parado: "Documento parado",
  encerramento_parado: "Encerramento parado",
  ciot_contingencia: "CIOT em contingência",
};

export function alertLabel(code: string) {
  return ALERT_LABEL[code as AlertCode] ?? code;
}

export type StatsTone = "success" | "warning" | "danger" | "neutral";

/** Sucesso do fornecedor na janela: tudo o que respondeu (sucesso, pendente ou recusa). */
export function statsView(stats: MonitorStats) {
  const answered = stats.success + stats.pending + stats.business;
  const rate = stats.total > 0 ? Math.round((answered / stats.total) * 100) : null;
  const tone: StatsTone =
    rate === null ? "neutral" : rate >= 95 ? "success" : rate >= 80 ? "warning" : "danger";
  return {
    rate,
    rateLabel: rate === null ? "sem chamadas" : `${rate}% respondidas`,
    tone,
    latency:
      stats.p50 === null
        ? "-"
        : `${formatMs(stats.p50)} mediana · ${formatMs(stats.p95)} p95 · ${formatMs(stats.max)} máx.`,
  };
}

export function formatMs(value: number | null | undefined) {
  if (value === null || value === undefined) return "-";
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
}

/** O que o botão de ligar mostra: pendência trava, aviso não. */
export function activationView(report: ActivationReport) {
  if (report.moduleEnabled) {
    return {
      state: "ligado" as const,
      title: "SmartFlow ligado",
      // Quantos seguem no fluxo antigo aparece logo abaixo, na linha da ativação.
      hint: "Os fretes novos seguem o SmartFlow.",
    };
  }
  if (report.problems.length > 0) {
    return {
      state: "bloqueado" as const,
      title: "Falta configurar",
      hint: "Resolva as pendências abaixo para ligar o SmartFlow.",
    };
  }
  return {
    state: "pronto" as const,
    title: "Pronto para ligar",
    hint:
      report.warnings.length > 0
        ? "Pode ligar. Confira os avisos antes."
        : "Tudo conferido. O SmartFlow pode ser ligado.",
  };
}

/** Texto do resultado de desligar (D2, D82). */
export function deactivationResultMessage(outcome: ActivationOutcome) {
  if (outcome.deactivated === false) return "O SmartFlow já estava desligado.";
  const notified = outcome.freightsNotified ?? 0;
  const base = "SmartFlow desligado. Os documentos emitidos continuam nos fretes.";
  if (notified === 0) return base;
  return notified === 1
    ? `${base} 1 frete em andamento recebeu o aviso na timeline.`
    : `${base} ${notified} fretes em andamento receberam o aviso na timeline.`;
}

/** Texto do resultado de ligar (D83). */
export function activationResultMessage(outcome: ActivationOutcome) {
  if (outcome.activated === false) return "O SmartFlow já estava ligado.";
  const marked = outcome.legacyMarked ?? 0;
  if (marked === 0) return "SmartFlow ligado. Os fretes novos já seguem o SmartFlow.";
  return marked === 1
    ? "SmartFlow ligado. 1 frete em andamento termina no fluxo antigo."
    : `SmartFlow ligado. ${marked} fretes em andamento terminam no fluxo antigo.`;
}

/** Etapa do quadro de fretes, como o TMS mostra. */
export const STAGE_LABEL: Record<string, string> = {
  DISPONIVEL: "Disponível",
  EM_ROTA_CARREGAR: "Em rota para carregar",
  AGUARDANDO_NOTA: "Aguardando nota",
  NOTA_EM_CONFERENCIA: "Nota em conferência",
  NOTA_APROVADA_AG_CTE: "Nota aprovada, aguardando CT-e",
  CTE_GERADA_AG_CONFIRMACAO_MOTORISTA: "CT-e gerado, aguardando motorista",
  EM_ROTA_ENTREGA: "Em rota de entrega",
  ENTREGUE_AG_FINALIZACAO: "Entregue, aguardando finalização",
  ENTREGA_FINALIZADA: "Entrega finalizada",
};

export function stageLabel(value: string | null | undefined) {
  return value ? (STAGE_LABEL[value] ?? value) : "-";
}

const DOC_STATUS_LABEL: Record<string, string> = {
  recebida: "recebida",
  em_conferencia: "em conferência",
  aprovada: "aprovada",
  reprovada: "reprovada",
  cancelada: "cancelada",
  pendente: "pendente",
  processando: "em processamento",
  autorizado: "autorizado",
  rejeitado: "rejeitado",
  denegado: "denegado",
  cancelado: "cancelado",
  contingencia: "em contingência",
  gerado: "gerado",
  encerrado: "encerrado",
};

/** "CT-e 123 · autorizado"; CIOT pelo código. */
export function traceDocumentLabel(document: TraceDocument) {
  const doc = docLabel(document.docType) ?? document.docType;
  const id = document.docType === "ciot" ? document.ciotCode : document.number;
  const status = DOC_STATUS_LABEL[document.status] ?? document.status;
  return `${doc}${id ? ` ${id}` : ""} · ${status}`;
}

export function traceDocumentTone(status: string): StatsTone {
  if (["autorizado", "aprovada", "gerado", "encerrado"].includes(status)) return "success";
  if (["rejeitado", "denegado", "reprovada"].includes(status)) return "danger";
  if (["processando", "contingencia", "pendente", "em_conferencia", "recebida"].includes(status)) {
    return "warning";
  }
  return "neutral";
}

export function outcomeTone(value: string): StatsTone {
  if (value === "sucesso") return "success";
  if (value === "pendente") return "warning";
  return "danger";
}

/** "encerrado à mão por fulano" / "encerrado sozinho"; null enquanto aberto. */
export function alertResolutionText(alert: SmartflowAlert) {
  if (!alert.resolvedAt) return null;
  return alert.resolution === "manual"
    ? `Encerrado à mão${alert.resolvedBy ? ` por ${alert.resolvedBy}` : ""}`
    : "Encerrado sozinho: o problema parou";
}

/** Início da correlação, para ler na tela; a busca usa a correlação inteira. */
export function shortId(value: string | null | undefined) {
  return value ? value.slice(0, 8) : "-";
}
