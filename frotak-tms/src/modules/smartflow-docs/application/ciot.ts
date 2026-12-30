import type { Outcome } from "@/modules/smartflow-docs/application/nfe";
import type {
  CiotConsultReply,
  CiotDeclareReply,
  CiotRectifyReply,
  CiotRequestReply,
  CiotValidateReply,
  SmartflowCiotRepository,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import type { CiotValues } from "@/modules/smartflow-docs/domain/ciot";
import {
  buildCiotConference,
  type CiotConference,
} from "@/modules/smartflow-docs/domain/ciotMapping";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { isValidTaxId, normalizeTaxId, onlyDigits } from "@/modules/smartflow-docs/domain/fiscal";
import { safeStorageName } from "@/modules/smartflow-docs/domain/nfe";

// Casos de uso do CIOT na tela do frete (demandas 20 a 29 e U2). A tela confere o que da para
// conferir antes de chamar o servidor; quem decide e o servidor do TMS e o banco, e o erro deles
// vira a mensagem da tela.

export const CIOT_REASON_MIN = 15;
export const CIOT_REASON_MAX = 255;
export const CIOT_RECTIFY_REASON_MIN = 8;
export const CIOT_RECTIFY_REASON_MAX = 500;
export const CIOT_NOTE_MAX = 500;
export const CIOT_PROOF_MAX_BYTES = 20 * 1024 * 1024;

const PROOF_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function failure(error: unknown): { ok: false; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return { ok: false, message: smartflowErrorMessage(raw) };
}

async function attempt<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return failure(error);
  }
}

function refuse<T>(code: string): Promise<Outcome<T>> {
  return Promise.resolve({ ok: false, message: smartflowErrorMessage(code) });
}

/** Texto como o banco grava: espacos juntados. */
export function normalizeCiotText(raw: string) {
  return raw.replace(/\s+/g, " ").trim();
}

function between(raw: string, min: number, max: number) {
  const text = normalizeCiotText(raw);
  return text.length >= min && text.length <= max;
}

export function loadCiot(repository: SmartflowCiotRepository, freightId: string) {
  return repository.getCiot(freightId);
}

/** Conferencia (23): a mesma declaracao que o servidor monta e envia, com a origem de cada dado. */
export async function loadCiotConference(
  repository: SmartflowNfeRepository,
  freightId: string,
  now: Date = new Date(),
): Promise<CiotConference> {
  return buildCiotConference(await repository.getDocumentContext(freightId), now);
}

/** Transportador e frota na ANTT (20). */
export function validateCiot(
  repository: SmartflowCiotRepository,
  freightId: string,
): Promise<Outcome<CiotValidateReply>> {
  return attempt(() => repository.validate(freightId));
}

/** Declarar exatamente o que o operador conferiu (22 a 24). */
export function declareCiot(
  repository: SmartflowCiotRepository,
  input: { freightId: string; conference: CiotConference; pisoConfirmed: boolean },
): Promise<Outcome<CiotDeclareReply>> {
  if (!input.conference.ready) return refuse("SMARTFLOW_CIOT_NOT_READY");
  if (input.conference.pisoConfirmation && !input.pisoConfirmed) {
    return refuse("SMARTFLOW_CIOT_PISO_CONFIRMATION");
  }
  return attempt(() =>
    repository.declare({
      freightId: input.freightId,
      fingerprint: input.conference.fingerprint,
      pisoConfirmed: input.pisoConfirmed,
    }),
  );
}

/** Contingencia (29): com justificativa, so depois de falha tecnica recente da ANTT. */
export function declareCiotContingency(
  repository: SmartflowCiotRepository,
  input: {
    freightId: string;
    conference: CiotConference;
    justification: string;
    pisoConfirmed: boolean;
  },
): Promise<Outcome<CiotDeclareReply>> {
  if (!between(input.justification, CIOT_REASON_MIN, CIOT_REASON_MAX)) {
    return refuse("SMARTFLOW_CIOT_CONTINGENCY_REASON");
  }
  if (!input.conference.ready) return refuse("SMARTFLOW_CIOT_NOT_READY");
  if (input.conference.pisoConfirmation && !input.pisoConfirmed) {
    return refuse("SMARTFLOW_CIOT_PISO_CONFIRMATION");
  }
  return attempt(() =>
    repository.contingency({
      freightId: input.freightId,
      fingerprint: input.conference.fingerprint,
      justification: normalizeCiotText(input.justification),
      pisoConfirmed: input.pisoConfirmed,
    }),
  );
}

export function consultCiot(
  repository: SmartflowCiotRepository,
  documentId: string,
): Promise<Outcome<CiotConsultReply>> {
  return attempt(() => repository.consult(documentId));
}

export function ciotCancelReasonProblem(raw: string): string | null {
  return between(raw, CIOT_REASON_MIN, CIOT_REASON_MAX)
    ? null
    : smartflowErrorMessage("SMARTFLOW_CIOT_CANCEL_REASON");
}

export function cancelCiot(
  repository: SmartflowCiotRepository,
  input: { documentId: string; reason: string },
): Promise<Outcome<CiotRequestReply>> {
  const problem = ciotCancelReasonProblem(input.reason);
  if (problem) return Promise.resolve({ ok: false, message: problem });
  return attempt(() =>
    repository.cancel({ documentId: input.documentId, reason: normalizeCiotText(input.reason) }),
  );
}

export function closeCiot(
  repository: SmartflowCiotRepository,
  documentId: string,
): Promise<Outcome<CiotRequestReply>> {
  return attempt(() => repository.close(documentId));
}

export type CiotRectifyField = keyof CiotValues;

export const CIOT_RECTIFY_FIELDS: Array<{ key: CiotRectifyField; label: string; hint: string }> = [
  { key: "valorFrete", label: "Valor do frete (R$)", hint: "Maior que zero, com centavos." },
  {
    key: "pesoCarga",
    label: "Peso da carga (kg)",
    hint: "Maior que zero e menor que 9.999.999,99.",
  },
  { key: "naturezaCarga", label: "Natureza da carga", hint: "Código NCM de 4 dígitos." },
  { key: "tipoCarga", label: "Tipo da carga", hint: "Código de 1 a 12 da ANTT." },
];

/** Numero digitado em pt-BR ou com ponto: "1.234,56" e "1234.56" viram 1234.56. */
function decimalOf(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** Problema de um valor da retificacao, ou null (as mesmas regras do banco). */
export function rectifyValueProblem(field: CiotRectifyField, raw: string): string | null {
  if (field === "valorFrete") {
    const value = decimalOf(raw);
    return value !== null && value > 0 && value < 10_000_000_000
      ? null
      : "Informe um valor maior que zero.";
  }
  if (field === "pesoCarga") {
    const value = decimalOf(raw);
    return value !== null && value > 0 && value < 9_999_999.99
      ? null
      : "Informe um peso maior que zero e menor que 9.999.999,99 kg.";
  }
  if (field === "naturezaCarga") {
    return /^\d{4}$/.test(raw.trim()) ? null : "A natureza da carga tem 4 dígitos.";
  }
  const type = raw.trim();
  return /^\d{1,2}$/.test(type) && Number(type) >= 1 && Number(type) <= 12
    ? null
    : "O tipo da carga vai de 1 a 12.";
}

/** Valor no formato que o banco grava (ponto decimal; codigos so com digitos). */
export function rectifyValueOf(field: CiotRectifyField, raw: string): string {
  if (field === "valorFrete") return (decimalOf(raw) ?? 0).toFixed(2);
  if (field === "pesoCarga") return String(decimalOf(raw) ?? 0);
  if (field === "tipoCarga") return String(Number(raw.trim()));
  return raw.trim();
}

function sameValue(field: CiotRectifyField, current: string | null, next: string) {
  if (current === null) return false;
  if (field === "valorFrete" || field === "pesoCarga") return Number(current) === Number(next);
  return current === next;
}

/** So os campos que mudaram, ja conferidos; a retificacao vale so para carga fracionada (26). */
export function rectifyCiot(
  repository: SmartflowCiotRepository,
  input: {
    documentId: string;
    current: CiotValues | null;
    values: Partial<Record<CiotRectifyField, string>>;
    reason: string;
  },
): Promise<Outcome<CiotRectifyReply>> {
  const changes: Record<string, string> = {};
  for (const { key } of CIOT_RECTIFY_FIELDS) {
    const raw = input.values[key];
    if (raw === undefined || raw.trim() === "") continue;
    const problem = rectifyValueProblem(key, raw);
    if (problem) return Promise.resolve({ ok: false, message: problem });
    const value = rectifyValueOf(key, raw);
    if (!sameValue(key, input.current?.[key] ?? null, value)) changes[key] = value;
  }
  if (!Object.keys(changes).length) return refuse("SMARTFLOW_CIOT_RECTIFY_UNCHANGED");
  if (!between(input.reason, CIOT_RECTIFY_REASON_MIN, CIOT_RECTIFY_REASON_MAX)) {
    return refuse("SMARTFLOW_CIOT_RECTIFY_REASON");
  }
  return attempt(() =>
    repository.rectify({
      documentId: input.documentId,
      changes,
      reason: normalizeCiotText(input.reason),
    }),
  );
}

// Registro a mao (U2) -----------------------------------------------------------------------------

/** CIOT de 12 digitos, com ou sem os 4 do verificador (16 seguidos tambem valem). */
export function parseCiotCode(raw: string): { code: string; verifier: string | null } | null {
  const digits = onlyDigits(raw);
  if (digits.length === 12) return { code: digits, verifier: null };
  if (digits.length === 16) return { code: digits.slice(0, 12), verifier: digits.slice(12) };
  return null;
}

export function classifyCiotProof(file: { name: string; type: string; size: number }) {
  if (file.size <= 0) return { ok: false as const, message: "O arquivo está vazio." };
  if (file.size > CIOT_PROOF_MAX_BYTES) {
    return { ok: false as const, message: "O comprovante passa de 20 MB." };
  }
  const type = (file.type || "").toLowerCase();
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  const contentType = Object.values(PROOF_TYPES).includes(type) ? type : PROOF_TYPES[extension];
  if (!contentType) {
    return { ok: false as const, message: smartflowErrorMessage("SMARTFLOW_CIOT_FILE_INVALID") };
  }
  return { ok: true as const, contentType };
}

export interface RegisterCiotInput {
  tenantId: string;
  freightId: string;
  /** Terceiro: instituicao e responsavel sao obrigatorios (IPEF). */
  ipef: boolean;
  code: string;
  institution: string;
  responsibleTaxId: string;
  note: string;
  file: File;
  replace: { documentId: string; reason: string } | null;
}

/** Problemas do formulario antes do envio, por campo (a tela mostra ao lado de cada um). */
export function registerCiotProblems(
  input: Omit<RegisterCiotInput, "tenantId" | "freightId" | "file"> & {
    file: { name: string; type: string; size: number } | null;
  },
): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!parseCiotCode(input.code))
    problems.code = smartflowErrorMessage("SMARTFLOW_CIOT_CODE_INVALID");
  const institution = normalizeCiotText(input.institution);
  if (
    (input.ipef && !institution) ||
    (institution && (institution.length < 2 || institution.length > 120))
  ) {
    problems.institution = smartflowErrorMessage("SMARTFLOW_CIOT_INSTITUTION_REQUIRED");
  }
  const responsible = normalizeTaxId(input.responsibleTaxId);
  if ((input.ipef && !responsible) || (responsible && !isValidTaxId(responsible))) {
    problems.responsibleTaxId = smartflowErrorMessage("SMARTFLOW_CIOT_RESPONSIBLE_INVALID");
  }
  if (input.note.trim().length > CIOT_NOTE_MAX) {
    problems.note = smartflowErrorMessage("SMARTFLOW_CIOT_NOTE_TOO_LONG");
  }
  if (!input.file) {
    problems.file = "Anexe o comprovante do CIOT (PDF ou imagem).";
  } else {
    const check = classifyCiotProof(input.file);
    if (!check.ok) problems.file = check.message;
  }
  if (input.replace && !between(input.replace.reason, CIOT_REASON_MIN, CIOT_REASON_MAX)) {
    problems.replace = smartflowErrorMessage("SMARTFLOW_CIOT_REPLACE_REQUIRED");
  }
  return problems;
}

export async function registerCiot(
  repository: SmartflowCiotRepository,
  input: RegisterCiotInput,
): Promise<Outcome<{ documentId: string; status: string }>> {
  const problems = registerCiotProblems(input);
  const first = Object.values(problems)[0];
  if (first) return { ok: false, message: first };
  const parsed = parseCiotCode(input.code);
  const check = classifyCiotProof(input.file);
  if (!parsed || !check.ok) return refuse("SMARTFLOW_CIOT_CODE_INVALID");

  let path: string;
  try {
    ({ path } = await repository.uploadProof({
      tenantId: input.tenantId,
      freightId: input.freightId,
      file: input.file,
      name: safeStorageName(input.file.name),
      contentType: check.contentType,
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? "");
    return {
      ok: false,
      message: /mime|content.?type|size|exceed/i.test(message)
        ? "O armazenamento recusou o arquivo (tipo ou tamanho). Envie um PDF ou imagem de até 20 MB."
        : `Não foi possível enviar o comprovante. Tente de novo. (${message})`,
    };
  }
  try {
    const value = await repository.registerManual({
      freightId: input.freightId,
      code: parsed.code,
      verifier: parsed.verifier,
      institution: normalizeCiotText(input.institution) || null,
      responsibleTaxId: normalizeTaxId(input.responsibleTaxId) || null,
      note: input.note.trim() || null,
      file: {
        path,
        name: input.file.name.slice(0, 200),
        mime: check.contentType,
        size: input.file.size,
      },
      replace: input.replace
        ? { documentId: input.replace.documentId, reason: normalizeCiotText(input.replace.reason) }
        : null,
    });
    return { ok: true, value };
  } catch (error) {
    // O banco recusou: o comprovante nao fica solto no armazenamento.
    await repository.removeProof(path).catch(() => undefined);
    return failure(error);
  }
}

export function cancelManualCiot(
  repository: SmartflowCiotRepository,
  input: { documentId: string; reason: string },
): Promise<Outcome<{ status: string }>> {
  const problem = ciotCancelReasonProblem(input.reason);
  if (problem) return Promise.resolve({ ok: false, message: problem });
  return attempt(() =>
    repository.cancelManual({
      documentId: input.documentId,
      reason: normalizeCiotText(input.reason),
    }),
  );
}

export function closeManualCiot(
  repository: SmartflowCiotRepository,
  input: { documentId: string; note: string },
): Promise<Outcome<{ status: string }>> {
  if (input.note.trim().length > CIOT_NOTE_MAX) return refuse("SMARTFLOW_CIOT_NOTE_TOO_LONG");
  return attempt(() =>
    repository.closeManual({ documentId: input.documentId, note: input.note.trim() || null }),
  );
}

/** Comprovante do CIOT registrado a mao. */
export function openCiotFile(
  repository: SmartflowCiotRepository,
  path: string,
): Promise<Outcome<string>> {
  return attempt(() => repository.fileUrl(path));
}
