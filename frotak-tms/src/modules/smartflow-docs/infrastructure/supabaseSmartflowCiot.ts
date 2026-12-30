import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CiotConsultReply,
  CiotDeclareReply,
  CiotManualInput,
  CiotRectifyReply,
  CiotRequestReply,
  CiotValidateReply,
  SmartflowCiotRepository,
} from "@/modules/smartflow-docs/application/ports";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { ciotSnapshotFromRpc } from "@/modules/smartflow-docs/infrastructure/ciotRows";

// CIOT no navegador. A leitura e o registro a mao usam a sessao do usuario (RLS e as funcoes do
// banco conferem perfil e situacao); a validacao, a declaracao e o resto da ANTT vao ao servidor do
// TMS (/api/smartflow/ciot/*) com o token da sessao: o navegador nunca ve o certificado.

type Row = Record<string, unknown>;

const BUCKET = "freight-documents";

const NO_SERVER =
  "O servidor do FrotaK não respondeu. A situação do CIOT se atualiza sozinha; confira antes de tentar de novo.";

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function texts(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

/**
 * Erro da rota em texto pronto: a mensagem do catalogo e, quando a rota manda, os motivos da ANTT
 * (validacao bloqueada), a falha da ANTT ou as pendencias da conferencia.
 */
function routeError(body: Row | null, status: number): Error {
  const details = body?.details && typeof body.details === "object" ? (body.details as Row) : {};
  const code = str(body?.code);
  const known = code && smartflowErrorMessage(code) !== code ? smartflowErrorMessage(code) : null;
  const reasons = texts(details.reasons);
  if (known && reasons.length) return new Error(`${known} ${reasons.join(" ")}`);
  const detail = str(details.message);
  if (known && detail) return new Error(`${known} (${detail})`);
  const pendencias = Array.isArray(details.pendencias)
    ? (details.pendencias as Row[])
        .map((item) => [str(item?.label), str(item?.message)].filter(Boolean).join(": "))
        .filter(Boolean)
    : [];
  if (known && pendencias.length)
    return new Error(`${known} ${pendencias.slice(0, 3).join("; ")}.`);
  if (known) return new Error(known);
  return new Error(
    str(body?.message) ?? (status === 401 ? "SMARTFLOW_SESSION_REQUIRED" : NO_SERVER),
  );
}

export class SupabaseSmartflowCiotRepository implements SmartflowCiotRepository {
  private readonly supabase: SupabaseClient;
  private readonly accessToken: () => Promise<string | null>;

  constructor(supabase: SupabaseClient, accessToken: () => Promise<string | null>) {
    this.supabase = supabase;
    this.accessToken = accessToken;
  }

  async getCiot(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_ciot", {
      p_freight_id: freightId,
    });
    fail(error);
    return ciotSnapshotFromRpc(data, freightId);
  }

  private async post(action: string, body: Record<string, unknown>): Promise<Row> {
    const token = await this.accessToken();
    if (!token) throw new Error("SMARTFLOW_SESSION_REQUIRED");
    let response: Response;
    try {
      response = await fetch(`/api/smartflow/ciot/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error(NO_SERVER);
    }
    let parsed: Row | null = null;
    try {
      const value: unknown = await response.json();
      parsed = value && typeof value === "object" ? (value as Row) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok || parsed?.ok !== true) throw routeError(parsed, response.status);
    return parsed;
  }

  async validate(freightId: string): Promise<CiotValidateReply> {
    const data = await this.post("validate", { freightId });
    const outcome =
      data.outcome === "liberado" || data.outcome === "bloqueado" ? data.outcome : "indisponivel";
    return {
      validationId: String(data.validationId ?? ""),
      outcome,
      reasons: texts(data.reasons),
      message: str(data.message),
    };
  }

  private declareReply(data: Row): CiotDeclareReply {
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      reference: String(data.reference ?? ""),
      operationId: str(data.operationId),
      warning: str(data.warning),
    };
  }

  async declare(input: { freightId: string; fingerprint: string; pisoConfirmed: boolean }) {
    return this.declareReply(await this.post("declare", input));
  }

  async contingency(input: {
    freightId: string;
    fingerprint: string;
    justification: string;
    pisoConfirmed: boolean;
  }) {
    return this.declareReply(await this.post("contingency", input));
  }

  async consult(documentId: string): Promise<CiotConsultReply> {
    const data = await this.post("consult", { documentId });
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      changed: data.changed === true,
    };
  }

  private requestReply(data: Row): CiotRequestReply {
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      refused: data.refused === true,
      message: str(data.message),
    };
  }

  async cancel(input: { documentId: string; reason: string }) {
    return this.requestReply(await this.post("cancel", input));
  }

  async close(documentId: string) {
    return this.requestReply(await this.post("close", { documentId }));
  }

  async rectify(input: {
    documentId: string;
    changes: Record<string, string>;
    reason: string;
  }): Promise<CiotRectifyReply> {
    const data = await this.post("rectify", input);
    return {
      rectificationId: String(data.rectificationId ?? ""),
      status: String(data.status),
      message: str(data.message),
    };
  }

  async uploadProof(input: {
    tenantId: string;
    freightId: string;
    file: Blob;
    name: string;
    contentType: string;
  }) {
    const path = `${input.tenantId}/${input.freightId}/ciot/${Date.now()}-${input.name}`;
    const { error } = await this.supabase.storage.from(BUCKET).upload(path, input.file, {
      contentType: input.contentType,
      upsert: false,
    });
    fail(error);
    return { path };
  }

  async removeProof(path: string) {
    const { error } = await this.supabase.storage.from(BUCKET).remove([path]);
    fail(error);
  }

  async registerManual(input: CiotManualInput) {
    const { data, error } = await this.supabase.rpc("smartflow_ciot_register_manual", {
      p_freight_id: input.freightId,
      p_input: {
        code: input.code,
        verifier: input.verifier,
        institution: input.institution,
        responsibleTaxId: input.responsibleTaxId,
        note: input.note,
        file: input.file,
        replace: input.replace,
      },
    });
    fail(error);
    const row = (data ?? {}) as Row;
    return { documentId: String(row.documentId ?? ""), status: String(row.status ?? "gerado") };
  }

  async cancelManual(input: { documentId: string; reason: string }) {
    const { data, error } = await this.supabase.rpc("smartflow_ciot_cancel_manual", {
      p_document_id: input.documentId,
      p_reason: input.reason,
    });
    fail(error);
    return { status: String(((data ?? {}) as Row).status ?? "cancelado") };
  }

  async closeManual(input: { documentId: string; note: string | null }) {
    const { data, error } = await this.supabase.rpc("smartflow_ciot_close_manual", {
      p_document_id: input.documentId,
      p_note: input.note,
    });
    fail(error);
    return { status: String(((data ?? {}) as Row).status ?? "encerrado") };
  }

  async fileUrl(path: string) {
    const { data, error } = await this.supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 10);
    if (error || !data) throw new Error(error?.message ?? "SMARTFLOW_CIOT_FILE_MISSING");
    return data.signedUrl;
  }
}
