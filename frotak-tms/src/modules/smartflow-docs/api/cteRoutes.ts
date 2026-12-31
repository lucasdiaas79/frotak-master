import {
  createCteServer,
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  type CteServer,
} from "@/modules/smartflow-docs/application/cteServer";
import { buildCiotServer } from "@/modules/smartflow-docs/api/ciotRoutes";
import { buildMdfeServer } from "@/modules/smartflow-docs/api/mdfeRoutes";
import {
  errorResponse,
  hasSyncToken,
  isUuid,
  jsonResponse,
  publicOrigin,
  readJson,
  textField,
  userAction,
  userClient,
  uuidField,
} from "@/modules/smartflow-docs/api/routeKit";
import { focusWebhookTarget } from "@/modules/smartflow-docs/domain/mdfeFocus";
import { FocusNfeHttpGateway } from "@/modules/smartflow-docs/infrastructure/focusNfeHttp";
import {
  SupabaseCteServerStore,
  SupabaseCteUserGate,
} from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";
import { SupabaseSmartflowAlertScanner } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowAlerts";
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
 * e arquivos), CIOT (consulta, contingencia e encerramento) e MDF-e (consulta, arquivos e
 * encerramento), cada um com o seu tempo, dentro dos 55 segundos do agente.
 */
export async function handleSmartflowSync(request: Request) {
  if (!hasSyncToken(request)) return jsonResponse({ ok: false, message: "Unauthorized" }, 401);
  try {
    const cte = await buildServer().syncDue({ limit: 20, budgetMs: 18_000 });
    const ciot = await buildCiotServer()
      .syncDue({ limit: 20, budgetMs: 14_000 })
      .catch((error: unknown) => {
        console.error("[smartflow] ciot sync failed", {
          message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        });
        return { due: 0, consulted: 0, transmitted: 0, closed: 0, failed: 1 };
      });
    const mdfe = await buildMdfeServer()
      .syncDue({ limit: 20, budgetMs: 14_000 })
      .catch((error: unknown) => {
        console.error("[smartflow] mdfe sync failed", {
          message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        });
        return { due: 0, consulted: 0, files: 0, closed: 0, failed: 1 };
      });
    // Alertas por varredura (44, D81), depois de cada documento ter tido a sua rodada.
    const alerts = await new SupabaseSmartflowAlertScanner(getSupabaseAdmin())
      .scan()
      .catch((error: unknown) => {
        console.error("[smartflow] alert scan failed", {
          message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        });
        return -1;
      });
    return jsonResponse({ ok: true, ...cte, ciot, mdfe, alerts });
  } catch (error) {
    return errorResponse("sync", error);
  }
}

/**
 * POST /api/smartflow/focus/webhook/:tenantId: aviso da Focus NF (14, 33, D9). O mesmo endereco
 * recebe CT-e e MDF-e; a referencia (CTE... ou MDFE...) ou o modelo da chave (57 ou 58) decide.
 */
export async function handleFocusWebhook(request: Request, tenantId: string) {
  if (!isUuid(tenantId)) return jsonResponse({ ok: false }, 404);
  try {
    const body = await readJson(request);
    const input = { tenantId, secret: request.headers.get(FOCUS_WEBHOOK_HEADER), body };
    const result =
      focusWebhookTarget(body) === "mdfe"
        ? await buildMdfeServer().webhook(input)
        : await buildServer().webhook(input);
    return jsonResponse(result);
  } catch (error) {
    if (error instanceof CteServerError && error.status === 401) {
      return jsonResponse({ ok: false }, 401);
    }
    return errorResponse("focus webhook", error);
  }
}
