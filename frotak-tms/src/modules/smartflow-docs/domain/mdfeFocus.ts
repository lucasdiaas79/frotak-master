import {
  focusErrors,
  focusFileUrl,
  focusMessage,
  type AttemptOutcome,
  type CteSefazError,
  type FocusReply,
} from "@/modules/smartflow-docs/domain/cteFocus";

// Leitura das respostas da Focus NF para o MDF-e (32 a 36). Funcoes puras: recebem o status HTTP e
// o corpo e dizem o que aconteceu, com a mensagem em portugues para o operador. O servidor aplica o
// resultado no banco (smartflow_mdfe_apply e as funcoes de cancelamento e encerramento).

export type MdfeResultStatus =
  "processando" | "autorizado" | "rejeitado" | "cancelado" | "encerrado" | "pendente";

export interface MdfeFiles {
  xml?: string;
  damdfe?: string;
  cancelXml?: string;
  closeXml?: string;
}

/** Mesmo formato de p_result em public.smartflow_mdfe_apply. */
export interface MdfeResult {
  status: MdfeResultStatus;
  accessKey?: string;
  number?: string;
  series?: string;
  protocol?: string;
  sefazStatus?: string;
  sefazMessage?: string;
  errorCode?: string;
  errorMessage?: string;
  errorKind?: "negocio" | "tecnico";
  errors?: CteSefazError[];
  files?: MdfeFiles;
  observedAt?: string;
}

// Ajudantes --------------------------------------------------------------------------------------

function record(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function clip(value: string | undefined, max = 500) {
  return value && value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Chave do MDF-e: a Focus devolve "MDFe" + 44 digitos. */
export function mdfeKeyFrom(value: unknown): string | undefined {
  const digits = (text(value) ?? "").replace(/\D/g, "");
  return /^\d{44}$/.test(digits) ? digits : undefined;
}

function protocolOf(data: Record<string, unknown>): string | undefined {
  const raw = data.protocolo;
  if (typeof raw === "string" || typeof raw === "number") return text(raw);
  const nested = record(raw);
  return text(nested.numero_protocolo) ?? text(nested.protocolo) ?? text(data.numero_protocolo);
}

function filesOf(data: Record<string, unknown>, baseUrl: string): MdfeFiles | undefined {
  const files: MdfeFiles = {};
  const xml = focusFileUrl(data.caminho_xml, baseUrl);
  const damdfe = focusFileUrl(data.caminho_damdfe, baseUrl);
  const cancelXml = focusFileUrl(data.caminho_xml_cancelamento, baseUrl);
  const closeXml = focusFileUrl(data.caminho_xml_encerramento, baseUrl);
  if (xml) files.xml = xml;
  if (damdfe) files.damdfe = damdfe;
  if (cancelXml) files.cancelXml = cancelXml;
  if (closeXml) files.closeXml = closeXml;
  return Object.keys(files).length ? files : undefined;
}

function technicalMessage(reply: FocusReply): string {
  if (reply.status === null) {
    return reply.error === "timeout"
      ? "A Focus NF não respondeu a tempo."
      : "Não foi possível falar com a Focus NF (rede).";
  }
  if (reply.status === 401) {
    return "A Focus NF recusou o token do cliente. Peça ao administrador da FrotaK para conferir a integração no Central.";
  }
  if (reply.status === 403 || reply.status === 422) {
    return "A Focus NF não liberou MDF-e para este CNPJ (permissão negada). Peça ao administrador da FrotaK para conferir o cadastro da empresa na Focus.";
  }
  if (reply.status === 429) {
    return "A Focus NF limitou as chamadas deste token. Tente de novo em 1 minuto.";
  }
  if (reply.status >= 500) return `A Focus NF está com instabilidade (HTTP ${reply.status}).`;
  return `Resposta inesperada da Focus NF (HTTP ${reply.status}).`;
}

function technicalCode(reply: FocusReply) {
  if (reply.status === null) return reply.error === "timeout" ? "focus_timeout" : "focus_rede";
  const code = text(record(reply.body).codigo);
  return code ? `focus_${code}`.slice(0, 40) : `focus_http_${reply.status}`;
}

// Emissao (32) -----------------------------------------------------------------------------------

export type MdfeEmitInterpretation =
  /** Aceito para processar: consultar em seguida. */
  | { kind: "aceito"; outcome: "pendente"; result: MdfeResult }
  /** Recusado na validacao da Focus: o operador corrige e envia de novo (mesma referencia). */
  | { kind: "recusado"; outcome: "erro_negocio"; result: MdfeResult }
  /** Nao saiu (token, permissao, limite): volta para pendente com o erro tecnico. */
  | { kind: "nao_enviado"; outcome: "erro_tecnico"; result: MdfeResult }
  /** Sem resposta clara: pode ter chegado. Continua processando e consulta logo. */
  | { kind: "incerto"; outcome: "erro_tecnico"; message: string; code: string }
  /** Referencia ja existe na Focus (em processamento ou autorizada): consultar. */
  | { kind: "conflito"; outcome: "pendente"; code: string };

export function interpretMdfeEmit(reply: FocusReply): MdfeEmitInterpretation {
  const data = record(reply.body);
  const code = text(data.codigo);
  if (reply.status === 201 || reply.status === 202 || reply.status === 200) {
    return { kind: "aceito", outcome: "pendente", result: { status: "processando" } };
  }
  if (reply.status === 409) {
    return { kind: "conflito", outcome: "pendente", code: code ?? "conflito" };
  }
  const validation =
    reply.status === 400 ||
    reply.status === 415 ||
    (reply.status === 422 && code !== "permissao_negada");
  if (validation) {
    const errors = focusErrors(reply.body);
    const message =
      focusMessage(reply.body) ?? "A Focus NF recusou os dados do MDF-e. Confira e envie de novo.";
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      result: {
        status: "rejeitado",
        errorCode: `focus_${code ?? reply.status}`.slice(0, 40),
        errorMessage: message,
        errorKind: "negocio",
        errors: errors.length ? errors : [{ codigo: code ?? "", mensagem: message }],
      },
    };
  }
  if (
    reply.status === 401 ||
    reply.status === 403 ||
    reply.status === 422 ||
    reply.status === 429
  ) {
    return {
      kind: "nao_enviado",
      outcome: "erro_tecnico",
      result: {
        status: "pendente",
        errorCode: technicalCode(reply),
        errorMessage: technicalMessage(reply),
        errorKind: "tecnico",
      },
    };
  }
  return {
    kind: "incerto",
    outcome: "erro_tecnico",
    message: technicalMessage(reply),
    code: technicalCode(reply),
  };
}

// Consulta e aviso (33) ----------------------------------------------------------------------------

export type MdfeConsultInterpretation =
  | { kind: "situacao"; outcome: AttemptOutcome; result: MdfeResult }
  /** Focus fora ou limite: nada muda, tenta depois. */
  | { kind: "indisponivel"; outcome: "erro_tecnico"; message: string; code: string };

function authorizedFields(data: Record<string, unknown>, result: MdfeResult) {
  const key = mdfeKeyFrom(data.chave);
  if (key) result.accessKey = key;
  const number = text(data.numero);
  if (number) result.number = number;
  const series = text(data.serie);
  if (series) result.series = series;
  const protocol = protocolOf(data);
  if (protocol) result.protocol = protocol;
  return result;
}

/** Corpo da consulta (GET /v2/mdfe/REF), igual ao do aviso da Focus. */
export function interpretMdfeBody(body: unknown, baseUrl: string): MdfeResult | null {
  const data = record(body);
  const status = text(data.status);
  const sefazStatus = text(data.status_sefaz);
  const sefazMessage = clip(text(data.mensagem_sefaz));
  const base: MdfeResult = { status: "processando" };
  if (sefazStatus) base.sefazStatus = sefazStatus;
  if (sefazMessage) base.sefazMessage = sefazMessage;
  const files = filesOf(data, baseUrl);
  switch (status) {
    case "processando_autorizacao":
      return base;
    case "autorizado":
    case "encerrado":
    case "cancelado": {
      const result = authorizedFields(data, { ...base, status });
      if (files) result.files = files;
      return result;
    }
    case "erro_autorizacao": {
      const errors = focusErrors(body);
      return {
        ...base,
        status: "rejeitado",
        errorCode: sefazStatus ?? "erro_autorizacao",
        errorMessage: sefazMessage ?? errors[0]?.mensagem ?? "A SEFAZ rejeitou o MDF-e.",
        errorKind: "negocio",
        errors: errors.length
          ? errors
          : [{ codigo: sefazStatus ?? "", mensagem: sefazMessage ?? "Rejeitado pela SEFAZ." }],
      };
    }
    case "erro_cancelamento":
    case "erro_encerramento":
      // O MDF-e continua autorizado; o evento foi recusado (o pedido mostra o motivo).
      return authorizedFields(data, { status: "autorizado", ...(files ? { files } : {}) });
    default:
      return null;
  }
}

export function interpretMdfeConsult(
  reply: FocusReply,
  baseUrl: string,
): MdfeConsultInterpretation {
  if (reply.status === 200) {
    const result = interpretMdfeBody(reply.body, baseUrl);
    if (!result) {
      return {
        kind: "indisponivel",
        outcome: "erro_tecnico",
        message: "A Focus NF devolveu uma situação desconhecida para o MDF-e.",
        code: "focus_situacao",
      };
    }
    const outcome: AttemptOutcome =
      result.status === "processando"
        ? "pendente"
        : result.status === "rejeitado"
          ? "erro_negocio"
          : "sucesso";
    return { kind: "situacao", outcome, result };
  }
  if (reply.status === 404) {
    return {
      kind: "situacao",
      outcome: "erro_tecnico",
      result: {
        status: "pendente",
        errorCode: "focus_nao_encontrado",
        errorMessage:
          "A Focus NF não encontrou este MDF-e: o envio não chegou. Confira e emita de novo.",
        errorKind: "tecnico",
      },
    };
  }
  return {
    kind: "indisponivel",
    outcome: "erro_tecnico",
    message: technicalMessage(reply),
    code: technicalCode(reply),
  };
}

// Cancelamento (35) --------------------------------------------------------------------------------

export type MdfeCancelInterpretation =
  | {
      kind: "cancelado";
      outcome: "sucesso";
      sefazStatus?: string;
      message?: string;
      files?: MdfeFiles;
    }
  | { kind: "recusado"; outcome: "erro_negocio"; sefazStatus?: string; message: string }
  | { kind: "erro"; outcome: "erro_tecnico"; message: string; code: string };

export function interpretMdfeCancel(reply: FocusReply, baseUrl: string): MdfeCancelInterpretation {
  const data = record(reply.body);
  const status = text(data.status);
  const sefazStatus = text(data.status_sefaz);
  if (reply.status === 200 && status === "cancelado") {
    const xml =
      focusFileUrl(data.caminho_xml_cancelamento, baseUrl) ??
      focusFileUrl(data.caminho_xml, baseUrl);
    return {
      kind: "cancelado",
      outcome: "sucesso",
      sefazStatus,
      message: focusMessage(reply.body),
      files: xml ? { cancelXml: xml } : undefined,
    };
  }
  if (reply.status === 200) {
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus,
      message: focusMessage(reply.body) ?? "A SEFAZ recusou o cancelamento.",
    };
  }
  if (
    reply.status === 400 ||
    reply.status === 404 ||
    reply.status === 415 ||
    (reply.status === 422 && text(data.codigo) !== "permissao_negada")
  ) {
    const code = text(data.codigo);
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus: code,
      message:
        code === "nao_autorizado"
          ? "A Focus NF diz que este MDF-e não está autorizado; não há o que cancelar."
          : code === "mdfe_ja_encerrado"
            ? "O MDF-e já está encerrado na SEFAZ: não pode mais ser cancelado."
            : (focusMessage(reply.body) ?? "A Focus NF recusou o pedido de cancelamento."),
    };
  }
  return {
    kind: "erro",
    outcome: "erro_tecnico",
    message: `${technicalMessage(reply)} O cancelamento pode não ter sido registrado; o FrotaK vai consultar a situação.`,
    code: technicalCode(reply),
  };
}

// Encerramento (36) --------------------------------------------------------------------------------

export interface MdfeClosePlace {
  codigo: string;
  nome: string;
  uf: string;
}

/** Corpo do POST /v2/mdfe/REF/encerrar: data (AAAA-MM-DD), UF e nome do municipio do IBGE. */
export function mdfeCloseBody(place: MdfeClosePlace, date: string) {
  return { data: date, sigla_uf: place.uf, nome_municipio: place.nome };
}

/** SEFAZ: 135/136 evento registrado; 132 encerramento homologado; 609 ja estava encerrado. */
const CLOSED_SEFAZ = new Set(["132", "135", "136", "609"]);

export type MdfeCloseInterpretation =
  | {
      kind: "encerrado";
      outcome: "sucesso";
      sefazStatus?: string;
      message?: string;
      files?: MdfeFiles;
    }
  | { kind: "recusado"; outcome: "erro_negocio"; sefazStatus?: string; message: string }
  | { kind: "erro"; outcome: "erro_tecnico"; message: string; code: string };

export function interpretMdfeClose(reply: FocusReply, baseUrl: string): MdfeCloseInterpretation {
  const data = record(reply.body);
  const status = text(data.status);
  const code = text(data.codigo);
  const sefazStatus = text(data.status_sefaz);
  const xml =
    focusFileUrl(data.caminho_xml_encerramento, baseUrl) ?? focusFileUrl(data.caminho_xml, baseUrl);
  if (
    reply.status === 200 &&
    (status === "encerrado" || (sefazStatus && CLOSED_SEFAZ.has(sefazStatus)))
  ) {
    return {
      kind: "encerrado",
      outcome: "sucesso",
      sefazStatus,
      message: focusMessage(reply.body),
      files: xml ? { closeXml: xml } : undefined,
    };
  }
  if (code === "mdfe_ja_encerrado") {
    return {
      kind: "encerrado",
      outcome: "sucesso",
      sefazStatus: code,
      message: "O MDF-e já estava encerrado na SEFAZ.",
      files: xml ? { closeXml: xml } : undefined,
    };
  }
  if (reply.status === 200) {
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus,
      message: focusMessage(reply.body) ?? "A SEFAZ recusou o encerramento.",
    };
  }
  if (
    reply.status === 400 ||
    reply.status === 404 ||
    reply.status === 415 ||
    (reply.status === 422 && code !== "permissao_negada")
  ) {
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus: code,
      message:
        code === "nao_autorizado"
          ? "A Focus NF diz que este MDF-e não está autorizado; não há o que encerrar."
          : (focusMessage(reply.body) ?? "A Focus NF recusou o pedido de encerramento."),
    };
  }
  return {
    kind: "erro",
    outcome: "erro_tecnico",
    message: `${technicalMessage(reply)} O FrotaK tenta o encerramento de novo sozinho.`,
    code: technicalCode(reply),
  };
}

// Aviso ------------------------------------------------------------------------------------------

/**
 * Para qual documento e o aviso da Focus (mesma URL para CT-e e MDF-e): pela referencia que o
 * FrotaK gerou ("MDFE..." ou "CTE...") ou pelo modelo da chave (58 MDF-e, 57 CT-e).
 */
export function focusWebhookTarget(body: unknown): "cte" | "mdfe" {
  const data = record(body);
  const reference = (text(data.ref) ?? "").toUpperCase();
  if (reference.startsWith("MDFE")) return "mdfe";
  if (reference.startsWith("CTE")) return "cte";
  const key = (text(data.chave) ?? "").replace(/\D/g, "");
  if (/^\d{44}$/.test(key) && key.slice(20, 22) === "58") return "mdfe";
  return "cte";
}
