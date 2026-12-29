import { readFileSync } from "node:fs";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import { FOCUS_BASE_URLS, type FiscalEnvironment } from "@/modules/smartflow-fiscal/domain/fiscal";
import type {
  AnttProbe,
  ClientCertificate,
  FocusProbe,
  HttpReply,
} from "@/modules/smartflow-fiscal/application/ports";

const FOCUS_TIMEOUT_MS = 15_000;
const ANTT_TIMEOUT_MS = 25_000;
const MAX_BODY = 1_000_000;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Focus NF por HTTP Basic (token como usuario, senha vazia). SMARTFLOW_FOCUS_URL_HOMOLOGACAO e
 * SMARTFLOW_FOCUS_URL_PRODUCAO trocam o endereco, para o simulador dos testes.
 */
export class HttpFocusProbe implements FocusProbe {
  async get(environment: FiscalEnvironment, token: string, path: string): Promise<HttpReply> {
    const override = process.env[`SMARTFLOW_FOCUS_URL_${environment.toUpperCase()}`]?.trim();
    const base = (override || FOCUS_BASE_URLS[environment]).replace(/\/+$/, "");
    try {
      const response = await fetch(`${base}${path}`, {
        headers: {
          Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(FOCUS_TIMEOUT_MS),
      });
      const text = (await response.text()).slice(0, MAX_BODY);
      return { status: response.status, body: parseJson(text) };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      return {
        status: 0,
        body: null,
        error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network",
      };
    }
  }
}

const SERVER_UNTRUSTED = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

const UNREACHABLE = new Set(["ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"]);

/**
 * Erro de rede/TLS para a categoria que o dominio traduz. connected: o TCP chegou ao servidor.
 * Servidor que recusa o certificado do cliente muitas vezes so derruba a conexao, sem alerta TLS
 * (o Node ve ECONNRESET antes de qualquer resposta): isso vira tls_reset. Sem TCP nenhum, o
 * servidor nao atende este endereco de saida (a homologacao da ANTT so abre para quem ela liberou,
 * conferido em 2026-12-29): isso vira unreachable.
 */
export function classifyTlsError(error: unknown, connected = false): string {
  const code = (error as { code?: string } | null)?.code ?? "";
  const message = error instanceof Error ? error.message : String(error);
  if (!connected && (UNREACHABLE.has(code) || message === "timeout")) return "unreachable";
  if (code === "ETIMEDOUT" || message === "timeout") return "timeout";
  if (SERVER_UNTRUSTED.has(code)) return "server_untrusted";
  if (connected && (code === "ECONNRESET" || code === "EPIPE")) return "tls_reset";
  if (
    /ALERT_(BAD_CERTIFICATE|CERTIFICATE_REQUIRED|CERTIFICATE_UNKNOWN|UNKNOWN_CA|HANDSHAKE_FAILURE|ACCESS_DENIED|CERTIFICATE_EXPIRED|CERTIFICATE_REVOKED|DECRYPT_ERROR)/.test(
      code,
    ) ||
    /alert (bad certificate|certificate required|certificate unknown|unknown ca|handshake failure|access denied|certificate expired)/i.test(
      message,
    )
  ) {
    return "tls_rejected";
  }
  return "network";
}

function extraCa() {
  const file = process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE?.trim();
  if (!file) return undefined;
  return [...rootCertificates, readFileSync(file, "utf8")];
}

/**
 * DCS PEF: POST {base}/{Servico} com JSON, TLS 1.2+ com autenticacao mutua (A1 da empresa).
 * SMARTFLOW_ANTT_EXTRA_CA_FILE acrescenta uma AC confiavel (o simulador dos testes).
 */
export class HttpsAnttProbe implements AnttProbe {
  call(
    baseUrl: string,
    service: string,
    body: Record<string, unknown>,
    certificate: ClientCertificate,
  ): Promise<HttpReply> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (reply: HttpReply) => {
        if (settled) return;
        settled = true;
        resolve(reply);
      };
      let url: URL;
      try {
        url = new URL(`${baseUrl.replace(/\/+$/, "")}/${service}`);
      } catch {
        done({ status: 0, body: null, error: "network" });
        return;
      }
      const payload = JSON.stringify(body);
      const req = request(
        url,
        {
          method: "POST",
          cert: [certificate.cert, ...certificate.chain].join("\n"),
          key: certificate.key,
          ca: extraCa(),
          minVersion: "TLSv1.2",
          timeout: ANTT_TIMEOUT_MS,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "Content-Length": Buffer.byteLength(payload),
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size <= MAX_BODY) chunks.push(chunk);
          });
          response.on("end", () => {
            const parsed = parseJson(Buffer.concat(chunks).toString("utf8"));
            done({
              status: response.statusCode ?? 0,
              body: parsed,
              error: parsed === null ? "invalid_json" : undefined,
            });
          });
          response.on("error", (error) =>
            done({ status: 0, body: null, error: classifyTlsError(error, true) }),
          );
        },
      );
      let connected = false;
      req.on("socket", (socket) => socket.once("connect", () => (connected = true)));
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", (error) =>
        done({ status: 0, body: null, error: classifyTlsError(error, connected) }),
      );
      req.end(payload);
    });
  }
}
