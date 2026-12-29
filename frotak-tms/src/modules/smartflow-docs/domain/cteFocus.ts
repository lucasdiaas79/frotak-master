// Leitura das respostas da Focus NF para o CT-e (13 a 19). Funcoes puras: recebem o status HTTP e o
// corpo e dizem o que aconteceu, com a mensagem em portugues para o operador. O servidor aplica o
// resultado no banco (smartflow_cte_apply e as funcoes de cancelamento e carta de correcao).

export interface FocusReply {
  /** null: sem resposta (tempo esgotado ou rede). */
  status: number | null;
  body: unknown;
  error?: "timeout" | "network" | null;
}

export type CteResultStatus =
  "processando" | "autorizado" | "rejeitado" | "denegado" | "cancelado" | "pendente";

export interface CteSefazError {
  codigo: string;
  mensagem: string;
}

export interface CteFiles {
  xml?: string;
  dacte?: string;
  cancelXml?: string;
}

/** Mesmo formato de p_result em public.smartflow_cte_apply. */
export interface CteResult {
  status: CteResultStatus;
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
  files?: CteFiles;
  cancelRefused?: { sefazStatus?: string; sefazMessage?: string };
  observedAt?: string;
}

export type AttemptOutcome = "sucesso" | "pendente" | "erro_negocio" | "erro_tecnico";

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

/** Lista de erros da Focus ({codigo, mensagem}), inclusive a aninhada da carta de correcao. */
export function focusErrors(body: unknown): CteSefazError[] {
  const list = record(body).erros;
  if (!Array.isArray(list)) return [];
  const out: CteSefazError[] = [];
  for (const item of list.slice(0, 20)) {
    const entry = record(item);
    const nested = entry.erros;
    if (Array.isArray(nested)) {
      for (const inner of nested.slice(0, 20)) {
        const message = typeof inner === "string" ? inner : text(record(inner).mensagem);
        if (message)
          out.push({ codigo: text(entry.numero_correcao) ?? "", mensagem: clip(message)! });
      }
      continue;
    }
    const message = text(entry.mensagem) ?? (typeof item === "string" ? item : undefined);
    if (message) out.push({ codigo: text(entry.codigo) ?? "", mensagem: clip(message)! });
  }
  return out;
}

/** Mensagem principal da Focus: mensagem_sefaz, mensagem ou o primeiro erro da lista. */
export function focusMessage(body: unknown): string | undefined {
  const data = record(body);
  return clip(
    text(data.mensagem_sefaz) ?? text(data.mensagem) ?? focusErrors(body)[0]?.mensagem ?? undefined,
  );
}

/** Chave do CT-e: a Focus devolve "CTe" + 44 digitos. */
export function cteKeyFrom(value: unknown): string | undefined {
  const digits = (text(value) ?? "").replace(/\D/g, "");
  return /^\d{44}$/.test(digits) ? digits : undefined;
}

/** Caminho do arquivo: URL absoluta ou caminho a partir da raiz do servidor da Focus. */
export function focusFileUrl(value: unknown, baseUrl: string): string | undefined {
  const path = text(value);
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  if (!path.startsWith("/") || path.startsWith("//")) return undefined;
  try {
    return new URL(path, baseUrl).toString();
  } catch {
    return undefined;
  }
}

function protocolOf(data: Record<string, unknown>): string | undefined {
  const raw = data.protocolo;
  if (typeof raw === "string" || typeof raw === "number") return text(raw);
  const nested = record(raw);
  return (
    text(nested.numero_protocolo) ??
    text(nested.protocolo) ??
    text(nested.nProt) ??
    text(data.numero_protocolo)
  );
}

function filesOf(data: Record<string, unknown>, baseUrl: string): CteFiles | undefined {
  const files: CteFiles = {};
  const xml = focusFileUrl(data.caminho_xml, baseUrl);
  const dacte = focusFileUrl(data.caminho_dacte, baseUrl);
  const cancelXml = focusFileUrl(data.caminho_xml_cancelamento, baseUrl);
  if (xml) files.xml = xml;
  if (dacte) files.dacte = dacte;
  if (cancelXml) files.cancelXml = cancelXml;
  return Object.keys(files).length ? files : undefined;
}

const DENIED_SEFAZ = new Set(["110", "205", "301", "302", "303", "304", "305", "306"]);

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
    return "A Focus NF não liberou CT-e para este CNPJ (permissão negada). Peça ao administrador da FrotaK para conferir o cadastro da empresa na Focus.";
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

// Emissao (13) -----------------------------------------------------------------------------------

export type EmitInterpretation =
  /** Aceito para processar: consultar em seguida. */
  | { kind: "aceito"; outcome: "pendente"; result: CteResult }
  /** Recusado na validacao da Focus: o operador corrige e envia de novo (mesma referencia). */
  | { kind: "recusado"; outcome: "erro_negocio"; result: CteResult }
  /** Nao saiu (token, permissao, limite): volta para pendente com o erro tecnico. */
  | { kind: "nao_enviado"; outcome: "erro_tecnico"; result: CteResult }
  /** Sem resposta clara: pode ter chegado. Continua processando e consulta logo. */
  | { kind: "incerto"; outcome: "erro_tecnico"; message: string; code: string }
  /** Referencia ja existe na Focus (em processamento ou autorizada): consultar. */
  | { kind: "conflito"; outcome: "pendente"; code: string };

export function interpretEmit(reply: FocusReply): EmitInterpretation {
  const data = record(reply.body);
  const code = text(data.codigo);
  if (reply.status === 201 || reply.status === 202 || reply.status === 200) {
    return {
      kind: "aceito",
      outcome: "pendente",
      result: { status: "processando" },
    };
  }
  if (reply.status === 409) {
    return { kind: "conflito", outcome: "pendente", code: code ?? "conflito" };
  }
  if (reply.status === 400 || reply.status === 415) {
    const errors = focusErrors(reply.body);
    const message =
      focusMessage(reply.body) ?? "A Focus NF recusou os dados do CT-e. Confira e envie de novo.";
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

// Consulta e aviso (14, 15) ------------------------------------------------------------------------

export type ConsultInterpretation =
  | { kind: "situacao"; outcome: AttemptOutcome; result: CteResult }
  /** Focus fora ou limite: nada muda, tenta depois. */
  | { kind: "indisponivel"; outcome: "erro_tecnico"; message: string; code: string };

/** Corpo da consulta (GET /v2/cte/REF?completa=1), igual ao do aviso da Focus. */
export function interpretCteBody(body: unknown, baseUrl: string): CteResult | null {
  const data = record(body);
  const status = text(data.status);
  const sefazStatus = text(data.status_sefaz);
  const sefazMessage = clip(text(data.mensagem_sefaz));
  const base: CteResult = { status: "processando" };
  if (sefazStatus) base.sefazStatus = sefazStatus;
  if (sefazMessage) base.sefazMessage = sefazMessage;
  const files = filesOf(data, baseUrl);
  switch (status) {
    case "processando_autorizacao":
      return base;
    case "autorizado": {
      const result: CteResult = { ...base, status: "autorizado" };
      const key = cteKeyFrom(data.chave);
      if (key) result.accessKey = key;
      const number = text(data.numero);
      if (number) result.number = number;
      const series = text(data.serie);
      if (series) result.series = series;
      const protocol = protocolOf(data);
      if (protocol) result.protocol = protocol;
      if (files) result.files = files;
      return result;
    }
    case "erro_autorizacao": {
      const errors = focusErrors(body);
      const denied = sefazStatus ? DENIED_SEFAZ.has(sefazStatus) : false;
      return {
        ...base,
        status: denied ? "denegado" : "rejeitado",
        errorCode: sefazStatus ?? "erro_autorizacao",
        errorMessage: sefazMessage ?? errors[0]?.mensagem ?? "A SEFAZ rejeitou o CT-e.",
        errorKind: "negocio",
        errors: errors.length
          ? errors
          : [{ codigo: sefazStatus ?? "", mensagem: sefazMessage ?? "Rejeitado pela SEFAZ." }],
      };
    }
    case "denegado":
      return {
        ...base,
        status: "denegado",
        accessKey: cteKeyFrom(data.chave),
        errorCode: sefazStatus ?? "denegado",
        errorMessage: sefazMessage ?? "Uso do CT-e denegado pela SEFAZ.",
        errorKind: "negocio",
      };
    case "cancelado": {
      const result: CteResult = { ...base, status: "cancelado" };
      const key = cteKeyFrom(data.chave);
      if (key) result.accessKey = key;
      if (files) result.files = files;
      return result;
    }
    case "erro_cancelamento":
      // O CT-e continua autorizado; o pedido de cancelamento foi recusado.
      return {
        status: "autorizado",
        accessKey: cteKeyFrom(data.chave),
        files,
        cancelRefused: { sefazStatus, sefazMessage },
      };
    default:
      return null;
  }
}

export function interpretConsult(reply: FocusReply, baseUrl: string): ConsultInterpretation {
  if (reply.status === 200) {
    const result = interpretCteBody(reply.body, baseUrl);
    if (!result) {
      return {
        kind: "indisponivel",
        outcome: "erro_tecnico",
        message: "A Focus NF devolveu uma situação desconhecida para o CT-e.",
        code: "focus_situacao",
      };
    }
    const outcome: AttemptOutcome =
      result.status === "processando"
        ? "pendente"
        : result.status === "rejeitado" || result.status === "denegado"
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
          "A Focus NF não encontrou este CT-e: o envio não chegou. Confira e emita de novo.",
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

// Cancelamento (18) --------------------------------------------------------------------------------

export type CancelInterpretation =
  | {
      kind: "cancelado";
      outcome: "sucesso";
      sefazStatus?: string;
      message?: string;
      files?: CteFiles;
    }
  | { kind: "recusado"; outcome: "erro_negocio"; sefazStatus?: string; message: string }
  | { kind: "erro"; outcome: "erro_tecnico"; message: string; code: string };

export function interpretCancel(reply: FocusReply, baseUrl: string): CancelInterpretation {
  const data = record(reply.body);
  const status = text(data.status);
  const sefazStatus = text(data.status_sefaz);
  if (reply.status === 200 && status === "cancelado") {
    const xml =
      focusFileUrl(data.caminho_xml, baseUrl) ??
      focusFileUrl(data.caminho_xml_cancelamento, baseUrl);
    return {
      kind: "cancelado",
      outcome: "sucesso",
      sefazStatus,
      message: focusMessage(reply.body),
      files: xml ? { cancelXml: xml } : undefined,
    };
  }
  if (reply.status === 200 && status === "erro_cancelamento") {
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus,
      message: focusMessage(reply.body) ?? "A SEFAZ recusou o cancelamento.",
    };
  }
  if (reply.status === 400 || reply.status === 404 || reply.status === 415) {
    const code = text(data.codigo);
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      sefazStatus: code,
      message:
        code === "nao_autorizado"
          ? "A Focus NF diz que este CT-e não está autorizado; não há o que cancelar."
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

// Carta de correcao (19) ---------------------------------------------------------------------------

export type CorrectionInterpretation =
  | {
      kind: "autorizada";
      outcome: "sucesso";
      sequence?: number;
      sefazStatus?: string;
      message?: string;
      xmlUrl?: string;
    }
  | {
      kind: "rejeitada";
      outcome: "erro_negocio" | "erro_tecnico";
      sefazStatus?: string;
      message: string;
    };

export function interpretCorrection(reply: FocusReply, baseUrl: string): CorrectionInterpretation {
  const data = record(reply.body);
  const status = text(data.status);
  if (reply.status === 200 && status === "autorizado") {
    const sequence = Number(text(data.numero_carta_correcao));
    return {
      kind: "autorizada",
      outcome: "sucesso",
      sequence: Number.isInteger(sequence) && sequence > 0 ? sequence : undefined,
      sefazStatus: text(data.status_sefaz),
      message: focusMessage(reply.body),
      xmlUrl: focusFileUrl(data.caminho_xml, baseUrl),
    };
  }
  if (
    reply.status === 200 ||
    reply.status === 400 ||
    reply.status === 404 ||
    reply.status === 415
  ) {
    const errors = focusErrors(reply.body);
    return {
      kind: "rejeitada",
      outcome: "erro_negocio",
      sefazStatus: text(data.status_sefaz) ?? text(data.codigo),
      message:
        (errors.length
          ? errors.map((item) => item.mensagem).join(" ")
          : focusMessage(reply.body)) ?? "A Focus NF recusou a carta de correção.",
    };
  }
  return {
    kind: "rejeitada",
    outcome: "erro_tecnico",
    sefazStatus: technicalCode(reply),
    message: `${technicalMessage(reply)} Confira a situação do CT-e antes de pedir de novo.`,
  };
}
