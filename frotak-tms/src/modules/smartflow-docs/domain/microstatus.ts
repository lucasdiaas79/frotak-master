// Microstatus documental do frete (demanda 03, decisao D5). O banco calcula o codigo em
// private.smartflow_compute_doc_state, com precedencia fixa: rejeicao, depois processamento,
// depois a primeira pendencia na ordem NF-e, CT-e, CIOT e MDF-e; com tudo pronto, a confirmacao
// do motorista. Aqui ficam os rotulos, os tons e a leitura do resumo de cada frente.

export type DocStatusCode =
  | "NFE_PENDENTE"
  | "NFE_RECEBIDA"
  | "NFE_EM_CONFERENCIA"
  | "NFE_REPROVADA"
  | "CTE_PENDENTE"
  | "CTE_PROCESSANDO"
  | "CTE_REJEITADO"
  | "CIOT_PENDENTE"
  | "CIOT_PROCESSANDO"
  | "CIOT_REJEITADO"
  | "MDFE_PENDENTE"
  | "MDFE_PROCESSANDO"
  | "MDFE_REJEITADO"
  | "AGUARDANDO_MOTORISTA"
  | "DOCUMENTACAO_CONCLUIDA";

export type DocType = "nfe" | "cte" | "ciot" | "mdfe";
export type DocStream = DocType | "motorista";

/** danger: rejeicao; warning: pendencia da vez; info: em processamento; success: pronto. */
export type DocTone = "danger" | "warning" | "info" | "success" | "muted";
export type DocPhase = "erro" | "processando" | "pendente" | "concluido";

export interface DocStatusInfo {
  code: DocStatusCode;
  label: string;
  /** Versao curta para o card do Kanban, quando o nome completo nao cabe. */
  shortLabel?: string;
  stream: DocStream | null;
  phase: DocPhase;
  tone: DocTone;
  /** O que falta, em uma frase, para o operador agir sem abrir a integracao. */
  hint: string;
}

const STATUS_LIST: DocStatusInfo[] = [
  {
    code: "NFE_PENDENTE",
    label: "Aguardando NF-e",
    stream: "nfe",
    phase: "pendente",
    tone: "warning",
    hint: "Carregamento confirmado; falta receber a nota fiscal.",
  },
  {
    code: "NFE_RECEBIDA",
    label: "NF-e recebida",
    stream: "nfe",
    phase: "pendente",
    tone: "warning",
    hint: "Nota recebida; falta a conferência da expedição.",
  },
  {
    code: "NFE_EM_CONFERENCIA",
    label: "NF-e em conferência",
    stream: "nfe",
    phase: "pendente",
    tone: "warning",
    hint: "Confira a nota fiscal e aprove ou reprove.",
  },
  {
    code: "NFE_REPROVADA",
    label: "NF-e reprovada",
    stream: "nfe",
    phase: "erro",
    tone: "danger",
    hint: "Nota reprovada: peça uma nova nota ao motorista ou ao remetente.",
  },
  {
    code: "CTE_PENDENTE",
    label: "CT-e pendente",
    stream: "cte",
    phase: "pendente",
    tone: "warning",
    hint: "Falta emitir o CT-e da viagem.",
  },
  {
    code: "CTE_PROCESSANDO",
    label: "CT-e processando",
    stream: "cte",
    phase: "processando",
    tone: "info",
    hint: "CT-e enviado para autorização; aguardando o retorno da SEFAZ.",
  },
  {
    code: "CTE_REJEITADO",
    label: "CT-e rejeitado",
    stream: "cte",
    phase: "erro",
    tone: "danger",
    hint: "CT-e rejeitado: corrija o motivo informado e envie de novo.",
  },
  {
    code: "CIOT_PENDENTE",
    label: "CIOT pendente",
    stream: "ciot",
    phase: "pendente",
    tone: "warning",
    hint: "Falta gerar ou registrar o CIOT da viagem.",
  },
  {
    code: "CIOT_PROCESSANDO",
    label: "CIOT processando",
    stream: "ciot",
    phase: "processando",
    tone: "info",
    hint: "CIOT enviado à ANTT; aguardando o retorno.",
  },
  {
    code: "CIOT_REJEITADO",
    label: "CIOT rejeitado",
    stream: "ciot",
    phase: "erro",
    tone: "danger",
    hint: "CIOT rejeitado: confira o motivo e corrija a declaração.",
  },
  {
    code: "MDFE_PENDENTE",
    label: "MDF-e pendente",
    stream: "mdfe",
    phase: "pendente",
    tone: "warning",
    hint: "Falta emitir o MDF-e da viagem.",
  },
  {
    code: "MDFE_PROCESSANDO",
    label: "MDF-e processando",
    stream: "mdfe",
    phase: "processando",
    tone: "info",
    hint: "MDF-e enviado para autorização; aguardando o retorno da SEFAZ.",
  },
  {
    code: "MDFE_REJEITADO",
    label: "MDF-e rejeitado",
    stream: "mdfe",
    phase: "erro",
    tone: "danger",
    hint: "MDF-e rejeitado: corrija o motivo informado e envie de novo.",
  },
  {
    code: "AGUARDANDO_MOTORISTA",
    label: "Aguardando confirmação do motorista",
    // O selo do card (coluna de ~200px) precisa caber numa linha; segue o padrao "CT-e pendente".
    shortLabel: "Confirmação pendente",
    stream: "motorista",
    phase: "pendente",
    tone: "warning",
    hint: "Documentos prontos; falta o motorista confirmar o recebimento.",
  },
  {
    code: "DOCUMENTACAO_CONCLUIDA",
    label: "Documentação concluída",
    stream: null,
    phase: "concluido",
    tone: "success",
    hint: "Documentação completa; a viagem pode seguir.",
  },
];

export const DOC_STATUS_CODES: readonly DocStatusCode[] = STATUS_LIST.map((item) => item.code);

const STATUS_BY_CODE = new Map(STATUS_LIST.map((item) => [item.code, item] as const));

export function isDocStatusCode(value: unknown): value is DocStatusCode {
  return typeof value === "string" && STATUS_BY_CODE.has(value as DocStatusCode);
}

/** null quando o frete ainda nao tem microstatus (ou o codigo e desconhecido). */
export function docStatusInfo(code: string | null | undefined): DocStatusInfo | null {
  return isDocStatusCode(code) ? (STATUS_BY_CODE.get(code) ?? null) : null;
}

// ------------------------------------------------------------------ frentes do resumo

export const DOC_STREAMS: readonly DocStream[] = ["nfe", "cte", "ciot", "mdfe", "motorista"];

export const DOC_STREAM_LABEL: Record<DocStream, string> = {
  nfe: "NF-e",
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
  motorista: "Motorista",
};

/** Situacao de cada frente, como o banco grava em freight_smartflow.doc_summary. */
export type DocSummary = Record<DocStream, string>;

const SUMMARY_DEFAULT: DocSummary = {
  nfe: "pendente",
  cte: "pendente",
  ciot: "pendente",
  mdfe: "pendente",
  motorista: "aguardando_documentos",
};

export function parseDocSummary(raw: unknown): DocSummary {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const summary = { ...SUMMARY_DEFAULT };
  for (const stream of DOC_STREAMS) {
    const value = record[stream];
    if (typeof value === "string" && value.trim()) summary[stream] = value.trim();
  }
  return summary;
}

const STREAM_STATUS_LABEL: Record<string, string> = {
  pendente: "Pendente",
  recebida: "Recebida",
  em_conferencia: "Em conferência",
  aprovada: "Aprovada",
  reprovada: "Reprovada",
  processando: "Processando",
  autorizado: "Autorizado",
  gerado: "Gerado",
  rejeitado: "Rejeitado",
  encerrado: "Encerrado",
  dispensada: "Dispensada",
  dispensado: "Dispensado",
  aguardando_documentos: "Aguardando documentos",
  aguardando_confirmacao: "Aguardando confirmação",
  confirmado: "Confirmado",
};

const STREAM_DONE = new Set(["aprovada", "autorizado", "gerado", "encerrado", "confirmado"]);
const STREAM_WAIVED = new Set(["dispensada", "dispensado"]);
const STREAM_ERROR = new Set(["reprovada", "rejeitado"]);

export interface DocStreamView {
  stream: DocStream;
  label: string;
  status: string;
  statusLabel: string;
  tone: DocTone;
  /** A frente que segura o frete agora (a do microstatus). */
  current: boolean;
}

export function streamStatusLabel(stream: DocStream, status: string): string {
  if (stream === "nfe" && status === "pendente") return "Aguardando";
  return STREAM_STATUS_LABEL[status] ?? status;
}

export function streamTone(status: string, current: boolean): DocTone {
  if (STREAM_ERROR.has(status)) return "danger";
  if (STREAM_DONE.has(status)) return "success";
  if (STREAM_WAIVED.has(status)) return "muted";
  if (status === "processando") return "info";
  return current ? "warning" : "muted";
}

/** As cinco frentes na ordem do fluxo, com o destaque da que segura o frete. */
export function docStreamViews(summary: DocSummary, code: DocStatusCode | null): DocStreamView[] {
  const currentStream = code ? (STATUS_BY_CODE.get(code)?.stream ?? null) : null;
  return DOC_STREAMS.map((stream) => {
    const status = summary[stream];
    const current = stream === currentStream;
    return {
      stream,
      label: DOC_STREAM_LABEL[stream],
      status,
      statusLabel: streamStatusLabel(stream, status),
      tone: streamTone(status, current),
      current,
    };
  });
}

export function isStreamDone(status: string) {
  return STREAM_DONE.has(status) || STREAM_WAIVED.has(status);
}

// ------------------------------------------------------------------ painel do detalhe

/** O frete ainda nao chegou a coluna Documentacao (D27): o caminhao nem terminou de carregar. */
export const DOC_WAITING_LOADING = {
  label: "Aguardando carregamento",
  hint: "A documentação começa quando o carregamento terminar e o frete entrar em Documentação.",
} as const;

const PANEL_DEFAULT_HINT = "Acompanhe NF-e, CT-e, CIOT, MDF-e e a confirmação do motorista.";

export interface DocPanelView {
  /** null antes da coluna Documentacao: o painel mostra a espera do carregamento. */
  status: DocStatusInfo | null;
  hint: string;
  streams: DocStreamView[];
}

/**
 * Topo e frentes do painel no detalhe. O banco calcula o microstatus desde a criacao do frete, mas
 * "Aguardando NF-e" quer dizer carregado e sem nota (D20): antes da coluna Documentacao o painel diz
 * que espera o carregamento e nenhuma frente fica em destaque, como o card e a tabela (D27).
 */
export function docPanelView(
  code: DocStatusCode | null,
  summary: DocSummary,
  documentationStarted: boolean,
): DocPanelView {
  if (!documentationStarted) {
    return {
      status: null,
      hint: DOC_WAITING_LOADING.hint,
      streams: docStreamViews(summary, null),
    };
  }
  const status = docStatusInfo(code);
  return {
    status,
    hint: status?.hint ?? PANEL_DEFAULT_HINT,
    streams: docStreamViews(summary, code),
  };
}
