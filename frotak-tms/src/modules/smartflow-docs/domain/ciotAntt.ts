import { normalizePlate } from "@/modules/smartflow-docs/domain/fiscal";

// Respostas do DCS PEF v1.1 (ANTT) para o CIOT: o que cada servico devolveu vira uma decisao do
// FrotaK. Funcoes puras; o adaptador HTTPS (infrastructure/anttHttp.ts) so entrega status, corpo e
// o tipo de falha de rede. Sucesso e todo codigo em 110 ou 111. Campos lidos sem diferenciar
// maiusculas, e Codigo e Mensagem em texto ou em lista (D54).

export interface AnttCall {
  status: number;
  body: unknown;
  /** tls_rejected, tls_reset, server_untrusted, unreachable, timeout, network, invalid_json. */
  error?: string;
  method: string;
  endpoint: string;
  startedAt: string;
  finishedAt: string;
  latencyMs: number;
}

export interface AnttReply {
  codes: string[];
  messages: string[];
  success: boolean;
  protocol: string | null;
  field(name: string): unknown;
}

export interface AnttError {
  codigo: string;
  mensagem: string;
}

export type AttemptOutcome = "sucesso" | "pendente" | "erro_negocio" | "erro_tecnico";

const SUCCESS = new Set(["110", "111"]);

function asList(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(asList);
  return [String(value).trim()].filter(Boolean);
}

export function parseAnttReply(raw: unknown): AnttReply {
  const source = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(source)) map.set(key.toLowerCase(), value);
  const field = (name: string) => map.get(name.toLowerCase());
  const codes = asList(field("Codigo"));
  const messages = asList(field("Mensagem"));
  const protocol = field("Protocolo");
  return {
    codes,
    messages,
    success: codes.length > 0 && codes.every((code) => SUCCESS.has(code)),
    protocol: typeof protocol === "string" && protocol.trim() ? protocol.trim() : null,
    field,
  };
}

function text(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asBoolean(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string")
    return ["true", "1", "s", "sim"].includes(value.trim().toLowerCase());
  return false;
}

/** Falha de transporte (sem resposta util do DCS), na lingua do operador. */
export function anttTransportMessage(status: number, error: string | undefined, baseUrl: string) {
  if (error === "tls_rejected" || status === 401 || status === 403) {
    return "A ANTT recusou o certificado na conexão. Ele precisa estar cadastrado na ANTT para este ambiente (regra C1).";
  }
  if (error === "tls_reset") {
    return "A ANTT encerrou a conexão segura antes de responder. Em geral é o certificado ainda não cadastrado na ANTT para este ambiente (regra C1).";
  }
  if (error === "server_untrusted") {
    return `O servidor em ${baseUrl} não apresentou um certificado confiável. Confira o endereço com a ANTT.`;
  }
  if (error === "unreachable") {
    return `A ANTT não abriu a conexão em ${baseUrl}. Ela só atende servidores liberados: confirme com a ANTT a liberação do servidor do FrotaK.`;
  }
  if (error === "timeout") return "A ANTT não respondeu a tempo.";
  if (error === "network") return `Não deu para conectar na ANTT em ${baseUrl}.`;
  if (status === 404)
    return `O serviço da ANTT não existe em ${baseUrl}. Confira o endereço do ambiente.`;
  if (status >= 500) return "O serviço da ANTT está fora do ar agora.";
  if (error === "invalid_json" || status === 0) return "A ANTT respondeu de um jeito inesperado.";
  return null;
}

/** Erro de transporte: sem corpo com codigo do DCS, ou servidor fora do ar. */
function transportFailure(call: AnttCall, baseUrl: string): string | null {
  const reply = parseAnttReply(call.body);
  const transport = anttTransportMessage(call.status, call.error, baseUrl);
  if (call.status >= 500) return transport ?? "O serviço da ANTT está fora do ar agora.";
  if (call.error && call.error !== "invalid_json") return transport;
  if (!reply.codes.length) return transport ?? "A ANTT respondeu sem código de retorno.";
  return null;
}

export function anttErrors(reply: AnttReply): AnttError[] {
  return reply.codes
    .filter((code) => !SUCCESS.has(code))
    .map((code, index) => ({
      codigo: code,
      mensagem: reply.messages[index] ?? reply.messages[0] ?? "",
    }));
}

/** Codigo e mensagem do DCS para o operador. */
export function anttRejectionMessage(reply: AnttReply) {
  const parts = anttErrors(reply).map((item) =>
    item.mensagem ? `${item.codigo}: ${item.mensagem}` : item.codigo,
  );
  if (!parts.length && reply.messages.length) parts.push(...reply.messages);
  return parts.length ? parts.join("; ") : "A ANTT recusou o pedido.";
}

/** O que fazer em cada rejeicao comum do DCS (a mensagem da ANTT vem junto). */
export const ANTT_CODE_HINT: Record<string, string> = {
  "208": "Ajuste a data de início da viagem.",
  "210": "Confira os eixos de cada veículo (cavalo de 2 a 4; carreta de 1 a 4).",
  "211": "Confira o código da natureza da carga na tabela da ANTT.",
  "214": "A data da declaração passou de 168 horas: regularize na ANTT.",
  "216": "O CNPJ e o RNTRC da empresa não batem na ANTT: confira no Central.",
  "217": "Uma placa não está ativa no RNTRC da empresa: confira a frota na ANTT.",
  "219": "Este identificador já foi usado: o FrotaK consulta o CIOT gerado.",
  "220": "A ANTT não encontrou a operação.",
  "221": "Passou do prazo de cancelamento (24 horas do início da viagem).",
  "222": "A operação já estava cancelada na ANTT.",
  "226": "Confira o peso da carga.",
  "227": "A data da contingência passou do limite da ANTT.",
  "234": "Entre o início e o fim da viagem cabem no máximo 90 dias.",
  "235": "A fiscalização já consultou esta operação: ela não pode mais ser cancelada.",
  "251": "A operação já estava encerrada na ANTT.",
  "269": "A data da declaração está fora da tolerância do horário de Brasília; tente de novo.",
  "270": "O fim previsto não pode ser antes do início da viagem.",
  "271": "O início da viagem pode ser no máximo 30 dias depois de hoje.",
  "291": "O valor do frete está abaixo do piso mínimo da ANTT.",
  "292": "Confira a distância percorrida.",
  "314": "A ANTT não aceita a empresa como ETC para gerar CIOT direto.",
  "316": "Confira as carretas (implementos) do conjunto.",
  "317": "Pagamento por cartão pré-pago só com certificado de instituição de pagamento.",
  "318": "Os contratantes da carga fracionada não podem repetir o contratante da operação.",
  "320": "Carga lotação não pode ser retificada.",
};

/** CIOT de 16 posicoes (12 do codigo e 4 do verificador) ou os dois campos separados. */
export function splitCiotCode(reply: AnttReply): { code: string | null; verifier: string | null } {
  const candidates = [
    text(reply.field("CodigoIdentificacaoOperacao")),
    text(reply.field("IdOperacaoTransporte")),
    text(reply.field("CIOT")),
  ].map((value) => (value ? value.replace(/[^0-9A-Za-z]/g, "") : null));
  const verifierField = text(reply.field("CodigoVerificador"));
  const verifier = verifierField && /^\d{4}$/.test(verifierField) ? verifierField : null;
  for (const value of candidates) {
    if (value && value.length === 16 && /^\d{4}$/.test(value.slice(12))) {
      return { code: value.slice(0, 12), verifier: value.slice(12) };
    }
  }
  const twelve = candidates.find((value) => value && value.length === 12) ?? null;
  return { code: twelve, verifier };
}

// Declaracao (DeclaracaoOperacaoTransporte) ----------------------------------------------------

export interface CiotApplyResult {
  status: "processando" | "contingencia" | "gerado" | "rejeitado" | "pendente";
  code?: string | null;
  verifier?: string | null;
  protocol?: string | null;
  notice?: string | null;
  codes?: string[];
  messages?: string[];
  errors?: AnttError[];
  errorCode?: string | null;
  errorMessage?: string | null;
  errorKind?: "negocio" | "tecnico";
  observedAt?: string;
  operation?: "declaracao" | "consulta" | "transmissao";
  raw?: unknown;
}

export type DeclarationInterpretation =
  | { kind: "gerado"; outcome: AttemptOutcome; result: CiotApplyResult }
  | { kind: "existente"; outcome: AttemptOutcome; message: string }
  | { kind: "rejeitado"; outcome: AttemptOutcome; result: CiotApplyResult }
  | { kind: "indisponivel"; outcome: AttemptOutcome; code: string; message: string };

function sanitize(body: unknown) {
  if (body === null || body === undefined) return null;
  const textBody = JSON.stringify(body);
  return textBody.length > 20_000 ? { texto: textBody.slice(0, 20_000) } : body;
}

export function interpretDeclaration(call: AnttCall, baseUrl: string): DeclarationInterpretation {
  const failure = transportFailure(call, baseUrl);
  if (failure) {
    return {
      kind: "indisponivel",
      outcome: "erro_tecnico",
      code: call.error ? `antt_${call.error}` : `antt_http_${call.status}`,
      message: failure,
    };
  }
  const reply = parseAnttReply(call.body);
  if (reply.success) {
    const { code, verifier } = splitCiotCode(reply);
    return {
      kind: "gerado",
      outcome: "sucesso",
      result: {
        status: "gerado",
        code,
        verifier,
        protocol: reply.protocol,
        notice: text(reply.field("AvisoTransportador")),
        codes: reply.codes,
        messages: reply.messages,
        raw: sanitize(call.body),
      },
    };
  }
  if (reply.codes.includes("219")) {
    return { kind: "existente", outcome: "pendente", message: anttRejectionMessage(reply) };
  }
  const errors = anttErrors(reply);
  return {
    kind: "rejeitado",
    outcome: "erro_negocio",
    result: {
      status: "rejeitado",
      protocol: reply.protocol,
      codes: reply.codes,
      messages: reply.messages,
      errors,
      errorCode: errors[0]?.codigo ?? reply.codes[0] ?? null,
      errorMessage: anttRejectionMessage(reply),
      errorKind: "negocio",
      raw: sanitize(call.body),
    },
  };
}

// Consulta (ConsultarCIOTGerado) ---------------------------------------------------------------

export type ConsultInterpretation =
  | { kind: "encontrado"; outcome: AttemptOutcome; code: string; verifier: string | null }
  | { kind: "nao_encontrado"; outcome: AttemptOutcome; message: string }
  | { kind: "indisponivel"; outcome: AttemptOutcome; code: string; message: string };

export function interpretConsult(call: AnttCall, baseUrl: string): ConsultInterpretation {
  const failure = transportFailure(call, baseUrl);
  if (failure) {
    return {
      kind: "indisponivel",
      outcome: "erro_tecnico",
      code: call.error ? `antt_${call.error}` : `antt_http_${call.status}`,
      message: failure,
    };
  }
  const reply = parseAnttReply(call.body);
  const { code, verifier } = splitCiotCode(reply);
  if (reply.success && code) return { kind: "encontrado", outcome: "sucesso", code, verifier };
  if (reply.codes.includes("220") || reply.success) {
    return {
      kind: "nao_encontrado",
      outcome: "pendente",
      message: "A ANTT não registrou a declaração. Confira os dados e declare de novo.",
    };
  }
  return {
    kind: "indisponivel",
    outcome: "erro_negocio",
    code: reply.codes[0] ?? "antt_consulta",
    message: `A ANTT recusou a consulta (${anttRejectionMessage(reply)}).`,
  };
}

// Cancelamento, encerramento e retificacao -----------------------------------------------------

export type FinishInterpretation<Done extends string, Refused extends string> =
  | {
      kind: Done;
      outcome: AttemptOutcome;
      protocol: string | null;
      codes: string[];
      at: string | null;
      message: string | null;
    }
  | {
      kind: Refused;
      outcome: AttemptOutcome;
      protocol: string | null;
      codes: string[];
      message: string;
    }
  | { kind: "erro"; outcome: AttemptOutcome; code: string; message: string };

function finishOf<Done extends string, Refused extends string>(
  call: AnttCall,
  baseUrl: string,
  done: Done,
  refused: Refused,
  options: { alreadyDone: string; dateField: string },
): FinishInterpretation<Done, Refused> {
  const failure = transportFailure(call, baseUrl);
  if (failure) {
    return {
      kind: "erro",
      outcome: "erro_tecnico",
      code: call.error ? `antt_${call.error}` : `antt_http_${call.status}`,
      message: failure,
    };
  }
  const reply = parseAnttReply(call.body);
  if (reply.success || reply.codes.includes(options.alreadyDone)) {
    return {
      kind: done,
      outcome: "sucesso",
      protocol: reply.protocol,
      codes: reply.codes,
      at: text(reply.field(options.dateField)),
      message: reply.success ? null : anttRejectionMessage(reply),
    };
  }
  return {
    kind: refused,
    outcome: "erro_negocio",
    protocol: reply.protocol,
    codes: reply.codes,
    message: anttRejectionMessage(reply),
  };
}

export function interpretCancel(call: AnttCall, baseUrl: string) {
  return finishOf(call, baseUrl, "cancelado", "recusado", {
    alreadyDone: "222",
    dateField: "DataCancelamento",
  });
}

export function interpretClose(call: AnttCall, baseUrl: string) {
  return finishOf(call, baseUrl, "encerrado", "recusado", {
    alreadyDone: "251",
    dateField: "DataEncerramento",
  });
}

export function interpretRectification(call: AnttCall, baseUrl: string) {
  return finishOf(call, baseUrl, "retificada", "recusada", {
    alreadyDone: "__nenhum__",
    dateField: "DataRetificacao",
  });
}

/** Data da ANTT (ISO com ou sem fuso; sem fuso e horario de Brasilia). */
export function anttDate(value: string | null): string | null {
  if (!value) return null;
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}-03:00`;
  const parsed = Date.parse(withZone);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

// Corpos dos servicos ------------------------------------------------------------------------

export function fullCiotCode(code: string, verifier: string) {
  return `${code}${verifier}`;
}

export function consultBody(operationId: string, year: number) {
  return { CodigoIdentificacaoOperacao: operationId, AnoDeclaracao: year };
}

export function cancelBody(code: string, verifier: string, reason: string) {
  return { CodigoIdentificacaoOperacao: fullCiotCode(code, verifier), MotivoCancelamento: reason };
}

/** Carga lotacao leva o peso total (DCS, exemplo do EncerramentoOperacaoTransporte). */
export function closeBody(
  code: string,
  verifier: string,
  operationType: string | null,
  weight: string | null,
) {
  const body: Record<string, unknown> = {
    CodigoIdentificacaoOperacao: fullCiotCode(code, verifier),
  };
  if (operationType === "1" && weight) body.DadosCarga = { PesoTotalCarga: weight };
  return body;
}

export function rectificationBody(
  code: string,
  verifier: string,
  after: {
    valorFrete?: string | null;
    naturezaCarga?: string | null;
    pesoCarga?: string | null;
    tipoCarga?: string | null;
  },
) {
  const cargo: Record<string, string> = {};
  if (after.naturezaCarga) cargo.CodigoNaturezaCarga = after.naturezaCarga;
  if (after.pesoCarga) cargo.PesoCarga = after.pesoCarga;
  if (after.tipoCarga) cargo.CodigoTipoCarga = after.tipoCarga;
  return {
    CodigoIdentificacaoOperacao: fullCiotCode(code, verifier),
    ...(after.valorFrete ? { ValorFrete: after.valorFrete } : {}),
    ...(Object.keys(cargo).length ? { DadosCarga: cargo } : {}),
  };
}

// Validacao do transportador e da frota (20) ---------------------------------------------------

export interface AnttTransporter {
  taxId: string;
  rntrc: string;
  name: string;
  rntrcActive: boolean;
  kind: string;
  equiparadoTac: boolean;
}

export interface AnttFleet {
  checked: number;
  belonging: string[];
  notBelonging: string[];
}

export type LookupInterpretation<T> =
  | { kind: "ok"; outcome: AttemptOutcome; value: T; protocol: string | null }
  | { kind: "recusado"; outcome: AttemptOutcome; message: string; protocol: string | null }
  | { kind: "indisponivel"; outcome: AttemptOutcome; code: string; message: string };

function lookup<T>(
  call: AnttCall,
  baseUrl: string,
  read: (reply: AnttReply) => T,
): LookupInterpretation<T> {
  const failure = transportFailure(call, baseUrl);
  if (failure) {
    return {
      kind: "indisponivel",
      outcome: "erro_tecnico",
      code: call.error ? `antt_${call.error}` : `antt_http_${call.status}`,
      message: failure,
    };
  }
  const reply = parseAnttReply(call.body);
  if (!reply.success) {
    return {
      kind: "recusado",
      outcome: "erro_negocio",
      message: anttRejectionMessage(reply),
      protocol: reply.protocol,
    };
  }
  return { kind: "ok", outcome: "sucesso", value: read(reply), protocol: reply.protocol };
}

export function interpretTransporter(call: AnttCall, baseUrl: string) {
  return lookup<AnttTransporter>(call, baseUrl, (reply) => ({
    taxId: text(reply.field("CpfCnpjTransportador")) ?? "",
    rntrc: text(reply.field("RNTRCTransportador")) ?? "",
    name: text(reply.field("NomeRazaoSocialTransportador")) ?? "",
    rntrcActive: asBoolean(reply.field("RNTRCAtivo")),
    kind: (text(reply.field("TipoTransportador")) ?? "").toUpperCase(),
    equiparadoTac: asBoolean(reply.field("EquiparadoTAC")),
  }));
}

export function interpretFleet(call: AnttCall, baseUrl: string, plates: string[]) {
  return lookup<AnttFleet>(call, baseUrl, (reply) => {
    const rows = reply.field("Frota");
    const belonging = new Set<string>();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (typeof row !== "object" || row === null) continue;
        const item = parseAnttReply(row);
        const plate = normalizePlate(text(item.field("PlacaVeiculo")) ?? "");
        if (plate && asBoolean(item.field("SituacaoVeiculoFrotaTransportador")))
          belonging.add(plate);
      }
    }
    const asked = [...new Set(plates.map((plate) => normalizePlate(plate)))];
    return {
      checked: asked.length,
      belonging: asked.filter((plate) => belonging.has(plate)),
      notBelonging: asked.filter((plate) => !belonging.has(plate)),
    };
  });
}

/** Liberado so com RNTRC ativo, ETC nao equiparada a TAC e todas as placas na frota (B14, B15). */
export function validationVerdict(transporter: AnttTransporter, fleet: AnttFleet) {
  const reasons: string[] = [];
  if (!transporter.rntrcActive) reasons.push("O RNTRC da empresa não está ativo na ANTT.");
  if (transporter.kind !== "ETC") {
    reasons.push(
      `A ANTT classifica a empresa como ${transporter.kind || "sem categoria"}: o CIOT sai por uma instituição de pagamento (IPEF).`,
    );
  } else if (transporter.equiparadoTac) {
    reasons.push(
      "A ANTT equipara a empresa ao TAC: o CIOT sai por uma instituição de pagamento (IPEF).",
    );
  }
  if (fleet.notBelonging.length) {
    reasons.push(
      `Placa(s) fora da frota ativa do RNTRC: ${fleet.notBelonging.join(", ")} (regra B15). Regularize na ANTT ou troque o veículo.`,
    );
  }
  return { outcome: reasons.length ? ("bloqueado" as const) : ("liberado" as const), reasons };
}

/** Endereco oficial da ANTT: o gerador simulado do identificador nunca vale para ele (D55). */
export function isOfficialAnttUrl(url: string | null | undefined) {
  if (!url) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "antt.gov.br" || host.endsWith(".antt.gov.br");
  } catch {
    return true;
  }
}

/** Identificador simulado para o ambiente de teste: S + ano (2) + numero (9). */
export function simulatedOperationId(year: number, sequence: number) {
  return `S${String(year % 100).padStart(2, "0")}${String(sequence).padStart(9, "0")}`.slice(0, 12);
}
