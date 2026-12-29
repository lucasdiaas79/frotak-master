import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DraftFieldInput,
  NfeLinkInput,
  NfeReviewInput,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import type { NfeCheck } from "@/modules/smartflow-docs/domain/nfe";
import {
  documentContextFromRpc,
  nfeListFromRpc,
  nfeRecordFromJson,
} from "@/modules/smartflow-docs/infrastructure/nfeRows";

// NF-e e rascunho no navegador, com a sessao do usuario. O arquivo vai para o bucket
// freight-documents (mesmo caminho do anexo do frete) e so vale depois de
// public.smartflow_link_nfe, que confere permissao, arquivo, XML, chave e duplicidade.

type Row = Record<string, unknown>;

const BUCKET = "freight-documents";

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function checksOf(value: unknown): NfeCheck[] {
  // Mesmo formato dos checks de get_smartflow_nfes.
  const record = nfeRecordFromJson({ id: "-", checks: value });
  return record?.checks ?? [];
}

export class SupabaseSmartflowNfeRepository implements SmartflowNfeRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async listNfes(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_nfes", {
      p_freight_id: freightId,
    });
    fail(error);
    return nfeListFromRpc(data, freightId);
  }

  async uploadNfeFile(input: {
    tenantId: string;
    freightId: string;
    file: Blob;
    name: string;
    contentType: string;
  }) {
    const path = `${input.tenantId}/${input.freightId}/nota_fiscal/${Date.now()}-${input.name}`;
    const { error } = await this.supabase.storage.from(BUCKET).upload(path, input.file, {
      contentType: input.contentType,
      upsert: false,
    });
    fail(error);
    return { path };
  }

  async removeNfeFile(path: string) {
    const { error } = await this.supabase.storage.from(BUCKET).remove([path]);
    fail(error);
  }

  async linkNfe(input: NfeLinkInput) {
    const { data, error } = await this.supabase.rpc("smartflow_link_nfe", {
      p_freight_id: input.freightId,
      p_file: input.file,
      p_xml: input.xml,
      p_access_key: input.accessKey,
      p_replaces: input.replaces,
    });
    fail(error);
    const row = (data ?? {}) as Row;
    return {
      documentId: String(row.documentId ?? ""),
      status: str(row.status) ?? "em_conferencia",
      accessKey: str(row.accessKey),
      stage: str(row.stage),
      checks: checksOf(row.checks),
    };
  }

  async reviewNfe(input: NfeReviewInput) {
    const { data, error } = await this.supabase.rpc("smartflow_review_nfe", {
      p_document_id: input.documentId,
      p_decision: input.decision,
      p_reason: input.reason,
      p_confirm_warnings: input.confirmWarnings,
      p_expected_status: input.expectedStatus,
    });
    fail(error);
    const row = (data ?? {}) as Row;
    return { status: str(row.status) ?? "", stage: str(row.stage) };
  }

  async setNfeKey(documentId: string, accessKey: string) {
    const { error } = await this.supabase.rpc("smartflow_set_nfe_key", {
      p_document_id: documentId,
      p_access_key: accessKey,
    });
    fail(error);
  }

  async unlinkNfe(documentId: string, reason: string) {
    const { error } = await this.supabase.rpc("smartflow_unlink_nfe", {
      p_document_id: documentId,
      p_reason: reason,
    });
    fail(error);
  }

  async fileUrl(bucket: string, path: string) {
    const { data, error } = await this.supabase.storage.from(bucket).createSignedUrl(path, 60 * 10);
    fail(error);
    return data!.signedUrl;
  }

  async getDocumentContext(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_document_context", {
      p_freight_id: freightId,
    });
    fail(error);
    return documentContextFromRpc(data);
  }

  async setDraftField(input: DraftFieldInput) {
    const { data, error } = await this.supabase.rpc("smartflow_set_draft_field", {
      p_freight_id: input.freightId,
      p_doc_type: input.docType,
      p_field: input.field,
      p_value: input.value,
      p_auto_value: input.autoValue,
      p_label: input.label,
    });
    fail(error);
    return { changed: ((data ?? {}) as Row).changed === true };
  }
}
