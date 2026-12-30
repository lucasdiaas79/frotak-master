import {
  createCteServer,
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  type CteServer,
} from "@/modules/smartflow-docs/application/cteServer";
import { buildCiotServer } from "@/modules/smartflow-docs/api/ciotRoutes";
import {
  errorResponse,
  hasSyncToken,
  isUuid,
  jsonResponse,
  readJson,
  textField,
  userAction,
  userClient,
  uuidField,
} from "@/modules/smartflow-docs/api/routeKit";
import { FocusNfeHttpGateway } from "@/modules/smartflow-docs/infrastructure/focusNfeHttp";
import {
  SupabaseCteServerStore,
  SupabaseCteUserGate,
} from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";
import { getSupabaseAdmin } from "../../../../server/lib/supabase-admin.ts";

// Rotas do CT-e no servidor do TMS (/api/smartflow/*). Cada chamada monta o servidor com o banco
// do cliente do Host (conexao por requisicao) e devolve { ok, code, message } em portugues.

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

/** POST /api/smartflow/cte/emit { freightId, fingerprint } (13, 16). */
export function handleCteEmit(request: Request) {
  return userAction(request, "cte emit", (accessToken, body) =>
    buildServer().issue({
      accessToken,
      freightId: uuidField(body, "freightId"),
      fingerprint: textField(body, "fingerprint", 64),
      origin: publicOrigin(request),
    }),
  );
}

/** POST /api/smartflow/cte/consult { documentId } (15). */
export function handleCteConsult(request: Request) {
  return userAction(request, "cte consult", (accessToken, body) =>
    buildServer().consult({ accessToken, documentId: uuidField(body, "documentId") }),
  );
}

/** POST /api/smartflow/cte/cancel { documentId, reason } (18). */
export function handleCteCancel(request: Request) {
  return userAction(request, "cte cancel", (accessToken, body) =>
    buildServer().cancel({
      accessToken,
      documentId: uuidField(body, "documentId"),
      reason: textField(body, "reason", 1000),
    }),
  );
}

/** POST /api/smartflow/cte/correction { documentId, field, value } (19). */
export function handleCteCorrection(request: Request) {
  return userAction(request, "cte correction", (accessToken, body) =>
    buildServer().correct({
      accessToken,
      documentId: uuidField(body, "documentId"),
      field: textField(body, "field", 60),
      value: textField(body, "value", 2000),
    }),
  );
}

/**
 * POST /api/smartflow/sync: trabalhos agendados, chamada pelo agente da VPS (D10). CT-e (consulta
 * e arquivos) e CIOT (consulta, contingencia e encerramento), cada um com o seu tempo.
 */
export async function handleSmartflowSync(request: Request) {
  if (!hasSyncToken(request)) return jsonResponse({ ok: false, message: "Unauthorized" }, 401);
  try {
    const cte = await buildServer().syncDue({ limit: 20, budgetMs: 25_000 });
    const ciot = await buildCiotServer()
      .syncDue({ limit: 20, budgetMs: 20_000 })
      .catch((error: unknown) => {
        console.error("[smartflow] ciot sync failed", {
          message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        });
        return { due: 0, consulted: 0, transmitted: 0, closed: 0, failed: 1 };
      });
    return jsonResponse({ ok: true, ...cte, ciot });
  } catch (error) {
    return errorResponse("sync", error);
  }
}

/** POST /api/smartflow/focus/webhook/:tenantId: aviso da Focus NF (14, D9). */
export async function handleFocusWebhook(request: Request, tenantId: string) {
  if (!isUuid(tenantId)) return jsonResponse({ ok: false }, 404);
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
