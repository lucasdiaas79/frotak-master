import type {
  NfeLinkResult,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import { draftCatalog, draftAvailability } from "@/modules/smartflow-docs/domain/draftCatalog";
import {
  DRAFT_DOC_TYPES,
  draftSaveRequest,
  resolveDraft,
  type DocumentContext,
  type DraftDocType,
  type DraftGroupSpec,
  type DraftValue,
  type ResolvedDraft,
  type ResolvedDraftField,
} from "@/modules/smartflow-docs/domain/documentDraft";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  NFE_KEY_PROBLEM_TEXT,
  NFE_XML_PROBLEM_TEXT,
  classifyNfeFile,
  decodeXmlBytes,
  nfeKeyProblem,
  nfeReasonProblem,
  normalizeNfeKey,
  quickNfeXmlProblem,
  safeStorageName,
} from "@/modules/smartflow-docs/domain/nfe";

// Casos de uso da NF-e (demandas 08 e 09) e do rascunho (demanda 10). A tela confere o que da para
// conferir antes de enviar; quem decide e o banco, e o erro dele vira a mensagem da tela.

export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string };

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "");
}

function failure(error: unknown): { ok: false; message: string } {
  return { ok: false, message: smartflowErrorMessage(messageOf(error)) };
}

export function loadNfes(repository: SmartflowNfeRepository, freightId: string) {
  return repository.listNfes(freightId);
}

export interface AttachNfeInput {
  tenantId: string;
  freightId: string;
  file: Blob & { name: string };
  /** Chave digitada para PDF ou foto (opcional no envio; obrigatoria para aprovar). */
  accessKey?: string | null;
  replaces?: string | null;
}

/**
 * Envia o arquivo e vincula ao frete. Falha no envio ou no vinculo nao muda nada no frete (demanda
 * 08): o arquivo enviado e apagado de novo se o banco recusar.
 */
export async function attachNfe(
  repository: SmartflowNfeRepository,
  input: AttachNfeInput,
): Promise<Outcome<NfeLinkResult>> {
  const check = classifyNfeFile({
    name: input.file.name,
    type: input.file.type,
    size: input.file.size,
  });
  if (!check.ok) return { ok: false, message: check.message };

  const typedKey = input.accessKey ? normalizeNfeKey(input.accessKey) : "";
  if (typedKey) {
    const problem = nfeKeyProblem(typedKey);
    if (problem) return { ok: false, message: NFE_KEY_PROBLEM_TEXT[problem] };
  }

  let xml: string | null = null;
  if (check.format === "xml") {
    xml = decodeXmlBytes(new Uint8Array(await input.file.arrayBuffer()));
    const problem = quickNfeXmlProblem(xml);
    if (problem) return { ok: false, message: NFE_XML_PROBLEM_TEXT[problem] };
  }

  const name = safeStorageName(input.file.name);
  let path: string;
  try {
    ({ path } = await repository.uploadNfeFile({
      tenantId: input.tenantId,
      freightId: input.freightId,
      file: input.file,
      name,
      contentType: check.contentType,
    }));
  } catch (error) {
    const message = messageOf(error);
    return {
      ok: false,
      message: /mime|content.?type|size|exceed/i.test(message)
        ? "O armazenamento recusou o arquivo (tipo ou tamanho). Envie o XML, um PDF ou uma foto JPG/PNG."
        : `Não foi possível enviar o arquivo. Tente de novo. (${message})`,
    };
  }

  try {
    const result = await repository.linkNfe({
      freightId: input.freightId,
      file: {
        path,
        name: input.file.name.slice(0, 200),
        mime: check.contentType,
        size: input.file.size,
      },
      xml,
      accessKey: typedKey || null,
      replaces: input.replaces ?? null,
    });
    return { ok: true, value: result };
  } catch (error) {
    // O banco recusou: o arquivo nao fica solto no bucket.
    await repository.removeNfeFile(path).catch(() => undefined);
    return failure(error);
  }
}

export async function approveNfe(
  repository: SmartflowNfeRepository,
  input: {
    documentId: string;
    expectedStatus: string;
    note?: string | null;
    confirmWarnings: boolean;
  },
): Promise<Outcome<{ status: string; stage: string | null }>> {
  const note = input.note?.trim() || null;
  if (note && note.length > 500)
    return { ok: false, message: "A observação passa de 500 caracteres." };
  try {
    const value = await repository.reviewNfe({
      documentId: input.documentId,
      decision: "aprovar",
      reason: note,
      confirmWarnings: input.confirmWarnings,
      expectedStatus: input.expectedStatus,
    });
    return { ok: true, value };
  } catch (error) {
    return failure(error);
  }
}

export async function rejectNfe(
  repository: SmartflowNfeRepository,
  input: { documentId: string; expectedStatus: string; reason: string },
): Promise<Outcome<{ status: string; stage: string | null }>> {
  const problem = nfeReasonProblem(input.reason);
  if (problem) return { ok: false, message: problem };
  try {
    const value = await repository.reviewNfe({
      documentId: input.documentId,
      decision: "reprovar",
      reason: input.reason.trim(),
      confirmWarnings: false,
      expectedStatus: input.expectedStatus,
    });
    return { ok: true, value };
  } catch (error) {
    return failure(error);
  }
}

export async function informNfeKey(
  repository: SmartflowNfeRepository,
  input: { documentId: string; accessKey: string },
): Promise<Outcome<string>> {
  const key = normalizeNfeKey(input.accessKey);
  const problem = nfeKeyProblem(key);
  if (problem) return { ok: false, message: NFE_KEY_PROBLEM_TEXT[problem] };
  try {
    await repository.setNfeKey(input.documentId, key);
    return { ok: true, value: key };
  } catch (error) {
    return failure(error);
  }
}

export async function removeNfe(
  repository: SmartflowNfeRepository,
  input: { documentId: string; reason: string },
): Promise<Outcome<true>> {
  const problem = nfeReasonProblem(input.reason);
  if (problem) return { ok: false, message: problem };
  try {
    await repository.unlinkNfe(input.documentId, input.reason.trim());
    return { ok: true, value: true };
  } catch (error) {
    return failure(error);
  }
}

export async function openNfeFile(
  repository: SmartflowNfeRepository,
  file: { bucket: string; path: string },
): Promise<Outcome<string>> {
  try {
    return { ok: true, value: await repository.fileUrl(file.bucket, file.path) };
  } catch (error) {
    return failure(error);
  }
}

// Rascunho ---------------------------------------------------------------------------------------

export interface DraftView {
  docType: DraftDocType;
  available: boolean;
  /** Por que o documento nao se prepara aqui (dispensado, CIOT manual...). */
  unavailableReason: string | null;
  editable: boolean;
  groups: readonly DraftGroupSpec[];
  draft: ResolvedDraft;
}

export function buildDraftViews(context: DocumentContext): DraftView[] {
  return DRAFT_DOC_TYPES.map((docType) => {
    const availability = draftAvailability(docType, context);
    const catalog = draftCatalog(docType, context);
    return {
      docType,
      available: availability.available,
      unavailableReason: availability.available ? null : availability.reason,
      editable: context.editable[docType],
      groups: catalog.groups,
      draft: resolveDraft(catalog, context, context.drafts[docType]),
    };
  });
}

export async function loadDocumentDrafts(repository: SmartflowNfeRepository, freightId: string) {
  const context = await repository.getDocumentContext(freightId);
  return { context, views: buildDraftViews(context) };
}

/** Grava um campo: valor igual ao automatico (ou vazio) volta ao automatico. */
export async function saveDraftField(
  repository: SmartflowNfeRepository,
  input: { freightId: string; docType: DraftDocType; field: ResolvedDraftField; next: DraftValue },
): Promise<Outcome<{ changed: boolean; restored: boolean }>> {
  if (!input.field.spec.editable) {
    return {
      ok: false,
      message: "Este dado vem do Central ou de outro documento e não muda aqui.",
    };
  }
  const request = draftSaveRequest(input.field, input.next);
  try {
    const result = await repository.setDraftField({
      freightId: input.freightId,
      docType: input.docType,
      field: request.field,
      value: request.value,
      autoValue: request.autoValue,
      label: request.label,
    });
    return { ok: true, value: { changed: result.changed, restored: request.value === null } };
  } catch (error) {
    return failure(error);
  }
}
