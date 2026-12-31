import {
  formatPostalCode,
  formatTaxId,
  isUf,
  isValidCnpj,
  isValidCpf,
  isValidPlate,
  isValidPostalCode,
  isValidStateRegistration,
  isValidTaxId,
  normalizePlate,
  normalizeStateRegistration,
  normalizeTaxId,
  onlyDigits,
} from "@/modules/smartflow-docs/domain/fiscal";
import type { NfeData } from "@/modules/smartflow-docs/domain/nfe";
import type { PisoContext } from "@/modules/smartflow-docs/domain/piso";
import type { ReadinessSnapshot } from "@/modules/smartflow-docs/domain/readiness";

// Rascunho de CT-e, CIOT e MDF-e (demanda 10, D43). Cada campo nasce AUTO, com o valor tirado da
// operacao e dos cadastros; o operador pode digitar o que faltou (MANUAL) ou trocar o que veio
// (OVERRIDE). A troca vale so para o documento deste frete: o cadastro mestre nao muda. O banco
// guarda so o que foi digitado (freight_document_drafts) e registra o antes e o depois na timeline;
// o valor automatico e calculado aqui, na tela e no servidor que emite, com a mesma regra.

export type DraftDocType = "cte" | "ciot" | "mdfe";
export const DRAFT_DOC_TYPES: readonly DraftDocType[] = ["cte", "ciot", "mdfe"];
export const DRAFT_DOC_LABEL: Record<DraftDocType, string> = {
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
};

export interface MunicipalityValue {
  code: string;
  name: string;
  uf: string;
}

export type DraftScalar = string | number | boolean;
export type DraftValue = DraftScalar | string[] | MunicipalityValue | null;
export type DraftOrigin = "auto" | "manual" | "override";

export const DRAFT_ORIGIN_LABEL: Record<DraftOrigin, string> = {
  auto: "Automático",
  manual: "Manual",
  override: "Alterado",
};

export type DraftFieldKind =
  | "text"
  | "money"
  | "decimal"
  | "percent"
  | "integer"
  | "date"
  | "select"
  | "uf"
  | "ufList"
  | "municipality"
  | "taxId"
  | "cnpj"
  | "cpf"
  | "postalCode"
  | "stateRegistration"
  | "plate"
  | "keys"
  | "taxIdList";

export interface DraftOption {
  value: string;
  label: string;
}

/** Documentos ja emitidos do frete (para o MDF-e levar as chaves do CT-e e o CIOT). */
export interface ContextDocument {
  id: string;
  docType: "cte" | "ciot" | "mdfe";
  status: string;
  accessKey: string | null;
  number: string | null;
  series: string | null;
  ciotCode: string | null;
  protocol: string | null;
  /** CIOT: codigo verificador, aviso da ANTT ao transportador e quem gerou (antt, ipef, upload). */
  ciotVerifier?: string | null;
  anttNotice?: string | null;
  provider?: string | null;
  /** CIOT registrado a mao: CPF ou CNPJ de quem gerou (vai no infCIOT do MDF-e). */
  ciotResponsible?: string | null;
  /** CT-e: valor total da prestacao enviado (o pagamento do frete no MDF-e). */
  value?: number | null;
}

/** MDF-e aberto (processando ou autorizado) de outro frete do cliente: a SEFAZ recusa (611). */
export interface OpenMdfe {
  freightId: string;
  reference: string;
  number: string | null;
  status: string;
  plate: string | null;
  ufFim: string | null;
  authorizedAt: string | null;
}

/** O que o MDF-e reaproveita de outros fretes: ultimo seguro e pagamento e os MDF-e abertos. */
export interface MdfeHistory {
  last: {
    documentId: string;
    number: string | null;
    authorizedAt: string | null;
    /** seguros_carga[0] do ultimo MDF-e autorizado (formato da Focus). */
    seguro: Record<string, unknown> | null;
    /** modal_rodoviario.pagamentos[0] do ultimo MDF-e autorizado. */
    pagamento: Record<string, unknown> | null;
  } | null;
  /**
   * Ultimo MDF-e autorizado com pagamento: a carga propria sai sem ele (D66), e o banco do frete
   * com CT-e seguinte vem do anterior a ela (D67). Sem este campo, vale o `last`.
   */
  lastPayment?: {
    documentId: string;
    number: string | null;
    authorizedAt: string | null;
    pagamento: Record<string, unknown> | null;
  } | null;
  open: OpenMdfe[];
}

export interface ContextNfe {
  id: string;
  status: string;
  accessKey: string | null;
  number: string | null;
  series: string | null;
  nfe: NfeData | null;
}

export interface StoredDraftEntry {
  value: DraftValue;
  origin: "manual" | "override";
  autoValue?: DraftValue;
  label?: string | null;
  by?: string | null;
  byLabel?: string | null;
  at?: string | null;
}

export type StoredDraft = Record<string, StoredDraftEntry>;

/** public.get_smartflow_document_context: retrato da prontidao com a operacao, NF-e e rascunhos. */
export interface DocumentContext extends ReadinessSnapshot {
  operation: {
    originUf: string | null;
    destinationUf: string | null;
    taxRate: number | null;
    taxRuleSource: string | null;
    paymentTermDays: number | null;
    startedAt: string | null;
    loadedAt: string | null;
    active: boolean;
  };
  nfes: ContextNfe[];
  documents: ContextDocument[];
  drafts: Partial<Record<DraftDocType, StoredDraft>>;
  editable: Record<DraftDocType, boolean>;
  /** Versoes vigentes do piso minimo da ANTT (Onda 5, demanda 21). */
  piso?: PisoContext;
  /** Onda 6 (30): ultimo seguro e pagamento e MDF-e abertos de outros fretes. */
  mdfeHistory?: MdfeHistory;
}

export interface AutoValue {
  value: DraftValue;
  /** De onde veio, para o operador conferir: "Cadastro do remetente", "NF-e aprovadas"... */
  source: string;
}

export type DraftValues = Record<string, DraftValue>;

export interface DraftFieldSpec {
  key: string;
  label: string;
  group: string;
  kind: DraftFieldKind;
  options?: readonly DraftOption[];
  /** false: vem da configuracao do Central ou de outro documento e nao se troca aqui. */
  editable: boolean;
  /** Obrigatorio para emitir (a emissao das Ondas 4 a 6 confere de novo). */
  required: boolean;
  maxLength?: number;
  /** Formato de um campo de texto (ex.: CST do IBS e CBS com 3 digitos). */
  pattern?: { regex: RegExp; message: string };
  hint?: string;
  /** Campo que so vale em certas situacoes (ex.: dados do tomador quando ele e "outros"). */
  when?: (values: DraftValues, context: DocumentContext) => boolean;
  auto: (context: DocumentContext, values: DraftValues) => AutoValue | null;
}

export interface DraftGroupSpec {
  id: string;
  label: string;
  description?: string;
}

export interface DraftCatalog {
  docType: DraftDocType;
  groups: readonly DraftGroupSpec[];
  fields: readonly DraftFieldSpec[];
}

export interface ResolvedDraftField {
  spec: DraftFieldSpec;
  value: DraftValue;
  origin: DraftOrigin;
  autoValue: DraftValue;
  autoSource: string | null;
  entry: StoredDraftEntry | null;
  /** O automatico mudou depois da troca (o cadastro foi corrigido, por exemplo). */
  autoChanged: boolean;
  missing: boolean;
  problem: string | null;
}

export interface ResolvedDraft {
  docType: DraftDocType;
  fields: ResolvedDraftField[];
  values: DraftValues;
  counts: Record<DraftOrigin, number> & { missing: number; invalid: number };
}

// Valores ----------------------------------------------------------------------------------------

export function isEmptyDraftValue(value: DraftValue | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return !value.code;
  return false;
}

function stable(value: DraftValue | undefined): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return `n:${Number(value.toFixed(6))}`;
  if (Array.isArray(value)) return `a:${value.join("|")}`;
  if (typeof value === "object") return `m:${value.code}`;
  return `${typeof value}:${String(value)}`;
}

export function sameDraftValue(a: DraftValue | undefined, b: DraftValue | undefined) {
  if (isEmptyDraftValue(a) && isEmptyDraftValue(b)) return true;
  return stable(a) === stable(b);
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

export function formatDraftValue(
  spec: Pick<DraftFieldSpec, "kind" | "options">,
  value: DraftValue,
) {
  if (isEmptyDraftValue(value)) return "—";
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return `${value.name}/${value.uf} · ${value.code}`;
  }
  if (Array.isArray(value)) {
    if (spec.kind === "keys") return value.map((key) => formatKeyBlocks(key)).join("\n");
    if (spec.kind === "taxIdList") return value.map((item) => formatTaxId(item)).join(", ");
    return value.join(", ");
  }
  switch (spec.kind) {
    case "money":
      return typeof value === "number" ? money.format(value) : String(value);
    case "percent":
      return typeof value === "number" ? `${decimal.format(value)}%` : String(value);
    case "decimal":
      return typeof value === "number" ? decimal.format(value) : String(value);
    case "select": {
      const option = spec.options?.find((item) => item.value === String(value));
      return option ? option.label : String(value);
    }
    case "taxId":
    case "cnpj":
    case "cpf":
      return formatTaxId(String(value));
    case "postalCode":
      return formatPostalCode(String(value));
    case "date": {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
      return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
    }
    case "integer":
      return String(value);
    default:
      return typeof value === "boolean" ? (value ? "Sim" : "Não") : String(value);
  }
}

function formatKeyBlocks(key: string) {
  return key.replace(/(.{4})(?=.)/g, "$1 ");
}

/** Texto do campo no formulario (o que o operador ve ao editar). */
export function draftInputText(spec: DraftFieldSpec, value: DraftValue): string {
  if (isEmptyDraftValue(value)) return "";
  if (Array.isArray(value)) {
    return value.join(spec.kind === "ufList" || spec.kind === "taxIdList" ? ", " : "\n");
  }
  if (typeof value === "object" && value !== null) return value.code;
  if (typeof value === "number") {
    return spec.kind === "money"
      ? value.toFixed(2).replace(".", ",")
      : String(value).replace(".", ",");
  }
  return String(value);
}

function parseNumber(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "");
  if (!text) return null;
  // 1.234,56 (pt-BR) ou 1234.56
  const normalized = /,\d{1,}$/.test(text)
    ? text.replace(/\./g, "").replace(",", ".")
    : text.replace(/,/g, "");
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

export type DraftParse = { ok: true; value: DraftValue } | { ok: false; problem: string };

/**
 * Valor digitado para o tipo do campo, ja normalizado. Municipio chega como objeto do seletor do
 * IBGE. Vazio e permitido (o campo fica sem valor; a emissao cobra os obrigatorios).
 */
export function parseDraftInput(
  spec: DraftFieldSpec,
  raw: string | MunicipalityValue | null,
): DraftParse {
  if (spec.kind === "municipality") {
    if (raw === null || raw === "") return { ok: true, value: null };
    if (typeof raw === "object" && /^\d{7}$/.test(raw.code) && isUf(raw.uf)) {
      return { ok: true, value: { code: raw.code, name: raw.name, uf: raw.uf } };
    }
    return { ok: false, problem: "Escolha o município na lista do IBGE." };
  }
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: true, value: null };
  if (spec.maxLength && text.length > spec.maxLength) {
    return { ok: false, problem: `Use no máximo ${spec.maxLength} caracteres.` };
  }
  switch (spec.kind) {
    case "money":
    case "decimal":
    case "percent": {
      const value = parseNumber(text);
      if (value === null || value < 0)
        return { ok: false, problem: "Digite um número válido, sem sinal negativo." };
      if (spec.kind === "percent" && value > 100)
        return { ok: false, problem: "A alíquota vai de 0 a 100%." };
      return { ok: true, value: spec.kind === "money" ? Math.round(value * 100) / 100 : value };
    }
    case "integer": {
      if (!/^\d+$/.test(text)) return { ok: false, problem: "Digite um número inteiro." };
      return { ok: true, value: Number(text) };
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T12:00:00Z`))
        ? { ok: true, value: text }
        : { ok: false, problem: "Escolha uma data válida." };
    case "select":
      return spec.options?.some((option) => option.value === text)
        ? { ok: true, value: text }
        : { ok: false, problem: "Escolha uma das opções." };
    case "uf":
      return isUf(text.toUpperCase())
        ? { ok: true, value: text.toUpperCase() }
        : { ok: false, problem: "Escolha uma UF válida." };
    case "ufList": {
      const list = text
        .split(/[\s,;]+/)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean);
      if (list.some((item) => !isUf(item)))
        return { ok: false, problem: "Use siglas de UF separadas por vírgula." };
      return { ok: true, value: list };
    }
    case "taxId": {
      const value = normalizeTaxId(text);
      return isValidTaxId(value)
        ? { ok: true, value }
        : { ok: false, problem: "CPF ou CNPJ inválido." };
    }
    case "cnpj": {
      const value = normalizeTaxId(text);
      return isValidCnpj(value) ? { ok: true, value } : { ok: false, problem: "CNPJ inválido." };
    }
    case "cpf": {
      const value = onlyDigits(text);
      return isValidCpf(value) ? { ok: true, value } : { ok: false, problem: "CPF inválido." };
    }
    case "postalCode": {
      const value = onlyDigits(text);
      return isValidPostalCode(value)
        ? { ok: true, value }
        : { ok: false, problem: "O CEP tem 8 números." };
    }
    case "stateRegistration": {
      const value = normalizeStateRegistration(text);
      return isValidStateRegistration(value)
        ? { ok: true, value }
        : { ok: false, problem: 'Use "ISENTO" ou só os números da inscrição.' };
    }
    case "plate": {
      const value = normalizePlate(text);
      return isValidPlate(value) ? { ok: true, value } : { ok: false, problem: "Placa inválida." };
    }
    case "taxIdList": {
      const list = [
        ...new Set(
          text
            .split(/[\s,;]+/)
            .map((item) => normalizeTaxId(item))
            .filter(Boolean),
        ),
      ];
      if (list.some((item) => !isValidTaxId(item))) {
        return { ok: false, problem: "Confira os CPF ou CNPJ: separe cada um por vírgula." };
      }
      if (list.length > 20) return { ok: false, problem: "Use no máximo 20 documentos." };
      return { ok: true, value: list };
    }
    case "keys":
      return { ok: false, problem: "As chaves vêm dos documentos do frete." };
    default:
      if (spec.pattern && !spec.pattern.regex.test(text)) {
        return { ok: false, problem: spec.pattern.message };
      }
      return { ok: true, value: text };
  }
}

/** Valor que ja esta no rascunho ou veio do automatico e nao serve para o tipo (cadastro antigo). */
function valueProblem(spec: DraftFieldSpec, value: DraftValue): string | null {
  if (isEmptyDraftValue(value)) return null;
  if (spec.kind === "municipality") {
    return typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      /^\d{7}$/.test(value.code)
      ? null
      : "Município fora da tabela do IBGE.";
  }
  if (spec.kind === "keys" || spec.kind === "ufList") return null;
  if (spec.kind === "taxIdList") {
    return Array.isArray(value) && value.every((item) => isValidTaxId(normalizeTaxId(item)))
      ? null
      : "Confira os CPF ou CNPJ da lista.";
  }
  const parsed = parseDraftInput(spec, typeof value === "number" ? String(value) : String(value));
  return parsed.ok ? null : parsed.problem;
}

// Resolucao --------------------------------------------------------------------------------------

/**
 * Valor de cada campo, na ordem do catalogo: digitado (MANUAL ou OVERRIDE) ou automatico. Os
 * automaticos podem usar os valores anteriores (o CFOP olha os municipios ja resolvidos), entao a
 * troca de um municipio muda o CFOP sugerido.
 */
export function resolveDraft(
  catalog: DraftCatalog,
  context: DocumentContext,
  stored: StoredDraft | undefined,
): ResolvedDraft {
  const values: DraftValues = {};
  const fields: ResolvedDraftField[] = [];
  const counts = { auto: 0, manual: 0, override: 0, missing: 0, invalid: 0 };
  for (const spec of catalog.fields) {
    if (spec.when && !spec.when(values, context)) continue;
    const auto = spec.auto(context, values);
    const autoValue = auto && !isEmptyDraftValue(auto.value) ? auto.value : null;
    const entry = spec.editable ? (stored?.[spec.key] ?? null) : null;
    const value = entry ? entry.value : autoValue;
    const origin: DraftOrigin = entry
      ? entry.origin === "override"
        ? "override"
        : "manual"
      : "auto";
    values[spec.key] = value;
    const missing = spec.required && isEmptyDraftValue(value);
    const problem = missing ? null : valueProblem(spec, value);
    const autoChanged =
      !!entry && entry.origin === "override" && !sameDraftValue(entry.autoValue ?? null, autoValue);
    if (missing) counts.missing += 1;
    else if (problem) counts.invalid += 1;
    if (!isEmptyDraftValue(value) || origin !== "auto") counts[origin] += 1;
    fields.push({
      spec,
      value,
      origin,
      autoValue,
      autoSource: auto?.source ?? null,
      entry,
      autoChanged,
      missing,
      problem,
    });
  }
  return { docType: catalog.docType, fields, values, counts };
}

/** O que gravar no banco ao salvar um campo: null volta ao automatico. */
export function draftSaveRequest(field: ResolvedDraftField, next: DraftValue) {
  const restore = sameDraftValue(next, field.autoValue) && !isEmptyDraftValue(field.autoValue);
  return {
    field: field.spec.key,
    value: restore ? null : next,
    autoValue: field.autoValue,
    label: field.spec.label,
    restore,
  };
}
