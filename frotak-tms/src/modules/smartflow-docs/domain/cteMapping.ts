import { draftCatalog } from "@/modules/smartflow-docs/domain/draftCatalog";
import {
  formatDraftValue,
  isEmptyDraftValue,
  resolveDraft,
  type DocumentContext,
  type DraftOrigin,
  type DraftValue,
  type DraftValues,
  type MunicipalityValue,
  type ResolvedDraft,
  type ResolvedDraftField,
} from "@/modules/smartflow-docs/domain/documentDraft";
import {
  normalizeStateRegistration,
  normalizeTaxId,
  onlyDigits,
  taxIdKind,
} from "@/modules/smartflow-docs/domain/fiscal";
import { evaluateReadiness, type ReadinessItem } from "@/modules/smartflow-docs/domain/readiness";

// Mapeador do CT-e (demanda 12) e conferencia antes do envio (11). Funcao pura: recebe o retrato
// do frete (public.get_smartflow_document_context) e devolve o JSON da Focus NF (POST /v2/cte), a
// origem de cada campo e as pendencias. A tela e o servidor que emite chamam a mesma funcao; o
// servidor confere a impressao (fingerprint) para enviar exatamente o que o operador conferiu.

export type CteSection = "operacao" | "fiscal";
export type CteFieldOrigin = DraftOrigin | "fixo" | "derivado";

export const CTE_ORIGIN_LABEL: Record<CteFieldOrigin, string> = {
  auto: "Automático",
  manual: "Manual",
  override: "Alterado",
  fixo: "Fixo",
  derivado: "Calculado",
};

export const CTE_SECTION_LABEL: Record<CteSection, string> = {
  operacao: "Dados da operação",
  fiscal: "Dados fiscais",
};

export interface CteConferenceField {
  key: string;
  label: string;
  group: string;
  section: CteSection;
  value: string;
  origin: CteFieldOrigin;
  /** De onde veio: cadastro, NF-e, digitado por quem, regra fixa. */
  source: string | null;
  editable: boolean;
}

export type CtePendenciaKind = "prontidao" | "campo" | "regra";

export interface CtePendencia {
  id: string;
  kind: CtePendenciaKind;
  label: string;
  message: string;
  /** Campo do rascunho que resolve (o botao "Preencher" leva ate ele). */
  field: string | null;
  /** Campo que o operador corrige aqui; os do Central e dos cadastros nao. */
  editable: boolean;
}

export type CtePayload = Record<string, unknown>;

export interface CteConference {
  ready: boolean;
  environment: "homologacao" | "producao" | null;
  payload: CtePayload;
  fields: CteConferenceField[];
  pendencias: CtePendencia[];
  /** Cadastro incompleto que o rascunho ja cobre: nao segura, mas o operador ve. */
  avisos: CtePendencia[];
  fingerprint: string;
  draft: ResolvedDraft;
}

// Valores fixos do CT-e rodoviario normal --------------------------------------------------------

export const CTE_FIXED = {
  modal: "01",
  tipo_documento: "0",
  tipo_servico: "0",
  retirar_mercadoria: "1",
} as const;

const TOMADOR_CODE: Record<string, string> = { remetente: "0", destinatario: "3", outros: "4" };

const UNIT_MEASURE: Record<string, string> = {
  "00": "VOLUME",
  "01": "PESO BRUTO",
  "02": "PESO BRUTO",
  "03": "UNIDADE",
  "04": "LITROS",
};

/** Secao de cada grupo do rascunho na conferencia: operacao (quem, onde, o que) e fiscal. */
const GROUP_SECTION: Record<string, CteSection> = {
  operacao: "operacao",
  remetente: "operacao",
  destinatario: "operacao",
  tomador: "operacao",
  carga: "operacao",
  documentos: "operacao",
  observacoes: "operacao",
  emitente: "fiscal",
  valores: "fiscal",
  reforma: "fiscal",
};

const FISCAL_KEYS = new Set(["cfop", "natureza_operacao"]);

function sectionOf(field: ResolvedDraftField): CteSection {
  if (FISCAL_KEYS.has(field.spec.key)) return "fiscal";
  return GROUP_SECTION[field.spec.group] ?? "fiscal";
}

// Formatos ---------------------------------------------------------------------------------------

function num(value: DraftValue | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: DraftValue | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function municipalityValue(value: DraftValue | undefined): MunicipalityValue | null {
  return value && typeof value === "object" && !Array.isArray(value) && value.code ? value : null;
}

const money = (value: number) => value.toFixed(2);
const rate = (value: number) => value.toFixed(2);
const quantity = (value: number) => value.toFixed(4);
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Data e hora de Brasilia (-03:00), como a Focus pede em data_emissao. */
export function cteEmissionDate(now: Date) {
  const local = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

/** Texto sem caractere de controle nem espaco repetido, como a SEFAZ aceita sem surpresa. */
function plain(value: string) {
  return Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 ? " " : char;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

// Partes -----------------------------------------------------------------------------------------

type PartyPrefix = "remetente" | "destinatario" | "tomador";

function partyPayload(prefix: PartyPrefix, values: DraftValues) {
  const out: Record<string, string> = {};
  const doc = normalizeTaxId(str(values[`${prefix}.documento`]));
  const kind = taxIdKind(doc);
  if (kind) out[`${kind}_${prefix}`] = doc;
  const ie = normalizeStateRegistration(str(values[`${prefix}.ie`]));
  if (ie) out[`inscricao_estadual_${prefix}`] = ie;
  const name = str(values[`${prefix}.nome`]);
  if (name) out[`nome_${prefix}`] = plain(name);
  const phone = onlyDigits(str(values[`${prefix}.telefone`]));
  if (phone) out[`telefone_${prefix}`] = phone;
  const street = str(values[`${prefix}.logradouro`]);
  if (street) out[`logradouro_${prefix}`] = plain(street);
  const number = str(values[`${prefix}.numero`]);
  if (number) out[`numero_${prefix}`] = plain(number);
  const district = str(values[`${prefix}.bairro`]);
  if (district) out[`bairro_${prefix}`] = plain(district);
  const city = municipalityValue(values[`${prefix}.municipio`]);
  if (city) {
    out[`codigo_municipio_${prefix}`] = city.code;
    out[`municipio_${prefix}`] = plain(city.name);
    out[`uf_${prefix}`] = city.uf;
  }
  const cep = onlyDigits(str(values[`${prefix}.cep`]));
  if (cep) out[`cep_${prefix}`] = cep;
  out[`codigo_pais_${prefix}`] = "1058";
  out[`pais_${prefix}`] = "BRASIL";
  return out;
}

/** 1 contribuinte (IE numerica), 2 isento, 9 nao contribuinte (sem IE). */
export function stateRegistrationIndicator(ie: string | null | undefined) {
  const normalized = normalizeStateRegistration(ie);
  if (normalized === "ISENTO") return "2";
  if (/^\d{2,14}$/.test(normalized)) return "1";
  return "9";
}

function tomadorIe(values: DraftValues) {
  const tomador = str(values.tomador);
  if (tomador === "remetente") return str(values["remetente.ie"]);
  if (tomador === "destinatario") return str(values["destinatario.ie"]);
  if (tomador === "outros") return str(values["tomador.ie"]);
  return null;
}

// ICMS e IBS/CBS ---------------------------------------------------------------------------------

function icmsPayload(values: DraftValues) {
  const cst = str(values["icms.situacao"]);
  const out: Record<string, string> = {};
  if (!cst) return out;
  out.icms_situacao_tributaria = cst;
  const base = num(values["icms.base_calculo"]);
  const aliquota = num(values["icms.aliquota"]);
  const valor = num(values["icms.valor"]);
  if (cst === "00" || cst === "20" || cst === "90" || cst === "90_outra_uf") {
    if (base !== null) out.icms_base_calculo = money(base);
    if (aliquota !== null) out.icms_aliquota = rate(aliquota);
    if (valor !== null) out.icms_valor = money(valor);
  }
  if (cst === "20") {
    const reducao = num(values["icms.reducao"]);
    if (reducao !== null) out.icms_reducao_base_calculo = rate(reducao);
  }
  if (cst === "60") {
    if (base !== null) out.icms_base_calculo_retido_st = money(base);
    if (aliquota !== null) out.icms_aliquota_retido_st = rate(aliquota);
    if (valor !== null) out.icms_valor_retido_st = money(valor);
  }
  if (cst === "90_simples_nacional") out.icms_indicador_simples_nacional = "1";
  return out;
}

function ibsCbsPayload(values: DraftValues) {
  const cst = str(values["ibs_cbs.situacao"]);
  const out: Record<string, string> = {};
  if (!cst) return out;
  out.ibs_cbs_situacao_tributaria = cst;
  const classification = str(values["ibs_cbs.classificacao"]);
  if (classification) out.ibs_cbs_classificacao_tributaria = classification;
  const base = num(values["ibs_cbs.base_calculo"]);
  if (base === null) return out;
  out.ibs_cbs_base_calculo = money(base);
  const uf = num(values["ibs_cbs.ibs_uf_aliquota"]) ?? 0;
  const mun = num(values["ibs_cbs.ibs_mun_aliquota"]) ?? 0;
  const cbs = num(values["ibs_cbs.cbs_aliquota"]) ?? 0;
  const ufValue = round2((base * uf) / 100);
  const munValue = round2((base * mun) / 100);
  out.ibs_uf_aliquota = rate(uf);
  out.ibs_uf_valor = money(ufValue);
  out.ibs_mun_aliquota = rate(mun);
  out.ibs_mun_valor = money(munValue);
  out.ibs_valor_total = money(round2(ufValue + munValue));
  out.cbs_aliquota = rate(cbs);
  out.cbs_valor = money(round2((base * cbs) / 100));
  return out;
}

// Payload ----------------------------------------------------------------------------------------

/** JSON do POST /v2/cte da Focus NF, so com os dados validos que existem (12). */
export function buildCtePayload(
  context: DocumentContext,
  values: DraftValues,
  now: Date,
): CtePayload {
  const emitter = context.emitter;
  const start = municipalityValue(values.municipio_inicio);
  const end = municipalityValue(values.municipio_fim);
  const payload: CtePayload = {
    natureza_operacao: plain(str(values.natureza_operacao) ?? ""),
    cfop: str(values.cfop) ?? "",
    data_emissao: cteEmissionDate(now),
    tipo_documento: CTE_FIXED.tipo_documento,
    modal: CTE_FIXED.modal,
    tipo_servico: CTE_FIXED.tipo_servico,
    retirar_mercadoria: CTE_FIXED.retirar_mercadoria,
  };
  if (emitter?.municipality) {
    payload.codigo_municipio_envio = emitter.municipality.code;
    payload.municipio_envio = plain(emitter.municipality.name);
    payload.uf_envio = emitter.municipality.uf;
  }
  if (start) {
    payload.codigo_municipio_inicio = start.code;
    payload.municipio_inicio = plain(start.name);
    payload.uf_inicio = start.uf;
  }
  if (end) {
    payload.codigo_municipio_fim = end.code;
    payload.municipio_fim = plain(end.name);
    payload.uf_fim = end.uf;
  }
  const tomador = str(values.tomador);
  if (tomador && TOMADOR_CODE[tomador]) payload.tomador = TOMADOR_CODE[tomador];
  payload.indicador_inscricao_estadual_tomador = stateRegistrationIndicator(tomadorIe(values));

  const cnpj = normalizeTaxId(str(values["emitente.cnpj"]));
  if (cnpj) payload.cnpj_emitente = cnpj;
  const emitterIe = normalizeStateRegistration(str(values["emitente.ie"]));
  if (emitterIe) payload.inscricao_estadual_emitente = emitterIe;
  const emitterName = str(values["emitente.nome"]);
  if (emitterName) payload.nome_emitente = plain(emitterName);
  if (emitter) {
    if (emitter.street) payload.logradouro_emitente = plain(emitter.street);
    if (emitter.number) payload.numero_emitente = plain(emitter.number);
    if (emitter.district) payload.bairro_emitente = plain(emitter.district);
    if (emitter.municipality) {
      payload.codigo_municipio_emitente = emitter.municipality.code;
      payload.municipio_emitente = plain(emitter.municipality.name);
      payload.uf_emitente = emitter.municipality.uf;
    }
    const cep = onlyDigits(emitter.postalCode);
    if (cep) payload.cep_emitente = cep;
  }

  Object.assign(payload, partyPayload("remetente", values));
  Object.assign(payload, partyPayload("destinatario", values));
  if (tomador === "outros") Object.assign(payload, partyPayload("tomador", values));

  const total = num(values.valor_total);
  if (total !== null) payload.valor_total = money(total);
  const receivable = num(values.valor_receber);
  if (receivable !== null) payload.valor_receber = money(receivable);
  Object.assign(payload, icmsPayload(values));
  Object.assign(payload, ibsCbsPayload(values));

  const cargoValue = num(values["carga.valor"]);
  if (cargoValue !== null) payload.valor_total_carga = money(cargoValue);
  const product = str(values["carga.produto_predominante"]);
  if (product) payload.produto_predominante = plain(product);
  const amount = num(values["carga.quantidade"]);
  const unit = str(values["carga.unidade"]);
  if (amount !== null && unit) {
    payload.quantidades = [
      {
        codigo_unidade_medida: unit,
        tipo_medida: UNIT_MEASURE[unit] ?? "PESO BRUTO",
        quantidade: quantity(amount),
      },
    ];
  }
  const keys = Array.isArray(values["documentos.nfe"]) ? values["documentos.nfe"] : [];
  payload.nfes = keys.map((key) => ({ chave_nfe: onlyDigits(key) }));
  const rntrc = onlyDigits(str(values.rntrc));
  if (rntrc) payload.modal_rodoviario = { rntrc };
  const note = str(values.observacao);
  if (note) payload.observacao = plain(note);
  return payload;
}

// Impressao --------------------------------------------------------------------------------------

/** JSON com as chaves em ordem: o mesmo conteudo da sempre o mesmo texto. */
export function stableJson(value: unknown): string {
  return stableStringify(value);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

/** cyrb53: hash curto e estavel (nao e seguranca; so compara o conferido com o enviado). */
function cyrb53(text: string, seed: number) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** Impressao curta e estavel de qualquer conteudo (JSON com as chaves em ordem). */
export function stableFingerprint(value: unknown) {
  const text = stableStringify(value);
  return `${cyrb53(text, 0)}${cyrb53(text, 1)}`;
}

/** Impressao do que vai para a Focus, sem a hora do envio. */
export function ctePayloadFingerprint(payload: CtePayload, environment: string | null) {
  const { data_emissao: _ignored, ...rest } = payload;
  const text = stableStringify({ ambiente: environment, ...rest });
  return `${cyrb53(text, 0)}${cyrb53(text, 1)}`;
}

// Conferencia ------------------------------------------------------------------------------------

const PRONTIDAO_GROUPS = new Set(["sequencia", "emitente", "integracoes"]);

function readinessPendencia(item: ReadinessItem): CtePendencia {
  return {
    id: `prontidao:${item.id}`,
    kind: "prontidao",
    label: item.label,
    message: item.message,
    field: null,
    editable: false,
  };
}

function fieldPendencia(field: ResolvedDraftField): CtePendencia {
  return {
    id: `campo:${field.spec.key}`,
    kind: "campo",
    label: field.spec.label,
    message: field.missing
      ? field.spec.editable
        ? "Falta preencher."
        : "Falta no cadastro de origem."
      : (field.problem ?? "Valor inválido."),
    field: field.spec.key,
    editable: field.spec.editable,
  };
}

function rule(id: string, label: string, message: string, field: string | null): CtePendencia {
  return { id: `regra:${id}`, kind: "regra", label, message, field, editable: field !== null };
}

/** Regras que cruzam campos (CFOP pela UF, ICMS = base × aliquota, valores positivos). */
export function cteRuleChecks(context: DocumentContext, values: DraftValues): CtePendencia[] {
  const out: CtePendencia[] = [];
  const start = municipalityValue(values.municipio_inicio);
  const end = municipalityValue(values.municipio_fim);
  const cfop = str(values.cfop);
  if (cfop && start && end) {
    const sameUf = start.uf === end.uf;
    if (sameUf && !cfop.startsWith("5")) {
      out.push(
        rule(
          "cfop_uf",
          "CFOP",
          `Início e fim em ${start.uf}: use um CFOP que começa com 5 (operação dentro do estado).`,
          "cfop",
        ),
      );
    } else if (!sameUf && !cfop.startsWith("6")) {
      out.push(
        rule(
          "cfop_uf",
          "CFOP",
          `A prestação vai de ${start.uf} para ${end.uf}: use um CFOP que começa com 6 (interestadual).`,
          "cfop",
        ),
      );
    }
  }
  const total = num(values.valor_total);
  if (total !== null && total <= 0) {
    out.push(
      rule(
        "valor_total",
        "Valor total da prestação",
        "O valor tem de ser maior que zero.",
        "valor_total",
      ),
    );
  }
  const receivable = num(values.valor_receber);
  if (total !== null && receivable !== null && receivable > total + 0.001) {
    out.push(
      rule(
        "valor_receber",
        "Valor a receber",
        "O valor a receber não pode passar do valor total da prestação.",
        "valor_receber",
      ),
    );
  }
  const cst = str(values["icms.situacao"]);
  const base = num(values["icms.base_calculo"]);
  const aliquota = num(values["icms.aliquota"]);
  const icms = num(values["icms.valor"]);
  if (cst && base !== null && aliquota !== null && icms !== null) {
    const expected = round2((base * aliquota) / 100);
    if (Math.abs(expected - icms) > 0.01) {
      out.push(
        rule(
          "icms_valor",
          "Valor do ICMS",
          `Base × alíquota dá ${expected.toFixed(2).replace(".", ",")}; confira a base, a alíquota ou o valor.`,
          "icms.valor",
        ),
      );
    }
    if (total !== null && base > total + 0.001 && cst !== "60") {
      out.push(
        rule(
          "icms_base",
          "Base de cálculo do ICMS",
          "A base de cálculo não pode passar do valor total da prestação.",
          "icms.base_calculo",
        ),
      );
    }
  }
  const cargo = num(values["carga.valor"]);
  if (cargo !== null && cargo <= 0) {
    out.push(
      rule("carga_valor", "Valor da carga", "O valor tem de ser maior que zero.", "carga.valor"),
    );
  }
  const amount = num(values["carga.quantidade"]);
  if (amount !== null && amount <= 0) {
    out.push(
      rule(
        "carga_quantidade",
        "Quantidade da carga",
        "A quantidade tem de ser maior que zero.",
        "carga.quantidade",
      ),
    );
  }
  if (context.emitter && !context.emitter.municipality) {
    out.push(
      rule(
        "emitente_municipio",
        "Município do emitente",
        "O endereço da empresa emitente está sem município do IBGE. Peça ao administrador da FrotaK para ajustar no Central.",
        null,
      ),
    );
  }
  return out;
}

function fieldSource(field: ResolvedDraftField) {
  if (field.origin === "auto") return field.autoSource;
  const who = field.entry?.byLabel ? ` por ${field.entry.byLabel}` : "";
  return field.origin === "override" ? `Alterado${who}` : `Digitado${who}`;
}

function conferenceFields(draft: ResolvedDraft, context: DocumentContext): CteConferenceField[] {
  const fields: CteConferenceField[] = draft.fields.map((field) => ({
    key: field.spec.key,
    label: field.spec.label,
    group: field.spec.group,
    section: sectionOf(field),
    value: formatDraftValue(field.spec, field.value),
    origin: field.origin,
    source: fieldSource(field),
    editable: field.spec.editable,
  }));
  const tomadorIeValue = tomadorIe(draft.values);
  const indicator = stateRegistrationIndicator(tomadorIeValue);
  const emitterCity = context.emitter?.municipality;
  fields.push(
    {
      key: "fixo.modal",
      label: "Modal",
      group: "envio",
      section: "fiscal",
      value: "Rodoviário",
      origin: "fixo",
      source: "CT-e rodoviário",
      editable: false,
    },
    {
      key: "fixo.tipo",
      label: "Tipo do CT-e e do serviço",
      group: "envio",
      section: "fiscal",
      value: "CT-e normal · serviço normal",
      origin: "fixo",
      source: "Padrão da emissão",
      editable: false,
    },
    {
      key: "derivado.envio",
      label: "Município de emissão",
      group: "envio",
      section: "fiscal",
      value: emitterCity ? `${emitterCity.name}/${emitterCity.uf} · ${emitterCity.code}` : "—",
      origin: "derivado",
      source: "Endereço da empresa emitente",
      editable: false,
    },
    {
      key: "derivado.ie_tomador",
      label: "Indicador de IE do tomador",
      group: "envio",
      section: "fiscal",
      value:
        indicator === "1"
          ? "Contribuinte do ICMS"
          : indicator === "2"
            ? "Contribuinte isento"
            : "Não contribuinte",
      origin: "derivado",
      source: "Inscrição estadual do tomador",
      editable: false,
    },
    {
      key: "derivado.data",
      label: "Data de emissão",
      group: "envio",
      section: "fiscal",
      value: "Na hora do envio (horário de Brasília)",
      origin: "derivado",
      source: null,
      editable: false,
    },
  );
  return fields;
}

/**
 * Conferencia completa do CT-e: payload, campos com origem e pendencias. Pronto so sem pendencia.
 * Cadastro incompleto que o rascunho ja cobre (digitado no CT-e) vira aviso, nao pendencia.
 */
export function buildCteConference(
  context: DocumentContext,
  now: Date = new Date(),
): CteConference {
  const draft = resolveDraft(draftCatalog("cte", context), context, context.drafts.cte);
  const report = evaluateReadiness(context);
  const blockers = report.docs.cte.blockers;
  const pendencias: CtePendencia[] = [];
  const avisos: CtePendencia[] = [];
  for (const item of blockers) {
    if (PRONTIDAO_GROUPS.has(item.group)) pendencias.push(readinessPendencia(item));
    else avisos.push({ ...readinessPendencia(item), id: `cadastro:${item.id}` });
  }
  for (const field of draft.fields) {
    if (field.missing || field.problem) pendencias.push(fieldPendencia(field));
  }
  pendencias.push(...cteRuleChecks(context, draft.values));
  const focus = context.integrations.focus;
  const environment =
    focus?.environment === "producao" || focus?.environment === "homologacao"
      ? focus.environment
      : null;
  const payload = buildCtePayload(context, draft.values, now);
  return {
    ready: pendencias.length === 0,
    environment,
    payload,
    fields: conferenceFields(draft, context),
    pendencias,
    avisos,
    fingerprint: ctePayloadFingerprint(payload, environment),
    draft,
  };
}

/** Campos do rascunho que ja mudaram de valor (sem ser automatico), para a conferencia destacar. */
export function cteChangedFields(conference: CteConference) {
  return conference.draft.fields.filter(
    (field) => field.origin !== "auto" && !isEmptyDraftValue(field.value),
  );
}
