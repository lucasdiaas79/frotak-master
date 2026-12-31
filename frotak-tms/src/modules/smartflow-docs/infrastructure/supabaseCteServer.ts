import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ApplyOutcome,
  ApplySource,
  AttemptRecord,
  CteActor,
  CteDocumentRow,
  CteServerStore,
  CteUserGate,
  FocusAccess,
  FocusEnvironment,
  SealedSecret,
  StoredFile,
} from "@/modules/smartflow-docs/application/cteServer";
import { CteServerError } from "@/modules/smartflow-docs/application/cteServer";
import type { SmartflowPermission } from "@/modules/smartflow-docs/domain/access";
import type { CteFiles, CteResult } from "@/modules/smartflow-docs/domain/cteFocus";
import type { CtePayload } from "@/modules/smartflow-docs/domain/cteMapping";
import { documentContextFromRpc } from "@/modules/smartflow-docs/infrastructure/nfeRows";

// Banco do cliente no servidor do TMS. A loja usa a service_role (funcoes da migration
// 202612300001, fechadas para o usuario); o portao usa a sessao do proprio usuario para conferir
// modulo e permissao em public.smartflow_action_actor.

type Row = Record<string, unknown>;

const BUCKET = "freight-documents";

const DOCUMENT_COLUMNS =
  "id, tenant_id, freight_id, doc_type, status, reference, environment, last_synced_at, last_sync_source, metadata, xml_storage_path, pdf_storage_path, cancel_xml_storage_path";

/** Codigo do SmartFlow no erro do banco (ex.: SMARTFLOW_CTE_IN_PROGRESS) com o status HTTP. */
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

function environmentOf(value: unknown): FocusEnvironment | null {
  return value === "homologacao" || value === "producao" ? value : null;
}

function filesOf(value: unknown): CteFiles {
  const record = value && typeof value === "object" ? (value as Row) : {};
  const files: CteFiles = {};
  if (str(record.xml)) files.xml = record.xml as string;
  if (str(record.dacte)) files.dacte = record.dacte as string;
  if (str(record.cancelXml)) files.cancelXml = record.cancelXml as string;
  return files;
}

function sealedOf(value: unknown): SealedSecret | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Row;
  if (typeof record.data !== "string" || typeof record.iv !== "string") return undefined;
  return {
    v: Number(record.v),
    alg: String(record.alg ?? ""),
    kid: String(record.kid ?? ""),
    iv: String(record.iv),
    tag: String(record.tag ?? ""),
    data: String(record.data),
  };
}

function documentFromRow(row: Row): CteDocumentRow {
  const metadata = row.metadata && typeof row.metadata === "object" ? (row.metadata as Row) : {};
  return {
    documentId: String(row.id),
    tenantId: String(row.tenant_id),
    freightId: String(row.freight_id),
    reference: String(row.reference),
    environment: environmentOf(row.environment),
    status: String(row.status),
    lastSyncedAt: str(row.last_synced_at),
    lastSyncSource: str(row.last_sync_source),
    focusFiles: filesOf(metadata.arquivosFocus),
    hasXml: !!str(row.xml_storage_path),
    hasPdf: !!str(row.pdf_storage_path),
    hasCancelXml: !!str(row.cancel_xml_storage_path),
  };
}

function dueFromJson(value: unknown): CteDocumentRow {
  const row = (value ?? {}) as Row;
  return {
    documentId: String(row.documentId),
    tenantId: String(row.tenantId),
    freightId: String(row.freightId),
    reference: String(row.reference),
    environment: environmentOf(row.environment),
    status: String(row.status),
    lastSyncedAt: null,
    lastSyncSource: null,
    focusFiles: filesOf(row.files),
    hasXml: row.hasXml === true,
    hasPdf: row.hasPdf === true,
    hasCancelXml: row.hasCancelXml === true,
  };
}

export class SupabaseCteServerStore implements CteServerStore {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.supabase.rpc(name, args);
    fail(error);
    return data as T;
  }

  async documentContext(freightId: string) {
    return documentContextFromRpc(
      await this.rpc("get_smartflow_document_context", { p_freight_id: freightId }),
    );
  }

  async focusAccess(tenantId: string): Promise<FocusAccess> {
    const data = (await this.rpc<Row>("smartflow_focus_access", { p_tenant_id: tenantId })) ?? {};
    const tokens = (data.tokens ?? {}) as Row;
    const hooks = (data.hooks ?? {}) as Record<string, Row>;
    return {
      tenantId,
      moduleEnabled: data.moduleEnabled === true,
      configured: data.configured === true,
      status: str(data.status),
      environment: environmentOf(data.environment),
      ready: data.ready === true,
      tokens: {
        homologacao: sealedOf(tokens.homologacao),
        producao: sealedOf(tokens.producao),
      },
      emitterCnpj: str(data.emitterCnpj),
      hooks: Object.fromEntries(
        Object.entries(hooks).map(([key, hook]) => [
          key,
          { id: String(hook.id ?? ""), url: String(hook.url ?? ""), cnpj: String(hook.cnpj ?? "") },
        ]),
      ),
    };
  }

  async saveHook(input: {
    tenantId: string;
    environment: FocusEnvironment;
    event: "cte" | "mdfe";
    hookId: string;
    url: string;
    cnpj: string;
  }) {
    await this.rpc("smartflow_focus_save_hook", {
      p_tenant_id: input.tenantId,
      p_environment: input.environment,
      p_event: input.event,
      p_hook_id: input.hookId,
      p_url: input.url,
      p_cnpj: input.cnpj,
    });
  }

  async begin(input: {
    freightId: string;
    actorId: string;
    payload: CtePayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: FocusEnvironment;
    correlationId: string;
  }) {
    const data = await this.rpc<Row>("smartflow_cte_begin", {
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

  async attempt(documentId: string, actorId: string | null, attempt: AttemptRecord) {
    await this.rpc("smartflow_cte_attempt", {
      p_document_id: documentId,
      p_actor: actorId,
      p_attempt: attempt,
    });
  }

  async apply(
    documentId: string,
    result: CteResult,
    source: ApplySource,
    actorId: string | null,
    correlationId?: string | null,
  ): Promise<ApplyOutcome> {
    const data = await this.rpc<Row>("smartflow_cte_apply", {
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
      files: filesOf(data.files),
      reference: String(data.reference),
      environment: environmentOf(data.environment),
      tenantId: String(data.tenantId),
      freightId: String(data.freightId),
    };
  }

  async setFiles(
    documentId: string,
    files: {
      xml?: StoredFile;
      pdf?: StoredFile;
      cancelXml?: StoredFile;
      failed?: boolean;
      message?: string;
    },
  ) {
    await this.rpc("smartflow_cte_set_files", { p_document_id: documentId, p_files: files });
  }

  async due(limit: number) {
    const data = await this.rpc<unknown[]>("smartflow_cte_due", { p_limit: limit });
    return Array.isArray(data) ? data.map(dueFromJson) : [];
  }

  async reschedule(documentId: string) {
    await this.rpc("smartflow_cte_reschedule", { p_document_id: documentId });
  }

  async document(documentId: string) {
    const { data, error } = await this.supabase
      .from("freight_fiscal_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("id", documentId)
      .eq("doc_type", "cte")
      .maybeSingle();
    fail(error);
    return data ? documentFromRow(data as Row) : null;
  }

  async byReference(tenantId: string, reference: string) {
    const data = await this.rpc<Row | null>("smartflow_cte_by_reference", {
      p_tenant_id: tenantId,
      p_reference: reference,
    });
    return data?.documentId ? this.document(String(data.documentId)) : null;
  }

  async webhook(documentId: string, digest: string, summary: Record<string, unknown>) {
    const data = await this.rpc<Row>("smartflow_cte_webhook", {
      p_document_id: documentId,
      p_digest: digest,
      p_summary: summary,
    });
    return { duplicate: data?.duplicate === true };
  }

  async beginCancel(documentId: string, actorId: string, reason: string) {
    const data = await this.rpc<Row>("smartflow_cte_begin_cancel", {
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
      files?: CteFiles;
    },
  ) {
    await this.rpc("smartflow_cte_finish_cancel", {
      p_document_id: documentId,
      p_actor: actorId,
      p_result: result,
    });
  }

  async beginCorrection(input: {
    documentId: string;
    actorId: string;
    field: string;
    value: string;
    correlationId: string;
  }) {
    const data = await this.rpc<Row>("smartflow_cte_begin_correction", {
      p_document_id: input.documentId,
      p_actor: input.actorId,
      p_field: input.field,
      p_value: input.value,
      p_correlation: input.correlationId,
    });
    return { correctionId: String(data.correctionId) };
  }

  async finishCorrection(
    correctionId: string,
    actorId: string,
    result: {
      outcome: "autorizada" | "rejeitada";
      sequence?: number;
      sefazStatus?: string;
      message?: string;
      xml?: StoredFile;
    },
  ) {
    await this.rpc("smartflow_cte_finish_correction", {
      p_correction_id: correctionId,
      p_actor: actorId,
      p_result: result,
    });
  }

  async upload(path: string, bytes: Uint8Array, contentType: string) {
    const { error } = await this.supabase.storage
      .from(BUCKET)
      .upload(path, bytes, { contentType, upsert: true });
    if (error) throw new Error(error.message);
  }
}

/** Sessao do usuario: o banco confere o modulo e a permissao no cliente do frete. */
export class SupabaseCteUserGate implements CteUserGate {
  private readonly clientFor: (accessToken: string) => SupabaseClient;

  constructor(clientFor: (accessToken: string) => SupabaseClient) {
    this.clientFor = clientFor;
  }

  async actor(
    accessToken: string,
    freightId: string,
    permission: SmartflowPermission,
  ): Promise<CteActor> {
    if (!accessToken) throw new CteServerError("SMARTFLOW_SESSION_REQUIRED", 401);
    const { data, error } = await this.clientFor(accessToken).rpc("smartflow_action_actor", {
      p_freight_id: freightId,
      p_permission: permission,
    });
    if (error) {
      if (/jwt|token|unauthori/i.test(error.message) && !/SMARTFLOW_/.test(error.message)) {
        throw new CteServerError("SMARTFLOW_SESSION_REQUIRED", 401);
      }
      throw databaseError(error);
    }
    const row = (data ?? {}) as Row;
    return {
      userId: String(row.userId),
      label: String(row.label ?? "Usuário"),
      tenantId: String(row.tenantId),
      freightId: String(row.freightId),
    };
  }
}
