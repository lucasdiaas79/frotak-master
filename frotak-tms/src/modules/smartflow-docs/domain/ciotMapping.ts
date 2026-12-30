import { draftCatalog } from "@/modules/smartflow-docs/domain/draftCatalog";
import {
  formatDraftValue,
  resolveDraft,
  type DocumentContext,
  type DraftValue,
  type DraftValues,
  type MunicipalityValue,
  type ResolvedDraft,
  type ResolvedDraftField,
} from "@/modules/smartflow-docs/domain/documentDraft";
import {
  stableFingerprint,
  type CteConferenceField,
  type CtePendencia,
} from "@/modules/smartflow-docs/domain/cteMapping";
import {
  normalizePlate,
  normalizeTaxId,
  onlyDigits,
  rntrcForAntt,
} from "@/modules/smartflow-docs/domain/fiscal";
import {
  evaluatePiso,
  pisoNeedsConfirmation,
  type PisoEvaluation,
} from "@/modules/smartflow-docs/domain/piso";
import {
  ciotRouteOf,
  evaluateReadiness,
  type CiotRoute,
  type ReadinessItem,
} from "@/modules/smartflow-docs/domain/readiness";

// Mapeador do CIOT (demanda 22) e conferencia antes da declaracao (23). Funcao pura: recebe o
// retrato do frete (public.get_smartflow_document_context) e devolve o JSON da
// DeclaracaoOperacaoTransporte do DCS PEF v1.1, a origem de cada campo, o piso minimo e as
// pendencias. Os nomes e tipos seguem o exemplo JSON do DCS (D54): texto em tudo, menos
// TipoOperacao, TipoPagamento e DistanciaPercorrida, que vao como numero. O servidor acrescenta o
// identificador da operacao, a data da declaracao e a contingencia na hora do envio; a impressao
// (fingerprint) deixa esses tres de fora para conferir que saiu o que o operador viu.

export type CiotPayload = Record<string, unknown>;
export type CiotPendencia = CtePendencia;
export type CiotConferenceField = CteConferenceField;

export interface CiotConference {
  ready: boolean;
  route: CiotRoute;
  environment: "homologacao" | "producao" | null;
  /** Declaracao sem identificador, data da declaracao e contingencia. */
  payload: CiotPayload;
  fields: CiotConferenceField[];
  pendencias: CiotPendencia[];
  avisos: CiotPendencia[];
  piso: PisoEvaluation;
  /** Sem tabela ou sem regra do piso: o operador confirma que conferiu o valor. */
  pisoConfirmation: boolean;
  /** Placas declaradas (cavalo e carretas), na ordem: a validacao confere estas na ANTT. */
  plates: string[];
  fingerprint: string;
  draft: ResolvedDraft;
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
const DAY_MS = 24 * 60 * 60 * 1000;

/** Data e hora de Brasilia (UTC-3) no formato do DCS (regra B4): yyyy-MM-ddTHH:mm:ss. */
export function ciotDeclarationDate(now: Date) {
  return new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/** Data de hoje em Brasilia (yyyy-MM-dd). */
export function brasiliaToday(now: Date) {
  return ciotDeclarationDate(now).slice(0, 10);
}

function daysBetween(start: string, end: string) {
  return Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / DAY_MS);
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Placas declaradas: cavalo e carretas (reboque_1..), sem repetir. */
export function ciotPlates(values: DraftValues) {
  const plates: string[] = [];
  const main = normalizePlate(str(values["veiculo.placa"]));
  if (main) plates.push(main);
  for (let index = 1; index <= 4; index += 1) {
    const plate = normalizePlate(str(values[`reboque_${index}.placa`]));
    if (plate) plates.push(plate);
  }
  return plates;
}

function trailerCount(values: DraftValues) {
  let count = 0;
  for (let index = 1; index <= 4; index += 1) {
    if (`reboque_${index}.placa` in values) count += 1;
  }
  return count;
}

// Payload ----------------------------------------------------------------------------------------

const BANK = new Set(["2", "3", "4"]);

function paymentPayload(values: DraftValues) {
  const type = str(values["pagamento.tipo"]);
  const item: Record<string, unknown> = { TipoPagamento: type ? Number(type) : null };
  if (type && BANK.has(type)) {
    const bank = str(values["pagamento.banco"]);
    if (bank) item.CodigoInstituicaoFinanceira = bank;
    const agency = str(values["pagamento.agencia"]);
    if (agency) item.NumeroAgencia = agency;
    const account = str(values["pagamento.conta"]);
    if (account) item.NumeroConta = account;
  }
  if (type === "6") {
    const key = str(values["pagamento.chave_pix"]);
    if (key) item.ChavePix = key;
  }
  const credited = normalizeTaxId(str(values["pagamento.creditado"]));
  if (credited) item.CpfCnpjCreditado = credited;
  const code = str(values["pagamento.codigo"]);
  if (code) item.CodigoPagamento = code;
  if (type === "6") {
    const id = str(values["pagamento.identificador_pix"]);
    if (id) item.IdentificadorPix = id;
  }
  const indicator = str(values["pagamento.indicador"]);
  if (indicator) item.IndPagamento = indicator;
  if (indicator === "1") {
    item.NumeroParcela = "1";
    const due = str(values["pagamento.vencimento"]);
    if (due) item.DataVencimento = due;
    const installment = num(values["pagamento.valor_parcela"]);
    if (installment !== null) item.ValorParcela = money(installment);
  }
  return item;
}

/** JSON da DeclaracaoOperacaoTransporte, sem o que o servidor completa no envio (22). */
export function buildCiotPayload(values: DraftValues): CiotPayload {
  const type = str(values.tipo_operacao) ?? "1";
  const payload: CiotPayload = { TipoOperacao: Number(type) };
  const contratado = normalizeTaxId(str(values["contratado.documento"]));
  if (contratado) payload.CpfCnpjContratado = contratado;
  const rntrc = rntrcForAntt(str(values["contratado.rntrc"]));
  if (rntrc) payload.RNTRCContratado = rntrc;
  const contratante = normalizeTaxId(str(values["contratante.documento"]));
  if (contratante) payload.CpfCnpjContratante = contratante;
  const recipient = normalizeTaxId(str(values["destinatario.documento"]));
  if (recipient) payload.CpfCnpjDestinatario = recipient;
  const value = num(values.valor_frete);
  if (value !== null) payload.ValorFrete = money(value);
  const start = str(values.data_inicio);
  if (start) payload.DataInicioViagem = start;
  const end = str(values.data_fim);
  if (end) payload.DataFimViagem = end;

  const vehicles: Array<Record<string, string>> = [];
  const mainPlate = normalizePlate(str(values["veiculo.placa"]));
  if (mainPlate) {
    const axles = num(values["veiculo.eixos"]);
    vehicles.push({ Placa: mainPlate, ...(axles !== null ? { NumeroEixos: String(axles) } : {}) });
  }
  for (let index = 1; index <= 4; index += 1) {
    const plate = normalizePlate(str(values[`reboque_${index}.placa`]));
    if (!plate) continue;
    const axles = num(values[`reboque_${index}.eixos`]);
    vehicles.push({ Placa: plate, ...(axles !== null ? { NumeroEixos: String(axles) } : {}) });
  }
  payload.Veiculos = vehicles;

  const origin = municipalityValue(values["origem.municipio"]);
  const destination = municipalityValue(values["destino.municipio"]);
  const originCep = onlyDigits(str(values["origem.cep"]));
  const destinationCep = onlyDigits(str(values["destino.cep"]));
  const distance = num(values.distancia_km);
  if (origin || destination || originCep || destinationCep || distance !== null) {
    payload.OrigemDestino = [
      {
        Origem: {
          ...(origin ? { CodigoMunicipioOrigem: origin.code } : {}),
          ...(originCep ? { CepOrigem: originCep } : {}),
        },
        Destino: {
          ...(destination ? { CodigoMunicipioDestino: destination.code } : {}),
          ...(destinationCep ? { CepDestino: destinationCep } : {}),
        },
        ...(distance !== null ? { DistanciaPercorrida: Math.round(distance) } : {}),
      },
    ];
  }

  const cargo: Record<string, unknown> = {};
  const nature = str(values["carga.natureza"]);
  if (nature) cargo.CodigoNaturezaCarga = nature;
  const weight = num(values["carga.peso_kg"]);
  if (weight !== null) cargo.PesoCarga = money(weight);
  const cargoType = str(values["carga.tipo"]);
  if (cargoType) cargo.CodigoTipoCarga = cargoType;
  if (type === "2") {
    const list = Array.isArray(values["carga.contratantes_frac"])
      ? values["carga.contratantes_frac"].map((item) => normalizeTaxId(item)).filter(Boolean)
      : [];
    // Nome do exemplo JSON do DCS (a tabela escreve ContratantesCargaFrac): conferir na homologacao.
    cargo.ContratantesCargFrac = list;
  }
  payload.DadosCarga = cargo;
  payload.InfPagamento = [paymentPayload(values)];
  if (type === "1") {
    payload.InfIndicadoresOperacionais = {
      IndAltoDesempenho: values["piso.alto_desempenho"] === "sim" ? "true" : "false",
      IndRetornoVazio: values["piso.retorno_vazio"] === "sim" ? "true" : "false",
      ComposicaoVeicular: trailerCount(values) > 0 ? "true" : "false",
    };
  }
  return payload;
}

const DCS_ORDER = [
  "IdOperacaoTransporte",
  "TipoOperacao",
  "CpfCnpjContratado",
  "RNTRCContratado",
  "CpfCnpjContratante",
  "RNTRCContratante",
  "CpfCnpjDestinatario",
  "ValorFrete",
  "DataDeclaracao",
  "IndContingencia",
  "JustificativaContingencia",
  "DataInicioViagem",
  "DataFimViagem",
  "Veiculos",
  "OrigemDestino",
  "DadosCarga",
  "InfPagamento",
  "InfIndicadoresOperacionais",
];

/** Declaracao completa, na ordem do DCS: identificador, data e contingencia entram no envio. */
export function finalizeCiotPayload(
  base: CiotPayload,
  input: { operationId: string; declaredAt: Date; contingency?: string | null },
): CiotPayload {
  const full: CiotPayload = {
    ...base,
    IdOperacaoTransporte: input.operationId,
    DataDeclaracao: ciotDeclarationDate(input.declaredAt),
    IndContingencia: input.contingency ? "true" : "false",
    ...(input.contingency ? { JustificativaContingencia: input.contingency } : {}),
  };
  const ordered: CiotPayload = {};
  for (const key of DCS_ORDER) if (key in full) ordered[key] = full[key];
  for (const [key, value] of Object.entries(full)) if (!(key in ordered)) ordered[key] = value;
  return ordered;
}

/** Impressao da declaracao conferida, sem identificador, data da declaracao e contingencia (D58). */
export function ciotPayloadFingerprint(payload: CiotPayload, environment: string | null) {
  const {
    IdOperacaoTransporte: _id,
    DataDeclaracao: _date,
    IndContingencia: _flag,
    JustificativaContingencia: _reason,
    ...rest
  } = payload;
  return stableFingerprint({ ambiente: environment, ...rest });
}

// Regras -----------------------------------------------------------------------------------------

function rule(id: string, label: string, message: string, field: string | null): CiotPendencia {
  return { id: `regra:${id}`, kind: "regra", label, message, field, editable: field !== null };
}

/** Regras do DCS que cruzam campos e datas (B5, B6, B13, B18, B21, B22, B49, B101, B119). */
export function ciotRuleChecks(values: DraftValues, now: Date): CiotPendencia[] {
  const out: CiotPendencia[] = [];
  const today = brasiliaToday(now);
  const start = str(values.data_inicio);
  const end = str(values.data_fim);
  if (start && start < today) {
    out.push(
      rule(
        "data_inicio_passada",
        "Início da viagem",
        "O início da viagem não pode ser antes de hoje (regra B6). Ajuste a data.",
        "data_inicio",
      ),
    );
  }
  if (start && start > addDays(today, 30)) {
    out.push(
      rule(
        "data_inicio_30",
        "Início da viagem",
        "O início da viagem pode ser no máximo 30 dias depois de hoje (regra B22).",
        "data_inicio",
      ),
    );
  }
  if (start && end && end < start) {
    out.push(
      rule(
        "data_fim",
        "Fim previsto da viagem",
        "O fim previsto não pode ser antes do início da viagem (regra B13).",
        "data_fim",
      ),
    );
  } else if (start && end && daysBetween(start, end) > 90) {
    out.push(
      rule(
        "data_fim_90",
        "Fim previsto da viagem",
        "Entre o início e o fim da viagem cabem no máximo 90 dias (regra B21).",
        "data_fim",
      ),
    );
  }
  const value = num(values.valor_frete);
  if (value !== null && value <= 0) {
    out.push(
      rule("valor_frete", "Valor do frete", "O valor tem de ser maior que zero.", "valor_frete"),
    );
  }
  const weight = num(values["carga.peso_kg"]);
  if (weight !== null && (weight <= 0 || weight >= 9_999_999.99)) {
    out.push(
      rule(
        "peso",
        "Peso da carga",
        "O peso tem de ser maior que zero e menor que 9.999.999,99 kg (regra B18).",
        "carga.peso_kg",
      ),
    );
  }
  const distance = num(values.distancia_km);
  if (distance !== null && distance <= 0) {
    out.push(
      rule(
        "distancia",
        "Distância percorrida",
        "A distância tem de ser maior que zero.",
        "distancia_km",
      ),
    );
  }
  const nature = str(values["carga.natureza"]);
  if (nature && !/^\d{4}$/.test(nature)) {
    out.push(
      rule(
        "natureza",
        "Código da natureza da carga",
        "Use o código de 4 números da tabela de natureza de carga da ANTT.",
        "carga.natureza",
      ),
    );
  }
  const mainAxles = num(values["veiculo.eixos"]);
  if (mainAxles !== null && (mainAxles < 2 || mainAxles > 4)) {
    out.push(
      rule(
        "eixos_cavalo",
        "Eixos do cavalo",
        "O veículo automotor tem de 2 a 4 eixos (regra B101).",
        "veiculo.eixos",
      ),
    );
  }
  for (let index = 1; index <= 4; index += 1) {
    const axles = num(values[`reboque_${index}.eixos`]);
    if (axles !== null && (axles < 1 || axles > 4)) {
      out.push(
        rule(
          `eixos_carreta_${index}`,
          `Eixos da carreta ${index}`,
          "Cada carreta tem de 1 a 4 eixos (regra B101).",
          `reboque_${index}.eixos`,
        ),
      );
    }
  }
  const plates = ciotPlates(values);
  if (plates.length > 5) {
    out.push(
      rule("veiculos_5", "Veículos", "A declaração aceita no máximo 5 placas (regra B49).", null),
    );
  }
  if (new Set(plates).size !== plates.length) {
    out.push(
      rule(
        "placa_repetida",
        "Veículos",
        "A mesma placa aparece duas vezes no conjunto (regra B5).",
        null,
      ),
    );
  }
  if (values.tipo_operacao === "2") {
    const contratante = normalizeTaxId(str(values["contratante.documento"]));
    const list = Array.isArray(values["carga.contratantes_frac"])
      ? values["carga.contratantes_frac"].map((item) => normalizeTaxId(item))
      : [];
    if (contratante && list.includes(contratante)) {
      out.push(
        rule(
          "contratantes_frac",
          "Contratantes da carga fracionada",
          "O contratante da operação não entra na lista da carga fracionada (regra B119).",
          "carga.contratantes_frac",
        ),
      );
    }
  }
  const installment = num(values["pagamento.valor_parcela"]);
  if (installment !== null && installment <= 0) {
    out.push(
      rule(
        "valor_parcela",
        "Valor da parcela",
        "O valor da parcela tem de ser maior que zero.",
        "pagamento.valor_parcela",
      ),
    );
  }
  return out;
}

// Conferencia ------------------------------------------------------------------------------------

const PRONTIDAO_GROUPS = new Set(["sequencia", "emitente", "integracoes"]);

function readinessPendencia(item: ReadinessItem): CiotPendencia {
  return {
    id: `prontidao:${item.id}`,
    kind: "prontidao",
    label: item.label,
    message: item.message,
    field: null,
    editable: false,
  };
}

function fieldPendencia(field: ResolvedDraftField): CiotPendencia {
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

function fieldSource(field: ResolvedDraftField) {
  if (field.origin === "auto") return field.autoSource;
  const who = field.entry?.byLabel ? ` por ${field.entry.byLabel}` : "";
  return field.origin === "override" ? `Alterado${who}` : `Digitado${who}`;
}

function conferenceFields(draft: ResolvedDraft, values: DraftValues): CiotConferenceField[] {
  const fields: CiotConferenceField[] = draft.fields.map((field) => ({
    key: field.spec.key,
    label: field.spec.label,
    group: field.spec.group,
    section:
      field.spec.group === "pagamento" || field.spec.group === "piso" ? "fiscal" : "operacao",
    value: formatDraftValue(field.spec, field.value),
    origin: field.origin,
    source: fieldSource(field),
    editable: field.spec.editable,
  }));
  const trailers = trailerCount(values);
  fields.push(
    {
      key: "derivado.identificador",
      label: "Identificador da operação",
      group: "envio",
      section: "fiscal",
      value: "Gerado na hora do envio",
      origin: "derivado",
      source: "Gerador da ANTT",
      editable: false,
    },
    {
      key: "derivado.data",
      label: "Data da declaração",
      group: "envio",
      section: "fiscal",
      value: "Na hora do envio (horário de Brasília)",
      origin: "derivado",
      source: null,
      editable: false,
    },
    {
      key: "derivado.composicao",
      label: "Composição veicular",
      group: "envio",
      section: "fiscal",
      value: trailers > 0 ? `Sim · cavalo e ${trailers} carreta(s)` : "Não · só o veículo",
      origin: "derivado",
      source: "Carretas do frete",
      editable: false,
    },
  );
  return fields;
}

/**
 * Conferencia completa do CIOT: declaracao, campos com origem, piso minimo e pendencias. Pronta so
 * sem pendencia; piso sem tabela ou sem regra pede a confirmacao do operador (pisoConfirmation).
 */
export function buildCiotConference(
  context: DocumentContext,
  now: Date = new Date(),
): CiotConference {
  const route = ciotRouteOf(context);
  const draft = resolveDraft(draftCatalog("ciot", context), context, context.drafts.ciot);
  const report = evaluateReadiness(context);
  const pendencias: CiotPendencia[] = [];
  const avisos: CiotPendencia[] = [];
  if (route.mode !== "direct") {
    pendencias.push({
      id: "regra:rota",
      kind: "regra",
      label: "CIOT direto na ANTT",
      message: route.mode === "manual" ? route.reason : "Este frete não exige CIOT.",
      field: null,
      editable: false,
    });
  }
  for (const item of report.docs.ciot.blockers) {
    if (PRONTIDAO_GROUPS.has(item.group)) pendencias.push(readinessPendencia(item));
    else avisos.push({ ...readinessPendencia(item), id: `cadastro:${item.id}` });
  }
  for (const field of draft.fields) {
    if (field.missing || field.problem) pendencias.push(fieldPendencia(field));
  }
  pendencias.push(...ciotRuleChecks(draft.values, now));

  const antt = context.integrations.antt;
  const environment =
    antt?.environment === "producao" || antt?.environment === "homologacao"
      ? antt.environment
      : null;
  const values = draft.values;
  const cargoType = str(values["carga.tipo"]);
  const piso = evaluatePiso(context.piso, {
    operationType: str(values.tipo_operacao),
    cargoType: cargoType ? Number(cargoType) : null,
    axles: num(values["piso.eixos"]),
    distanceKm: num(values.distancia_km),
    highPerformance: values["piso.alto_desempenho"] === "sim",
    emptyReturn: values["piso.retorno_vazio"] === "sim",
    freightValue: num(values.valor_frete),
    environment,
  });
  if (piso.situacao === "abaixo") {
    pendencias.push(rule("piso", "Piso mínimo", piso.mensagem, "valor_frete"));
  }
  const payload = buildCiotPayload(values);
  return {
    ready: pendencias.length === 0,
    route,
    environment,
    payload,
    fields: conferenceFields(draft, values),
    pendencias,
    avisos,
    piso,
    pisoConfirmation: pisoNeedsConfirmation(piso),
    plates: ciotPlates(values),
    fingerprint: ciotPayloadFingerprint(payload, environment),
    draft,
  };
}
