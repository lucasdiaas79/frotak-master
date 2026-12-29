import { createClient } from "@supabase/supabase-js";
import {
  createCteServer,
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  type CteServer,
} from "@/modules/smartflow-docs/application/cteServer";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { FocusNfeHttpGateway } from "@/modules/smartflow-docs/infrastructure/focusNfeHttp";
import {
  SupabaseCteServerStore,
  SupabaseCteUserGate,
} from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";
import { getSupabaseAdmin } from "../../../../server/lib/supabase-admin.ts";
import { serverAnonKey, serverSupabaseUrl } from "../../../../server/lib/tenant-connection.ts";

// Rotas do CT-e no servidor do TMS (/api/smartflow/*). Cada chamada monta o servidor com o banco
// do cliente do Host (conexao por requisicao) e devolve { ok, code, message } em portugues.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_LIMIT = 256 * 1024;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function bearer(request: Request) {
  return (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
}

function userClient(accessToken: string) {
  const url = serverSupabaseUrl();
  const anonKey = serverAnonKey();
  if (!url || !anonKey) throw new CteServerError("SMARTFLOW_SERVER_NOT_CONFIGURED", 503);
  return createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function buildServer(): CteServer {
  return createCteServer({
    store: new SupabaseCteServerStore(getSupabaseAdmin()),
    gate: new SupabaseCteUserGate(userClient),
    focus: new FocusNfeHttpGateway(),
    crypto: new WebCryptoCte(),
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  });
}

/** Endereco publico do TMS do cliente, para o aviso da Focus. */
function publicOrigin(request: Request) {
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

async function readJson(request: Request): Promise<Record<string, unknown>> {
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

function uuidField(body: Record<string, unknown>, name: string) {
  const value = typeof body[name] === "string" ? (body[name] as string).trim() : "";
  if (!UUID.test(value)) throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
  return value;
}

function textField(body: Record<string, unknown>, name: string, max: number) {
  const value = typeof body[name] === "string" ? (body[name] as string) : "";
  if (value.length > max) throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
  return value;
}

function errorResponse(scope: string, error: unknown) {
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

async function userAction(
  request: Request,
  scope: string,
  run: (server: CteServer, accessToken: string, body: Record<string, unknown>) => Promise<unknown>,
) {
  try {
    const accessToken = bearer(request);
    if (!accessToken) throw new CteServerError("SMARTFLOW_SESSION_REQUIRED", 401);
    const body = await readJson(request);
    const result = await run(buildServer(), accessToken, body);
    return jsonResponse({ ok: true, ...(result as Record<string, unknown>) });
  } catch (error) {
    return errorResponse(scope, error);
  }
}

/** POST /api/smartflow/cte/emit { freightId, fingerprint } (13, 16). */
export function handleCteEmit(request: Request) {
  return userAction(request, "cte emit", (server, accessToken, body) =>
    server.issue({
      accessToken,
      freightId: uuidField(body, "freightId"),
      fingerprint: textField(body, "fingerprint", 64),
      origin: publicOrigin(request),
    }),
  );
}

/** POST /api/smartflow/cte/consult { documentId } (15). */
export function handleCteConsult(request: Request) {
  return userAction(request, "cte consult", (server, accessToken, body) =>
    server.consult({ accessToken, documentId: uuidField(body, "documentId") }),
  );
}

/** POST /api/smartflow/cte/cancel { documentId, reason } (18). */
export function handleCteCancel(request: Request) {
  return userAction(request, "cte cancel", (server, accessToken, body) =>
    server.cancel({
      accessToken,
      documentId: uuidField(body, "documentId"),
      reason: textField(body, "reason", 1000),
    }),
  );
}

/** POST /api/smartflow/cte/correction { documentId, field, value } (19). */
export function handleCteCorrection(request: Request) {
  return userAction(request, "cte correction", (server, accessToken, body) =>
    server.correct({
      accessToken,
      documentId: uuidField(body, "documentId"),
      field: textField(body, "field", 60),
      value: textField(body, "value", 2000),
    }),
  );
}

function hasSyncToken(request: Request) {
  const expected = process.env.FROTAK_PUSH_CRON_TOKEN?.trim();
  if (!expected) return false;
  const header = request.headers.get("x-smartflow-sync-token")?.trim();
  return bearer(request) === expected || header === expected;
}

/** POST /api/smartflow/sync: consulta agendada, chamada pelo agente da VPS (D10). */
export async function handleSmartflowSync(request: Request) {
  if (!hasSyncToken(request)) return jsonResponse({ ok: false, message: "Unauthorized" }, 401);
  try {
    return jsonResponse({ ok: true, ...(await buildServer().syncDue({ limit: 20 })) });
  } catch (error) {
    return errorResponse("sync", error);
  }
}

/** POST /api/smartflow/focus/webhook/:tenantId: aviso da Focus NF (14, D9). */
export async function handleFocusWebhook(request: Request, tenantId: string) {
  if (!UUID.test(tenantId)) return jsonResponse({ ok: false }, 404);
  try {
    const body = await readJson(request);
    const result = await buildServer().webhook({
      tenantId,
      secret: request.headers.get(FOCUS_WEBHOOK_HEADER),
      body,
    });
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof CteServerError && error.status === 401) {
      return jsonResponse({ ok: false }, 401);
    }
    return errorResponse("focus webhook", error);
  }
}
