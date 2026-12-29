// Regras puras dos dados fiscais (Onda 2, D33): documento, placa, RENAVAM, RNTRC, CEP, inscricao
// estadual e as tabelas do MDF-e. As mesmas regras de formato estao nos CHECKs da migration
// 202612290002; o digito verificador fica so aqui e na prontidao, que diferencia dado ausente de
// dado invalido (demanda 07).

export const UFS = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
] as const;
export type Uf = (typeof UFS)[number];

export function isUf(value: unknown): value is Uf {
  return typeof value === "string" && (UFS as readonly string[]).includes(value);
}

export function onlyDigits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}

/** CPF ou CNPJ sem pontuacao; o CNPJ alfanumerico (IN RFB 2.229/2024) fica em maiusculas. */
export function normalizeTaxId(value: string | null | undefined) {
  return (value ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

function dvMod11(sum: number) {
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** CNPJ numerico ou alfanumerico: cada caractere vale o codigo ASCII menos 48. */
export function isValidCnpj(value: string | null | undefined) {
  const cnpj = normalizeTaxId(value);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const chars = cnpj.split("").map((char) => char.charCodeAt(0) - 48);
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = dvMod11(w1.reduce((sum, weight, index) => sum + chars[index] * weight, 0));
  if (d1 !== chars[12]) return false;
  const d2 = dvMod11(w2.reduce((sum, weight, index) => sum + chars[index] * weight, 0));
  return d2 === chars[13];
}

export function isValidCpf(value: string | null | undefined) {
  const cpf = onlyDigits(value);
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digits = cpf.split("").map(Number);
  const d1 = dvMod11(
    digits.slice(0, 9).reduce((sum, digit, index) => sum + digit * (10 - index), 0),
  );
  if (d1 !== digits[9]) return false;
  const d2 = dvMod11(
    digits.slice(0, 10).reduce((sum, digit, index) => sum + digit * (11 - index), 0),
  );
  return d2 === digits[10];
}

export type TaxIdKind = "cpf" | "cnpj";

/** Pelo tamanho: 11 e CPF, 14 e CNPJ. Nao confere digito (use isValidTaxId). */
export function taxIdKind(value: string | null | undefined): TaxIdKind | null {
  const id = normalizeTaxId(value);
  if (/^\d{11}$/.test(id)) return "cpf";
  if (/^[0-9A-Z]{12}\d{2}$/.test(id)) return "cnpj";
  return null;
}

export function isValidTaxId(value: string | null | undefined) {
  const kind = taxIdKind(value);
  return kind === "cpf" ? isValidCpf(value) : kind === "cnpj" ? isValidCnpj(value) : false;
}

export function formatTaxId(value: string | null | undefined) {
  const id = normalizeTaxId(value);
  if (/^\d{11}$/.test(id)) return id.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  if (id.length === 14) {
    return id.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  }
  return value ?? "";
}

/** Placa antiga (AAA9999) ou Mercosul (AAA9A99), sem traco. */
export function normalizePlate(value: string | null | undefined) {
  return (value ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

export function isValidPlate(value: string | null | undefined) {
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(normalizePlate(value));
}

/** RENAVAM de 11 digitos (o antigo, de 9, recebe zeros a esquerda). */
export function isValidRenavam(value: string | null | undefined) {
  const digits = onlyDigits(value);
  if (!/^\d{9,11}$/.test(digits)) return false;
  const renavam = digits.padStart(11, "0");
  if (/^0+$/.test(renavam)) return false;
  const body = renavam.slice(0, 10).split("").reverse().map(Number);
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3];
  const sum = body.reduce((total, digit, index) => total + digit * weights[index], 0);
  const dv = (sum * 10) % 11;
  return (dv === 10 ? 0 : dv) === Number(renavam[10]);
}

/** RNTRC so com digitos: 8 (CT-e) ou 9 (ANTT, com zero a esquerda). */
export function normalizeRntrc(value: string | null | undefined) {
  return onlyDigits(value);
}

export function isValidRntrc(value: string | null | undefined) {
  const rntrc = normalizeRntrc(value);
  return /^\d{8}$/.test(rntrc) || /^0\d{8}$/.test(rntrc);
}

/** O CT-e leva 8 digitos; a ANTT pede 9, com zero a esquerda (DCS PEF, regra B60). */
export function rntrcForCte(value: string | null | undefined) {
  const rntrc = normalizeRntrc(value);
  return rntrc.length === 9 && rntrc.startsWith("0") ? rntrc.slice(1) : rntrc;
}

export function rntrcForAntt(value: string | null | undefined) {
  return normalizeRntrc(value).padStart(9, "0");
}

export function isValidPostalCode(value: string | null | undefined) {
  return /^\d{8}$/.test(onlyDigits(value));
}

export function formatPostalCode(value: string | null | undefined) {
  const cep = onlyDigits(value);
  return cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : (value ?? "");
}

/** Inscricao estadual: "ISENTO" ou de 2 a 14 digitos. O digito de cada UF nao e conferido aqui. */
export function normalizeStateRegistration(value: string | null | undefined) {
  const raw = (value ?? "").trim();
  if (/^isent[oa]$/i.test(raw)) return "ISENTO";
  return onlyDigits(raw);
}

export function isValidStateRegistration(value: string | null | undefined) {
  const ie = normalizeStateRegistration(value);
  return ie === "ISENTO" || /^\d{2,14}$/.test(ie);
}

export function isValidPhone(value: string | null | undefined) {
  return /^\d{10,11}$/.test(onlyDigits(value));
}

/** Mesma chave de nome de private.smartflow_name_key e de ibge_municipalities.name_key. */
export function nameKey(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Tabelas do MDF-e ----------------------------------------------------------------------------

export const WHEEL_TYPES = [
  { code: "01", label: "Truck" },
  { code: "02", label: "Toco" },
  { code: "03", label: "Cavalo mecânico" },
  { code: "04", label: "VAN" },
  { code: "05", label: "Utilitário" },
  { code: "06", label: "Outros" },
] as const;

export const BODY_TYPES = [
  { code: "00", label: "Não aplicável" },
  { code: "01", label: "Aberta" },
  { code: "02", label: "Fechada / baú" },
  { code: "03", label: "Graneleira" },
  { code: "04", label: "Porta-contêiner" },
  { code: "05", label: "Sider" },
] as const;

export const TAX_REGIMES = [
  { code: "1", label: "Simples Nacional" },
  { code: "2", label: "Simples Nacional · excesso de sublimite" },
  { code: "3", label: "Regime normal" },
  { code: "4", label: "MEI" },
] as const;

export const OWNER_KINDS = [
  { code: "tac_agregado", label: "TAC agregado" },
  { code: "tac_independente", label: "TAC independente" },
  { code: "outros", label: "Outros (empresa)" },
] as const;
export type OwnerKind = (typeof OWNER_KINDS)[number]["code"];

export function isOwnerKind(value: unknown): value is OwnerKind {
  return OWNER_KINDS.some((kind) => kind.code === value);
}

export function labelOf(
  table: readonly { code: string; label: string }[],
  code: string | null | undefined,
) {
  return table.find((item) => item.code === code)?.label ?? null;
}

export function isWheelType(value: unknown) {
  return WHEEL_TYPES.some((item) => item.code === value);
}

export function isBodyType(value: unknown) {
  return BODY_TYPES.some((item) => item.code === value);
}
