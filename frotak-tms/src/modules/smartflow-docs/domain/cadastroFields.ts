import {
  BODY_TYPES,
  OWNER_KINDS,
  WHEEL_TYPES,
  formatPostalCode,
  formatTaxId,
  isUf,
  isValidCpf,
  isValidPhone,
  isValidPostalCode,
  isValidRenavam,
  isValidRntrc,
  isValidStateRegistration,
  isValidTaxId,
  normalizeStateRegistration,
  normalizeTaxId,
  onlyDigits,
} from "@/modules/smartflow-docs/domain/fiscal";
import type {
  OwnerSnapshot,
  PartySnapshot,
  UnitSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";

// Campos fiscais de cada cadastro (D33) e as conferencias da tela de correcao. O banco repete as
// mesmas conferencias em public.smartflow_correct_cadastro; as chaves sao as do p_patch.

export type CadastroKind = "sender" | "recipient" | "driver" | "vehicle" | "trailer" | "owner";

export const CADASTRO_KIND_LABEL: Record<CadastroKind, string> = {
  sender: "Remetente",
  recipient: "Destinatário",
  driver: "Motorista",
  vehicle: "Veículo",
  trailer: "Carreta",
  owner: "Proprietário",
};

export type FieldInput =
  | "text"
  | "taxId"
  | "cpf"
  | "integer"
  | "decimal"
  | "select"
  | "uf"
  | "municipality"
  | "postalCode"
  | "phone"
  | "stateRegistration"
  | "renavam"
  | "rntrc"
  | "owner";

export interface CadastroField {
  key: string;
  label: string;
  input: FieldInput;
  required?: boolean;
  options?: readonly { code: string; label: string }[];
  placeholder?: string;
  maxLength?: number;
  min?: number;
  max?: number;
  hint?: string;
}

const PARTY_FIELDS: readonly CadastroField[] = [
  { key: "taxId", label: "CNPJ ou CPF", input: "taxId", required: true },
  {
    key: "stateRegistration",
    label: "Inscrição estadual",
    input: "stateRegistration",
    placeholder: "Somente números ou ISENTO",
  },
  { key: "street", label: "Logradouro", input: "text", required: true, maxLength: 255 },
  { key: "number", label: "Número", input: "text", maxLength: 60, placeholder: "S/N" },
  { key: "complement", label: "Complemento", input: "text", maxLength: 60 },
  { key: "district", label: "Bairro", input: "text", maxLength: 60 },
  { key: "postalCode", label: "CEP", input: "postalCode", placeholder: "00000-000" },
  { key: "ibgeCityCode", label: "Município (IBGE)", input: "municipality" },
  { key: "phone", label: "Telefone", input: "phone", placeholder: "(00) 0000-0000" },
];

function unitFields(withWheel: boolean): CadastroField[] {
  return [
    { key: "renavam", label: "RENAVAM", input: "renavam" },
    { key: "tareKg", label: "Tara (kg)", input: "integer", min: 1, max: 999999 },
    { key: "capacityKg", label: "Capacidade (kg)", input: "integer", min: 1, max: 999999 },
    { key: "capacityM3", label: "Capacidade (m³)", input: "decimal", min: 0, max: 1000 },
    ...(withWheel
      ? [
          {
            key: "wheelType",
            label: "Tipo de rodado",
            input: "select",
            options: WHEEL_TYPES,
          } as const,
        ]
      : []),
    { key: "bodyType", label: "Tipo de carroceria", input: "select", options: BODY_TYPES },
    { key: "licenseUf", label: "UF de licenciamento", input: "uf" },
    {
      key: "axles",
      label: "Eixos",
      input: "integer",
      min: 1,
      max: 20,
      hint: withWheel ? "A ANTT aceita de 2 a 4 no veículo trator." : "A ANTT aceita de 1 a 4.",
    },
    {
      key: "ownerId",
      label: "Proprietário",
      input: "owner",
      hint: "Obrigatório no MDF-e quando o veículo é de terceiro.",
    },
  ];
}

export const CADASTRO_FIELDS: Record<CadastroKind, readonly CadastroField[]> = {
  sender: PARTY_FIELDS,
  recipient: PARTY_FIELDS,
  driver: [{ key: "cpf", label: "CPF", input: "cpf", placeholder: "000.000.000-00" }],
  vehicle: unitFields(true),
  trailer: unitFields(false),
  owner: [
    { key: "taxId", label: "CPF ou CNPJ", input: "taxId", required: true },
    { key: "name", label: "Nome ou razão social", input: "text", required: true, maxLength: 60 },
    { key: "rntrc", label: "RNTRC", input: "rntrc", placeholder: "8 dígitos" },
    {
      key: "stateRegistration",
      label: "Inscrição estadual",
      input: "stateRegistration",
      placeholder: "Somente números ou ISENTO",
    },
    { key: "uf", label: "UF", input: "uf" },
    {
      key: "ownerKind",
      label: "Tipo de proprietário",
      input: "select",
      required: true,
      options: OWNER_KINDS,
    },
  ],
};

export function cadastroField(kind: CadastroKind, key: string) {
  return CADASTRO_FIELDS[kind].find((field) => field.key === key) ?? null;
}

export type FieldValues = Record<string, string>;

/** Mensagem do problema do campo, ou null quando esta certo (vazio so falha se for obrigatorio). */
export function validateField(field: CadastroField, raw: string): string | null {
  const value = raw.trim();
  if (!value) return field.required ? "Obrigatório." : null;
  switch (field.input) {
    case "taxId":
      return isValidTaxId(value) ? null : "CNPJ ou CPF não confere (dígito verificador).";
    case "cpf":
      return isValidCpf(value) ? null : "CPF não confere (dígito verificador).";
    case "stateRegistration":
      return isValidStateRegistration(value) ? null : "Use de 2 a 14 números, ou ISENTO.";
    case "postalCode":
      return isValidPostalCode(value) ? null : "O CEP tem 8 dígitos.";
    case "phone":
      return isValidPhone(value) ? null : "Telefone com DDD: 10 ou 11 dígitos.";
    case "renavam":
      return isValidRenavam(value) ? null : "RENAVAM não confere (dígito verificador).";
    case "rntrc":
      return isValidRntrc(value) ? null : "O RNTRC tem 8 dígitos (ou 9, começando com zero).";
    case "uf":
      return isUf(value.toUpperCase()) ? null : "UF inválida.";
    case "municipality":
      return /^\d{7}$/.test(value) ? null : "Escolha o município na lista.";
    case "select":
      return field.options?.some((option) => option.code === value) ? null : "Escolha uma opção.";
    case "owner":
      return /^[0-9a-f-]{36}$/i.test(value) ? null : "Escolha o proprietário.";
    case "integer": {
      if (!/^\d{1,6}$/.test(value)) return "Use somente números inteiros.";
      const number = Number(value);
      if (field.min !== undefined && number < field.min) return `Mínimo ${field.min}.`;
      if (field.max !== undefined && number > field.max) return `Máximo ${field.max}.`;
      return null;
    }
    case "decimal": {
      if (!/^\d{1,4}([.,]\d{1,2})?$/.test(value)) return "Use um número com até 2 casas.";
      const number = Number(value.replace(",", "."));
      if (field.max !== undefined && number > field.max) return `Máximo ${field.max}.`;
      return null;
    }
    default:
      return field.maxLength && value.length > field.maxLength
        ? `Até ${field.maxLength} caracteres.`
        : null;
  }
}

export function validateValues(kind: CadastroKind, values: FieldValues) {
  const problems: Record<string, string> = {};
  for (const field of CADASTRO_FIELDS[kind]) {
    const problem = validateField(field, values[field.key] ?? "");
    if (problem) problems[field.key] = problem;
  }
  return problems;
}

/** Forma comparavel: so muda o que o usuario mudou de verdade (mascara nao conta). */
function comparable(field: CadastroField, raw: string) {
  const value = raw.trim();
  switch (field.input) {
    case "taxId":
      return normalizeTaxId(value);
    case "stateRegistration":
      return normalizeStateRegistration(value);
    case "cpf":
    case "postalCode":
    case "phone":
    case "renavam":
    case "rntrc":
      return onlyDigits(value);
    case "uf":
      return value.toUpperCase();
    case "integer":
    case "decimal":
      return value ? String(Number(value.replace(",", "."))) : "";
    default:
      return value;
  }
}

/** Patch so com os campos alterados; vazio vira null (limpa o campo). */
export function buildPatch(
  kind: CadastroKind,
  stored: FieldValues,
  current: FieldValues,
): Record<string, string | null> {
  const patch: Record<string, string | null> = {};
  for (const field of CADASTRO_FIELDS[kind]) {
    const before = comparable(field, stored[field.key] ?? "");
    const after = comparable(field, current[field.key] ?? "");
    if (before !== after)
      patch[field.key] = after === "" ? null : (current[field.key] ?? "").trim();
  }
  return patch;
}

function text(value: string | number | null | undefined) {
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Valores do formulario a partir do cadastro. "stored" e o que esta gravado; "form" e o que a tela
 * mostra, com o municipio achado pelo nome ja escolhido (salvar grava o codigo do IBGE).
 */
export function partyValues(party: PartySnapshot): { stored: FieldValues; form: FieldValues } {
  const stored: FieldValues = {
    taxId: party.taxId ? formatTaxId(party.taxId) : "",
    stateRegistration: text(party.stateRegistration),
    street: text(party.street),
    number: text(party.number),
    complement: text(party.complement),
    district: text(party.district),
    postalCode: party.postalCode ? formatPostalCode(party.postalCode) : "",
    ibgeCityCode: party.municipality?.by === "code" ? party.municipality.code : "",
    phone: text(party.phone),
  };
  return { stored, form: { ...stored, ibgeCityCode: party.municipality?.code ?? "" } };
}

export function unitValues(unit: UnitSnapshot): FieldValues {
  return {
    renavam: text(unit.renavam),
    tareKg: text(unit.tareKg),
    capacityKg: text(unit.capacityKg),
    capacityM3: text(unit.capacityM3),
    wheelType: text(unit.wheelType),
    bodyType: text(unit.bodyType),
    licenseUf: text(unit.licenseUf),
    axles: text(unit.axles),
    ownerId: unit.owner?.id ?? "",
  };
}

export function ownerValues(owner: OwnerSnapshot | null): FieldValues {
  return {
    taxId: owner?.taxId ? formatTaxId(owner.taxId) : "",
    name: text(owner?.name),
    rntrc: text(owner?.rntrc),
    stateRegistration: text(owner?.stateRegistration),
    uf: text(owner?.uf),
    ownerKind: owner?.ownerKind ?? "tac_independente",
  };
}

export function driverValues(driver: { cpf: string | null }): FieldValues {
  return { cpf: driver.cpf ? formatTaxId(driver.cpf) : "" };
}
