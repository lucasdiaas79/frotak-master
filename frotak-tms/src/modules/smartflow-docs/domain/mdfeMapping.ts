import { brasiliaToday } from "@/modules/smartflow-docs/domain/ciotMapping";
import {
  cteEmissionDate,
  stableFingerprint,
  type CteConferenceField,
  type CtePendencia,
  type CteSection,
} from "@/modules/smartflow-docs/domain/cteMapping";
import { draftCatalog, mdfeIssuerType } from "@/modules/smartflow-docs/domain/draftCatalog";
import {
  formatDraftValue,
  isEmptyDraftValue,
  resolveDraft,
  type DocumentContext,
  type DraftValue,
  type DraftValues,
  type MunicipalityValue,
  type ResolvedDraft,
  type ResolvedDraftField,
} from "@/modules/smartflow-docs/domain/documentDraft";
import {
  formatTaxId,
  normalizePlate,
  normalizeStateRegistration,
  normalizeTaxId,
  onlyDigits,
  rntrcForCte,
  taxIdKind,
} from "@/modules/smartflow-docs/domain/fiscal";
import {
  evaluateReadiness,
  type ReadinessItem,
  type UnitSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";

// Mapeador do MDF-e (demanda 31) e conferencia antes do envio (30). Funcao pura: recebe o retrato do
// frete (public.get_smartflow_document_context) e devolve o JSON da Focus NF (POST /v2/mdfe), a
// origem de cada campo e as pendencias. A tela e o servidor que emite chamam a mesma funcao; o
// servidor confere a impressao (fingerprint) para enviar exatamente o que o operador conferiu.
// Nomes dos campos: campos.focusnfe.com.br (MDF-e); regras da SEFAZ: docs/smartflow/pesquisa.

export type MdfePayload = Record<string, unknown>;
export type MdfePendencia = CtePendencia;
export type MdfeConferenceField = CteConferenceField;

export interface MdfeConference {
  ready: boolean;
  environment: "homologacao" | "producao" | null;
  payload: MdfePayload;
  fields: MdfeConferenceField[];
  pendencias: MdfePendencia[];
  avisos: MdfePendencia[];
  /** Placa do cavalo e UF de fim: a SEFAZ recusa outro MDF-e aberto com as duas (611). */
  plate: string | null;
  ufFim: string | null;
  fingerprint: string;
  draft: ResolvedDraft;
}

/** O MDF-e aceita ate 3 carretas (veicReboque). */
export const MDFE_MAX_TRAILERS = 3;

/** Componente do pagamento: 04 e o valor do frete (tabela do infPag). */
const FREIGHT_COMPONENT = "04";

// Formatos ---------------------------------------------------------------------------------------

function num(value: DraftValue | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: DraftValue | undefined): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function list(value: DraftValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item) : [];
}

function municipalityValue(value: DraftValue | undefined): MunicipalityValue | null {
  return value && typeof value === "object" && !Array.isArray(value) && value.code ? value : null;
}

const money = (value: number) => value.toFixed(2);
const weight = (value: number) => value.toFixed(4);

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

function clipText(value: string, max: number) {
  const text = plain(value);
  return text.length > max ? text.slice(0, max).trim() : text;
}

/** {cpf: ...} ou {cnpj: ...} com o prefixo e o sufixo da Focus (cpf_responsavel, cnpj...). */
function taxIdFields(value: string | null, suffix = "") {
  const doc = normalizeTaxId(value);
  const kind = taxIdKind(doc);
  return kind ? { [`${kind}${suffix}`]: doc } : {};
}

/** CIOT que vai no MDF-e: so o codigo de 12 numeros da ANTT (infCIOT). */
export function mdfeCiotCode(value: DraftValue | undefined) {
  const code = str(value);
  return code && /^\d{12}$/.test(code) ? code : null;
}

/** Tipo do transportador: so com proprietario (F18 a F20). CPF e TAC; CNPJ, ETC. */
export function mdfeCarrierType(ownerDoc: string | null) {
  const kind = taxIdKind(normalizeTaxId(ownerDoc));
  if (kind === "cpf") return "2";
  if (kind === "cnpj") return "1";
  return null;
}

const OWNER_KIND_CODE: Record<string, string> = {
  tac_agregado: "0",
  tac_independente: "1",
  outros: "2",
};

/** Proprietario da carreta de terceiro (vem do cadastro; o rascunho nao troca). */
function trailerOwner(unit: UnitSnapshot | undefined) {
  if (!unit || unit.ownership !== "terceiro" || !unit.owner?.taxId) return null;
  const owner = unit.owner;
  const doc = normalizeTaxId(owner.taxId);
  const kind = taxIdKind(doc);
  if (!kind) return null;
  const out: Record<string, string> = { [`${kind}_proprietario`]: doc };
  const rntrc = rntrcForCte(owner.rntrc);
  if (rntrc) out.rntrc_proprietario = rntrc;
  if (owner.name) out.razao_social_proprietario = clipText(owner.name, 60);
  out.inscricao_estadual_proprietario =
    normalizeStateRegistration(owner.stateRegistration) || "ISENTO";
  if (owner.uf) out.uf_proprietario = owner.uf.toUpperCase();
  const kindCode = OWNER_KIND_CODE[owner.ownerKind ?? ""];
  if (kindCode) out.tipo_proprietario = kindCode;
  return out;
}

function trailerCount(values: DraftValues) {
  let count = 0;
  for (let index = 1; index <= 9; index += 1) {
    if (`reboque_${index}.placa` in values) count = index;
  }
  return count;
}

// Payload ----------------------------------------------------------------------------------------

function emitterPayload(context: DocumentContext, values: DraftValues) {
  const out: Record<string, string> = {};
  const emitter = context.emitter;
  const cnpj = normalizeTaxId(str(values["emitente.cnpj"]));
  if (cnpj) out.cnpj_emitente = cnpj;
  const ie = normalizeStateRegistration(str(values["emitente.ie"]));
  if (ie) out.inscricao_estadual_emitente = ie;
  const name = str(values["emitente.nome"]);
  if (name) out.nome_emitente = clipText(name, 60);
  if (!emitter) return out;
  if (emitter.street) out.logradouro_emitente = clipText(emitter.street, 60);
  if (emitter.number) out.numero_emitente = clipText(emitter.number, 60);
  if (emitter.district) out.bairro_emitente = clipText(emitter.district, 60);
  if (emitter.municipality) {
    out.codigo_municipio_emitente = emitter.municipality.code;
    out.municipio_emitente = plain(emitter.municipality.name);
    out.uf_emitente = emitter.municipality.uf;
  }
  const cep = onlyDigits(emitter.postalCode);
  if (cep) out.cep_emitente = cep;
  return out;
}

function vehiclePayload(values: DraftValues) {
  const out: Record<string, unknown> = {};
  const plate = normalizePlate(str(values["veiculo.placa"]));
  if (plate) out.placa_veiculo = plate;
  const renavam = onlyDigits(str(values["veiculo.renavam"]));
  if (renavam) out.renavam_veiculo = renavam;
  const tare = num(values["veiculo.tara_kg"]);
  if (tare !== null) out.tara_veiculo = String(Math.round(tare));
  const capacity = num(values["veiculo.capacidade_kg"]);
  if (capacity !== null) out.capacidade_kg_veiculo = String(Math.round(capacity));
  const wheel = str(values["veiculo.tipo_rodado"]);
  if (wheel) out.tipo_rodado_veiculo = wheel;
  const body = str(values["veiculo.tipo_carroceria"]);
  if (body) out.tipo_carroceria_veiculo = body;
  const uf = str(values["veiculo.uf"]);
  if (uf) out.uf_licenciamento_veiculo = uf;
  const ownerDoc = normalizeTaxId(str(values["veiculo.proprietario.documento"]));
  const ownerKind = taxIdKind(ownerDoc);
  if (ownerKind) {
    out[`${ownerKind}_proprietario_veiculo`] = ownerDoc;
    const rntrc = rntrcForCte(str(values["veiculo.proprietario.rntrc"]));
    if (rntrc) out.rntrc_proprietario_veiculo = rntrc;
    const name = str(values["veiculo.proprietario.nome"]);
    if (name) out.razao_social_proprietario_veiculo = clipText(name, 60);
    // Sem inscricao no cadastro, vai "ISENTO" (D69, conferir na homologacao).
    out.inscricao_estadual_proprietario_veiculo =
      normalizeStateRegistration(str(values["veiculo.proprietario.ie"])) || "ISENTO";
    const ownerUf = str(values["veiculo.proprietario.uf"]);
    if (ownerUf) out.uf_proprietario_veiculo = ownerUf;
    const kind = str(values["veiculo.proprietario.tipo"]);
    if (kind) out.tipo_proprietario_veiculo = kind;
  }
  return out;
}

function trailersPayload(context: DocumentContext, values: DraftValues) {
  const out: Array<Record<string, unknown>> = [];
  const count = Math.min(trailerCount(values), MDFE_MAX_TRAILERS);
  for (let index = 1; index <= count; index += 1) {
    const prefix = `reboque_${index}`;
    const plate = normalizePlate(str(values[`${prefix}.placa`]));
    if (!plate) continue;
    const item: Record<string, unknown> = { placa: plate };
    const renavam = onlyDigits(str(values[`${prefix}.renavam`]));
    if (renavam) item.renavam = renavam;
    const tare = num(values[`${prefix}.tara_kg`]);
    if (tare !== null) item.tara = String(Math.round(tare));
    const capacity = num(values[`${prefix}.capacidade_kg`]);
    if (capacity !== null) item.capacidade_kg = String(Math.round(capacity));
    const body = str(values[`${prefix}.tipo_carroceria`]);
    if (body) item.tipo_carroceria = body;
    const uf = str(values[`${prefix}.uf`]);
    if (uf) item.uf_licenciamento = uf;
    const owner = trailerOwner(context.trailers[index - 1]);
    if (owner) Object.assign(item, owner);
    out.push(item);
  }
  return out;
}

/** Contratantes: o tomador e, com proprietario do veiculo, tambem a emitente (F65, conferir). */
function contractorsPayload(context: DocumentContext, values: DraftValues) {
  const out: Array<Record<string, string>> = [];
  const doc = normalizeTaxId(str(values["contratante.documento"]));
  const name = str(values["contratante.nome"]);
  if (taxIdKind(doc)) {
    out.push({ ...(name ? { nome: clipText(name, 60) } : {}), ...taxIdFields(doc) });
  }
  const emitter = normalizeTaxId(str(values["emitente.cnpj"]));
  const hasOwner = !!taxIdKind(normalizeTaxId(str(values["veiculo.proprietario.documento"])));
  if (hasOwner && emitter && emitter !== doc) {
    const emitterName = str(values["emitente.nome"]) ?? context.emitter?.legalName ?? null;
    out.push({
      ...(emitterName ? { nome: clipText(emitterName, 60) } : {}),
      ...taxIdFields(emitter),
    });
  }
  return out;
}

function paymentPayload(values: DraftValues) {
  const value = num(values["pagamento.valor_contrato"]);
  if (value === null) return null;
  const doc = normalizeTaxId(str(values["contratante.documento"]));
  const name = str(values["contratante.nome"]);
  const term = str(values["pagamento.forma"]) === "1" ? "1" : "0";
  const payment: Record<string, unknown> = {
    ...(name ? { nome: clipText(name, 60) } : {}),
    ...taxIdFields(doc),
    componentes: [{ tipo: FREIGHT_COMPONENT, valor: money(value) }],
    valor_total_contrato: money(value),
    forma_pagamento: term,
  };
  if (term === "1") {
    const due = str(values["pagamento.vencimento"]);
    payment.parcelas = [
      { numero: "001", ...(due ? { data_vencimento: due } : {}), valor: money(value) },
    ];
  }
  const means = str(values["pagamento.meio"]);
  if (means === "banco") {
    const bank = onlyDigits(str(values["pagamento.banco"]));
    if (bank) payment.numero_banco = bank;
    const agency = str(values["pagamento.agencia"]);
    if (agency) payment.numero_agencia = agency;
  } else if (means === "ipef") {
    const cnpj = normalizeTaxId(str(values["pagamento.ipef_cnpj"]));
    if (cnpj) payment.cnpj_instituicao_pagamento = cnpj;
  } else if (means === "pix") {
    const pix = str(values["pagamento.pix"]);
    if (pix) payment.pix = pix;
  }
  return payment;
}

function insurancePayload(values: DraftValues) {
  const responsible = str(values["seguro.responsavel"]);
  if (!responsible) return null;
  const out: Record<string, unknown> = { responsavel_seguro: responsible };
  if (responsible === "2") {
    Object.assign(out, taxIdFields(str(values["contratante.documento"]), "_responsavel"));
  }
  const insurer = str(values["seguro.seguradora_nome"]);
  if (insurer) out.nome_seguradora = clipText(insurer, 30);
  const insurerCnpj = normalizeTaxId(str(values["seguro.seguradora_cnpj"]));
  if (insurerCnpj) out.cnpj_seguradora = insurerCnpj;
  const policy = str(values["seguro.apolice"]);
  if (policy) out.numero_apolice = plain(policy);
  const endorsement = str(values["seguro.averbacao"]);
  if (endorsement) out.numero_averbacao = plain(endorsement);
  return out;
}

/** JSON do POST /v2/mdfe da Focus NF, so com os dados validos que existem (31). */
export function buildMdfePayload(
  context: DocumentContext,
  values: DraftValues,
  now: Date,
): MdfePayload {
  const issuer = str(values.tipo_emitente) === "2" ? "2" : mdfeIssuerType(context);
  const load = municipalityValue(values.municipio_carregamento);
  const unload = municipalityValue(values.municipio_descarregamento);
  const payload: MdfePayload = {
    emitente: issuer,
    data_emissao: cteEmissionDate(now),
    uf_inicio: str(values.uf_inicio) ?? "",
    uf_fim: str(values.uf_fim) ?? "",
    ...emitterPayload(context, values),
  };
  payload.municipios_carregamento = load ? [{ codigo: load.code, nome: plain(load.name) }] : [];
  const route = list(values.percurso_ufs);
  if (route.length) payload.percursos = route.map((uf) => ({ uf_percurso: uf }));
  const cteKeys = issuer === "1" ? list(values["documentos.cte"]).map(onlyDigits) : [];
  const nfeKeys = issuer === "2" ? list(values["documentos.nfe"]).map(onlyDigits) : [];
  if (unload) {
    const place: Record<string, unknown> = { codigo: unload.code, nome: plain(unload.name) };
    if (issuer === "1") place.conhecimentos_transporte = cteKeys.map((key) => ({ chave_cte: key }));
    else place.notas_fiscais = nfeKeys.map((key) => ({ chave_nfe: key }));
    payload.municipios_descarregamento = [place];
  } else {
    payload.municipios_descarregamento = [];
  }
  if (issuer === "1") payload.quantidade_total_cte = String(cteKeys.length);
  else payload.quantidade_total_nfe = String(nfeKeys.length);

  const cargoValue = num(values["carga.valor"]);
  if (cargoValue !== null) payload.valor_total_carga = money(cargoValue);
  payload.codigo_unidade_medida_peso_bruto = "01";
  const grossKg = num(values["carga.peso_kg"]);
  if (grossKg !== null) payload.peso_bruto = weight(grossKg);
  const cargoType = str(values["carga.tipo"]);
  if (cargoType) payload.tipo_carga = cargoType;
  const product = str(values["carga.produto_predominante"]);
  if (product) payload.descricao_produto = clipText(product, 120);
  const ncm = onlyDigits(str(values["carga.ncm"]));
  if (ncm) payload.codigo_ncm_produto = ncm;
  const loadCep = onlyDigits(str(values["carga.cep_carregamento"]));
  if (loadCep) payload.cep_carregamento = loadCep;
  const unloadCep = onlyDigits(str(values["carga.cep_descarregamento"]));
  if (unloadCep) payload.cep_descarregamento = unloadCep;

  const ownerDoc = str(values["veiculo.proprietario.documento"]);
  const carrierType = mdfeCarrierType(ownerDoc);
  if (carrierType) payload.tipo_transporte = carrierType;

  const insurance = insurancePayload(values);
  if (insurance) payload.seguros_carga = [insurance];

  const modal: Record<string, unknown> = {};
  const rntrc = rntrcForCte(context.emitter?.rntrc);
  if (rntrc) modal.registro_nacional_transporte = rntrc;
  const ciot = mdfeCiotCode(values["ciot.codigo"]);
  if (ciot) {
    modal.ciot = [{ ciot, ...taxIdFields(str(values["ciot.responsavel"]), "_responsavel") }];
  }
  const contractors = contractorsPayload(context, values);
  if (contractors.length) modal.contratantes = contractors;
  if (issuer === "1") {
    const payment = paymentPayload(values);
    if (payment) modal.pagamentos = [payment];
  }
  Object.assign(modal, vehiclePayload(values));
  const driverName = str(values["condutor.nome"]);
  const driverCpf = onlyDigits(str(values["condutor.cpf"]));
  if (driverName || driverCpf) {
    modal.condutores = [
      {
        ...(driverName ? { nome: clipText(driverName, 60) } : {}),
        ...(driverCpf ? { cpf: driverCpf } : {}),
      },
    ];
  }
  const trailers = trailersPayload(context, values);
  if (trailers.length) modal.veiculos_reboque = trailers;
  payload.modal_rodoviario = modal;
  return payload;
}

// Impressao --------------------------------------------------------------------------------------

/** Impressao do que vai para a Focus, sem a hora do envio. */
export function mdfePayloadFingerprint(payload: MdfePayload, environment: string | null) {
  const { data_emissao: _ignored, ...rest } = payload;
  return stableFingerprint({ ambiente: environment, ...rest });
}

// Regras -----------------------------------------------------------------------------------------

function rule(id: string, label: string, message: string, field: string | null): MdfePendencia {
  return { id: `regra:${id}`, kind: "regra", label, message, field, editable: field !== null };
}

/** Regras que cruzam campos (UF dos municipios, percurso, documentos, CIOT, placa aberta). */
export function mdfeRuleChecks(
  context: DocumentContext,
  values: DraftValues,
  now: Date,
): MdfePendencia[] {
  const out: MdfePendencia[] = [];
  const issuer = str(values.tipo_emitente) === "2" ? "2" : "1";
  const start = str(values.uf_inicio);
  const end = str(values.uf_fim);
  const load = municipalityValue(values.municipio_carregamento);
  const unload = municipalityValue(values.municipio_descarregamento);
  if (load && start && load.uf !== start) {
    out.push(
      rule(
        "uf_inicio",
        "UF de início",
        `O município de carregamento fica em ${load.uf}; a UF de início está ${start}.`,
        "uf_inicio",
      ),
    );
  }
  if (unload && end && unload.uf !== end) {
    out.push(
      rule(
        "uf_fim",
        "UF de fim",
        `O município de descarregamento fica em ${unload.uf}; a UF de fim está ${end}.`,
        "uf_fim",
      ),
    );
  }
  const route = list(values.percurso_ufs);
  if (route.some((uf) => uf === start || uf === end)) {
    out.push(
      rule(
        "percurso",
        "UFs do percurso",
        "Liste só as UFs entre o início e o fim, sem repetir a UF de início nem a de fim.",
        "percurso_ufs",
      ),
    );
  } else if (new Set(route).size !== route.length) {
    out.push(rule("percurso", "UFs do percurso", "Há UF repetida no percurso.", "percurso_ufs"));
  }
  if (issuer === "1" && list(values["documentos.cte"]).length === 0) {
    out.push(rule("documentos", "Chaves dos CT-e", "O MDF-e sai depois do CT-e autorizado.", null));
  }
  if (issuer === "2" && list(values["documentos.nfe"]).length === 0) {
    out.push(
      rule(
        "documentos",
        "Chaves das NF-e",
        "O MDF-e de carga própria lista as NF-e aprovadas.",
        null,
      ),
    );
  }
  if ("ciot.codigo" in values) {
    const code = str(values["ciot.codigo"]);
    if (!code) {
      out.push(rule("ciot", "CIOT", "O MDF-e leva o CIOT, então ele vem antes.", null));
    } else if (!mdfeCiotCode(code)) {
      out.push(
        rule(
          "ciot",
          "CIOT",
          "CIOT em contingência: o MDF-e leva o código de 12 números da ANTT, que chega quando a operação for transmitida.",
          null,
        ),
      );
    } else if (!taxIdKind(normalizeTaxId(str(values["ciot.responsavel"])))) {
      out.push(
        rule(
          "ciot_responsavel",
          "Responsável pelo CIOT",
          "Falta o CPF ou o CNPJ de quem gerou o CIOT (registre o CIOT de novo com o responsável).",
          null,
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
  const grossKg = num(values["carga.peso_kg"]);
  if (grossKg !== null && grossKg <= 0) {
    out.push(
      rule("carga_peso", "Peso bruto", "O peso tem de ser maior que zero.", "carga.peso_kg"),
    );
  }
  if (trailerCount(values) > MDFE_MAX_TRAILERS) {
    out.push(
      rule(
        "carretas",
        "Carretas",
        `O MDF-e aceita até ${MDFE_MAX_TRAILERS} carretas. Confira o conjunto do frete.`,
        null,
      ),
    );
  }
  const plate = normalizePlate(str(values["veiculo.placa"]));
  const open = (context.mdfeHistory?.open ?? []).find(
    (item) =>
      plate &&
      normalizePlate(item.plate) === plate &&
      (!end || !item.ufFim || item.ufFim === end) &&
      item.freightId !== context.freight.id,
  );
  if (open) {
    out.push(
      rule(
        "placa_aberta",
        "MDF-e aberto para a placa",
        `A placa ${plate} tem o MDF-e${open.number ? ` nº ${open.number}` : ""} aberto em outro frete${
          open.ufFim ? ` com fim em ${open.ufFim}` : ""
        }. Encerre aquele MDF-e antes; a SEFAZ recusa outro (rejeição 611).`,
        null,
      ),
    );
  }
  const ownerDoc = normalizeTaxId(str(values["veiculo.proprietario.documento"]));
  const emitter = normalizeTaxId(str(values["emitente.cnpj"]));
  if (ownerDoc && emitter && ownerDoc === emitter) {
    out.push(
      rule(
        "proprietario",
        "Proprietário do veículo",
        "O proprietário não pode ser a própria empresa emitente: veículo próprio não leva proprietário. Confira a propriedade no cadastro do veículo.",
        "veiculo.proprietario.documento",
      ),
    );
  }
  if (issuer === "1" && "pagamento.valor_contrato" in values) {
    const value = num(values["pagamento.valor_contrato"]);
    if (value !== null && value <= 0) {
      out.push(
        rule(
          "pagamento_valor",
          "Valor do contrato",
          "O valor tem de ser maior que zero.",
          "pagamento.valor_contrato",
        ),
      );
    }
    const due = str(values["pagamento.vencimento"]);
    if (values["pagamento.forma"] === "1" && due && due < brasiliaToday(now)) {
      out.push(
        rule(
          "pagamento_vencimento",
          "Vencimento da parcela",
          "O vencimento não pode ser antes da emissão do MDF-e.",
          "pagamento.vencimento",
        ),
      );
    }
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

// Conferencia ------------------------------------------------------------------------------------

const PRONTIDAO_GROUPS = new Set(["sequencia", "emitente", "integracoes"]);

const OPERATION_GROUPS = new Set([
  "percurso",
  "veiculo",
  "reboques",
  "condutor",
  "carga",
  "contratante",
  "documentos",
]);

function readinessPendencia(item: ReadinessItem): MdfePendencia {
  return {
    id: `prontidao:${item.id}`,
    kind: "prontidao",
    label: item.label,
    message: item.message,
    field: null,
    editable: false,
  };
}

function fieldPendencia(field: ResolvedDraftField): MdfePendencia {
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

function sectionOf(group: string): CteSection {
  return OPERATION_GROUPS.has(group) ? "operacao" : "fiscal";
}

function conferenceFields(draft: ResolvedDraft, context: DocumentContext): MdfeConferenceField[] {
  const values = draft.values;
  const fields: MdfeConferenceField[] = draft.fields.map((field) => ({
    key: field.spec.key,
    label: field.spec.label,
    group: field.spec.group,
    section: sectionOf(field.spec.group),
    value: formatDraftValue(field.spec, field.value),
    origin: field.origin,
    source: fieldSource(field),
    editable: field.spec.editable,
  }));
  fields.push(
    {
      key: "fixo.modal",
      label: "Modal",
      group: "envio",
      section: "fiscal",
      value: "Rodoviário",
      origin: "fixo",
      source: "MDF-e rodoviário",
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
    {
      key: "fixo.unidade_peso",
      label: "Unidade do peso bruto",
      group: "envio",
      section: "fiscal",
      value: "Quilograma (KG)",
      origin: "fixo",
      source: "Padrão da emissão",
      editable: false,
    },
  );
  if (str(values.tipo_emitente) !== "2" && "pagamento.valor_contrato" in values) {
    fields.push({
      key: "fixo.componente",
      label: "Componente do pagamento",
      group: "envio",
      section: "fiscal",
      value: "04 · Frete (valor do contrato)",
      origin: "fixo",
      source: "Padrão da emissão",
      editable: false,
    });
  }
  const ownerDoc = str(values["veiculo.proprietario.documento"]);
  const carrierType = mdfeCarrierType(ownerDoc);
  if (carrierType) {
    fields.push({
      key: "derivado.tipo_transporte",
      label: "Tipo do transportador",
      group: "envio",
      section: "fiscal",
      value: carrierType === "2" ? "TAC · transportador autônomo" : "ETC · empresa de transporte",
      origin: "derivado",
      source: "Documento do proprietário do veículo",
      editable: false,
    });
    const emitter = normalizeTaxId(str(values["emitente.cnpj"]));
    if (emitter && emitter !== normalizeTaxId(str(values["contratante.documento"]))) {
      fields.push({
        key: "derivado.contratante_emitente",
        label: "Contratante: empresa emitente",
        group: "envio",
        section: "fiscal",
        value: `${context.emitter?.legalName ?? "Emitente"} · ${formatTaxId(emitter)}`,
        origin: "derivado",
        source: "Veículo de terceiro (regra F65)",
        editable: false,
      });
    }
    if (!normalizeStateRegistration(str(values["veiculo.proprietario.ie"]))) {
      fields.push({
        key: "derivado.ie_proprietario",
        label: "Inscrição estadual enviada do proprietário",
        group: "envio",
        section: "fiscal",
        value: "ISENTO",
        origin: "derivado",
        source: "Inscrição vazia no cadastro",
        editable: false,
      });
    }
  }
  return fields;
}

/**
 * Conferencia completa do MDF-e: payload, campos com origem e pendencias. Pronto so sem pendencia.
 * Cadastro incompleto que o rascunho ja cobre (digitado no MDF-e) vira aviso, nao pendencia.
 */
export function buildMdfeConference(
  context: DocumentContext,
  now: Date = new Date(),
): MdfeConference {
  const draft = resolveDraft(draftCatalog("mdfe", context), context, context.drafts.mdfe);
  const report = evaluateReadiness(context);
  const pendencias: MdfePendencia[] = [];
  const avisos: MdfePendencia[] = [];
  if (context.freight.requirements?.mdfe === false) {
    pendencias.push(rule("dispensado", "MDF-e", "O MDF-e foi dispensado neste frete.", null));
  }
  for (const item of report.docs.mdfe.blockers) {
    if (PRONTIDAO_GROUPS.has(item.group)) pendencias.push(readinessPendencia(item));
    else avisos.push({ ...readinessPendencia(item), id: `cadastro:${item.id}` });
  }
  for (const field of draft.fields) {
    if (field.missing || field.problem) pendencias.push(fieldPendencia(field));
  }
  const rules = mdfeRuleChecks(context, draft.values, now);
  // A sequencia da prontidao ja diz que falta o CT-e ou o CIOT: a regra nao repete.
  const sequence = new Set(pendencias.map((item) => item.id));
  for (const item of rules) {
    if (item.id === "regra:documentos" && sequence.has("prontidao:sequencia.cte")) continue;
    if (
      item.id === "regra:ciot" &&
      sequence.has("prontidao:sequencia.ciot") &&
      !str(draft.values["ciot.codigo"])
    )
      continue;
    pendencias.push(item);
  }
  const focus = context.integrations.focus;
  const environment =
    focus?.environment === "producao" || focus?.environment === "homologacao"
      ? focus.environment
      : null;
  const payload = buildMdfePayload(context, draft.values, now);
  return {
    ready: pendencias.length === 0,
    environment,
    payload,
    fields: conferenceFields(draft, context),
    pendencias,
    avisos,
    plate: normalizePlate(str(draft.values["veiculo.placa"])) || null,
    ufFim: str(draft.values.uf_fim),
    fingerprint: mdfePayloadFingerprint(payload, environment),
    draft,
  };
}

/** Campos do rascunho que ja mudaram de valor (sem ser automatico), para a conferencia destacar. */
export function mdfeChangedFields(conference: MdfeConference) {
  return conference.draft.fields.filter(
    (field) => field.origin !== "auto" && !isEmptyDraftValue(field.value),
  );
}
