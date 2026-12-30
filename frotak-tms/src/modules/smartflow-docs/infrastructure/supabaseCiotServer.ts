import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AnttAccess,
  AnttEnvironment,
  CiotAttemptRecord,
  CiotDueJob,
  CiotServerStore,
  CiotTicket,
  CiotValidationRecord,
  CloseTicket,
  FinishResult,
  RectifyTicket,
} from "@/modules/smartflow-docs/application/ciotServer";
import { CteServerError, type SealedSecret } from "@/modules/smartflow-docs/application/cteServer";
import type { CiotApplyResult } from "@/modules/smartflow-docs/domain/ciotAntt";
import type { CiotPayload } from "@/modules/smartflow-docs/domain/ciotMapping";
import { ciotSnapshotFromRpc } from "@/modules/smartflow-docs/infrastructure/ciotRows";
import { documentContextFromRpc } from "@/modules/smartflow-docs/infrastructure/nfeRows";

// Banco do cliente no servidor do TMS para o CIOT. A loja usa a service_role (funcoes da migration
// 202612300002, fechadas para o usuario); o portao e o mesmo do CT-e (sessao do usuario).

type Row = Record<string, unknown>;

/** Codigo do SmartFlow no erro do banco (ex.: SMARTFLOW_CIOT_IN_PROGRESS) com o status HTTP. */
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

function str(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function num(value: unknown): number | null {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function environmentOf(value: unknown): AnttEnvironment | null {
  return value === "homologacao" || value === "producao" ? value : null;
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

function ticketOf(data: Row): CiotTicket {
  return {
    documentId: String(data.documentId),
    tenantId: String(data.tenantId),
    freightId: String(data.freightId),
    reference: String(data.reference ?? ""),
    environment: environmentOf(data.environment),
    code: str(data.code),
    verifier: str(data.verifier),
    operationId: str(data.operationId),
    operationYear: num(data.operationYear),
  };
}

function dueOf(value: unknown): CiotDueJob {
  const row = (value ?? {}) as Row;
  const job = row.job === "transmitir" || row.job === "encerrar" ? row.job : "consultar";
  return {
    documentId: String(row.documentId),
    tenantId: String(row.tenantId),
    freightId: String(row.freightId),
    reference: String(row.reference ?? ""),
    environment: environmentOf(row.environment),
    status: String(row.status ?? ""),
    job,
    operationId: str(row.operationId),
    operationYear: num(row.operationYear),
    attempts: num(row.attempts) ?? 0,
    payload: row.payload && typeof row.payload === "object" ? (row.payload as CiotPayload) : null,
  };
}

export class SupabaseCiotServerStore implements CiotServerStore {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.supabase.rpc(name, args);
    if (error) throw databaseError(error);
    return data as T;
  }

  async documentContext(freightId: string) {
    return documentContextFromRpc(
      await this.rpc("get_smartflow_document_context", { p_freight_id: freightId }),
    );
  }

  async snapshot(freightId: string) {
    return ciotSnapshotFromRpc(
      await this.rpc("get_smartflow_ciot", { p_freight_id: freightId }),
      freightId,
    );
  }

  async freightOf(documentId: string) {
    const { data, error } = await this.supabase
      .from("freight_fiscal_documents")
      .select("freight_id, doc_type")
      .eq("id", documentId)
      .maybeSingle();
    if (error) throw databaseError(error);
    const row = data as Row | null;
    return row && row.doc_type === "ciot" ? String(row.freight_id) : null;
  }

  async anttAccess(tenantId: string): Promise<AnttAccess> {
    const data = (await this.rpc<Row>("smartflow_antt_access", { p_tenant_id: tenantId })) ?? {};
    const emitter = data.emitter && typeof data.emitter === "object" ? (data.emitter as Row) : null;
    const meta =
      data.certificateMeta && typeof data.certificateMeta === "object"
        ? (data.certificateMeta as Row)
        : {};
    return {
      tenantId,
      moduleEnabled: data.moduleEnabled === true,
      configured: data.configured === true,
      status: str(data.status),
      environment: environmentOf(data.environment),
      ready: data.ready === true,
      eligible: data.eligible === true,
      baseUrl: str(data.baseUrl),
      certificate: sealedOf(data.certificate),
      certificateNotAfter: str(meta.notAfter),
      emitter: emitter
        ? {
            cnpj: String(emitter.cnpj ?? ""),
            rntrc: String(emitter.rntrc ?? ""),
            legalName: String(emitter.legalName ?? ""),
          }
        : null,
    };
  }

  async reserve(tenantId: string, year: number) {
    return Number(
      await this.rpc("smartflow_ciot_reserve", { p_tenant_id: tenantId, p_year: year }),
    );
  }

  async saveValidation(
    freightId: string,
    actorId: string,
    correlationId: string,
    result: CiotValidationRecord,
  ) {
    const data = await this.rpc<Row>("smartflow_ciot_save_validation", {
      p_freight_id: freightId,
      p_actor: actorId,
      p_correlation: correlationId,
      p_result: result,
    });
    return {
      validationId: String(data.validationId),
      outcome: String(data.outcome),
      checkedAt: String(data.checkedAt),
    };
  }

  async begin(input: {
    freightId: string;
    actorId: string;
    payload: CiotPayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: AnttEnvironment;
    correlationId: string;
    extras: Record<string, unknown>;
  }) {
    const data = await this.rpc<Row>("smartflow_ciot_begin", {
      p_freight_id: input.freightId,
      p_actor: input.actorId,
      p_payload: input.payload,
      p_origins: input.origins,
      p_fingerprint: input.fingerprint,
      p_environment: input.environment,
      p_correlation: input.correlationId,
      p_extras: input.extras,
    });
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      reference: String(data.reference ?? ""),
      operationId: String(data.operationId),
      operationYear: Number(data.operationYear),
    };
  }

  async attempt(
    freightId: string,
    documentId: string | null,
    actorId: string | null,
    attempt: CiotAttemptRecord,
  ) {
    await this.rpc("smartflow_ciot_attempt", {
      p_freight_id: freightId,
      p_document_id: documentId,
      p_actor: actorId,
      p_attempt: attempt,
    });
  }

  async apply(
    documentId: string,
    result: CiotApplyResult,
    source: "emissao" | "agendada" | "operador",
    actorId: string | null,
    correlationId?: string | null,
  ) {
    const data = await this.rpc<Row>("smartflow_ciot_apply", {
      p_document_id: documentId,
      p_result: result,
      p_source: source,
      p_actor: actorId,
      p_correlation: correlationId ?? null,
    });
    return {
      status: String(data.status),
      applied: data.applied === true,
      code: str(data.code),
      verifier: str(data.verifier),
    };
  }

  async due(limit: number) {
    const data = await this.rpc<unknown[]>("smartflow_ciot_due", { p_limit: limit });
    return Array.isArray(data) ? data.map(dueOf) : [];
  }

  async reschedule(documentId: string, message: string | null) {
    await this.rpc("smartflow_ciot_reschedule", { p_document_id: documentId, p_message: message });
  }

  async beginClose(
    documentId: string,
    actorId: string | null,
    correlationId: string,
  ): Promise<CloseTicket> {
    const data = await this.rpc<Row>("smartflow_ciot_begin_close", {
      p_document_id: documentId,
      p_actor: actorId,
      p_correlation: correlationId,
    });
    return {
      ...ticketOf(data),
      operationType: str(data.operationType),
      weight: str(data.weight),
      attempts: num(data.attempts) ?? 0,
    };
  }

  async finishClose(documentId: string, actorId: string | null, result: FinishResult) {
    const data = await this.rpc<Row>("smartflow_ciot_finish_close", {
      p_document_id: documentId,
      p_actor: actorId,
      p_result: result,
    });
    return { status: String(data?.status ?? "") };
  }

  async beginCancel(documentId: string, actorId: string, reason: string) {
    const data = await this.rpc<Row>("smartflow_ciot_begin_cancel", {
      p_document_id: documentId,
      p_actor: actorId,
      p_reason: reason,
    });
    return { ...ticketOf(data), reason: String(data.reason ?? reason) };
  }

  async finishCancel(documentId: string, actorId: string, result: FinishResult) {
    const data = await this.rpc<Row>("smartflow_ciot_finish_cancel", {
      p_document_id: documentId,
      p_actor: actorId,
      p_result: result,
    });
    return { status: String(data?.status ?? "") };
  }

  async beginRectification(input: {
    documentId: string;
    actorId: string;
    changes: Record<string, string>;
    reason: string;
    correlationId: string;
  }): Promise<RectifyTicket> {
    const data = await this.rpc<Row>("smartflow_ciot_begin_rectification", {
      p_document_id: input.documentId,
      p_actor: input.actorId,
      p_changes: input.changes,
      p_reason: input.reason,
      p_correlation: input.correlationId,
    });
    const after = data.after && typeof data.after === "object" ? (data.after as Row) : {};
    return {
      ...ticketOf(data),
      rectificationId: String(data.rectificationId),
      after: Object.fromEntries(Object.entries(after).map(([key, value]) => [key, str(value)])),
    };
  }

  async finishRectification(rectificationId: string, actorId: string, result: FinishResult) {
    const data = await this.rpc<Row>("smartflow_ciot_finish_rectification", {
      p_rectification_id: rectificationId,
      p_actor: actorId,
      p_result: result,
    });
    return { status: String(data?.status ?? "") };
  }
}
