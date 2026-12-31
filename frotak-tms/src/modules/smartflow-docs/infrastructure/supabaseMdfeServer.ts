import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CteServerError,
  type FocusAccess,
  type FocusEnvironment,
  type FocusHookEvent,
} from "@/modules/smartflow-docs/application/cteServer";
import type {
  MdfeApplyOutcome,
  MdfeApplySource,
  MdfeAttemptRecord,
  MdfeCloseResult,
  MdfeCloseRow,
  MdfeDocumentRow,
  MdfeServerStore,
  MdfeStoredFiles,
} from "@/modules/smartflow-docs/application/mdfeServer";
import type { MdfeFiles, MdfeResult } from "@/modules/smartflow-docs/domain/mdfeFocus";
import type { MdfePayload } from "@/modules/smartflow-docs/domain/mdfeMapping";
import { SupabaseCteServerStore } from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";

// Banco do cliente no servidor do TMS para o MDF-e: funcoes da migration 202612310001, fechadas
// para o usuario (so a service_role). O contexto do frete, o acesso a Focus e o upload sao os
// mesmos do CT-e.

type Row = Record<string, unknown>;

const DOCUMENT_COLUMNS =
  "id, tenant_id, freight_id, doc_type, status, reference, environment, last_synced_at, last_sync_source, metadata, xml_storage_path, pdf_storage_path, cancel_xml_storage_path, close_xml_storage_path";

function databaseError(error: { message: string; code?: string }): CteServerError | Error {
  const match = /(MODULE_DISABLED|SMARTFLOW_[A-Z_]+)/.exec(error.message ?? "");
  if (!match) return new Error(error.message);
  const code = match[1];
  const status =
    code === "MODULE_DISABLED" || code.includes("PERMISSION") || code.includes("ACCESS")
      ? 403
      : code.includes("NOT_FOUND")
        ? 404
        : 409;
  return new CteServerError(code, status);
}

function fail(error: { message: string; code?: string } | null) {
  if (error) throw databaseError(error);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function environmentOf(value: unknown): FocusEnvironment | null {
  return value === "homologacao" || value === "producao" ? value : null;
}

export function mdfeFilesOf(value: unknown): MdfeFiles {
  const data = record(value);
  const files: MdfeFiles = {};
  if (str(data.xml)) files.xml = data.xml as string;
  if (str(data.damdfe)) files.damdfe = data.damdfe as string;
  if (str(data.cancelXml)) files.cancelXml = data.cancelXml as string;
  if (str(data.closeXml)) files.closeXml = data.closeXml as string;
  return files;
}

function closeOf(value: unknown): MdfeCloseRow | null {
  const data = record(value);
  const situacao = str(data.situacao);
  if (!situacao) return null;
  const local = record(data.local);
  const codigo = str(local.codigo);
  return {
    situacao,
    local:
      codigo && str(local.uf)
        ? { codigo, nome: String(local.nome ?? codigo), uf: String(local.uf) }
        : null,
    data: str(data.data),
    tentativas: Number(data.tentativas ?? 0) || 0,
  };
}

function documentFromRow(row: Row): MdfeDocumentRow {
  const metadata = record(row.metadata);
  return {
    documentId: String(row.id),
    tenantId: String(row.tenant_id),
    freightId: String(row.freight_id),
    reference: String(row.reference),
    environment: environmentOf(row.environment),
    status: String(row.status),
    lastSyncedAt: str(row.last_synced_at),
    lastSyncSource: str(row.last_sync_source),
    focusFiles: mdfeFilesOf(metadata.arquivosFocus),
    hasXml: !!str(row.xml_storage_path),
    hasPdf: !!str(row.pdf_storage_path),
    hasCancelXml: !!str(row.cancel_xml_storage_path),
    hasCloseXml: !!str(row.close_xml_storage_path),
    close: closeOf(metadata.encerramento),
    cancelSituation: str(record(metadata.cancelamento).situacao),
  };
}

function dueFromJson(value: unknown): MdfeDocumentRow {
  const row = record(value);
  return {
    documentId: String(row.documentId),
    tenantId: String(row.tenantId),
    freightId: String(row.freightId),
    reference: String(row.reference),
    environment: environmentOf(row.environment),
    status: String(row.status),
    lastSyncedAt: null,
    lastSyncSource: null,
    focusFiles: mdfeFilesOf(row.files),
    hasXml: row.hasXml === true,
    hasPdf: row.hasPdf === true,
    hasCancelXml: row.hasCancelXml === true,
    hasCloseXml: row.hasCloseXml === true,
    close: closeOf(row.close),
    cancelSituation: str(record(row.cancel).situacao),
  };
}

export class SupabaseMdfeServerStore implements MdfeServerStore {
  private readonly supabase: SupabaseClient;
  private readonly shared: SupabaseCteServerStore;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
    this.shared = new SupabaseCteServerStore(supabase);
  }

  private async rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.supabase.rpc(name, args);
    fail(error);
    return data as T;
  }

  documentContext(freightId: string) {
    return this.shared.documentContext(freightId);
  }

  focusAccess(tenantId: string): Promise<FocusAccess> {
    return this.shared.focusAccess(tenantId);
  }

  saveHook(input: {
    tenantId: string;
    environment: FocusEnvironment;
    event: FocusHookEvent;
    hookId: string;
    url: string;
    cnpj: string;
  }) {
    return this.shared.saveHook(input);
  }

  upload(path: string, bytes: Uint8Array, contentType: string) {
    return this.shared.upload(path, bytes, contentType);
  }

  async begin(input: {
    freightId: string;
    actorId: string;
    payload: MdfePayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: FocusEnvironment;
    correlationId: string;
  }) {
    const data = await this.rpc<Row>("smartflow_mdfe_begin", {
      p_freight_id: input.freightId,
      p_actor: input.actorId,
      p_payload: input.payload,
      p_origins: input.origins,
      p_fingerprint: input.fingerprint,
      p_environment: input.environment,
      p_correlation: input.correlationId,
    });
    return {
      documentId: String(data.documentId),
      reference: String(data.reference),
      reused: data.reused === true,
    };
  }

  async attempt(documentId: string, actorId: string | null, attempt: MdfeAttemptRecord) {
    await this.rpc("smartflow_mdfe_attempt", {
      p_document_id: documentId,
      p_actor: actorId,
      p_attempt: attempt,
    });
  }

  async apply(
    documentId: string,
    result: MdfeResult,
    source: MdfeApplySource,
    actorId: string | null,
    correlationId?: string | null,
  ): Promise<MdfeApplyOutcome> {
    const data = await this.rpc<Row>("smartflow_mdfe_apply", {
      p_document_id: documentId,
      p_result: result,
      p_source: source,
      p_actor: actorId,
      p_correlation: correlationId ?? null,
    });
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      applied: data.applied === true,
      needFiles: data.needFiles === true,
      files: mdfeFilesOf(data.files),
      reference: String(data.reference),
      environment: environmentOf(data.environment),
      tenantId: String(data.tenantId),
      freightId: String(data.freightId),
    };
  }

  async setFiles(documentId: string, files: MdfeStoredFiles) {
    await this.rpc("smartflow_mdfe_set_files", { p_document_id: documentId, p_files: files });
  }

  async due(limit: number) {
    const data = await this.rpc<unknown[]>("smartflow_mdfe_due", { p_limit: limit });
    return Array.isArray(data) ? data.map(dueFromJson) : [];
  }

  async reschedule(documentId: string) {
    await this.rpc("smartflow_mdfe_reschedule", { p_document_id: documentId });
  }

  async document(documentId: string) {
    const { data, error } = await this.supabase
      .from("freight_fiscal_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("id", documentId)
      .eq("doc_type", "mdfe")
      .maybeSingle();
    fail(error);
    return data ? documentFromRow(data as Row) : null;
  }

  async byReference(tenantId: string, reference: string) {
    const data = await this.rpc<Row | null>("smartflow_mdfe_by_reference", {
      p_tenant_id: tenantId,
      p_reference: reference,
    });
    return data?.documentId ? this.document(String(data.documentId)) : null;
  }

  async webhook(documentId: string, digest: string, summary: Record<string, unknown>) {
    const data = await this.rpc<Row>("smartflow_mdfe_webhook", {
      p_document_id: documentId,
      p_digest: digest,
      p_summary: summary,
    });
    return { duplicate: data?.duplicate === true };
  }

  async beginCancel(documentId: string, actorId: string, reason: string) {
    const data = await this.rpc<Row>("smartflow_mdfe_begin_cancel", {
      p_document_id: documentId,
      p_actor: actorId,
      p_reason: reason,
    });
    return { reason: String(data.reason) };
  }

  async finishCancel(
    documentId: string,
    actorId: string,
    result: {
      outcome: "cancelado" | "recusado" | "erro";
      sefazStatus?: string;
      sefazMessage?: string;
      message?: string;
      files?: MdfeFiles;
    },
  ) {
    await this.rpc("smartflow_mdfe_finish_cancel", {
      p_document_id: documentId,
      p_actor: actorId,
      p_result: result,
    });
  }

  async beginClose(
    documentId: string,
    actorId: string | null,
    place: { codigo: string; uf: string; data?: string | null },
    source: "operador" | "agendada",
  ) {
    const data = await this.rpc<Row>("smartflow_mdfe_begin_close", {
      p_document_id: documentId,
      p_actor: actorId,
      p_place: { codigo: place.codigo, uf: place.uf, data: place.data ?? null },
      p_source: source,
    });
    const placeRow = record(data.place);
    return {
      place: {
        codigo: String(placeRow.codigo ?? place.codigo),
        nome: String(placeRow.nome ?? ""),
        uf: String(placeRow.uf ?? place.uf),
      },
      date: String(data.date),
    };
  }

  async finishClose(documentId: string, actorId: string | null, result: MdfeCloseResult) {
    await this.rpc("smartflow_mdfe_finish_close", {
      p_document_id: documentId,
      p_actor: actorId,
      p_result: result,
    });
  }
}
