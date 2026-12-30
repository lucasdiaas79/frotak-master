import { readFileSync } from "node:fs";
import { request } from "node:https";
import { rootCertificates } from "node:tls";
import type {
  AnttEnvironment,
  AnttGateway,
  ClientCertificate,
} from "@/modules/smartflow-docs/application/ciotServer";
import type { AnttCall } from "@/modules/smartflow-docs/domain/ciotAntt";

// DCS PEF (ANTT) no servidor do TMS: POST {base}/{Servico} com JSON, TLS 1.2+ com autenticacao
// mutua (A1 da empresa). SMARTFLOW_ANTT_EXTRA_CA_FILE acrescenta uma AC confiavel (o simulador dos
// testes). So roda no servidor (node:https); o navegador nunca importa este arquivo.

export const ANTT_DEFAULT_BASE_URLS: Record<AnttEnvironment, string> = {
  homologacao: "https://appservices-hml.antt.gov.br/pefServices",
  producao: "https://appservices.antt.gov.br/pefServices",
};

const TIMEOUT_MS = 25_000;
const MAX_BODY = 1_000_000;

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

/** Mesma classificacao do Central (D32): conexao recusada, TLS recusado, servidor sem confianca. */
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

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class HttpsAnttGateway implements AnttGateway {
  baseUrl(environment: AnttEnvironment, configured: string | null) {
    return (configured?.trim() || ANTT_DEFAULT_BASE_URLS[environment]).replace(/\/+$/, "");
  }

  call(
    baseUrl: string,
    service: string,
    body: Record<string, unknown>,
    certificate: ClientCertificate,
  ): Promise<AnttCall> {
    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    const endpoint = `${baseUrl.replace(/\/+$/, "")}/${service}`;
    return new Promise((resolve) => {
      let settled = false;
      const done = (reply: { status: number; body: unknown; error?: string }) => {
        if (settled) return;
        settled = true;
        const finished = Date.now();
        resolve({
          ...reply,
          method: "POST",
          endpoint,
          startedAt,
          finishedAt: new Date(finished).toISOString(),
          latencyMs: Math.max(0, finished - started),
        });
      };
      let url: URL;
      try {
        url = new URL(endpoint);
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
          timeout: TIMEOUT_MS,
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
