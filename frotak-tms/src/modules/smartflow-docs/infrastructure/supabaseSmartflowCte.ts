import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CteCancelReply,
  CteConsultReply,
  CteCorrectionReply,
  CteEmitReply,
  SmartflowCteRepository,
} from "@/modules/smartflow-docs/application/ports";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { cteSnapshotFromRpc } from "@/modules/smartflow-docs/infrastructure/cteRows";

// CT-e no navegador. A leitura usa a sessao do usuario (public.get_smartflow_cte, com RLS); as
// acoes vao ao servidor do TMS (/api/smartflow/cte/*) com o token da sessao no Authorization:
// o navegador nunca fala com a Focus nem ve o token dela.

type Row = Record<string, unknown>;

const BUCKET = "freight-documents";

const NO_SERVER =
  "O servidor do FrotaK não respondeu. A situação do CT-e se atualiza sozinha; confira antes de tentar de novo.";

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * Erro da rota em texto que o caso de uso traduz: o codigo conhecido (mensagem do catalogo), o
 * motivo exato quando a rota manda um (carta de correcao) ou a mensagem da rota.
 */
function routeError(body: Row | null, status: number): Error {
  const details = body?.details && typeof body.details === "object" ? (body.details as Row) : {};
  const problem = str(details.problem);
  if (problem) return new Error(problem);
  const code = str(body?.code);
  if (code && smartflowErrorMessage(code) !== code) return new Error(code);
  return new Error(
    str(body?.message) ?? (status === 401 ? "SMARTFLOW_SESSION_REQUIRED" : NO_SERVER),
  );
}

export class SupabaseSmartflowCteRepository implements SmartflowCteRepository {
  private readonly supabase: SupabaseClient;
  private readonly accessToken: () => Promise<string | null>;

  constructor(supabase: SupabaseClient, accessToken: () => Promise<string | null>) {
    this.supabase = supabase;
    this.accessToken = accessToken;
  }

  async getCte(freightId: string) {
    const { data, error } = await this.supabase.rpc("get_smartflow_cte", {
      p_freight_id: freightId,
    });
    if (error) throw new Error(error.message);
    return cteSnapshotFromRpc(data, freightId);
  }

  private async post(action: string, body: Record<string, unknown>): Promise<Row> {
    const token = await this.accessToken();
    if (!token) throw new Error("SMARTFLOW_SESSION_REQUIRED");
    let response: Response;
    try {
      response = await fetch(`/api/smartflow/cte/${action}`, {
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

  async emit(input: { freightId: string; fingerprint: string }): Promise<CteEmitReply> {
    const data = await this.post("emit", input);
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      reference: String(data.reference ?? ""),
      warning: str(data.warning),
    };
  }

  async consult(documentId: string): Promise<CteConsultReply> {
    const data = await this.post("consult", { documentId });
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      changed: data.changed === true,
    };
  }

  async cancel(input: { documentId: string; reason: string }): Promise<CteCancelReply> {
    const data = await this.post("cancel", input);
    return {
      documentId: String(data.documentId),
      status: String(data.status),
      refused: data.refused === true,
      message: str(data.message),
    };
  }

  async correct(input: {
    documentId: string;
    field: string;
    value: string;
  }): Promise<CteCorrectionReply> {
    const data = await this.post("correction", input);
    return {
      correctionId: String(data.correctionId),
      status: data.status === "autorizada" ? "autorizada" : "rejeitada",
      sequence: typeof data.sequence === "number" ? data.sequence : null,
      message: str(data.message),
    };
  }

  async fileUrl(path: string) {
    const { data, error } = await this.supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 10);
    if (error) throw new Error(error.message);
    return data.signedUrl;
  }
}
