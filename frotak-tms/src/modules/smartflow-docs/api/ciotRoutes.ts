import { createCiotServer, type CiotServer } from "@/modules/smartflow-docs/application/ciotServer";
import { CteServerError } from "@/modules/smartflow-docs/application/cteServer";
import {
  textField,
  userAction,
  userClient,
  uuidField,
} from "@/modules/smartflow-docs/api/routeKit";
import { HttpsAnttGateway } from "@/modules/smartflow-docs/infrastructure/anttHttp";
import { EnvCiotIdGenerator } from "@/modules/smartflow-docs/infrastructure/anttIdGenerator";
import { SupabaseCiotServerStore } from "@/modules/smartflow-docs/infrastructure/supabaseCiotServer";
import { SupabaseCteUserGate } from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";
import { getSupabaseAdmin } from "../../../../server/lib/supabase-admin.ts";

// Rotas do CIOT no servidor do TMS (/api/smartflow/ciot/*, demandas 20 a 29). O registro a mao
// (U2) nao passa por aqui: o banco confere tudo com a sessao do usuario.

export function buildCiotServer(): CiotServer {
  return createCiotServer({
    store: new SupabaseCiotServerStore(getSupabaseAdmin()),
    gate: new SupabaseCteUserGate(userClient),
    antt: new HttpsAnttGateway(),
    ids: new EnvCiotIdGenerator(),
    crypto: new WebCryptoCte(),
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  });
}

const RECTIFY_KEYS = new Set(["valorFrete", "naturezaCarga", "pesoCarga", "tipoCarga"]);

function changesField(body: Record<string, unknown>) {
  const raw = body.changes;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!RECTIFY_KEYS.has(key)) throw new CteServerError("SMARTFLOW_CIOT_RECTIFY_INVALID", 400);
    if (typeof value !== "string" && typeof value !== "number") {
      throw new CteServerError("SMARTFLOW_CIOT_RECTIFY_INVALID", 400);
    }
    const text = String(value).trim();
    if (text.length > 20) throw new CteServerError("SMARTFLOW_CIOT_RECTIFY_INVALID", 400);
    out[key] = text;
  }
  return out;
}

/** POST /api/smartflow/ciot/validate { freightId } (20). */
export function handleCiotValidate(request: Request) {
  return userAction(request, "ciot validate", (accessToken, body) =>
    buildCiotServer().validate({ accessToken, freightId: uuidField(body, "freightId") }),
  );
}

/** POST /api/smartflow/ciot/declare { freightId, fingerprint, pisoConfirmed } (22 a 24). */
export function handleCiotDeclare(request: Request) {
  return userAction(request, "ciot declare", (accessToken, body) =>
    buildCiotServer().declare({
      accessToken,
      freightId: uuidField(body, "freightId"),
      fingerprint: textField(body, "fingerprint", 64),
      pisoConfirmed: body.pisoConfirmed === true,
    }),
  );
}

/** POST /api/smartflow/ciot/contingency { freightId, fingerprint, justification } (29). */
export function handleCiotContingency(request: Request) {
  return userAction(request, "ciot contingency", (accessToken, body) =>
    buildCiotServer().contingency({
      accessToken,
      freightId: uuidField(body, "freightId"),
      fingerprint: textField(body, "fingerprint", 64),
      justification: textField(body, "justification", 1000),
      pisoConfirmed: body.pisoConfirmed === true,
    }),
  );
}

/** POST /api/smartflow/ciot/consult { documentId } (25). */
export function handleCiotConsult(request: Request) {
  return userAction(request, "ciot consult", (accessToken, body) =>
    buildCiotServer().consult({ accessToken, documentId: uuidField(body, "documentId") }),
  );
}

/** POST /api/smartflow/ciot/cancel { documentId, reason } (27). */
export function handleCiotCancel(request: Request) {
  return userAction(request, "ciot cancel", (accessToken, body) =>
    buildCiotServer().cancel({
      accessToken,
      documentId: uuidField(body, "documentId"),
      reason: textField(body, "reason", 1000),
    }),
  );
}

/** POST /api/smartflow/ciot/close { documentId } (28). */
export function handleCiotClose(request: Request) {
  return userAction(request, "ciot close", (accessToken, body) =>
    buildCiotServer().close({ accessToken, documentId: uuidField(body, "documentId") }),
  );
}

/** POST /api/smartflow/ciot/rectify { documentId, changes, reason } (26). */
export function handleCiotRectify(request: Request) {
  return userAction(request, "ciot rectify", (accessToken, body) =>
    buildCiotServer().rectify({
      accessToken,
      documentId: uuidField(body, "documentId"),
      changes: changesField(body),
      reason: textField(body, "reason", 1000),
    }),
  );
}
