import { createClient } from "@supabase/supabase-js";
import { CteServerError } from "@/modules/smartflow-docs/application/cteServer";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { serverAnonKey, serverSupabaseUrl } from "../../../../server/lib/tenant-connection.ts";

// Pecas comuns das rotas do SmartFlow no servidor do TMS (/api/smartflow/*): corpo JSON, sessao
// do usuario e resposta { ok, code, message } em portugues.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_LIMIT = 256 * 1024;

export function isUuid(value: string) {
  return UUID.test(value);
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export function bearer(request: Request) {
  return (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
}

/** Cliente com a sessao do usuario: o banco confere modulo e permissao (portao das acoes). */
export function userClient(accessToken: string) {
  const url = serverSupabaseUrl();
  const anonKey = serverAnonKey();
  if (!url || !anonKey) throw new CteServerError("SMARTFLOW_SERVER_NOT_CONFIGURED", 503);
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > BODY_LIMIT) throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 413);
  if (!text.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // corpo invalido cai no erro abaixo
  }
  throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
}

export function uuidField(body: Record<string, unknown>, name: string) {
  const value = typeof body[name] === "string" ? (body[name] as string).trim() : "";
  if (!UUID.test(value)) throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
  return value;
}

export function textField(body: Record<string, unknown>, name: string, max: number) {
  const value = typeof body[name] === "string" ? (body[name] as string) : "";
  if (value.length > max) throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
  return value;
}

export function errorResponse(scope: string, error: unknown) {
  if (error instanceof CteServerError) {
    return jsonResponse(
      {
        ok: false,
        code: error.code,
        message: smartflowErrorMessage(error.code),
        ...(error.details ? { details: error.details } : {}),
      },
      error.status,
    );
  }
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes("SMARTFLOW_SERVER_NOT_CONFIGURED")) {
    return jsonResponse(
      {
        ok: false,
        code: "SMARTFLOW_SERVER_NOT_CONFIGURED",
        message: smartflowErrorMessage("SMARTFLOW_SERVER_NOT_CONFIGURED"),
      },
      503,
    );
  }
  console.error(`[smartflow] ${scope} failed`, { message: raw.slice(0, 300) });
  return jsonResponse(
    {
      ok: false,
      code: "SMARTFLOW_INTERNAL",
      message: "Não foi possível concluir agora. Tente de novo em instantes.",
    },
    500,
  );
}

/** Acao do usuario: exige a sessao, le o corpo e devolve { ok: true, ... } ou o erro traduzido. */
export async function userAction(
  request: Request,
  scope: string,
  run: (accessToken: string, body: Record<string, unknown>) => Promise<unknown>,
) {
  try {
    const accessToken = bearer(request);
    if (!accessToken) throw new CteServerError("SMARTFLOW_SESSION_REQUIRED", 401);
    const body = await readJson(request);
    const result = await run(accessToken, body);
    return jsonResponse({ ok: true, ...(result as Record<string, unknown>) });
  } catch (error) {
    return errorResponse(scope, error);
  }
}

/** Agente da VPS: token FROTAK_PUSH_CRON_TOKEN no Authorization ou em X-Smartflow-Sync-Token. */
export function hasSyncToken(request: Request) {
  const expected = process.env.FROTAK_PUSH_CRON_TOKEN?.trim();
  if (!expected) return false;
  const header = request.headers.get("x-smartflow-sync-token")?.trim();
  return bearer(request) === expected || header === expected;
}

/** Endereco publico do TMS do cliente, para o aviso da Focus. */
export function publicOrigin(request: Request) {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host")?.trim();
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : new URL(request.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}
