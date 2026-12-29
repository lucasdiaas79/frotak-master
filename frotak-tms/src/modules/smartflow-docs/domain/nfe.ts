import { formatTaxId, normalizeTaxId } from "@/modules/smartflow-docs/domain/fiscal";

// NF-e do frete (Onda 3, demandas 08 e 09; D37 a D42). O banco le o XML, confere a chave e decide;
// aqui ficam as mesmas regras de formato para a tela avisar antes de enviar, os textos e o que cada
// perfil pode fazer em cada situacao.

// Chave de acesso -------------------------------------------------------------------------------

const KEY_PATTERN = /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/;

/** Só letras e números, em maiúsculas (a chave aceita colada com espaços ou pontos). */
export function normalizeNfeKey(value: string | null | undefined) {
  return (value ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** Digito verificador: modulo 11, pesos 2 a 9; letra do CNPJ alfanumerico vale ASCII - 48. */
export function nfeKeyDigit(first43: string) {
  let sum = 0;
  let weight = 2;
  for (let i = first43.length - 1; i >= 0; i -= 1) {
    sum += (first43.charCodeAt(i) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const dv = 11 - (sum % 11);
  return dv >= 10 ? 0 : dv;
}

/** Mesma regra de private.smartflow_valid_nfe_key. */
export function isValidNfeKey(value: string | null | undefined) {
  const key = normalizeNfeKey(value);
  if (!KEY_PATTERN.test(key)) return false;
  return nfeKeyDigit(key.slice(0, 43)) === key.charCodeAt(43) - 48;
}

export interface NfeKeyParts {
  uf: string;
  yearMonth: string;
  issuerTaxId: string;
  model: string;
  series: string;
  number: string;
  emission: string;
  code: string;
  digit: string;
}

export function nfeKeyParts(value: string | null | undefined): NfeKeyParts | null {
  const key = normalizeNfeKey(value);
  if (!KEY_PATTERN.test(key)) return null;
  const issuer = key.slice(6, 20);
  return {
    uf: key.slice(0, 2),
    yearMonth: key.slice(2, 6),
    // CPF vai na chave com tres zeros na frente.
    issuerTaxId: issuer.startsWith("000") && /^\d+$/.test(issuer) ? issuer.slice(3) : issuer,
    model: key.slice(20, 22),
    series: String(Number(key.slice(22, 25))),
    number: String(Number(key.slice(25, 34))),
    emission: key.slice(34, 35),
    code: key.slice(35, 43),
    digit: key.slice(43),
  };
}

export type NfeKeyProblem = "vazia" | "tamanho" | "digito" | "modelo";

/** O que falta na chave digitada, para o diálogo avisar antes do banco. */
export function nfeKeyProblem(value: string | null | undefined): NfeKeyProblem | null {
  const key = normalizeNfeKey(value);
  if (!key) return "vazia";
  if (!KEY_PATTERN.test(key)) return "tamanho";
  if (!isValidNfeKey(key)) return "digito";
  if (key.slice(20, 22) !== "55") return "modelo";
  return null;
}

export const NFE_KEY_PROBLEM_TEXT: Record<NfeKeyProblem, string> = {
  vazia: "Digite os 44 números da chave de acesso.",
  tamanho: "A chave de acesso tem 44 números. Confira se faltou ou sobrou algum.",
  digito: "O último número da chave não confere. Confira a chave no DANFE.",
  modelo: "Esta chave não é de NF-e (modelo 55). NFC-e e outros documentos não entram aqui.",
};

// Arquivo ----------------------------------------------------------------------------------------

export type NfeFileFormat = "xml" | "pdf" | "imagem";

/** Limite do bucket freight-documents (20 MB) e do XML lido pelo banco (5 MB). */
export const NFE_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const NFE_XML_MAX_BYTES = 5 * 1024 * 1024;
export const NFE_ACCEPT = ".xml,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

export type NfeFileCheck =
  { ok: true; format: NfeFileFormat; contentType: string } | { ok: false; message: string };

export function classifyNfeFile(file: { name: string; type: string; size: number }): NfeFileCheck {
  const name = file.name.toLowerCase();
  const type = (file.type || "").toLowerCase();
  if (file.size <= 0) return { ok: false, message: "O arquivo está vazio." };
  let format: NfeFileFormat | null = null;
  let contentType = type;
  if (name.endsWith(".xml") || type === "application/xml" || type === "text/xml") {
    format = "xml";
    contentType = "application/xml";
  } else if (name.endsWith(".pdf") || type === "application/pdf") {
    format = "pdf";
    contentType = "application/pdf";
  } else if (type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/.test(name)) {
    format = "imagem";
    if (!contentType) contentType = name.endsWith(".png") ? "image/png" : "image/jpeg";
  }
  if (!format) {
    return { ok: false, message: "Envie o XML da NF-e, o DANFE em PDF ou uma foto (JPG, PNG)." };
  }
  if (format === "xml" && file.size > NFE_XML_MAX_BYTES) {
    return { ok: false, message: "O XML passa de 5 MB. Confira se o arquivo é mesmo uma NF-e." };
  }
  if (file.size > NFE_FILE_MAX_BYTES) {
    return { ok: false, message: "O arquivo passa de 20 MB. Envie um PDF ou uma foto menor." };
  }
  return { ok: true, format, contentType };
}

/** Nome seguro para o caminho no bucket (mesma regra do anexo do frete). */
export function safeStorageName(name: string) {
  const base = name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (base || "nfe").slice(-120);
}

/**
 * Texto do XML no encoding da declaracao (UTF-8 por padrao; ISO-8859-1 e windows-1252 sao comuns em
 * sistemas antigos). Sem isso, nomes com acento chegariam quebrados ao banco.
 */
export function decodeXmlBytes(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const declared = /encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/i.exec(head)?.[1]?.toLowerCase();
  const label =
    declared && ["iso-8859-1", "latin1", "windows-1252", "cp1252"].includes(declared)
      ? "windows-1252"
      : "utf-8";
  return new TextDecoder(label).decode(bytes).replace(/^\uFEFF/, "");
}

export type NfeXmlProblem = "nao_nfe" | "dtd" | "chave";

/** Conferencia rapida antes de enviar o arquivo; a de verdade e a do banco. */
export function quickNfeXmlProblem(text: string): NfeXmlProblem | null {
  if (/<!(doctype|entity)/i.test(text)) return "dtd";
  const id = /<(?:\w+:)?infNFe\b[^>]*\bId\s*=\s*["']NFe([0-9A-Za-z]{44})["']/.exec(text)?.[1];
  if (!id) return "nao_nfe";
  if (!isValidNfeKey(id)) return "chave";
  return null;
}

export const NFE_XML_PROBLEM_TEXT: Record<NfeXmlProblem, string> = {
  nao_nfe:
    "Este XML não é de uma NF-e. Confira se não é o XML do CT-e, do MDF-e ou de outro documento.",
  dtd: "O XML traz uma declaração DOCTYPE, que a NF-e não usa. Peça o XML original ao remetente.",
  chave: "A chave de acesso do XML não confere. Peça o XML original ao remetente.",
};

// Situacao e conferencia ------------------------------------------------------------------------

export type NfeStatus = "recebida" | "em_conferencia" | "aprovada" | "reprovada" | "cancelada";

export const NFE_STATUS_LABEL: Record<NfeStatus, string> = {
  recebida: "Recebida",
  em_conferencia: "Em conferência",
  aprovada: "Aprovada",
  reprovada: "Reprovada",
  cancelada: "Removida",
};

export type NfeCheckLevel = "erro" | "aviso";

export interface NfeCheck {
  code: string;
  level: NfeCheckLevel;
  message: string;
}

export interface NfeParty {
  taxId?: string | null;
  name?: string | null;
  stateRegistration?: string | null;
  street?: string | null;
  number?: string | null;
  district?: string | null;
  municipalityCode?: string | null;
  municipalityName?: string | null;
  uf?: string | null;
  postalCode?: string | null;
}

/** O que o banco leu do XML (ou da chave digitada), em metadata.nfe. */
export interface NfeData {
  source: "xml" | "key";
  key?: string | null;
  series?: string | null;
  number?: string | null;
  issuedAt?: string | null;
  nature?: string | null;
  environment?: "producao" | "homologacao" | null;
  emitter?: NfeParty | null;
  recipient?: NfeParty | null;
  carrier?: NfeParty | null;
  freightMode?: string | null;
  volumes?: { quantity?: number | null; grossKg?: number | null; netKg?: number | null } | null;
  totals?: { value?: number | null; products?: number | null } | null;
  items?: {
    count?: number | null;
    main?: {
      description?: string | null;
      ncm?: string | null;
      cfop?: string | null;
      value?: number | null;
    } | null;
  } | null;
  protocol?: {
    number?: string | null;
    status?: string | null;
    message?: string | null;
    receivedAt?: string | null;
  } | null;
}

export interface NfeFileRef {
  bucket: string;
  path: string;
  name: string;
  mime: string | null;
  size: number | null;
  source: string | null;
}

/** Uma versao de NF-e do frete, como public.get_smartflow_nfes devolve. */
export interface NfeRecord {
  id: string;
  status: NfeStatus;
  live: boolean;
  accessKey: string | null;
  number: string | null;
  series: string | null;
  issuerTaxId: string | null;
  issuedAt: string | null;
  environment: "producao" | "homologacao" | null;
  protocol: string | null;
  reference: string;
  format: NfeFileFormat | "arquivo";
  keySource: "xml" | "digitada" | null;
  xmlSha256: string | null;
  nfe: NfeData | null;
  replacesDocumentId: string | null;
  replacedById: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewReason: string | null;
  confirmedWarnings: string[];
  createdAt: string;
  createdBy: string | null;
  file: NfeFileRef | null;
  checks: NfeCheck[];
}

export interface NfeList {
  freightId: string;
  active: boolean;
  /** O CT-e ou o MDF-e ja saiu: as NF-e ficam como estao (D41). */
  locked: boolean;
  stream: string;
  documents: NfeRecord[];
}

/** Situacao que a tela mostra: substituida e removida tem texto proprio. */
export function nfeStatusLabel(record: Pick<NfeRecord, "status" | "replacedById">) {
  if (record.replacedById) return "Substituída";
  return NFE_STATUS_LABEL[record.status] ?? record.status;
}

export type NfeTone = "success" | "danger" | "warning" | "muted";

export function nfeStatusTone(record: Pick<NfeRecord, "status" | "replacedById">): NfeTone {
  if (record.replacedById || record.status === "cancelada") return "muted";
  if (record.status === "aprovada") return "success";
  if (record.status === "reprovada") return "danger";
  return "warning";
}

/** NF-e em uso primeiro (na ordem em que chegaram), depois o historico. */
export function sortNfeRecords(records: readonly NfeRecord[]) {
  const time = (value: string) => Date.parse(value) || 0;
  return [...records].sort((a, b) => {
    const aCurrent = a.live || (a.status === "reprovada" && !a.replacedById);
    const bCurrent = b.live || (b.status === "reprovada" && !b.replacedById);
    if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
    return aCurrent ? time(a.createdAt) - time(b.createdAt) : time(b.createdAt) - time(a.createdAt);
  });
}

export function nfeErrors(record: Pick<NfeRecord, "checks">) {
  return record.checks.filter((check) => check.level === "erro");
}

export function nfeWarnings(record: Pick<NfeRecord, "checks">) {
  return record.checks.filter((check) => check.level === "aviso");
}

/** Mesmo minimo das funcoes de reprovar e remover (8 caracteres). */
export const NFE_REASON_MIN = 8;
export const NFE_REASON_MAX = 500;

export function nfeReasonProblem(reason: string): string | null {
  const text = reason.trim();
  if (text.length < NFE_REASON_MIN) {
    return `Escreva o motivo com pelo menos ${NFE_REASON_MIN} caracteres; ele vai para o histórico.`;
  }
  if (text.length > NFE_REASON_MAX) return `O motivo passa de ${NFE_REASON_MAX} caracteres.`;
  return null;
}

export interface NfeActions {
  approve: boolean;
  reject: boolean;
  setKey: boolean;
  resend: boolean;
  remove: boolean;
}

const NONE: NfeActions = {
  approve: false,
  reject: false,
  setKey: false,
  resend: false,
  remove: false,
};

/**
 * Botoes de cada NF-e. Quem decide de novo e o banco; aqui so se esconde o que ele recusaria.
 * - aprovar: em conferencia e sem erro (a chave e obrigatoria);
 * - reprovar: em conferencia ou aprovada, antes de o CT-e sair;
 * - informar a chave: PDF ou foto em conferencia;
 * - reenviar: em conferencia ou reprovada, ainda sem substituta;
 * - remover: qualquer versao em uso ou reprovada, antes de o CT-e sair.
 */
export function nfeActions(
  record: NfeRecord,
  context: { canPrepare: boolean; locked: boolean; active: boolean },
): NfeActions {
  if (
    !context.canPrepare ||
    !context.active ||
    record.replacedById ||
    record.status === "cancelada"
  ) {
    return NONE;
  }
  const reviewing = record.status === "recebida" || record.status === "em_conferencia";
  const blockedByCte = context.locked;
  return {
    approve: reviewing && nfeErrors(record).length === 0,
    reject: !blockedByCte && (reviewing || record.status === "aprovada"),
    setKey: reviewing && record.format !== "xml" && record.keySource !== "xml",
    resend: !blockedByCte && (reviewing || record.status === "reprovada"),
    remove: !blockedByCte,
  };
}

/** Resumo para o topo da secao: quantas em uso e quantas faltam conferir. */
export function nfeSummary(records: readonly NfeRecord[]) {
  const live = records.filter((record) => record.live);
  const reviewing = live.filter(
    (record) => record.status === "recebida" || record.status === "em_conferencia",
  );
  const rejected = records.filter(
    (record) => record.status === "reprovada" && !record.replacedById,
  );
  const approved = live.filter((record) => record.status === "aprovada");
  const value = approved.reduce((sum, record) => sum + (record.nfe?.totals?.value ?? 0), 0);
  const grossKg = approved.reduce((sum, record) => sum + (record.nfe?.volumes?.grossKg ?? 0), 0);
  return {
    live: live.length,
    reviewing: reviewing.length,
    rejected: rejected.length,
    approved: approved.length,
    value,
    grossKg,
  };
}

export function nfeTitle(record: Pick<NfeRecord, "number" | "series">) {
  if (!record.number) return "NF-e sem número";
  return `NF-e ${record.number}${record.series ? ` · série ${record.series}` : ""}`;
}

export function partyLine(party: NfeParty | null | undefined) {
  if (!party) return null;
  const tax = party.taxId ? formatTaxId(normalizeTaxId(party.taxId)) : null;
  const place = party.municipalityName && party.uf ? `${party.municipalityName}/${party.uf}` : null;
  return [party.name, tax, place].filter(Boolean).join(" · ") || null;
}

export const FREIGHT_MODE_LABEL: Record<string, string> = {
  "0": "CIF (por conta do remetente)",
  "1": "FOB (por conta do destinatário)",
  "2": "Por conta de terceiros",
  "3": "Transporte próprio do remetente",
  "4": "Transporte próprio do destinatário",
  "9": "Sem ocorrência de transporte",
};

export const NFE_FILE_SOURCE_LABEL: Record<string, string> = {
  gestao_central: "Central de Fretes",
  motorista_app: "App do motorista",
  app_motorista: "App do motorista",
  sistema: "Sistema",
  motorista: "App do motorista",
  link_terceiro: "Link do terceiro",
};
