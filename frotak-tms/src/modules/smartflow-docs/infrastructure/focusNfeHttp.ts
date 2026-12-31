import type {
  FocusCall,
  FocusDownload,
  FocusEnvironment,
  FocusGateway,
} from "@/modules/smartflow-docs/application/cteServer";
import type { MdfeFocusGateway } from "@/modules/smartflow-docs/application/mdfeServer";
import type { CtePayload } from "@/modules/smartflow-docs/domain/cteMapping";
import type { MdfePayload } from "@/modules/smartflow-docs/domain/mdfeMapping";

// Focus NF por HTTP (API v2, autenticacao Basic com o token do cliente). Sem modulos do Node: a
// rota do TMS roda com fetch e WebCrypto. Nunca lanca erro de rede: devolve status null e o tipo
// da falha, para o caso de uso decidir (D8: sem resposta, consulta em vez de emitir de novo).

const DEFAULT_BASE: Record<FocusEnvironment, string> = {
  homologacao: "https://homologacao.focusnfe.com.br",
  producao: "https://api.focusnfe.com.br",
};

const TIMEOUT_MS = 20_000;
const DOWNLOAD_LIMIT = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;

function readEnv(name: string) {
  const value = typeof process !== "undefined" ? process.env[name] : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function basic(token: string) {
  return `Basic ${btoa(`${token}:`)}`;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 2000);
  }
}

export class FocusNfeHttpGateway implements FocusGateway, MdfeFocusGateway {
  baseUrl(environment: FocusEnvironment) {
    const override =
      environment === "producao"
        ? readEnv("SMARTFLOW_FOCUS_URL_PRODUCAO")
        : readEnv("SMARTFLOW_FOCUS_URL_HOMOLOGACAO");
    return (override ?? DEFAULT_BASE[environment]).replace(/\/+$/, "");
  }

  private async call(
    environment: FocusEnvironment,
    token: string,
    method: string,
    endpoint: string,
    body?: unknown,
  ): Promise<FocusCall> {
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const headers: Record<string, string> = {
      Authorization: basic(token),
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      const response = await fetch(`${this.baseUrl(environment)}${endpoint}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const parsed = await readBody(response);
      const finished = Date.now();
      return {
        status: response.status,
        body: parsed,
        method,
        endpoint,
        startedAt,
        finishedAt: new Date(finished).toISOString(),
        latencyMs: finished - started,
      };
    } catch (error) {
      const finished = Date.now();
      const timeout =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return {
        status: null,
        body: null,
        error: timeout ? "timeout" : "network",
        method,
        endpoint,
        startedAt,
        finishedAt: new Date(finished).toISOString(),
        latencyMs: finished - started,
      };
    }
  }

  emit(environment: FocusEnvironment, token: string, reference: string, payload: CtePayload) {
    return this.call(
      environment,
      token,
      "POST",
      `/v2/cte?ref=${encodeURIComponent(reference)}`,
      payload,
    );
  }

  consult(environment: FocusEnvironment, token: string, reference: string) {
    return this.call(
      environment,
      token,
      "GET",
      `/v2/cte/${encodeURIComponent(reference)}?completa=1`,
    );
  }

  cancel(environment: FocusEnvironment, token: string, reference: string, reason: string) {
    return this.call(environment, token, "DELETE", `/v2/cte/${encodeURIComponent(reference)}`, {
      justificativa: reason,
    });
  }

  correction(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    body: { campo_corrigido: string; valor_corrigido: string },
  ) {
    return this.call(
      environment,
      token,
      "POST",
      `/v2/cte/${encodeURIComponent(reference)}/carta_correcao`,
      body,
    );
  }

  // MDF-e (Onda 6): mesma autenticacao e mesmas regras de rede do CT-e.

  emitMdfe(environment: FocusEnvironment, token: string, reference: string, payload: MdfePayload) {
    return this.call(
      environment,
      token,
      "POST",
      `/v2/mdfe?ref=${encodeURIComponent(reference)}`,
      payload,
    );
  }

  consultMdfe(environment: FocusEnvironment, token: string, reference: string) {
    return this.call(environment, token, "GET", `/v2/mdfe/${encodeURIComponent(reference)}`);
  }

  cancelMdfe(environment: FocusEnvironment, token: string, reference: string, reason: string) {
    return this.call(environment, token, "DELETE", `/v2/mdfe/${encodeURIComponent(reference)}`, {
      justificativa: reason,
    });
  }

  closeMdfe(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    body: { data: string; sigla_uf: string; nome_municipio: string },
  ) {
    return this.call(
      environment,
      token,
      "POST",
      `/v2/mdfe/${encodeURIComponent(reference)}/encerrar`,
      body,
    );
  }

  createHook(
    environment: FocusEnvironment,
    token: string,
    body: {
      cnpj: string;
      event: "cte" | "mdfe";
      url: string;
      authorization: string;
      authorization_header: string;
    },
  ) {
    return this.call(environment, token, "POST", "/v2/hooks", body);
  }

  /**
   * Arquivo da Focus (XML, DACTE). Token so no endereco da propria Focus; nos arquivos guardados
   * no S3 da Focus, sem credencial. Qualquer outro endereco e recusado.
   */
  async download(
    environment: FocusEnvironment,
    token: string,
    raw: string,
  ): Promise<FocusDownload> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, message: "endereço inválido" };
    }
    const base = new URL(this.baseUrl(environment));
    try {
      // Redirecionamento seguido a mao: cada salto passa pela mesma lista, e o token so vai
      // para o endereco da propria Focus.
      let response: Response | null = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const sameOrigin = url.origin === base.origin;
        const focusStorage =
          url.protocol === "https:" &&
          (/(^|\.)focusnfe\.com\.br$/i.test(url.hostname) ||
            /\.amazonaws\.com$/i.test(url.hostname));
        if (!sameOrigin && !focusStorage) {
          return { ok: false, message: "endereço fora da Focus NF" };
        }
        response = await fetch(url, {
          headers: sameOrigin ? { Authorization: basic(token) } : {},
          redirect: "manual",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const location = response.headers.get("location");
        if (response.status < 300 || response.status >= 400 || !location) break;
        url = new URL(location, url);
        response = null;
      }
      if (!response) return { ok: false, message: "redirecionamentos demais" };
      if (!response.ok) return { ok: false, message: `HTTP ${response.status}` };
      const declared = Number(response.headers.get("content-length") ?? "0");
      if (declared > DOWNLOAD_LIMIT) return { ok: false, message: "arquivo grande demais" };
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > DOWNLOAD_LIMIT) return { ok: false, message: "arquivo grande demais" };
      return {
        ok: true,
        bytes,
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
      };
    } catch (error) {
      const timeout =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return { ok: false, message: timeout ? "tempo esgotado" : "falha de rede" };
    }
  }
}
