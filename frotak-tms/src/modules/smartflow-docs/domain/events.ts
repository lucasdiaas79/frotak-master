import {
  DOC_STREAM_LABEL,
  docStatusInfo,
  type DocTone,
  type DocType,
} from "@/modules/smartflow-docs/domain/microstatus";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import { FLEET_TYPE_LABEL, isFleetType } from "@/modules/smartflow-docs/domain/fleetType";
import {
  DELIVERY_CHANNEL_LABEL,
  RECONCILE_SOURCE_LABEL,
  RECONCILE_STEP_LABEL,
  reconciliationChange,
  type DeliveryChannel,
  type ReconcileSource,
  type ReconcileStep,
} from "@/modules/smartflow-docs/domain/release";
import type { DocEvent } from "@/modules/smartflow-docs/domain/types";

// Texto de cada evento da timeline documental (demanda 43). O banco grava o tipo do evento,
// de/para, a mensagem e os detalhes; a tela so traduz.

const DOC_STATUS_WORD: Record<DocType, Record<string, string>> = {
  nfe: {
    recebida: "recebida",
    em_conferencia: "em conferência",
    aprovada: "aprovada",
    reprovada: "reprovada",
    cancelada: "removida",
  },
  cte: {
    pendente: "pendente",
    processando: "em processamento",
    autorizado: "autorizado",
    rejeitado: "rejeitado",
    denegado: "denegado",
    cancelado: "cancelado",
  },
  ciot: {
    pendente: "pendente",
    processando: "em processamento",
    contingencia: "em contingência",
    gerado: "gerado",
    rejeitado: "rejeitado",
    cancelado: "cancelado",
    encerrado: "encerrado",
  },
  mdfe: {
    pendente: "pendente",
    processando: "em processamento",
    autorizado: "autorizado",
    rejeitado: "rejeitado",
    cancelado: "cancelado",
    encerrado: "encerrado",
  },
};

const DOC_TITLE_OVERRIDE: Record<string, string> = {
  "cte.processando": "CT-e enviado para autorização",
  "mdfe.processando": "MDF-e enviado para autorização",
  "ciot.processando": "CIOT enviado à ANTT",
  "ciot.contingencia": "CIOT declarado em contingência",
  "nfe.em_conferencia": "NF-e anexada para conferência",
  "nfe.cancelada": "NF-e removida do frete",
};

/** Como a mensagem do evento aparece: na NF-e ela e o motivo ou a observacao do conferente. */
const NFE_MESSAGE_PREFIX: Record<string, string> = {
  reprovada: "Motivo",
  cancelada: "Motivo",
  aprovada: "Observação",
};

const NFE_FORMAT_LABEL: Record<string, string> = {
  xml: "XML",
  pdf: "PDF",
  imagem: "foto ou imagem",
};

const FILE_SOURCE_LABEL: Record<string, string> = {
  gestao_central: "enviado pela Central de Fretes",
  motorista_app: "enviado pelo app do motorista",
  app_motorista: "enviado pelo app do motorista",
  sistema: "registrado pelo sistema",
  motorista: "enviado pelo app do motorista",
  link_terceiro: "enviado pelo link do terceiro",
};

const ERROR_STATUSES = new Set(["reprovada", "rejeitado", "denegado"]);
const DONE_STATUSES = new Set(["aprovada", "autorizado", "gerado", "encerrado"]);
const PROCESSING_STATUSES = new Set(["processando", "contingencia"]);

function isDocType(value: string): value is DocType {
  return value === "nfe" || value === "cte" || value === "ciot" || value === "mdfe";
}

export function docStatusWord(docType: DocType, status: string): string {
  return DOC_STATUS_WORD[docType][status] ?? status.replace(/_/g, " ");
}

function docStatusTone(status: string): DocTone {
  if (ERROR_STATUSES.has(status)) return "danger";
  if (DONE_STATUSES.has(status)) return "success";
  if (PROCESSING_STATUSES.has(status)) return "info";
  return "muted";
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return null;
}

/** Mensagens da SEFAZ e da ANTT chegam sem ponto final; a descricao junta varias frases. */
function sentence(value: unknown): string | null {
  const body = text(value);
  if (!body) return null;
  return /[.!?]$/.test(body) ? body : `${body}.`;
}

const INTEGRATION_LABEL: Record<string, string> = {
  focus_nfe: "Focus NF",
  antt: "ANTT",
  ipef: "IPEF",
};

export function integrationLabel(value: string | null | undefined): string | null {
  const integration = value?.trim();
  return integration ? (INTEGRATION_LABEL[integration] ?? integration) : null;
}

function fleetLabel(value: unknown): string {
  return isFleetType(value) ? FLEET_TYPE_LABEL[value] : (text(value) ?? "-");
}

function microstatusLabel(value: string | null): string | null {
  return value ? (docStatusInfo(value)?.label ?? value) : null;
}

const DRAFT_DOC_NAME: Record<string, string> = { cte: "CT-e", ciot: "CIOT", mdfe: "MDF-e" };

function draftDocLabel(value: unknown) {
  const key = text(value);
  return key ? (DRAFT_DOC_NAME[key] ?? key) : "Documento";
}

const eventNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

/** Valor gravado no evento do rascunho: texto, numero, lista ou municipio do IBGE. */
export function draftEventValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "vazio";
  if (typeof value === "number") return eventNumber.format(value);
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (Array.isArray(value))
    return value.length ? value.map((item) => String(item)).join(", ") : "vazio";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string" && typeof record.uf === "string")
      return `${record.name}/${record.uf}`;
    if (typeof record.code === "string") return record.code;
    return JSON.stringify(value);
  }
  return String(value);
}

const CIOT_CHANGE_LABEL: Record<string, string> = {
  valorFrete: "Valor do frete",
  pesoCarga: "Peso da carga",
  naturezaCarga: "Natureza da carga",
  tipoCarga: "Tipo da carga",
};

const eventMoney = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function ciotChangeValue(key: string, value: unknown) {
  const raw = text(value);
  if (!raw) return "vazio";
  const number = Number(raw);
  if (key === "valorFrete" && Number.isFinite(number)) return eventMoney.format(number);
  if (key === "pesoCarga" && Number.isFinite(number)) return `${eventNumber.format(number)} kg`;
  return raw;
}

/** "Peso da carga: 12.000 kg → 11.500 kg." para cada valor que mudou na retificacao. */
function ciotChanges(before: unknown, after: unknown): string | null {
  const from = before && typeof before === "object" ? (before as Record<string, unknown>) : {};
  const to = after && typeof after === "object" ? (after as Record<string, unknown>) : {};
  const parts = Object.keys(CIOT_CHANGE_LABEL)
    .filter((key) => key in to && text(to[key]) !== text(from[key]))
    .map(
      (key) =>
        `${CIOT_CHANGE_LABEL[key]}: ${ciotChangeValue(key, from[key])} → ${ciotChangeValue(key, to[key])}.`,
    );
  return parts.length ? parts.join(" ") : null;
}

export interface DocEventView {
  title: string;
  description: string | null;
  tone: DocTone;
  actor: string;
}

const PACKAGE_CHANNEL_TEXT: Record<string, string> = {
  app: "Pelo app do motorista.",
  expedicao: "Entregue pela expedição: o motorista não usa o app.",
};

const RELEASE_STAGE_LABEL: Record<string, string> = {
  EM_ROTA_ENTREGA: "a entrega",
  ENTREGUE_AG_FINALIZACAO: "a descarga",
  ENTREGA_FINALIZADA: "a entrega finalizada",
};

const RELEASE_ORIGIN_LABEL: Record<string, string> = {
  driver_app: "app do motorista",
  Motorista: "app do motorista",
  driver_link: "link do terceiro",
  manual_override: "movimentação manual no quadro",
  Operador: "quadro de fretes",
  gestao_central: "Central de Fretes",
  Sistema: "sistema",
  system: "sistema",
};

function versionSuffix(value: unknown) {
  const version = text(value);
  return version ? ` (versão ${version})` : "";
}

function stageLabel(value: unknown) {
  const stage = text(value);
  return stage ? (RELEASE_STAGE_LABEL[stage] ?? stage) : "a Descarga";
}

function originText(value: unknown) {
  const origin = text(value);
  return origin ? `Origem: ${RELEASE_ORIGIN_LABEL[origin] ?? origin}.` : null;
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Motivos das pendencias gravadas na liberacao ({code, message}). */
function issueMessages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => sentence(recordOf(item).message))
    .filter((item): item is string => item !== null);
}

export function docEventActor(event: Pick<DocEvent, "actorKind" | "actorLabel" | "integration">) {
  const label = event.actorLabel?.trim() || "FrotaK";
  if (event.actorKind === "motorista") return `Motorista ${label}`;
  if (event.actorKind === "integracao") {
    const integration = event.integration?.trim();
    return `Integração ${integration ? (INTEGRATION_LABEL[integration] ?? integration) : label}`;
  }
  if (event.actorKind === "sistema") return label === "FrotaK" ? "Sistema FrotaK" : label;
  return label;
}

function documentEventView(event: DocEvent, docType: DocType, status: string): DocEventView {
  const details = event.details ?? {};
  const name = DOC_STREAM_LABEL[docType];
  const title =
    DOC_TITLE_OVERRIDE[`${docType}.${status}`] ?? `${name} ${docStatusWord(docType, status)}`;

  const parts: string[] = [];
  const error = sentence(event.message);
  const prefix = docType === "nfe" ? NFE_MESSAGE_PREFIX[status] : undefined;
  if (error) parts.push(prefix ? `${prefix}: ${error}` : error);
  const warnings = Array.isArray(details.avisos)
    ? details.avisos.map((item) => text(item)).filter((item): item is string => !!item)
    : [];
  if (warnings.length) parts.push(`Avisos confirmados: ${warnings.join("; ")}.`);
  const errorCode = text(details.erro);
  if (errorCode) {
    const kind =
      details.tipo_erro === "tecnico"
        ? "erro técnico"
        : details.tipo_erro === "negocio"
          ? "erro de negócio"
          : "erro";
    parts.push(`Código ${errorCode} (${kind}).`);
  }
  if (details.substitui) {
    parts.push(docType === "nfe" ? "Substitui a NF-e reprovada." : `Substitui o ${name} anterior.`);
  }
  const file = text(details.arquivo);
  const format = text(details.formato);
  const source = text(details.origem);
  if (file) {
    const extra = [
      format ? (NFE_FORMAT_LABEL[format] ?? format) : null,
      source ? (FILE_SOURCE_LABEL[source] ?? null) : null,
    ].filter(Boolean);
    parts.push(`Arquivo ${file}${extra.length ? ` (${extra.join(", ")})` : ""}.`);
  }
  const number = text(details.numero);
  const series = text(details.serie);
  if (number) parts.push(series ? `Número ${number}, série ${series}.` : `Número ${number}.`);
  const key = formatAccessKey(text(details.chave));
  if (key) parts.push(`Chave ${key}.`);
  const protocol = text(details.protocolo);
  if (protocol) parts.push(`Protocolo ${protocol}.`);
  const ciot = text(details.ciot);
  if (ciot) parts.push(`CIOT ${ciot}.`);
  if (event.fromStatus && event.fromStatus !== status) {
    parts.push(`Antes: ${docStatusWord(docType, event.fromStatus)}.`);
  }

  return {
    title,
    description: parts.length ? parts.join(" ") : null,
    tone: docStatusTone(status),
    actor: docEventActor(event),
  };
}

export function describeDocEvent(event: DocEvent): DocEventView {
  const actor = docEventActor(event);
  const details = event.details ?? {};

  switch (event.eventType) {
    case "frota.classificada":
      return {
        title: "Frete classificado",
        description: `Frete classificado como ${fleetLabel(details.tipo_frota ?? event.toStatus)}.`,
        tone: "muted",
        actor,
      };
    case "documentacao.iniciada":
      // D27: o microstatus começa aqui, quando o frete entra na coluna Documentação.
      return {
        title: "Documentação iniciada",
        description: "O frete entrou em Documentação.",
        tone: "muted",
        actor,
      };
    case "microstatus.alterado": {
      const to = microstatusLabel(event.toStatus) ?? "-";
      const from = microstatusLabel(event.fromStatus);
      return {
        title: `Microstatus: ${to}`,
        description: from ? `Antes: ${from}.` : "Primeiro microstatus do frete.",
        tone: docStatusInfo(event.toStatus)?.tone ?? "muted",
        actor,
      };
    }
    case "frota.recalculada":
      return {
        title: "Tipo de frota recalculado",
        description: [
          `${fleetLabel(event.fromStatus)} → ${fleetLabel(event.toStatus)}.`,
          sentence(event.message),
        ]
          .filter(Boolean)
          .join(" "),
        tone: "info",
        actor,
      };
    case "frota.reclassificada":
      return {
        title: "Frete reclassificado",
        description: [
          `${fleetLabel(event.fromStatus)} → ${fleetLabel(event.toStatus)}.`,
          sentence(event.message) ? `Motivo: ${sentence(event.message)}` : null,
          details.travado_antes ? "Os documentos já emitidos continuam como estavam." : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warning",
        actor,
      };
    case "cadastro.corrigido": {
      // Correcao explicita pelo checklist (demanda 07): o banco grava o antes e o depois.
      const name = text(details.name);
      const message = sentence(event.message);
      return {
        title: message?.includes(" cadastrado:") ? "Cadastro incluído" : "Cadastro corrigido",
        description: [message, name ? `Registro: ${name}.` : null].filter(Boolean).join(" "),
        tone: "info",
        actor,
      };
    }
    case "nfe.chave_informada": {
      // PDF ou foto: o conferente digitou a chave (demanda 08).
      const key = formatAccessKey(text(details.chave));
      const previous = formatAccessKey(text(details.chave_anterior));
      const number = text(details.numero);
      return {
        title: "Chave da NF-e informada",
        description: [
          key ? `Chave ${key}.` : null,
          number
            ? `Número ${number}${text(details.serie) ? `, série ${text(details.serie)}` : ""}.`
            : null,
          previous ? `Antes: ${previous}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "info",
        actor,
      };
    }
    case "rascunho.campo_alterado":
    case "rascunho.campo_restaurado": {
      // Troca de um dado so neste documento (demanda 10, D43): o cadastro mestre fica como estava.
      const doc = draftDocLabel(details.documento ?? event.docType);
      const field = text(details.rotulo) ?? text(details.campo) ?? "campo";
      const restored = event.eventType === "rascunho.campo_restaurado";
      const origin = text(details.origem);
      return {
        title: restored ? `${doc}: valor automático de volta` : `${doc}: ${field} alterado`,
        description: [
          restored ? `${field} voltou ao valor automático.` : null,
          `Antes: ${draftEventValue(details.antes)}.`,
          `Depois: ${draftEventValue(details.depois)}.`,
          !restored && origin === "override"
            ? `Automático: ${draftEventValue(details.valor_automatico)}. Vale só para este frete; o cadastro não mudou.`
            : null,
          !restored && origin === "manual"
            ? "Dado que faltava, digitado só para este frete."
            : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: restored ? "muted" : "info",
        actor,
      };
    }
    case "cte.consultado": {
      // "Consultar agora" na tela (demanda 15).
      const status = text(details.situacao) ?? event.toStatus;
      return {
        title: "CT-e consultado na Focus NF",
        description: [
          status ? `Situação: ${docStatusWord("cte", status)}.` : null,
          details.mudou === true ? "A situação mudou com a consulta." : "Nada mudou.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    }
    case "cte.aviso_recebido": {
      // Aviso da Focus (demanda 14): o FrotaK confirma pela consulta antes de mudar o CT-e.
      const status = text(details.situacao);
      return {
        title: "Aviso da Focus NF recebido",
        description: [
          status ? `A Focus NF avisou: ${status.replace(/_/g, " ")}.` : null,
          text(details.statusSefaz) ? `Código SEFAZ ${text(details.statusSefaz)}.` : null,
          "O FrotaK confirma pela consulta antes de mudar o CT-e.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    }
    case "cte.arquivos_guardados":
      return {
        title: "Arquivos do CT-e guardados",
        description: sentence(event.message),
        tone: "success",
        actor,
      };
    case "cte.cancelamento_solicitado":
      return {
        title: "Cancelamento do CT-e pedido",
        description: sentence(event.message) ? `Justificativa: ${sentence(event.message)}` : null,
        tone: "warning",
        actor,
      };
    case "cte.cancelamento_recusado":
    case "cte.cancelamento_falhou": {
      const refused = event.eventType === "cte.cancelamento_recusado";
      return {
        title: refused ? "Cancelamento recusado pela SEFAZ" : "Cancelamento sem resposta",
        description: [
          sentence(event.message),
          text(details.statusSefaz) && refused ? `Código ${text(details.statusSefaz)}.` : null,
          "O CT-e continua autorizado.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: refused ? "danger" : "warning",
        actor,
      };
    }
    case "cte.carta_correcao_solicitada":
    case "cte.carta_correcao":
    case "cte.carta_correcao_recusada": {
      // Carta de correcao (demanda 19): campo, novo valor e o numero da SEFAZ.
      const field = text(details.rotulo) ?? text(details.campo) ?? "campo";
      const value = text(details.valor);
      const number = text(details.numero);
      const title =
        event.eventType === "cte.carta_correcao"
          ? `Carta de correção ${number ? `nº ${number} ` : ""}autorizada`
          : event.eventType === "cte.carta_correcao_recusada"
            ? "Carta de correção recusada"
            : "Carta de correção pedida";
      return {
        title,
        description: [
          `${field}: ${value ?? "-"}.`,
          event.eventType === "cte.carta_correcao_recusada" ? sentence(event.message) : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone:
          event.eventType === "cte.carta_correcao"
            ? "success"
            : event.eventType === "cte.carta_correcao_recusada"
              ? "danger"
              : "info",
        actor,
      };
    }
    case "ciot.validado":
    case "ciot.validacao_bloqueada":
    case "ciot.validacao_indisponivel": {
      // Transportador e frota na ANTT (demanda 20).
      const plates = Array.isArray(details.placas)
        ? details.placas.map((item) => text(item)).filter(Boolean)
        : [];
      const reasons = Array.isArray(details.motivos)
        ? details.motivos.map((item) => sentence(item)).filter(Boolean)
        : [];
      const kind = event.eventType;
      return {
        title:
          kind === "ciot.validado"
            ? "Transportador e frota liberados na ANTT"
            : kind === "ciot.validacao_bloqueada"
              ? "Validação na ANTT bloqueada"
              : "Validação na ANTT sem resposta",
        description: [
          kind === "ciot.validado" ? null : reasons.join(" ") || sentence(event.message),
          plates.length ? `Placas: ${plates.join(", ")}.` : null,
          text(details.protocolo) ? `Protocolo ${text(details.protocolo)}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone:
          kind === "ciot.validado"
            ? "success"
            : kind === "ciot.validacao_bloqueada"
              ? "danger"
              : "warning",
        actor,
      };
    }
    case "ciot.aviso_transportador":
      // AvisoTransportador (demanda 24): apresentacao obrigatoria, em destaque.
      return {
        title: "Aviso da ANTT ao transportador",
        description: sentence(event.message),
        tone: "warning",
        actor,
      };
    case "ciot.antt_indisponivel":
      return {
        title: "ANTT indisponível na declaração",
        description: [
          sentence(event.message),
          "O FrotaK consulta sozinho; se a ANTT continuar fora, a contingência fica liberada por 30 minutos.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warning",
        actor,
      };
    case "ciot.contingencia_vencida":
      return {
        title: "Contingência do CIOT vencida",
        description: sentence(event.message),
        tone: "danger",
        actor,
      };
    case "ciot.consultado": {
      const status = text(details.situacao) ?? event.toStatus;
      return {
        title: "CIOT consultado na ANTT",
        description: [
          status ? `Situação: ${docStatusWord("ciot", status)}.` : null,
          details.mudou === true ? "A situação mudou com a consulta." : "Nada mudou.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    }
    case "ciot.encerramento_agendado":
    case "ciot.encerramento_solicitado":
    case "ciot.encerramento_pendente":
    case "ciot.encerramento_recusado":
    case "ciot.encerramento_falhou": {
      const kind = event.eventType;
      const ciot = text(details.ciot);
      return {
        title:
          kind === "ciot.encerramento_agendado"
            ? "Encerramento do CIOT agendado"
            : kind === "ciot.encerramento_solicitado"
              ? "Encerramento do CIOT pedido"
              : kind === "ciot.encerramento_pendente"
                ? "Encerre o CIOT na instituição"
                : kind === "ciot.encerramento_recusado"
                  ? "Encerramento recusado pela ANTT"
                  : "Encerramento sem resposta",
        description: [
          sentence(event.message),
          kind === "ciot.encerramento_recusado" ? "O CIOT continua gerado." : null,
          ciot ? `CIOT ${ciot}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone:
          kind === "ciot.encerramento_recusado"
            ? "danger"
            : kind === "ciot.encerramento_falhou" || kind === "ciot.encerramento_pendente"
              ? "warning"
              : "info",
        actor,
      };
    }
    case "ciot.cancelamento_solicitado":
      return {
        title: "Cancelamento do CIOT pedido",
        description: sentence(event.message) ? `Motivo: ${sentence(event.message)}` : null,
        tone: "warning",
        actor,
      };
    case "ciot.cancelamento_recusado":
    case "ciot.cancelamento_falhou": {
      const refused = event.eventType === "ciot.cancelamento_recusado";
      return {
        title: refused ? "Cancelamento recusado pela ANTT" : "Cancelamento do CIOT sem resposta",
        description: [sentence(event.message), "O CIOT continua gerado."].filter(Boolean).join(" "),
        tone: refused ? "danger" : "warning",
        actor,
      };
    }
    case "ciot.retificacao_solicitada":
    case "ciot.retificado":
    case "ciot.retificacao_recusada":
    case "ciot.retificacao_falhou": {
      // Retificacao (demanda 26): o antes e o depois de cada valor.
      const kind = event.eventType;
      const changes = ciotChanges(details.antes, details.depois);
      return {
        title:
          kind === "ciot.retificado"
            ? "CIOT retificado na ANTT"
            : kind === "ciot.retificacao_recusada"
              ? "Retificação recusada pela ANTT"
              : kind === "ciot.retificacao_falhou"
                ? "Retificação sem resposta"
                : "Retificação do CIOT pedida",
        description: [
          kind === "ciot.retificacao_solicitada"
            ? sentence(event.message)
              ? `Motivo: ${sentence(event.message)}`
              : null
            : kind === "ciot.retificado"
              ? null
              : sentence(event.message),
          changes,
          text(details.protocolo) ? `Protocolo ${text(details.protocolo)}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone:
          kind === "ciot.retificado"
            ? "success"
            : kind === "ciot.retificacao_recusada"
              ? "danger"
              : kind === "ciot.retificacao_falhou"
                ? "warning"
                : "info",
        actor,
      };
    }
    case "ciot.frete_cancelado":
      return {
        title: "Frete cancelado com CIOT valendo",
        description: sentence(event.message),
        tone: "warning",
        actor,
      };
    case "mdfe.consultado": {
      // "Consultar agora" na tela (demanda 33).
      const status = text(details.situacao) ?? event.toStatus;
      return {
        title: "MDF-e consultado na Focus NF",
        description: [
          status ? `Situação: ${docStatusWord("mdfe", status)}.` : null,
          details.mudou === true ? "A situação mudou com a consulta." : "Nada mudou.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    }
    case "mdfe.aviso_recebido": {
      const status = text(details.situacao);
      return {
        title: "Aviso da Focus NF recebido",
        description: [
          status ? `A Focus NF avisou: ${status.replace(/_/g, " ")}.` : null,
          text(details.statusSefaz) ? `Código SEFAZ ${text(details.statusSefaz)}.` : null,
          "O FrotaK confirma pela consulta antes de mudar o MDF-e.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    }
    case "mdfe.arquivos_guardados":
      return {
        title: "Arquivos do MDF-e guardados",
        description: sentence(event.message),
        tone: "success",
        actor,
      };
    case "mdfe.cancelamento_solicitado":
      return {
        title: "Cancelamento do MDF-e pedido",
        description: sentence(event.message) ? `Justificativa: ${sentence(event.message)}` : null,
        tone: "warning",
        actor,
      };
    case "mdfe.cancelamento_recusado":
    case "mdfe.cancelamento_falhou": {
      const refused = event.eventType === "mdfe.cancelamento_recusado";
      return {
        title: refused ? "Cancelamento recusado pela SEFAZ" : "Cancelamento do MDF-e sem resposta",
        description: [
          sentence(event.message),
          text(details.statusSefaz) && refused ? `Código ${text(details.statusSefaz)}.` : null,
          "O MDF-e continua autorizado.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: refused ? "danger" : "warning",
        actor,
      };
    }
    case "mdfe.encerramento_pendente":
    case "mdfe.encerramento_agendado":
    case "mdfe.encerramento_solicitado":
    case "mdfe.encerramento_recusado":
    case "mdfe.encerramento_falhou": {
      // Encerramento (demanda 36): municipio, UF e data, e o que a SEFAZ respondeu.
      const kind = event.eventType;
      return {
        title:
          kind === "mdfe.encerramento_pendente"
            ? "Encerre o MDF-e"
            : kind === "mdfe.encerramento_agendado"
              ? "Encerramento do MDF-e agendado"
              : kind === "mdfe.encerramento_solicitado"
                ? "Encerramento do MDF-e pedido"
                : kind === "mdfe.encerramento_recusado"
                  ? "Encerramento recusado pela SEFAZ"
                  : "Encerramento do MDF-e sem resposta",
        description: [
          sentence(event.message),
          kind === "mdfe.encerramento_recusado" && text(details.statusSefaz)
            ? `Código ${text(details.statusSefaz)}.`
            : null,
          kind === "mdfe.encerramento_recusado" ? "O MDF-e continua aberto." : null,
          kind === "mdfe.encerramento_falhou" ? "O FrotaK tenta de novo sozinho." : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone:
          kind === "mdfe.encerramento_recusado"
            ? "danger"
            : kind === "mdfe.encerramento_falhou" || kind === "mdfe.encerramento_pendente"
              ? "warning"
              : "info",
        actor,
      };
    }
    case "mdfe.frete_cancelado":
      return {
        title: "Frete cancelado com MDF-e autorizado",
        description: sentence(event.message),
        tone: "warning",
        actor,
      };
    // Pacote documental, liberacao e conciliacao (Onda 7, demandas 37 a 40)
    case "pacote.enviado": {
      const docs = Array.isArray(details.documentos)
        ? details.documentos.map(text).filter((value): value is string => value !== null)
        : [];
      return {
        title: `Pacote documental enviado${versionSuffix(details.versao)}`,
        description: [
          PACKAGE_CHANNEL_TEXT[text(details.canal) ?? ""] ?? null,
          docs.length ? `Documentos: ${docs.join(", ")}.` : null,
          text(event.message) ? `Observação: ${sentence(event.message)}` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "info",
        actor,
      };
    }
    case "pacote.substituido":
      return {
        title: `Pacote substituído${versionSuffix(details.versao)}`,
        description: "Os documentos mudaram e o motorista recebeu um pacote novo.",
        tone: "muted",
        actor,
      };
    case "pacote.entregue": {
      const channel = text(details.canal);
      return {
        title: `Entrega do pacote registrada${versionSuffix(details.versao)}`,
        description: [
          channel
            ? `Canal: ${DELIVERY_CHANNEL_LABEL[channel as DeliveryChannel] ?? channel}.`
            : null,
          text(event.message) ? `Como foi: ${sentence(event.message)}` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "success",
        actor,
      };
    }
    case "pacote.visualizado":
      return {
        title: "Motorista abriu o pacote",
        description: [
          text(details.documento) ? `Primeiro documento aberto: ${text(details.documento)}.` : null,
          text(details.versao) ? `Versão ${text(details.versao)} do pacote.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    case "motorista.confirmou":
      return {
        title: "Motorista confirmou o recebimento",
        description: `Pacote${versionSuffix(details.versao)} confirmado pelo app.`,
        tone: "success",
        actor,
      };
    case "liberacao.liberada":
      return {
        title: "Viagem liberada",
        description: [
          `Saída para ${stageLabel(details.etapa)} com a documentação em dia.`,
          originText(details.origem),
        ]
          .filter(Boolean)
          .join(" "),
        tone: "success",
        actor,
      };
    case "liberacao.liberada_excecao": {
      const issues = issueMessages(details.pendencias);
      return {
        title: "Viagem liberada por exceção",
        description: [
          `Saída para ${stageLabel(details.etapa)} com pendência.`,
          text(details.autorizada_por) ? `Autorizada por ${text(details.autorizada_por)}.` : null,
          text(event.message) ? `Motivo: ${sentence(event.message)}` : null,
          issues.length ? `Pendências: ${issues.join(" ")}` : null,
          originText(details.origem),
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warning",
        actor,
      };
    }
    case "liberacao.excecao_autorizada": {
      const issues = issueMessages(details.pendencias);
      return {
        title: "Exceção da liberação autorizada",
        description: [
          text(event.message) ? `Motivo: ${sentence(event.message)}` : null,
          issues.length ? `Pendências cobertas: ${issues.join(" ")}` : null,
          "Vale por 4 horas, para a próxima saída para a Descarga.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "warning",
        actor,
      };
    }
    case "conciliacao.registrada": {
      const step = text(details.microetapa);
      const source = text(details.fonte);
      const change = reconciliationChange({
        before: recordOf(details.antes),
        after: recordOf(details.depois),
      });
      return {
        title: `Conciliação: ${step ? (RECONCILE_STEP_LABEL[step as ReconcileStep] ?? step) : "registrada"}`,
        description: [
          change ? `${change}.` : null,
          source ? `Fonte: ${RECONCILE_SOURCE_LABEL[source as ReconcileSource] ?? source}.` : null,
          text(event.message) ? `Motivo: ${sentence(event.message)}` : null,
          text(details.anexo) ? `Comprovante: ${text(details.anexo)}.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        tone: "info",
        actor,
      };
    }
    // Ativação pelo Central (Onda 8, D83)
    case "smartflow.fluxo_antigo":
      return {
        title: "Frete no fluxo antigo",
        description: [
          sentence(event.message),
          text(details.ativado_por) ? `SmartFlow ligado por ${text(details.ativado_por)}.` : null,
          "NF-e, CT-e, CIOT e MDF-e seguem como antes do SmartFlow e a saída não depende dele.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    case "smartflow.desligado":
      return {
        title: "SmartFlow desligado",
        description: [
          sentence(event.message),
          text(details.desligado_por) ? `Desligado por ${text(details.desligado_por)}.` : null,
          "Os documentos emitidos continuam neste frete; o que a Focus NF e a ANTT mandarem continua chegando.",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "muted",
        actor,
      };
    default: {
      const [prefix, status] = event.eventType.split(".");
      if (prefix && status && isDocType(prefix)) return documentEventView(event, prefix, status);
      return {
        title: event.eventType,
        description: text(event.message),
        tone: "muted",
        actor,
      };
    }
  }
}

/**
 * Instante em microssegundos. O banco grava com clock_timestamp (microssegundos) e o Date do
 * JavaScript corta em milissegundos: sem isso, a nota aprovada e o microstatus que ela causou,
 * gravados no mesmo milissegundo, empatariam.
 */
export function eventInstant(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return 0;
  const fraction = /[T ]\d{2}:\d{2}:\d{2}\.(\d+)/.exec(value)?.[1] ?? "";
  return ms * 1000 + Number(fraction.slice(3, 6).padEnd(3, "0"));
}

/** Mais recente primeiro; empate pela ordem de gravacao. */
export function sortDocEvents(events: readonly DocEvent[]): DocEvent[] {
  return [...events].sort(
    (a, b) =>
      eventInstant(b.occurredAt) - eventInstant(a.occurredAt) ||
      eventInstant(b.createdAt) - eventInstant(a.createdAt),
  );
}
