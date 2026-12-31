import { CteServerError } from "@/modules/smartflow-docs/application/cteServer";
import { createMdfeServer, type MdfeServer } from "@/modules/smartflow-docs/application/mdfeServer";
import {
  publicOrigin,
  textField,
  userAction,
  userClient,
  uuidField,
} from "@/modules/smartflow-docs/api/routeKit";
import { FocusNfeHttpGateway } from "@/modules/smartflow-docs/infrastructure/focusNfeHttp";
import { SupabaseCteUserGate } from "@/modules/smartflow-docs/infrastructure/supabaseCteServer";
import { SupabaseMdfeServerStore } from "@/modules/smartflow-docs/infrastructure/supabaseMdfeServer";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";
import { getSupabaseAdmin } from "../../../../server/lib/supabase-admin.ts";

// Rotas do MDF-e no servidor do TMS (/api/smartflow/mdfe/*, demandas 30 a 36). O aviso da Focus e
// o agendador usam as rotas do CT-e, que separam o MDF-e pela referencia ou pela chave.

export function buildMdfeServer(): MdfeServer {
  return createMdfeServer({
    store: new SupabaseMdfeServerStore(getSupabaseAdmin()),
    gate: new SupabaseCteUserGate(userClient),
    focus: new FocusNfeHttpGateway(),
    crypto: new WebCryptoCte(),
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  });
}

/** { codigo, uf } do municipio do encerramento; o banco confere com a tabela do IBGE. */
function placeField(body: Record<string, unknown>) {
  const raw = body.place;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new CteServerError("SMARTFLOW_MDFE_CLOSE_PLACE", 400);
  }
  const place = raw as Record<string, unknown>;
  const codigo = typeof place.codigo === "string" ? place.codigo.trim() : "";
  const uf = typeof place.uf === "string" ? place.uf.trim() : "";
  if (codigo.length > 7 || uf.length > 2)
    throw new CteServerError("SMARTFLOW_MDFE_CLOSE_PLACE", 400);
  return { codigo, uf };
}

function dateField(body: Record<string, unknown>) {
  if (body.date === null || body.date === undefined || body.date === "") return null;
  if (typeof body.date !== "string" || body.date.length > 10) {
    throw new CteServerError("SMARTFLOW_MDFE_CLOSE_DATE", 400);
  }
  return body.date;
}

/** POST /api/smartflow/mdfe/emit { freightId, fingerprint } (32). */
export function handleMdfeEmit(request: Request) {
  return userAction(request, "mdfe emit", (accessToken, body) =>
    buildMdfeServer().issue({
      accessToken,
      freightId: uuidField(body, "freightId"),
      fingerprint: textField(body, "fingerprint", 64),
      origin: publicOrigin(request),
    }),
  );
}

/** POST /api/smartflow/mdfe/consult { documentId } (33). */
export function handleMdfeConsult(request: Request) {
  return userAction(request, "mdfe consult", (accessToken, body) =>
    buildMdfeServer().consult({ accessToken, documentId: uuidField(body, "documentId") }),
  );
}

/** POST /api/smartflow/mdfe/cancel { documentId, reason } (35). */
export function handleMdfeCancel(request: Request) {
  return userAction(request, "mdfe cancel", (accessToken, body) =>
    buildMdfeServer().cancel({
      accessToken,
      documentId: uuidField(body, "documentId"),
      reason: textField(body, "reason", 1000),
    }),
  );
}

/** POST /api/smartflow/mdfe/close { documentId, place: { codigo, uf }, date } (36). */
export function handleMdfeClose(request: Request) {
  return userAction(request, "mdfe close", (accessToken, body) =>
    buildMdfeServer().close({
      accessToken,
      documentId: uuidField(body, "documentId"),
      place: placeField(body),
      date: dateField(body),
    }),
  );
}
