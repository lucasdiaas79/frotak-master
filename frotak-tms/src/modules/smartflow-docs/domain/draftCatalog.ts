import {
  BODY_TYPES,
  WHEEL_TYPES,
  normalizePlate,
  normalizeStateRegistration,
  normalizeTaxId,
  onlyDigits,
  rntrcForAntt,
  rntrcForCte,
} from "@/modules/smartflow-docs/domain/fiscal";
import type {
  AutoValue,
  DocumentContext,
  DraftCatalog,
  DraftDocType,
  DraftFieldSpec,
  DraftGroupSpec,
  DraftValue,
  MunicipalityValue,
} from "@/modules/smartflow-docs/domain/documentDraft";
import type { NfeData, NfeParty } from "@/modules/smartflow-docs/domain/nfe";
import {
  ciotRouteOf,
  type PartySnapshot,
  type UnitSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";

// Campos de CT-e, CIOT e MDF-e e de onde vem o valor automatico (demanda 10, D43). Nomes de
// negocio, nao do fornecedor: o mapeador de cada documento (12, 22 e 31) traduz para a Focus NF e
// para a ANTT. Ordem: os campos que outros usam vem antes (municipios antes do CFOP).

const SOURCE = {
  sender: "Cadastro do remetente",
  recipient: "Cadastro do destinatário",
  emitter: "Central · empresa emitente",
  freight: "Dados do frete",
  vehicle: "Cadastro do veículo",
  driver: "Cadastro do motorista",
  billing: "Pagador do frete",
  nfes: "NF-e aprovadas",
} as const;

function approved(context: DocumentContext) {
  return context.nfes.filter((item) => item.status === "aprovada");
}

function municipalityOf(party: PartySnapshot | null): MunicipalityValue | null {
  const m = party?.municipality;
  return m?.code ? { code: m.code, name: m.name, uf: m.uf } : null;
}

function nfeMunicipality(party: NfeParty | null | undefined): MunicipalityValue | null {
  if (!party?.municipalityCode || !/^\d{7}$/.test(party.municipalityCode) || !party.uf) return null;
  return {
    code: party.municipalityCode,
    name: party.municipalityName ?? party.municipalityCode,
    uf: party.uf,
  };
}

/** Primeira NF-e aprovada que traz o emitente ou o destinatario, para quando o cadastro falta. */
function nfeParty(context: DocumentContext, side: "emitter" | "recipient") {
  for (const item of approved(context)) {
    const party = item.nfe?.[side];
    if (party?.taxId || party?.name) {
      const role = side === "emitter" ? "emitente" : "destinatário";
      return { party, source: item.number ? `NF-e ${item.number} (${role})` : `NF-e (${role})` };
    }
  }
  return null;
}

type Side = "sender" | "recipient";

function partyAuto(
  context: DocumentContext,
  side: Side,
  fromCadastro: (party: PartySnapshot) => DraftValue,
  fromNfe?: (party: NfeParty) => DraftValue,
): AutoValue | null {
  const party = side === "sender" ? context.sender : context.recipient;
  const value = party ? fromCadastro(party) : null;
  if (value !== null && value !== undefined && value !== "") {
    return { value, source: side === "sender" ? SOURCE.sender : SOURCE.recipient };
  }
  if (!fromNfe) return null;
  const nfe = nfeParty(context, side === "sender" ? "emitter" : "recipient");
  const fallback = nfe ? fromNfe(nfe.party) : null;
  return fallback !== null && fallback !== undefined && fallback !== ""
    ? { value: fallback, source: nfe!.source }
    : null;
}

function text(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

function partyFields(
  prefix: "remetente" | "destinatario",
  side: Side,
  group: string,
): DraftFieldSpec[] {
  const who = side === "sender" ? "remetente" : "destinatário";
  return [
    {
      key: `${prefix}.documento`,
      label: `CNPJ ou CPF do ${who}`,
      group,
      kind: "taxId",
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(normalizeTaxId(p.taxId)),
          (p) => text(normalizeTaxId(p.taxId)),
        ),
    },
    {
      key: `${prefix}.nome`,
      label: `Nome do ${who}`,
      group,
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(p.name),
          (p) => text(p.name),
        ),
    },
    {
      key: `${prefix}.ie`,
      label: "Inscrição estadual",
      group,
      kind: "stateRegistration",
      editable: true,
      required: false,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(normalizeStateRegistration(p.stateRegistration)),
          (p) => text(normalizeStateRegistration(p.stateRegistration)),
        ),
    },
    {
      key: `${prefix}.logradouro`,
      label: "Logradouro",
      group,
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(p.street),
          (p) => text(p.street),
        ),
    },
    {
      key: `${prefix}.numero`,
      label: "Número",
      group,
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(p.number),
          (p) => text(p.number),
        ),
    },
    {
      key: `${prefix}.bairro`,
      label: "Bairro",
      group,
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(p.district),
          (p) => text(p.district),
        ),
    },
    {
      key: `${prefix}.cep`,
      label: "CEP",
      group,
      kind: "postalCode",
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          side,
          (p) => text(onlyDigits(p.postalCode)),
          (p) => text(onlyDigits(p.postalCode)),
        ),
    },
    {
      key: `${prefix}.municipio`,
      label: "Município",
      group,
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, side, municipalityOf, nfeMunicipality),
    },
    {
      key: `${prefix}.telefone`,
      label: "Telefone",
      group,
      kind: "text",
      maxLength: 14,
      editable: true,
      required: false,
      auto: (c) => partyAuto(c, side, (p) => text(onlyDigits(p.phone))),
    },
  ];
}

function emitterFields(group: string): DraftFieldSpec[] {
  return [
    {
      key: "emitente.cnpj",
      label: "CNPJ do emitente",
      group,
      kind: "cnpj",
      editable: false,
      required: true,
      hint: "Configurado no Central, na aba Fiscal do cliente.",
      auto: (c) => (c.emitter ? { value: c.emitter.cnpj, source: SOURCE.emitter } : null),
    },
    {
      key: "emitente.nome",
      label: "Razão social do emitente",
      group,
      kind: "text",
      editable: false,
      required: true,
      auto: (c) => (c.emitter ? { value: c.emitter.legalName, source: SOURCE.emitter } : null),
    },
    {
      key: "emitente.ie",
      label: "Inscrição estadual do emitente",
      group,
      kind: "stateRegistration",
      editable: false,
      required: true,
      auto: (c) =>
        c.emitter?.stateRegistration
          ? { value: c.emitter.stateRegistration, source: SOURCE.emitter }
          : null,
    },
  ];
}

function paymentTomador(context: DocumentContext): AutoValue | null {
  const payment = (context.freight.paymentType ?? "").toUpperCase();
  if (payment === "CIF") return { value: "remetente", source: "Frete CIF" };
  if (payment === "FOB") return { value: "destinatario", source: "Frete FOB" };
  return null;
}

function sumApproved(context: DocumentContext, pick: (nfe: NfeData) => number | null | undefined) {
  const list = approved(context);
  let total = 0;
  let found = 0;
  for (const item of list) {
    const value = item.nfe ? pick(item.nfe) : null;
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      total += value;
      found += 1;
    }
  }
  return found ? { total: Math.round(total * 1000) / 1000, found, count: list.length } : null;
}

function nfeSourceLabel(found: number, count: number) {
  return found === count ? `${SOURCE.nfes} (${count})` : `${SOURCE.nfes} (${found} de ${count})`;
}

function cargoValue(context: DocumentContext): AutoValue | null {
  const sum = sumApproved(context, (nfe) => nfe.totals?.value);
  return sum
    ? { value: Math.round(sum.total * 100) / 100, source: nfeSourceLabel(sum.found, sum.count) }
    : null;
}

function cargoWeight(context: DocumentContext): AutoValue | null {
  const sum = sumApproved(context, (nfe) => nfe.volumes?.grossKg);
  return sum
    ? { value: sum.total, source: `${nfeSourceLabel(sum.found, sum.count)} · peso bruto` }
    : null;
}

function mainProduct(context: DocumentContext): AutoValue | null {
  if (text(context.freight.productName)) {
    return { value: context.freight.productName!.trim(), source: "Produto do frete" };
  }
  let best: { description: string; value: number; number: string | null } | null = null;
  for (const item of approved(context)) {
    const main = item.nfe?.items?.main;
    if (main?.description && (!best || (main.value ?? 0) > best.value)) {
      best = { description: main.description, value: main.value ?? 0, number: item.number };
    }
  }
  return best
    ? { value: best.description, source: `NF-e ${best.number ?? ""} · item principal`.trim() }
    : null;
}

function nfeKeys(context: DocumentContext): AutoValue | null {
  const keys = approved(context)
    .map((item) => item.accessKey)
    .filter((key): key is string => !!key);
  return keys.length
    ? { value: keys, source: nfeSourceLabel(keys.length, approved(context).length) }
    : null;
}

function municipalityUf(value: DraftValue | undefined): string | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value.uf : null;
}

function unitFields(
  prefix: string,
  unit: (c: DocumentContext) => UnitSnapshot | null,
  label: string,
  group: string,
  tractor: boolean,
): DraftFieldSpec[] {
  const source = tractor ? SOURCE.vehicle : "Cadastro da carreta";
  const pick =
    (getter: (u: UnitSnapshot) => DraftValue) =>
    (c: DocumentContext): AutoValue | null => {
      const found = unit(c);
      const value = found ? getter(found) : null;
      return value === null || value === undefined || value === "" ? null : { value, source };
    };
  const fields: DraftFieldSpec[] = [
    {
      key: `${prefix}.placa`,
      label: `Placa ${label}`,
      group,
      kind: "plate",
      editable: true,
      required: true,
      auto: pick((u) => text(normalizePlate(u.plate))),
    },
    {
      key: `${prefix}.renavam`,
      label: "RENAVAM",
      group,
      kind: "text",
      maxLength: 11,
      editable: true,
      required: false,
      auto: pick((u) => text(onlyDigits(u.renavam))),
    },
    {
      key: `${prefix}.tara_kg`,
      label: "Tara (kg)",
      group,
      kind: "integer",
      editable: true,
      required: true,
      auto: pick((u) => (u.tareKg && u.tareKg > 0 ? Math.round(u.tareKg) : null)),
    },
    {
      key: `${prefix}.capacidade_kg`,
      label: "Capacidade (kg)",
      group,
      kind: "integer",
      editable: true,
      required: !tractor,
      auto: pick((u) => (u.capacityKg && u.capacityKg > 0 ? Math.round(u.capacityKg) : null)),
    },
  ];
  if (tractor) {
    fields.push({
      key: `${prefix}.tipo_rodado`,
      label: "Tipo de rodado",
      group,
      kind: "select",
      options: WHEEL_TYPES.map((item) => ({
        value: item.code,
        label: `${item.code} · ${item.label}`,
      })),
      editable: true,
      required: true,
      auto: pick((u) => text(u.wheelType ?? null)),
    });
  }
  fields.push(
    {
      key: `${prefix}.tipo_carroceria`,
      label: "Tipo de carroceria",
      group,
      kind: "select",
      options: BODY_TYPES.map((item) => ({
        value: item.code,
        label: `${item.code} · ${item.label}`,
      })),
      editable: true,
      required: true,
      auto: pick((u) => text(u.bodyType)),
    },
    {
      key: `${prefix}.uf`,
      label: "UF de licenciamento",
      group,
      kind: "uf",
      editable: true,
      required: true,
      auto: pick((u) => text(u.licenseUf)),
    },
  );
  return fields;
}

function trailerUnit(index: number) {
  return (c: DocumentContext) => c.trailers[index] ?? null;
}

// CT-e ---------------------------------------------------------------------------------------------

const CTE_GROUPS: readonly DraftGroupSpec[] = [
  { id: "operacao", label: "Operação", description: "Tomador, início e fim da prestação, CFOP." },
  {
    id: "emitente",
    label: "Emitente",
    description: "Vem do Central; muda só na aba Fiscal do cliente.",
  },
  { id: "remetente", label: "Remetente" },
  { id: "destinatario", label: "Destinatário" },
  { id: "tomador", label: "Tomador (outros)" },
  { id: "valores", label: "Valores e ICMS" },
  {
    id: "reforma",
    label: "IBS e CBS",
    description: "Reforma tributária: opcional em 2026, preencha se o contador indicar.",
  },
  { id: "carga", label: "Carga" },
  { id: "documentos", label: "Documentos" },
  { id: "observacoes", label: "Observações" },
];

const TOMADOR_OPTIONS = [
  { value: "remetente", label: "Remetente" },
  { value: "destinatario", label: "Destinatário" },
  { value: "outros", label: "Outros (pagador do frete)" },
] as const;

const ICMS_OPTIONS = [
  { value: "00", label: "00 · Tributação normal" },
  { value: "20", label: "20 · Com redução de base" },
  { value: "40", label: "40 · Isenta" },
  { value: "41", label: "41 · Não tributada" },
  { value: "51", label: "51 · Diferimento" },
  { value: "60", label: "60 · Cobrado por substituição tributária" },
  { value: "90", label: "90 · Outros" },
  { value: "90_outra_uf", label: "90 · Devido a outra UF" },
  { value: "90_simples_nacional", label: "Simples Nacional" },
] as const;

const UNIT_OPTIONS = [
  { value: "01", label: "KG" },
  { value: "02", label: "TON" },
  { value: "00", label: "M³" },
  { value: "03", label: "Unidade" },
  { value: "04", label: "Litros" },
] as const;

function cteFields(): DraftFieldSpec[] {
  return [
    {
      key: "tomador",
      label: "Tomador do serviço",
      group: "operacao",
      kind: "select",
      options: TOMADOR_OPTIONS,
      editable: true,
      required: true,
      hint: "CIF: o remetente paga; FOB: o destinatário paga.",
      auto: paymentTomador,
    },
    {
      key: "municipio_inicio",
      label: "Município de início",
      group: "operacao",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "sender", municipalityOf, nfeMunicipality),
    },
    {
      key: "municipio_fim",
      label: "Município de fim",
      group: "operacao",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "recipient", municipalityOf, nfeMunicipality),
    },
    {
      key: "cfop",
      label: "CFOP",
      group: "operacao",
      kind: "select",
      options: [
        { value: "5351", label: "5351 · Transporte para execução de serviço da mesma natureza" },
        { value: "5352", label: "5352 · Transporte para estabelecimento industrial" },
        { value: "5353", label: "5353 · Transporte para estabelecimento comercial" },
        { value: "5357", label: "5357 · Transporte para não contribuinte" },
        { value: "6351", label: "6351 · Interestadual, serviço da mesma natureza" },
        { value: "6352", label: "6352 · Interestadual, estabelecimento industrial" },
        { value: "6353", label: "6353 · Interestadual, estabelecimento comercial" },
        { value: "6357", label: "6357 · Interestadual, não contribuinte" },
      ],
      editable: true,
      required: true,
      hint: "Sugestão pela UF de início e de fim; confira o tipo de estabelecimento do tomador.",
      auto: (_c, values) => {
        const start = municipalityUf(values.municipio_inicio);
        const end = municipalityUf(values.municipio_fim);
        if (!start || !end) return null;
        return {
          value: start === end ? "5353" : "6353",
          source: start === end ? "Início e fim na mesma UF" : "Início e fim em UFs diferentes",
        };
      },
    },
    {
      key: "natureza_operacao",
      label: "Natureza da operação",
      group: "operacao",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: () => ({ value: "PRESTACAO DE SERVICO DE TRANSPORTE", source: "Padrão do CT-e" }),
    },
    ...emitterFields("emitente"),
    {
      key: "rntrc",
      label: "RNTRC do emitente",
      group: "emitente",
      kind: "text",
      editable: false,
      required: true,
      auto: (c) =>
        c.emitter?.rntrc ? { value: rntrcForCte(c.emitter.rntrc), source: SOURCE.emitter } : null,
    },
    ...partyFields("remetente", "sender", "remetente"),
    ...partyFields("destinatario", "recipient", "destinatario"),
    {
      key: "tomador.documento",
      label: "CNPJ ou CPF do tomador",
      group: "tomador",
      kind: "taxId",
      editable: true,
      required: true,
      when: (values) => values.tomador === "outros",
      auto: (c) =>
        c.billingPartner?.taxId
          ? { value: normalizeTaxId(c.billingPartner.taxId), source: SOURCE.billing }
          : null,
    },
    {
      key: "tomador.nome",
      label: "Nome do tomador",
      group: "tomador",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      when: (values) => values.tomador === "outros",
      auto: (c) =>
        c.billingPartner?.name ? { value: c.billingPartner.name, source: SOURCE.billing } : null,
    },
    ...tomadorAddressFields(),
    {
      key: "valor_total",
      label: "Valor total da prestação",
      group: "valores",
      kind: "money",
      editable: true,
      required: true,
      auto: (c) =>
        c.freight.freightValue && c.freight.freightValue > 0
          ? { value: c.freight.freightValue, source: "Valor do frete" }
          : null,
    },
    {
      key: "valor_receber",
      label: "Valor a receber",
      group: "valores",
      kind: "money",
      editable: true,
      required: true,
      auto: (_c, values) =>
        typeof values.valor_total === "number"
          ? { value: values.valor_total, source: "Igual ao valor total" }
          : null,
    },
    {
      key: "icms.situacao",
      label: "Situação tributária do ICMS",
      group: "valores",
      kind: "select",
      options: ICMS_OPTIONS,
      editable: true,
      required: true,
      hint: "Sugestão pelo regime da empresa e pela alíquota da rota; confirme com o contador.",
      auto: (c) => {
        const regime = c.emitter?.taxRegime;
        if (regime === "1" || regime === "4") {
          return { value: "90_simples_nacional", source: "Regime: Simples Nacional" };
        }
        if ((regime === "2" || regime === "3") && (c.operation.taxRate ?? 0) > 0) {
          return { value: "00", source: "Regime normal com alíquota na rota" };
        }
        return null;
      },
    },
    {
      key: "icms.aliquota",
      label: "Alíquota do ICMS (%)",
      group: "valores",
      kind: "percent",
      editable: true,
      required: true,
      when: icmsWithTax,
      auto: (c) =>
        (c.operation.taxRate ?? 0) > 0
          ? { value: c.operation.taxRate as number, source: "Alíquota da rota do frete" }
          : null,
    },
    {
      key: "icms.reducao",
      label: "Redução da base de cálculo (%)",
      group: "valores",
      kind: "percent",
      editable: true,
      required: true,
      hint: "Percentual da redução prevista na legislação da UF.",
      when: (values) => values["icms.situacao"] === "20",
      auto: () => null,
    },
    {
      key: "icms.base_calculo",
      label: "Base de cálculo do ICMS",
      group: "valores",
      kind: "money",
      editable: true,
      required: true,
      when: icmsWithTax,
      auto: (_c, values) => {
        if (typeof values.valor_total !== "number") return null;
        const reduction = values["icms.reducao"];
        if (values["icms.situacao"] === "20" && typeof reduction === "number") {
          return {
            value: Math.round(values.valor_total * (100 - reduction)) / 100,
            source: "Valor total menos a redução",
          };
        }
        return { value: values.valor_total, source: "Valor total da prestação" };
      },
    },
    {
      key: "icms.valor",
      label: "Valor do ICMS",
      group: "valores",
      kind: "money",
      editable: true,
      required: true,
      when: icmsWithTax,
      auto: (_c, values) => {
        const base = values["icms.base_calculo"];
        const rate = values["icms.aliquota"];
        if (typeof base !== "number" || typeof rate !== "number") return null;
        return { value: Math.round(base * rate) / 100, source: "Base × alíquota" };
      },
    },
    ...ibsCbsFields(),
    {
      key: "carga.valor",
      label: "Valor da carga",
      group: "carga",
      kind: "money",
      editable: true,
      required: true,
      auto: cargoValue,
    },
    {
      key: "carga.produto_predominante",
      label: "Produto predominante",
      group: "carga",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: mainProduct,
    },
    {
      key: "carga.quantidade",
      label: "Quantidade da carga",
      group: "carga",
      kind: "decimal",
      editable: true,
      required: true,
      auto: cargoWeight,
    },
    {
      key: "carga.unidade",
      label: "Unidade da quantidade",
      group: "carga",
      kind: "select",
      options: UNIT_OPTIONS,
      editable: true,
      required: true,
      auto: (c) => (cargoWeight(c) ? { value: "01", source: "Peso bruto das NF-e em kg" } : null),
    },
    {
      key: "documentos.nfe",
      label: "Chaves das NF-e",
      group: "documentos",
      kind: "keys",
      editable: false,
      required: true,
      hint: "Só as NF-e aprovadas na conferência entram no CT-e.",
      auto: nfeKeys,
    },
    {
      key: "observacao",
      label: "Observações",
      group: "observacoes",
      kind: "text",
      maxLength: 500,
      editable: true,
      required: false,
      hint: "Sai no DACTE. Pode ser corrigida depois por carta de correção.",
      auto: () => null,
    },
  ];
}

/** ICMS com base, aliquota e valor: tributacao normal, reducao, ST, outros e outra UF. */
const ICMS_WITH_TAX = new Set(["00", "20", "60", "90", "90_outra_uf"]);

function icmsWithTax(values: Record<string, DraftValue>) {
  return ICMS_WITH_TAX.has(String(values["icms.situacao"] ?? ""));
}

function tomadorAddressFields(): DraftFieldSpec[] {
  const outros = (values: Record<string, DraftValue>) => values.tomador === "outros";
  const field = (
    key: string,
    label: string,
    kind: DraftFieldSpec["kind"],
    required: boolean,
    maxLength?: number,
  ): DraftFieldSpec => ({
    key: `tomador.${key}`,
    label,
    group: "tomador",
    kind,
    maxLength,
    editable: true,
    required,
    when: outros,
    auto: () => null,
  });
  return [
    field("ie", "Inscrição estadual do tomador", "stateRegistration", false),
    field("logradouro", "Logradouro do tomador", "text", true, 60),
    field("numero", "Número", "text", true, 60),
    field("bairro", "Bairro", "text", true, 60),
    field("cep", "CEP", "postalCode", true),
    field("municipio", "Município", "municipality", true),
    field("telefone", "Telefone", "text", false, 14),
  ];
}

// IBS e CBS (reforma tributaria, LC 214/2025). Em 2026 a SEFAZ aceita o CT-e sem o grupo; quando o
// contador indicar a situacao tributaria, o CT-e leva base, aliquotas e valores. As aliquotas
// sugeridas sao as de teste de 2026 (CBS 0,9% e IBS estadual 0,1%).
function ibsCbsFields(): DraftFieldSpec[] {
  const filled = (values: Record<string, DraftValue>) => !!values["ibs_cbs.situacao"];
  const testRate = (value: number) => () => ({
    value,
    source: "Alíquota de teste de 2026 · confirme com o contador",
  });
  return [
    {
      key: "ibs_cbs.situacao",
      label: "Situação tributária do IBS e CBS",
      group: "reforma",
      kind: "text",
      maxLength: 3,
      pattern: { regex: /^\d{3}$/, message: "O código tem 3 números (ex.: 000)." },
      editable: true,
      required: false,
      hint: "Deixe em branco se o contador não indicou. Com o código, o CT-e leva o grupo IBS e CBS.",
      auto: () => null,
    },
    {
      key: "ibs_cbs.classificacao",
      label: "Classificação tributária",
      group: "reforma",
      kind: "text",
      maxLength: 6,
      pattern: { regex: /^\d{6}$/, message: "O código tem 6 números (ex.: 000001)." },
      editable: true,
      required: true,
      when: filled,
      auto: () => null,
    },
    {
      key: "ibs_cbs.base_calculo",
      label: "Base de cálculo do IBS e CBS",
      group: "reforma",
      kind: "money",
      editable: true,
      required: true,
      when: filled,
      auto: (_c, values) =>
        typeof values.valor_total === "number"
          ? { value: values.valor_total, source: "Valor total da prestação" }
          : null,
    },
    {
      key: "ibs_cbs.ibs_uf_aliquota",
      label: "Alíquota do IBS estadual (%)",
      group: "reforma",
      kind: "percent",
      editable: true,
      required: true,
      when: filled,
      auto: testRate(0.1),
    },
    {
      key: "ibs_cbs.ibs_mun_aliquota",
      label: "Alíquota do IBS municipal (%)",
      group: "reforma",
      kind: "percent",
      editable: true,
      required: true,
      when: filled,
      auto: testRate(0),
    },
    {
      key: "ibs_cbs.cbs_aliquota",
      label: "Alíquota da CBS (%)",
      group: "reforma",
      kind: "percent",
      editable: true,
      required: true,
      when: filled,
      auto: testRate(0.9),
    },
  ];
}

// CIOT (declaracao da operacao na ANTT, DCS PEF v1.1) ---------------------------------------------

const CIOT_GROUPS: readonly DraftGroupSpec[] = [
  {
    id: "operacao",
    label: "Operação",
    description: "Contratado, contratante, valor e datas da viagem.",
  },
  { id: "rota", label: "Origem e destino" },
  { id: "veiculos", label: "Veículos" },
  { id: "carga", label: "Carga" },
  { id: "pagamento", label: "Pagamento do frete" },
  { id: "piso", label: "Piso mínimo" },
  // So na conferencia: o que o servidor acrescenta na hora do envio.
  { id: "envio", label: "Envio" },
];

export const CARGO_TYPE_ANTT = [
  { value: "1", label: "1 · Granel sólido" },
  { value: "2", label: "2 · Granel líquido" },
  { value: "3", label: "3 · Frigorificada ou aquecida" },
  { value: "4", label: "4 · Conteinerizada" },
  { value: "5", label: "5 · Carga geral" },
  { value: "6", label: "6 · Neogranel" },
  { value: "7", label: "7 · Perigosa (granel sólido)" },
  { value: "8", label: "8 · Perigosa (granel líquido)" },
  { value: "9", label: "9 · Perigosa (frigorificada ou aquecida)" },
  { value: "10", label: "10 · Perigosa (conteinerizada)" },
  { value: "11", label: "11 · Perigosa (carga geral)" },
  { value: "12", label: "12 · Granel pressurizada" },
] as const;

const YES_NO = [
  { value: "nao", label: "Não" },
  { value: "sim", label: "Sim" },
] as const;

/** Conta corrente, poupanca e conta pagamento: banco, agencia e conta (DCS, regras B92 e B99). */
const BANK_PAYMENT = new Set(["2", "3", "4"]);

function dateOnly(value: string | null | undefined) {
  if (!value) return null;
  // Ja e um dia (sem hora): vale como esta, sem passar pelo fuso.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // Data no fuso de Brasilia (UTC-3), como a ANTT espera.
  const local = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

function ciotFields(context: DocumentContext): DraftFieldSpec[] {
  const trailerAxles: DraftFieldSpec[] = context.trailers.map((_, index) => ({
    key: `reboque_${index + 1}.eixos`,
    label: `Eixos da carreta ${index + 1}`,
    group: "veiculos",
    kind: "integer",
    editable: true,
    required: true,
    auto: (c) => {
      const unit = c.trailers[index];
      return unit?.axles
        ? { value: unit.axles, source: `Cadastro da carreta ${normalizePlate(unit.plate)}` }
        : null;
    },
  }));
  const trailerPlates: DraftFieldSpec[] = context.trailers.map((_, index) => ({
    key: `reboque_${index + 1}.placa`,
    label: `Placa da carreta ${index + 1}`,
    group: "veiculos",
    kind: "plate",
    editable: true,
    required: true,
    auto: (c) => {
      const unit = c.trailers[index];
      return unit?.plate
        ? { value: normalizePlate(unit.plate), source: "Cadastro da carreta" }
        : null;
    },
  }));
  return [
    {
      key: "tipo_operacao",
      label: "Tipo de operação",
      group: "operacao",
      kind: "select",
      options: [
        { value: "1", label: "1 · Carga lotação" },
        { value: "2", label: "2 · Carga fracionada" },
      ],
      editable: true,
      required: true,
      hint: "Lotação: a carga ocupa o veículo de um contratante só.",
      auto: () => ({ value: "1", source: "Padrão: carga lotação" }),
    },
    {
      key: "contratado.documento",
      label: "CNPJ do contratado (transportadora)",
      group: "operacao",
      kind: "cnpj",
      editable: false,
      required: true,
      auto: (c) => (c.emitter ? { value: c.emitter.cnpj, source: SOURCE.emitter } : null),
    },
    {
      key: "contratado.rntrc",
      label: "RNTRC do contratado",
      group: "operacao",
      kind: "text",
      editable: false,
      required: true,
      auto: (c) =>
        c.emitter?.rntrc ? { value: rntrcForAntt(c.emitter.rntrc), source: SOURCE.emitter } : null,
    },
    {
      key: "contratante.documento",
      label: "CNPJ ou CPF do contratante",
      group: "operacao",
      kind: "taxId",
      editable: true,
      required: true,
      hint: "Quem contrata o frete: o tomador (CIF: remetente; FOB: destinatário).",
      auto: (c) => {
        const tomador = paymentTomador(c);
        if (!tomador) return null;
        const party = tomador.value === "remetente" ? c.sender : c.recipient;
        return party?.taxId
          ? {
              value: normalizeTaxId(party.taxId),
              source: tomador.value === "remetente" ? SOURCE.sender : SOURCE.recipient,
            }
          : null;
      },
    },
    {
      key: "destinatario.documento",
      label: "CNPJ ou CPF do destinatário",
      group: "operacao",
      kind: "taxId",
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          "recipient",
          (p) => text(normalizeTaxId(p.taxId)),
          (p) => text(normalizeTaxId(p.taxId)),
        ),
    },
    {
      key: "valor_frete",
      label: "Valor do frete",
      group: "operacao",
      kind: "money",
      editable: true,
      required: true,
      auto: (c) =>
        c.freight.freightValue && c.freight.freightValue > 0
          ? { value: c.freight.freightValue, source: "Valor do frete" }
          : null,
    },
    {
      key: "data_inicio",
      label: "Início da viagem",
      group: "operacao",
      kind: "date",
      editable: true,
      required: true,
      auto: (c) => {
        const loaded = dateOnly(c.operation.loadedAt);
        if (loaded) return { value: loaded, source: "Data do carregamento" };
        const started = dateOnly(c.operation.startedAt);
        return started ? { value: started, source: "Início do frete" } : null;
      },
    },
    {
      key: "data_fim",
      label: "Fim previsto da viagem",
      group: "operacao",
      kind: "date",
      editable: true,
      required: true,
      auto: () => null,
    },
    {
      key: "origem.municipio",
      label: "Município de origem",
      group: "rota",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "sender", municipalityOf, nfeMunicipality),
    },
    {
      key: "origem.cep",
      label: "CEP de origem",
      group: "rota",
      kind: "postalCode",
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          "sender",
          (p) => text(onlyDigits(p.postalCode)),
          (p) => text(onlyDigits(p.postalCode)),
        ),
    },
    {
      key: "destino.municipio",
      label: "Município de destino",
      group: "rota",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "recipient", municipalityOf, nfeMunicipality),
    },
    {
      key: "destino.cep",
      label: "CEP de destino",
      group: "rota",
      kind: "postalCode",
      editable: true,
      required: true,
      auto: (c) =>
        partyAuto(
          c,
          "recipient",
          (p) => text(onlyDigits(p.postalCode)),
          (p) => text(onlyDigits(p.postalCode)),
        ),
    },
    {
      key: "distancia_km",
      label: "Distância percorrida (km)",
      group: "rota",
      kind: "integer",
      editable: true,
      required: true,
      hint: "Usada no piso mínimo da ANTT.",
      auto: () => null,
    },
    {
      key: "veiculo.placa",
      label: "Placa do cavalo",
      group: "veiculos",
      kind: "plate",
      editable: true,
      required: true,
      auto: (c) =>
        c.vehicle?.plate
          ? { value: normalizePlate(c.vehicle.plate), source: SOURCE.vehicle }
          : null,
    },
    {
      key: "veiculo.eixos",
      label: "Eixos do cavalo",
      group: "veiculos",
      kind: "integer",
      editable: true,
      required: true,
      auto: (c) => (c.vehicle?.axles ? { value: c.vehicle.axles, source: SOURCE.vehicle } : null),
    },
    ...trailerPlates,
    ...trailerAxles,
    {
      key: "carga.natureza",
      label: "Código da natureza da carga",
      group: "carga",
      kind: "text",
      maxLength: 4,
      editable: true,
      required: true,
      hint: "Código de 4 dígitos da tabela de natureza de carga da ANTT.",
      auto: () => null,
    },
    {
      key: "carga.tipo",
      label: "Tipo de carga",
      group: "carga",
      kind: "select",
      options: CARGO_TYPE_ANTT,
      editable: true,
      required: true,
      auto: () => null,
    },
    {
      key: "carga.peso_kg",
      label: "Peso da carga (kg)",
      group: "carga",
      kind: "decimal",
      editable: true,
      required: true,
      auto: cargoWeight,
    },
    {
      key: "carga.contratantes_frac",
      label: "Contratantes da carga fracionada",
      group: "carga",
      kind: "taxIdList",
      editable: true,
      required: true,
      hint: "CPF ou CNPJ de cada contratante da carga, separados por vírgula (não repita o contratante da operação).",
      when: (values) => values.tipo_operacao === "2",
      auto: () => null,
    },
    {
      key: "pagamento.tipo",
      label: "Meio de pagamento",
      group: "pagamento",
      kind: "select",
      // Cartao pre-pago (1) so com certificado de instituicao de pagamento (DCS, regra B118).
      options: [
        { value: "2", label: "2 · Conta corrente" },
        { value: "3", label: "3 · Conta poupança" },
        { value: "4", label: "4 · Conta pagamento" },
        { value: "5", label: "5 · Outros" },
        { value: "6", label: "6 · Pix" },
      ],
      editable: true,
      required: true,
      auto: () => null,
    },
    {
      key: "pagamento.banco",
      label: "Código do banco",
      group: "pagamento",
      kind: "text",
      maxLength: 3,
      pattern: { regex: /^\d{3}$/, message: "Use o código de 3 números do banco." },
      editable: true,
      required: true,
      when: (values) => BANK_PAYMENT.has(String(values["pagamento.tipo"] ?? "")),
      auto: () => null,
    },
    {
      key: "pagamento.agencia",
      label: "Agência",
      group: "pagamento",
      kind: "text",
      maxLength: 10,
      pattern: { regex: /^[0-9A-Za-z-]{1,10}$/, message: "Use só números, letras e hífen." },
      editable: true,
      required: true,
      when: (values) => BANK_PAYMENT.has(String(values["pagamento.tipo"] ?? "")),
      auto: () => null,
    },
    {
      key: "pagamento.conta",
      label: "Conta",
      group: "pagamento",
      kind: "text",
      maxLength: 20,
      pattern: { regex: /^[0-9A-Za-z-]{1,20}$/, message: "Use só números, letras e hífen." },
      editable: true,
      required: true,
      when: (values) => BANK_PAYMENT.has(String(values["pagamento.tipo"] ?? "")),
      auto: () => null,
    },
    {
      key: "pagamento.chave_pix",
      label: "Chave Pix",
      group: "pagamento",
      kind: "text",
      maxLength: 77,
      editable: true,
      required: true,
      when: (values) => values["pagamento.tipo"] === "6",
      auto: () => null,
    },
    {
      key: "pagamento.identificador_pix",
      label: "Identificador do Pix",
      group: "pagamento",
      kind: "text",
      maxLength: 32,
      pattern: {
        regex: /^[0-9A-Za-z]{1,32}$/,
        message: "Use só letras e números (até 32).",
      },
      editable: true,
      required: true,
      hint: "Identificador da transação Pix do pagamento do frete.",
      when: (values) => values["pagamento.tipo"] === "6",
      auto: () => null,
    },
    {
      key: "pagamento.codigo",
      label: "Código do pagamento",
      group: "pagamento",
      kind: "text",
      maxLength: 50,
      editable: true,
      required: false,
      hint: "Opcional: boleto, depósito ou outra referência do pagamento.",
      auto: () => null,
    },
    {
      key: "pagamento.indicador",
      label: "Pagamento à vista ou a prazo",
      group: "pagamento",
      kind: "select",
      options: [
        { value: "0", label: "À vista" },
        { value: "1", label: "A prazo" },
      ],
      editable: true,
      required: true,
      auto: (c) =>
        c.operation.paymentTermDays === null || c.operation.paymentTermDays === undefined
          ? null
          : {
              value: c.operation.paymentTermDays > 0 ? "1" : "0",
              source: `Prazo de pagamento do frete (${c.operation.paymentTermDays} dias)`,
            },
    },
    {
      key: "pagamento.vencimento",
      label: "Vencimento da parcela",
      group: "pagamento",
      kind: "date",
      editable: true,
      required: true,
      when: (values) => values["pagamento.indicador"] === "1",
      auto: (c, values) => {
        const start = typeof values.data_inicio === "string" ? values.data_inicio : null;
        const days = c.operation.paymentTermDays;
        if (!start || !days || days <= 0) return null;
        const due = new Date(`${start}T12:00:00Z`);
        due.setUTCDate(due.getUTCDate() + days);
        return {
          value: due.toISOString().slice(0, 10),
          source: `Início da viagem + prazo de ${days} dias`,
        };
      },
    },
    {
      key: "pagamento.valor_parcela",
      label: "Valor da parcela",
      group: "pagamento",
      kind: "money",
      editable: true,
      required: true,
      when: (values) => values["pagamento.indicador"] === "1",
      auto: (_c, values) =>
        typeof values.valor_frete === "number" && values.valor_frete > 0
          ? { value: values.valor_frete, source: "Valor do frete (parcela única)" }
          : null,
    },
    {
      key: "pagamento.creditado",
      label: "CNPJ ou CPF de quem recebe",
      group: "pagamento",
      kind: "taxId",
      editable: true,
      required: true,
      auto: (c) => (c.emitter ? { value: c.emitter.cnpj, source: SOURCE.emitter } : null),
    },
    {
      key: "piso.eixos",
      label: "Número de eixos da composição",
      group: "piso",
      kind: "integer",
      editable: true,
      required: true,
      auto: (_c, values) => {
        const keys = Object.keys(values).filter((key) => key.endsWith(".eixos"));
        const total = keys.reduce(
          (sum, key) => sum + (typeof values[key] === "number" ? (values[key] as number) : 0),
          0,
        );
        return total > 0 ? { value: total, source: "Soma dos eixos dos veículos" } : null;
      },
    },
    {
      key: "piso.alto_desempenho",
      label: "Veículo de alto desempenho",
      group: "piso",
      kind: "select",
      options: YES_NO,
      editable: true,
      required: true,
      auto: () => ({ value: "nao", source: "Padrão" }),
    },
    {
      key: "piso.retorno_vazio",
      label: "Retorno vazio",
      group: "piso",
      kind: "select",
      options: YES_NO,
      editable: true,
      required: true,
      auto: () => ({ value: "nao", source: "Padrão" }),
    },
  ];
}

// MDF-e --------------------------------------------------------------------------------------------

const MDFE_GROUPS: readonly DraftGroupSpec[] = [
  { id: "percurso", label: "Percurso" },
  {
    id: "emitente",
    label: "Emitente",
    description: "Vem do Central; muda só na aba Fiscal do cliente.",
  },
  { id: "veiculo", label: "Veículo de tração" },
  { id: "reboques", label: "Carretas" },
  { id: "condutor", label: "Condutor" },
  { id: "carga", label: "Carga" },
  { id: "seguro", label: "Seguro da carga" },
  {
    id: "contratante",
    label: "Contratante",
    description: "Quem contrata o frete: o tomador (CIF: remetente; FOB: destinatário).",
  },
  {
    id: "pagamento",
    label: "Pagamento do frete",
    description: "A SEFAZ pede o pagamento no MDF-e de carga lotação da transportadora.",
  },
  { id: "documentos", label: "Documentos e CIOT" },
  // So na conferencia: o que o servidor acrescenta na hora do envio.
  { id: "envio", label: "Envio" },
];

export const MDFE_CARGO_TYPE = [
  { value: "01", label: "01 · Granel sólido" },
  { value: "02", label: "02 · Granel líquido" },
  { value: "03", label: "03 · Frigorificada" },
  { value: "04", label: "04 · Conteinerizada" },
  { value: "05", label: "05 · Carga geral" },
  { value: "06", label: "06 · Neogranel" },
  { value: "07", label: "07 · Perigosa (granel sólido)" },
  { value: "08", label: "08 · Perigosa (granel líquido)" },
  { value: "09", label: "09 · Perigosa (frigorificada)" },
  { value: "10", label: "10 · Perigosa (conteinerizada)" },
  { value: "11", label: "11 · Perigosa (carga geral)" },
  { value: "12", label: "12 · Granel pressurizada" },
] as const;

function liveDocument(
  context: DocumentContext,
  docType: "cte" | "ciot",
  statuses: readonly string[],
) {
  return context.documents.filter(
    (item) => item.docType === docType && statuses.includes(item.status),
  );
}

/**
 * Tipo do emitente (D66): 1, prestador de servico de transporte, quando o frete tem CT-e (o MDF-e
 * lista so CT-e, regra F14); 2, carga propria, quando o CT-e foi dispensado (lista as NF-e).
 */
export function mdfeIssuerType(context: DocumentContext): "1" | "2" {
  return context.freight.requirements?.cte === false ? "2" : "1";
}

/** Chaves dos CT-e autorizados do frete (o MDF-e da transportadora lista so estes). */
export function mdfeCteKeys(context: DocumentContext): string[] {
  return liveDocument(context, "cte", ["autorizado"])
    .map((item) => item.accessKey)
    .filter((key): key is string => !!key);
}

/**
 * Carga lotacao: um so documento no MDF-e (regras F55, F55a e F55b). O frete tem um CT-e, entao o
 * MDF-e da transportadora e sempre lotacao; o de carga propria depende das NF-e aprovadas.
 */
export function mdfeLotacao(context: DocumentContext): boolean {
  if (mdfeIssuerType(context) === "1") return true;
  return approved(context).filter((item) => item.accessKey).length <= 1;
}

/** CIOT exigido no frete (o MDF-e leva o codigo no infCIOT). */
function mdfeCiotRequired(context: DocumentContext) {
  return context.freight.requirements?.ciot !== false;
}

function historyText(record: Record<string, unknown> | null | undefined, key: string) {
  const value = record?.[key];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * MDF-e de onde vem o seguro ou o pagamento (D67): o seguro do ultimo autorizado; o pagamento do
 * ultimo autorizado que tem pagamento, porque a carga propria sai sem ele (D66).
 */
function lastMdfeFor(context: DocumentContext, part: "seguro" | "pagamento") {
  const history = context.mdfeHistory;
  if (part === "pagamento" && history?.lastPayment) return history.lastPayment;
  return history?.last ?? null;
}

/** Valor do ultimo MDF-e autorizado do cliente (seguro e dados bancarios se repetem, D67). */
function fromLastMdfe(
  part: "seguro" | "pagamento",
  key: string,
  normalize: (value: string) => string | null = (value) => value,
) {
  return (context: DocumentContext): AutoValue | null => {
    const last = lastMdfeFor(context, part);
    const raw = historyText(
      part === "seguro" ? context.mdfeHistory?.last?.seguro : last?.pagamento,
      key,
    );
    const value = raw ? normalize(raw) : null;
    if (!value) return null;
    return {
      value,
      source: last?.number
        ? `Último MDF-e autorizado (nº ${last.number})`
        : "Último MDF-e autorizado",
    };
  };
}

function paymentMeansFromLast(context: DocumentContext): AutoValue | null {
  const last = lastMdfeFor(context, "pagamento");
  const payment = last?.pagamento;
  const value = historyText(payment, "numero_banco")
    ? "banco"
    : historyText(payment, "cnpj_instituicao_pagamento")
      ? "ipef"
      : historyText(payment, "pix")
        ? "pix"
        : null;
  return value
    ? {
        value,
        source: last?.number
          ? `Último MDF-e autorizado (nº ${last.number})`
          : "Último MDF-e autorizado",
      }
    : null;
}

/** NCM do item principal (maior valor) das NF-e aprovadas. */
function mainNcm(context: DocumentContext): AutoValue | null {
  let best: { ncm: string; value: number; number: string | null } | null = null;
  for (const item of approved(context)) {
    const main = item.nfe?.items?.main;
    const ncm = onlyDigits(main?.ncm ?? "");
    if (/^\d{8}$/.test(ncm) && (!best || (main?.value ?? 0) > best.value)) {
      best = { ncm, value: main?.value ?? 0, number: item.number };
    }
  }
  return best
    ? { value: best.ncm, source: `NF-e ${best.number ?? ""} · item principal`.trim() }
    : null;
}

/** Tipo de carga ja escolhido no rascunho do CIOT (mesma tabela da ANTT, com dois digitos). */
function cargoTypeFromCiot(context: DocumentContext): AutoValue | null {
  const value = context.drafts.ciot?.["carga.tipo"]?.value;
  const code = typeof value === "string" && /^\d{1,2}$/.test(value) ? value.padStart(2, "0") : null;
  return code && MDFE_CARGO_TYPE.some((item) => item.value === code)
    ? { value: code, source: "Rascunho do CIOT" }
    : null;
}

/** Valor do contrato do frete: o valor da prestacao do CT-e autorizado, ou o valor do frete. */
function contractValue(context: DocumentContext): AutoValue | null {
  const cte = liveDocument(context, "cte", ["autorizado"]).find(
    (item) => typeof item.value === "number" && item.value > 0,
  );
  if (cte?.value) {
    return {
      value: Math.round(cte.value * 100) / 100,
      source: cte.number ? `CT-e nº ${cte.number}` : "CT-e autorizado",
    };
  }
  return context.freight.freightValue && context.freight.freightValue > 0
    ? { value: context.freight.freightValue, source: "Valor do frete" }
    : null;
}

function tomadorParty(context: DocumentContext) {
  const tomador = paymentTomador(context);
  if (!tomador) return null;
  return {
    party: tomador.value === "remetente" ? context.sender : context.recipient,
    source: tomador.value === "remetente" ? SOURCE.sender : SOURCE.recipient,
  };
}

const OWNER_KIND_OPTIONS = [
  { value: "0", label: "0 · TAC agregado" },
  { value: "1", label: "1 · TAC independente" },
  { value: "2", label: "2 · Outros (empresa)" },
] as const;

const OWNER_KIND_CODE: Record<string, string> = {
  tac_agregado: "0",
  tac_independente: "1",
  outros: "2",
};

function mdfeFields(context: DocumentContext): DraftFieldSpec[] {
  const trailers = context.trailers.flatMap((_, index) =>
    unitFields(
      `reboque_${index + 1}`,
      trailerUnit(index),
      `da carreta ${index + 1}`,
      "reboques",
      false,
    ),
  );
  const ownerFields: DraftFieldSpec[] =
    context.vehicle?.ownership === "terceiro"
      ? [
          {
            key: "veiculo.proprietario.documento",
            label: "CNPJ ou CPF do proprietário",
            group: "veiculo",
            kind: "taxId",
            editable: true,
            required: true,
            auto: (c) =>
              c.vehicle?.owner?.taxId
                ? {
                    value: normalizeTaxId(c.vehicle.owner.taxId),
                    source: "Cadastro do proprietário",
                  }
                : null,
          },
          {
            key: "veiculo.proprietario.nome",
            label: "Nome do proprietário",
            group: "veiculo",
            kind: "text",
            maxLength: 60,
            editable: true,
            required: true,
            auto: (c) =>
              c.vehicle?.owner?.name
                ? { value: c.vehicle.owner.name, source: "Cadastro do proprietário" }
                : null,
          },
          {
            key: "veiculo.proprietario.rntrc",
            label: "RNTRC do proprietário",
            group: "veiculo",
            kind: "text",
            maxLength: 9,
            editable: true,
            required: true,
            auto: (c) =>
              c.vehicle?.owner?.rntrc
                ? { value: rntrcForCte(c.vehicle.owner.rntrc), source: "Cadastro do proprietário" }
                : null,
          },
          {
            key: "veiculo.proprietario.ie",
            label: "Inscrição estadual do proprietário",
            group: "veiculo",
            kind: "stateRegistration",
            editable: true,
            required: false,
            hint: 'Vazio ou "ISENTO" quando o proprietário não tem inscrição.',
            auto: (c) => {
              const ie = normalizeStateRegistration(c.vehicle?.owner?.stateRegistration);
              return ie ? { value: ie, source: "Cadastro do proprietário" } : null;
            },
          },
          {
            key: "veiculo.proprietario.uf",
            label: "UF do proprietário",
            group: "veiculo",
            kind: "uf",
            editable: true,
            required: true,
            auto: (c) =>
              c.vehicle?.owner?.uf
                ? { value: c.vehicle.owner.uf.toUpperCase(), source: "Cadastro do proprietário" }
                : null,
          },
          {
            key: "veiculo.proprietario.tipo",
            label: "Tipo do proprietário",
            group: "veiculo",
            kind: "select",
            options: OWNER_KIND_OPTIONS,
            editable: true,
            required: true,
            auto: (c) => {
              const code = OWNER_KIND_CODE[c.vehicle?.owner?.ownerKind ?? ""];
              return code ? { value: code, source: "Cadastro do proprietário" } : null;
            },
          },
        ]
      : [];
  return [
    {
      key: "tipo_emitente",
      label: "Tipo do emitente",
      group: "emitente",
      kind: "select",
      options: [
        { value: "1", label: "1 · Prestador de serviço de transporte" },
        { value: "2", label: "2 · Transporte de carga própria" },
      ],
      editable: false,
      required: true,
      hint: "Com CT-e, o MDF-e lista os CT-e; sem CT-e (carga própria), lista as NF-e.",
      auto: (c) =>
        mdfeIssuerType(c) === "1"
          ? { value: "1", source: "Frete com CT-e" }
          : { value: "2", source: "CT-e dispensado no frete" },
    },
    {
      key: "municipio_carregamento",
      label: "Município de carregamento",
      group: "percurso",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "sender", municipalityOf, nfeMunicipality),
    },
    {
      key: "municipio_descarregamento",
      label: "Município de descarregamento",
      group: "percurso",
      kind: "municipality",
      editable: true,
      required: true,
      auto: (c) => partyAuto(c, "recipient", municipalityOf, nfeMunicipality),
    },
    {
      key: "uf_inicio",
      label: "UF de início",
      group: "percurso",
      kind: "uf",
      editable: true,
      required: true,
      auto: (_c, values) => {
        const uf = municipalityUf(values.municipio_carregamento);
        return uf ? { value: uf, source: "Município de carregamento" } : null;
      },
    },
    {
      key: "uf_fim",
      label: "UF de fim",
      group: "percurso",
      kind: "uf",
      editable: true,
      required: true,
      auto: (_c, values) => {
        const uf = municipalityUf(values.municipio_descarregamento);
        return uf ? { value: uf, source: "Município de descarregamento" } : null;
      },
    },
    {
      key: "percurso_ufs",
      label: "UFs do percurso",
      group: "percurso",
      kind: "ufList",
      editable: true,
      required: false,
      hint: "UFs entre o início e o fim, na ordem da viagem. Vazio se não passar por outra UF.",
      auto: () => null,
    },
    ...emitterFields("emitente"),
    ...unitFields("veiculo", (c) => c.vehicle, "do cavalo", "veiculo", true),
    ...ownerFields,
    ...trailers,
    {
      key: "condutor.nome",
      label: "Nome do motorista",
      group: "condutor",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) => (c.driver?.name ? { value: c.driver.name, source: SOURCE.driver } : null),
    },
    {
      key: "condutor.cpf",
      label: "CPF do motorista",
      group: "condutor",
      kind: "cpf",
      editable: true,
      required: true,
      auto: (c) =>
        c.driver?.cpf ? { value: onlyDigits(c.driver.cpf), source: SOURCE.driver } : null,
    },
    {
      key: "carga.tipo",
      label: "Tipo de carga",
      group: "carga",
      kind: "select",
      options: MDFE_CARGO_TYPE,
      editable: true,
      required: true,
      auto: cargoTypeFromCiot,
    },
    {
      key: "carga.produto_predominante",
      label: "Produto predominante",
      group: "carga",
      kind: "text",
      maxLength: 120,
      editable: true,
      required: true,
      auto: mainProduct,
    },
    {
      key: "carga.valor",
      label: "Valor total da carga",
      group: "carga",
      kind: "money",
      editable: true,
      required: true,
      auto: cargoValue,
    },
    {
      key: "carga.peso_kg",
      label: "Peso bruto (kg)",
      group: "carga",
      kind: "decimal",
      editable: true,
      required: true,
      auto: cargoWeight,
    },
    {
      key: "carga.ncm",
      label: "NCM do produto predominante",
      group: "carga",
      kind: "text",
      maxLength: 8,
      pattern: { regex: /^\d{8}$/, message: "O NCM tem 8 números." },
      editable: true,
      required: true,
      hint: "Obrigatório no MDF-e de carga lotação (um documento só).",
      when: (_values, c) => mdfeLotacao(c),
      auto: mainNcm,
    },
    {
      key: "carga.cep_carregamento",
      label: "CEP do local de carregamento",
      group: "carga",
      kind: "postalCode",
      editable: true,
      required: true,
      when: (_values, c) => mdfeLotacao(c),
      auto: (c) =>
        partyAuto(
          c,
          "sender",
          (p) => text(onlyDigits(p.postalCode)),
          (p) => text(onlyDigits(p.postalCode)),
        ),
    },
    {
      key: "carga.cep_descarregamento",
      label: "CEP do local de descarregamento",
      group: "carga",
      kind: "postalCode",
      editable: true,
      required: true,
      when: (_values, c) => mdfeLotacao(c),
      auto: (c) =>
        partyAuto(
          c,
          "recipient",
          (p) => text(onlyDigits(p.postalCode)),
          (p) => text(onlyDigits(p.postalCode)),
        ),
    },
    {
      key: "seguro.responsavel",
      label: "Responsável pelo seguro",
      group: "seguro",
      kind: "select",
      options: [
        { value: "1", label: "Emitente do MDF-e" },
        { value: "2", label: "Contratante do serviço" },
      ],
      editable: true,
      required: true,
      auto: fromLastMdfe("seguro", "responsavel_seguro", (value) =>
        value === "1" || value === "2" ? value : null,
      ),
    },
    {
      key: "seguro.seguradora_cnpj",
      label: "CNPJ da seguradora",
      group: "seguro",
      kind: "cnpj",
      editable: true,
      required: true,
      auto: fromLastMdfe("seguro", "cnpj_seguradora", (value) => normalizeTaxId(value) || null),
    },
    {
      key: "seguro.seguradora_nome",
      label: "Nome da seguradora",
      group: "seguro",
      kind: "text",
      maxLength: 30,
      editable: true,
      required: true,
      auto: fromLastMdfe("seguro", "nome_seguradora"),
    },
    {
      key: "seguro.apolice",
      label: "Número da apólice",
      group: "seguro",
      kind: "text",
      maxLength: 20,
      editable: true,
      required: true,
      auto: fromLastMdfe("seguro", "numero_apolice"),
    },
    {
      key: "seguro.averbacao",
      label: "Número da averbação",
      group: "seguro",
      kind: "text",
      maxLength: 40,
      editable: true,
      required: true,
      hint: "Cada viagem tem a sua averbação, informada pela seguradora.",
      auto: () => null,
    },
    {
      key: "contratante.documento",
      label: "CNPJ ou CPF do contratante",
      group: "contratante",
      kind: "taxId",
      editable: true,
      required: true,
      auto: (c) => {
        const found = tomadorParty(c);
        return found?.party?.taxId
          ? { value: normalizeTaxId(found.party.taxId), source: found.source }
          : null;
      },
    },
    {
      key: "contratante.nome",
      label: "Nome do contratante",
      group: "contratante",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      auto: (c) => {
        const found = tomadorParty(c);
        const name = text(found?.party?.name);
        return name && found ? { value: name, source: found.source } : null;
      },
    },
    {
      key: "pagamento.valor_contrato",
      label: "Valor do contrato",
      group: "pagamento",
      kind: "money",
      editable: true,
      required: true,
      hint: "Vai como componente 04 (frete).",
      when: (values) => values.tipo_emitente === "1",
      auto: contractValue,
    },
    {
      key: "pagamento.forma",
      label: "Pagamento à vista ou a prazo",
      group: "pagamento",
      kind: "select",
      options: [
        { value: "0", label: "À vista" },
        { value: "1", label: "A prazo" },
      ],
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1",
      auto: (c) =>
        c.operation.paymentTermDays === null || c.operation.paymentTermDays === undefined
          ? null
          : {
              value: c.operation.paymentTermDays > 0 ? "1" : "0",
              source: `Prazo de pagamento do frete (${c.operation.paymentTermDays} dias)`,
            },
    },
    {
      key: "pagamento.vencimento",
      label: "Vencimento da parcela",
      group: "pagamento",
      kind: "date",
      editable: true,
      required: true,
      hint: "Não pode ser antes da emissão do MDF-e.",
      when: (values) => values.tipo_emitente === "1" && values["pagamento.forma"] === "1",
      auto: (c) => {
        const start = dateOnly(c.operation.loadedAt) ?? dateOnly(c.operation.startedAt);
        const days = c.operation.paymentTermDays;
        if (!start || !days || days <= 0) return null;
        const due = new Date(`${start}T12:00:00Z`);
        due.setUTCDate(due.getUTCDate() + days);
        return {
          value: due.toISOString().slice(0, 10),
          source: `Carregamento + prazo de ${days} dias`,
        };
      },
    },
    {
      key: "pagamento.meio",
      label: "Onde o frete é pago",
      group: "pagamento",
      kind: "select",
      options: [
        { value: "banco", label: "Banco e agência" },
        { value: "ipef", label: "Instituição de pagamento de frete (IPEF)" },
        { value: "pix", label: "Pix" },
      ],
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1",
      auto: paymentMeansFromLast,
    },
    {
      key: "pagamento.banco",
      label: "Código do banco",
      group: "pagamento",
      kind: "text",
      maxLength: 5,
      pattern: { regex: /^\d{3,5}$/, message: "Use o código do banco, com 3 a 5 números." },
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1" && values["pagamento.meio"] === "banco",
      auto: fromLastMdfe("pagamento", "numero_banco"),
    },
    {
      key: "pagamento.agencia",
      label: "Agência",
      group: "pagamento",
      kind: "text",
      maxLength: 10,
      pattern: { regex: /^[0-9A-Za-z-]{1,10}$/, message: "Use só números, letras e hífen." },
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1" && values["pagamento.meio"] === "banco",
      auto: fromLastMdfe("pagamento", "numero_agencia"),
    },
    {
      key: "pagamento.ipef_cnpj",
      label: "CNPJ da instituição de pagamento",
      group: "pagamento",
      kind: "cnpj",
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1" && values["pagamento.meio"] === "ipef",
      auto: fromLastMdfe(
        "pagamento",
        "cnpj_instituicao_pagamento",
        (value) => normalizeTaxId(value) || null,
      ),
    },
    {
      key: "pagamento.pix",
      label: "Chave Pix",
      group: "pagamento",
      kind: "text",
      maxLength: 60,
      editable: true,
      required: true,
      when: (values) => values.tipo_emitente === "1" && values["pagamento.meio"] === "pix",
      auto: fromLastMdfe("pagamento", "pix"),
    },
    {
      key: "documentos.cte",
      label: "Chaves dos CT-e",
      group: "documentos",
      kind: "keys",
      editable: false,
      required: false,
      hint: "Entram os CT-e autorizados deste frete.",
      when: (values) => values.tipo_emitente === "1",
      auto: (c) => {
        const keys = mdfeCteKeys(c);
        return keys.length ? { value: keys, source: "CT-e autorizado" } : null;
      },
    },
    {
      key: "documentos.nfe",
      label: "Chaves das NF-e",
      group: "documentos",
      kind: "keys",
      editable: false,
      required: false,
      hint: "Carga própria: o MDF-e lista as NF-e aprovadas.",
      when: (values) => values.tipo_emitente === "2",
      auto: nfeKeys,
    },
    {
      key: "ciot.codigo",
      label: "CIOT",
      group: "documentos",
      kind: "text",
      editable: false,
      required: false,
      hint: "Vem do CIOT gerado na ANTT ou registrado à mão.",
      when: (_values, c) => mdfeCiotRequired(c),
      auto: (c) => {
        const ciot = liveDocument(c, "ciot", ["gerado", "contingencia", "encerrado"]).find(
          (item) => item.ciotCode,
        );
        return ciot?.ciotCode ? { value: ciot.ciotCode, source: "CIOT do frete" } : null;
      },
    },
    {
      key: "ciot.responsavel",
      label: "Responsável pela geração do CIOT",
      group: "documentos",
      kind: "taxId",
      editable: false,
      required: false,
      hint: "CIOT gerado na ANTT pelo FrotaK: a empresa emitente. Registrado à mão: quem gerou.",
      when: (_values, c) => mdfeCiotRequired(c),
      auto: (c) => {
        const ciot = liveDocument(c, "ciot", ["gerado", "contingencia", "encerrado"]).find(
          (item) => item.ciotCode,
        );
        if (!ciot) return null;
        if (ciot.ciotResponsible) {
          return { value: normalizeTaxId(ciot.ciotResponsible), source: "CIOT registrado à mão" };
        }
        return c.emitter ? { value: c.emitter.cnpj, source: SOURCE.emitter } : null;
      },
    },
  ];
}

// Catalogo ---------------------------------------------------------------------------------------

export function draftCatalog(docType: DraftDocType, context: DocumentContext): DraftCatalog {
  if (docType === "cte") return { docType, groups: CTE_GROUPS, fields: cteFields() };
  if (docType === "ciot") return { docType, groups: CIOT_GROUPS, fields: ciotFields(context) };
  return { docType, groups: MDFE_GROUPS, fields: mdfeFields(context) };
}

/** Nome da secao do rascunho ("Operação"), para a conferencia nao mostrar o identificador. */
export function draftGroupLabel(docType: DraftDocType, group: string): string {
  const groups = docType === "cte" ? CTE_GROUPS : docType === "ciot" ? CIOT_GROUPS : MDFE_GROUPS;
  return groups.find((item) => item.id === group)?.label ?? group;
}

export type DraftAvailability = { available: true } | { available: false; reason: string };

/** Documento dispensado ou que nao se prepara aqui (CIOT de terceiro e registrado a mao, U2). */
export function draftAvailability(
  docType: DraftDocType,
  context: DocumentContext,
): DraftAvailability {
  if (context.freight.requirements?.[docType] === false) {
    return {
      available: false,
      reason: `O ${docType === "cte" ? "CT-e" : docType === "ciot" ? "CIOT" : "MDF-e"} foi dispensado neste frete.`,
    };
  }
  if (docType === "ciot") {
    const route = ciotRouteOf(context);
    if (route.mode === "not_required")
      return { available: false, reason: "Este frete não precisa de CIOT." };
    if (route.mode === "manual") return { available: false, reason: route.reason };
  }
  return { available: true };
}
