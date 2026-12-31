import type { SmartflowPermission } from "@/modules/smartflow-docs/domain/access";
import { checkCorrection, correctionField } from "@/modules/smartflow-docs/domain/cteCorrection";
import {
  interpretCancel,
  interpretConsult,
  interpretCorrection,
  interpretEmit,
  type AttemptOutcome,
  type CteFiles,
  type CteResult,
  type FocusReply,
} from "@/modules/smartflow-docs/domain/cteFocus";
import {
  buildCteConference,
  stableJson,
  type CtePayload,
} from "@/modules/smartflow-docs/domain/cteMapping";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";

// Servidor do CT-e (demandas 13 a 19, D7 a D11). Roda so no servidor do TMS (rotas
// /api/smartflow/*): confere a sessao e o perfil do usuario no banco do cliente, abre o token da
// Focus com a chave do servidor, chama a Focus e registra tudo com a service_role. O navegador
// nunca ve o token nem fala com a Focus.

export type FocusEnvironment = "homologacao" | "producao";

/** Aviso da Focus por evento: o CT-e e o MDF-e usam a mesma URL do cliente. */
export type FocusHookEvent = "cte" | "mdfe";

export interface CteActor {
  userId: string;
  label: string;
  tenantId: string;
  freightId: string;
}

export interface SealedSecret {
  v: number;
  alg: string;
  kid: string;
  iv: string;
  tag: string;
  data: string;
}

export interface FocusAccess {
  tenantId: string;
  moduleEnabled: boolean;
  configured: boolean;
  status: string | null;
  environment: FocusEnvironment | null;
  ready: boolean;
  tokens: Partial<Record<FocusEnvironment, SealedSecret>>;
  emitterCnpj: string | null;
  hooks: Record<string, { id: string; url: string; cnpj: string }>;
}

export interface CteDocumentRow {
  documentId: string;
  tenantId: string;
  freightId: string;
  reference: string;
  environment: FocusEnvironment | null;
  status: string;
  lastSyncedAt: string | null;
  lastSyncSource: string | null;
  focusFiles: CteFiles;
  hasXml: boolean;
  hasPdf: boolean;
  hasCancelXml: boolean;
}

export interface FocusCall extends FocusReply {
  method: string;
  endpoint: string;
  startedAt: string;
  finishedAt: string;
  latencyMs: number;
}

export interface AttemptRecord {
  operation: "emissao" | "consulta" | "cancelamento" | "carta_correcao" | "arquivos" | "aviso";
  environment: FocusEnvironment | null;
  correlationId: string;
  method?: string;
  endpoint?: string;
  request?: unknown;
  status?: number | null;
  response?: unknown;
  outcome: AttemptOutcome;
  errorCode?: string | null;
  errorMessage?: string | null;
  latencyMs?: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface ApplyOutcome {
  documentId: string;
  status: string;
  applied: boolean;
  needFiles: boolean;
  files: CteFiles;
  reference: string;
  environment: FocusEnvironment | null;
  tenantId: string;
  freightId: string;
}

export type ApplySource = "emissao" | "aviso" | "agendada" | "operador" | "cancelamento";

export interface StoredFile {
  path: string;
  sha256: string;
}

/** Banco do cliente com a service_role (funcoes da migration 202612300001). */
export interface CteServerStore {
  documentContext(freightId: string): Promise<DocumentContext>;
  focusAccess(tenantId: string): Promise<FocusAccess>;
  saveHook(input: {
    tenantId: string;
    environment: FocusEnvironment;
    event: FocusHookEvent;
    hookId: string;
    url: string;
    cnpj: string;
  }): Promise<void>;
  begin(input: {
    freightId: string;
    actorId: string;
    payload: CtePayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: FocusEnvironment;
    correlationId: string;
  }): Promise<{ documentId: string; reference: string; reused: boolean }>;
  attempt(documentId: string, actorId: string | null, attempt: AttemptRecord): Promise<void>;
  apply(
    documentId: string,
    result: CteResult,
    source: ApplySource,
    actorId: string | null,
    correlationId?: string | null,
  ): Promise<ApplyOutcome>;
  setFiles(
    documentId: string,
    files: {
      xml?: StoredFile;
      pdf?: StoredFile;
      cancelXml?: StoredFile;
      failed?: boolean;
      message?: string;
    },
  ): Promise<void>;
  due(limit: number): Promise<CteDocumentRow[]>;
  reschedule(documentId: string): Promise<void>;
  document(documentId: string): Promise<CteDocumentRow | null>;
  byReference(tenantId: string, reference: string): Promise<CteDocumentRow | null>;
  webhook(
    documentId: string,
    digest: string,
    summary: Record<string, unknown>,
  ): Promise<{ duplicate: boolean }>;
  beginCancel(documentId: string, actorId: string, reason: string): Promise<{ reason: string }>;
  finishCancel(
    documentId: string,
    actorId: string,
    result: {
      outcome: "cancelado" | "recusado" | "erro";
      sefazStatus?: string;
      sefazMessage?: string;
      message?: string;
      files?: CteFiles;
    },
  ): Promise<void>;
  beginCorrection(input: {
    documentId: string;
    actorId: string;
    field: string;
    value: string;
    correlationId: string;
  }): Promise<{ correctionId: string }>;
  finishCorrection(
    correctionId: string,
    actorId: string,
    result: {
      outcome: "autorizada" | "rejeitada";
      sequence?: number;
      sefazStatus?: string;
      message?: string;
      xml?: StoredFile;
    },
  ): Promise<void>;
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

/** Sessao do usuario no banco do cliente: modulo ligado e permissao no frete. */
export interface CteUserGate {
  actor(accessToken: string, freightId: string, permission: SmartflowPermission): Promise<CteActor>;
}

export type FocusDownload =
  { ok: true; bytes: Uint8Array; contentType: string } | { ok: false; message: string };

export interface FocusGateway {
  baseUrl(environment: FocusEnvironment): string;
  emit(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    payload: CtePayload,
  ): Promise<FocusCall>;
  consult(environment: FocusEnvironment, token: string, reference: string): Promise<FocusCall>;
  cancel(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    reason: string,
  ): Promise<FocusCall>;
  correction(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    body: { campo_corrigido: string; valor_corrigido: string },
  ): Promise<FocusCall>;
  createHook(
    environment: FocusEnvironment,
    token: string,
    body: {
      cnpj: string;
      event: FocusHookEvent;
      url: string;
      authorization: string;
      authorization_header: string;
    },
  ): Promise<FocusCall>;
  download(environment: FocusEnvironment, token: string, url: string): Promise<FocusDownload>;
}

export interface CteCrypto {
  open(envelope: SealedSecret, aad: string): Promise<string>;
  /** Segredo do aviso da Focus para o cliente (HMAC da chave do servidor). */
  webhookSecret(tenantId: string): Promise<string>;
  sha256Hex(bytes: Uint8Array | string): Promise<string>;
}

export interface CteServerDeps {
  store: CteServerStore;
  gate: CteUserGate;
  focus: FocusGateway;
  crypto: CteCrypto;
  now: () => Date;
  uuid: () => string;
}

export const FOCUS_WEBHOOK_HEADER = "X-Frotak-Focus-Token";
export const CTE_CONSULT_MIN_INTERVAL_MS = 15_000;
const FILE_LIMIT_BYTES = 10 * 1024 * 1024;

/** Erro com codigo do SmartFlow e status HTTP para a rota. */
export class CteServerError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, status: number, details?: unknown) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Comparacao sem vazar o tamanho do trecho igual (o segredo do aviso). */
export function sameSecret(a: string, b: string) {
  if (!a || !b) return false;
  let diff = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    diff |= (a.charCodeAt(index % a.length) || 0) ^ (b.charCodeAt(index % b.length) || 0);
  }
  return diff === 0;
}

function sanitizeResponse(body: unknown) {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return { texto: body.slice(0, 500) };
  const text = JSON.stringify(body);
  return text.length > 20_000 ? { texto: text.slice(0, 20_000) } : body;
}

function callAttempt(
  operation: AttemptRecord["operation"],
  environment: FocusEnvironment,
  correlationId: string,
  call: FocusCall,
  outcome: AttemptOutcome,
  extra: { request?: unknown; errorCode?: string | null; errorMessage?: string | null } = {},
): AttemptRecord {
  return {
    operation,
    environment,
    correlationId,
    method: call.method,
    endpoint: call.endpoint,
    request: extra.request,
    status: call.status,
    response: sanitizeResponse(call.body),
    outcome,
    errorCode: extra.errorCode ?? (call.error ? `focus_${call.error}` : null),
    errorMessage: extra.errorMessage ?? null,
    latencyMs: call.latencyMs,
    startedAt: call.startedAt,
    finishedAt: call.finishedAt,
  };
}

function looksLikeXml(bytes: Uint8Array) {
  const head = new TextDecoder()
    .decode(bytes.slice(0, 200))
    .replace(/^\uFEFF/, "")
    .trimStart();
  return head.startsWith("<");
}

function looksLikePdf(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
}

export function createCteServer(deps: CteServerDeps) {
  const { store, gate, focus, crypto } = deps;

  async function tokenFor(access: FocusAccess, environment: FocusEnvironment) {
    const envelope = access.tokens[environment];
    if (!envelope) throw new CteServerError("SMARTFLOW_CTE_FOCUS_NOT_READY", 409);
    try {
      return await crypto.open(envelope, `${access.tenantId}:focus_nfe:token_${environment}`);
    } catch {
      throw new CteServerError("SMARTFLOW_CTE_FOCUS_NOT_READY", 409);
    }
  }

  async function readyAccess(tenantId: string) {
    const access = await store.focusAccess(tenantId);
    if (!access.ready || access.status !== "active" || !access.environment) {
      throw new CteServerError("SMARTFLOW_CTE_FOCUS_NOT_READY", 409);
    }
    return access as FocusAccess & { environment: FocusEnvironment };
  }

  /** Cadastra o aviso da Focus para o CNPJ do cliente, se ainda nao houver (falha nao segura). */
  async function ensureHook(
    access: FocusAccess & { environment: FocusEnvironment },
    token: string,
    origin: string | null,
    documentId: string,
    correlationId: string,
  ) {
    if (!origin || !access.emitterCnpj) return;
    const url = `${origin.replace(/\/+$/, "")}/api/smartflow/focus/webhook/${access.tenantId}`;
    const current = access.hooks[`${access.environment}:cte`];
    if (current && current.url === url && current.cnpj === access.emitterCnpj) return;
    const call = await focus.createHook(access.environment, token, {
      cnpj: access.emitterCnpj,
      event: "cte",
      url,
      authorization: await crypto.webhookSecret(access.tenantId),
      authorization_header: FOCUS_WEBHOOK_HEADER,
    });
    const id =
      call.body && typeof call.body === "object" ? (call.body as { id?: unknown }).id : null;
    const ok =
      (call.status === 200 || call.status === 201) &&
      (typeof id === "string" || typeof id === "number");
    await store.attempt(
      documentId,
      null,
      callAttempt(
        "aviso",
        access.environment,
        correlationId,
        call,
        ok ? "sucesso" : "erro_tecnico",
        {
          request: { cnpj: access.emitterCnpj, event: "cte", url },
          errorMessage: ok
            ? null
            : "Não foi possível cadastrar o aviso da Focus NF; o FrotaK consulta a situação sozinho.",
        },
      ),
    );
    if (ok) {
      await store.saveHook({
        tenantId: access.tenantId,
        environment: access.environment,
        event: "cte",
        hookId: String(id),
        url,
        cnpj: access.emitterCnpj,
      });
    }
  }

  /** Copia XML, DACTE e XML do cancelamento da Focus para o armazenamento do cliente (17, D11). */
  async function copyFiles(row: CteDocumentRow, files: CteFiles, token: string) {
    if (!row.environment) return;
    const base = `${row.tenantId}/${row.freightId}/cte/${row.documentId}`;
    const wanted: Array<{
      slot: "xml" | "pdf" | "cancelXml";
      url: string;
      name: string;
      pdf: boolean;
    }> = [];
    if (!row.hasXml && files.xml)
      wanted.push({ slot: "xml", url: files.xml, name: `cte-${row.reference}.xml`, pdf: false });
    if (!row.hasPdf && files.dacte)
      wanted.push({ slot: "pdf", url: files.dacte, name: `dacte-${row.reference}.pdf`, pdf: true });
    if (!row.hasCancelXml && files.cancelXml) {
      wanted.push({
        slot: "cancelXml",
        url: files.cancelXml,
        name: `cancelamento-${row.reference}.xml`,
        pdf: false,
      });
    }
    if (!wanted.length) return;
    const saved: { xml?: StoredFile; pdf?: StoredFile; cancelXml?: StoredFile } = {};
    const problems: string[] = [];
    for (const item of wanted) {
      const download = await focus.download(row.environment, token, item.url);
      if (!download.ok) {
        problems.push(`${item.name}: ${download.message}`);
        continue;
      }
      const valid = item.pdf ? looksLikePdf(download.bytes) : looksLikeXml(download.bytes);
      if (
        !valid ||
        download.bytes.byteLength > FILE_LIMIT_BYTES ||
        download.bytes.byteLength === 0
      ) {
        problems.push(`${item.name}: arquivo inválido`);
        continue;
      }
      const path = `${base}/${item.name}`;
      try {
        await store.upload(path, download.bytes, item.pdf ? "application/pdf" : "application/xml");
      } catch (error) {
        problems.push(
          `${item.name}: ${error instanceof Error ? error.message : "falha ao guardar"}`,
        );
        continue;
      }
      saved[item.slot] = { path, sha256: await crypto.sha256Hex(download.bytes) };
    }
    await store.setFiles(row.documentId, {
      ...saved,
      ...(problems.length ? { failed: true, message: problems.join("; ").slice(0, 300) } : {}),
    });
  }

  /** Consulta a Focus e aplica a situacao (15). Nao emite de novo. */
  async function syncDocument(
    row: CteDocumentRow,
    source: ApplySource,
    actorId: string | null,
    correlationId: string = deps.uuid(),
  ) {
    if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    const access = await store.focusAccess(row.tenantId);
    const token = await tokenFor(access, row.environment);
    const call = await focus.consult(row.environment, token, row.reference);
    const interpretation = interpretConsult(call, focus.baseUrl(row.environment));
    await store.attempt(
      row.documentId,
      actorId,
      callAttempt(
        "consulta",
        row.environment,
        correlationId,
        call,
        interpretation.outcome,
        interpretation.kind === "indisponivel"
          ? { errorCode: interpretation.code, errorMessage: interpretation.message }
          : {
              errorCode: interpretation.result.errorCode ?? null,
              errorMessage: interpretation.result.errorMessage ?? null,
            },
      ),
    );
    if (interpretation.kind === "indisponivel") {
      if (source === "agendada" || source === "aviso") await store.reschedule(row.documentId);
      return { status: row.status, applied: false, unavailable: interpretation.message };
    }
    const outcome = await store.apply(
      row.documentId,
      { ...interpretation.result, observedAt: call.startedAt },
      source,
      actorId,
      correlationId,
    );
    if (outcome.needFiles) {
      const fresh = (await store.document(row.documentId)) ?? row;
      await copyFiles(fresh, outcome.files, token);
    }
    return { status: outcome.status, applied: outcome.applied, unavailable: null };
  }

  return {
    /** Emite (ou envia de novo) o CT-e do frete, exatamente como o operador conferiu (13, 16). */
    async issue(input: {
      accessToken: string;
      freightId: string;
      fingerprint: string;
      origin: string | null;
    }) {
      const actor = await gate.actor(
        input.accessToken,
        input.freightId,
        "smartflow.documents.issue",
      );
      const context = await store.documentContext(input.freightId);
      const conference = buildCteConference(context, deps.now());
      if (!conference.ready) {
        throw new CteServerError("SMARTFLOW_CTE_NOT_READY", 409, {
          pendencias: conference.pendencias.map((item) => ({
            label: item.label,
            message: item.message,
          })),
        });
      }
      if (conference.fingerprint !== input.fingerprint) {
        throw new CteServerError("SMARTFLOW_CTE_CHANGED", 409);
      }
      const access = await readyAccess(actor.tenantId);
      if (access.environment !== conference.environment) {
        throw new CteServerError("SMARTFLOW_CTE_CHANGED", 409);
      }
      const token = await tokenFor(access, access.environment);
      const correlationId = deps.uuid();
      const origins = Object.fromEntries(
        conference.fields.map((field) => [
          field.key,
          { origem: field.origin, fonte: field.source },
        ]),
      );
      const begun = await store.begin({
        freightId: input.freightId,
        actorId: actor.userId,
        payload: conference.payload,
        origins,
        fingerprint: conference.fingerprint,
        environment: access.environment,
        correlationId,
      });
      try {
        await ensureHook(access, token, input.origin, begun.documentId, correlationId);
      } catch {
        // O aviso e um atalho: sem ele, a consulta agendada resolve (D10).
      }
      const call = await focus.emit(access.environment, token, begun.reference, conference.payload);
      const interpretation = interpretEmit(call);
      await store.attempt(
        begun.documentId,
        actor.userId,
        callAttempt("emissao", access.environment, correlationId, call, interpretation.outcome, {
          request: conference.payload,
          errorCode:
            interpretation.kind === "incerto"
              ? interpretation.code
              : interpretation.kind === "conflito"
                ? `focus_${interpretation.code}`
                : ("result" in interpretation && interpretation.result.errorCode) || null,
          errorMessage:
            interpretation.kind === "incerto"
              ? interpretation.message
              : ("result" in interpretation && interpretation.result.errorMessage) || null,
        }),
      );
      if (interpretation.kind === "conflito") {
        // A referencia ja existe na Focus (D8): a consulta diz o que aconteceu.
        await store.apply(
          begun.documentId,
          { status: "processando" },
          "emissao",
          actor.userId,
          correlationId,
        );
        const row = await store.document(begun.documentId);
        if (row) {
          const synced = await syncDocument(row, "emissao", actor.userId, correlationId);
          return {
            documentId: begun.documentId,
            status: synced.status,
            reference: begun.reference,
          };
        }
        return { documentId: begun.documentId, status: "processando", reference: begun.reference };
      }
      const result: CteResult =
        interpretation.kind === "incerto" ? { status: "processando" } : interpretation.result;
      const applied = await store.apply(
        begun.documentId,
        result,
        "emissao",
        actor.userId,
        correlationId,
      );
      return {
        documentId: begun.documentId,
        status: applied.status,
        reference: begun.reference,
        warning: interpretation.kind === "incerto" ? interpretation.message : null,
      };
    },

    /** "Consultar agora" (15): no maximo uma vez a cada 15 segundos por documento. */
    async consult(input: { accessToken: string; documentId: string }) {
      const row = await store.document(input.documentId);
      if (!row) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, row.freightId, "smartflow.documents.issue");
      if (
        row.lastSyncSource === "operador" &&
        row.lastSyncedAt &&
        deps.now().getTime() - Date.parse(row.lastSyncedAt) < CTE_CONSULT_MIN_INTERVAL_MS
      ) {
        throw new CteServerError("SMARTFLOW_CTE_CONSULT_TOO_SOON", 429);
      }
      const synced = await syncDocument(row, "operador", actor.userId);
      if (synced.unavailable) throw new CteServerError("SMARTFLOW_FOCUS_UNAVAILABLE", 503);
      // "Mudou" e a situacao do CT-e: o banco tambem aplica autorizado -> autorizado (arquivos).
      return {
        documentId: row.documentId,
        status: synced.status,
        changed: synced.status !== row.status,
      };
    },

    /** Consulta agendada (D10): so documentos vencidos, com espera crescente; arquivos pendentes. */
    async syncDue(input: { limit?: number; budgetMs?: number } = {}) {
      const started = deps.now().getTime();
      const rows = await store.due(input.limit ?? 20);
      const stats = { due: rows.length, consulted: 0, files: 0, failed: 0 };
      for (const row of rows) {
        if (deps.now().getTime() - started > (input.budgetMs ?? 45_000)) break;
        try {
          const filesOnly =
            (row.status === "autorizado" || row.status === "cancelado") &&
            ((!row.hasXml && !!row.focusFiles.xml) ||
              (!row.hasPdf && !!row.focusFiles.dacte) ||
              (row.status === "cancelado" && !row.hasCancelXml && !!row.focusFiles.cancelXml));
          if (filesOnly && row.environment) {
            const access = await store.focusAccess(row.tenantId);
            await copyFiles(row, row.focusFiles, await tokenFor(access, row.environment));
            stats.files += 1;
          } else {
            await syncDocument(row, "agendada", null);
            stats.consulted += 1;
          }
        } catch {
          stats.failed += 1;
          await store.reschedule(row.documentId).catch(() => undefined);
        }
      }
      return stats;
    },

    /** Aviso da Focus (14, D9): segredo do cliente, uma vez por conteudo, consulta antes de aplicar. */
    async webhook(input: { tenantId: string; secret: string | null; body: unknown }) {
      const expected = await crypto.webhookSecret(input.tenantId);
      if (!sameSecret(input.secret ?? "", expected)) {
        throw new CteServerError("SMARTFLOW_ACCESS_DENIED", 401);
      }
      const data =
        input.body && typeof input.body === "object" ? (input.body as Record<string, unknown>) : {};
      const reference = typeof data.ref === "string" ? data.ref.trim() : "";
      const key = typeof data.chave === "string" ? data.chave.replace(/\D/g, "") : "";
      if (!/^[A-Za-z0-9]{1,50}$/.test(reference) && !/^\d{44}$/.test(key)) {
        throw new CteServerError("SMARTFLOW_REQUEST_INVALID", 400);
      }
      const row =
        (reference ? await store.byReference(input.tenantId, reference) : null) ??
        (key ? await store.byReference(input.tenantId, key) : null);
      // Documento de outro sistema no mesmo CNPJ: confirma para a Focus nao repetir.
      if (!row) return { ok: true, ignored: true };
      const digest = (await crypto.sha256Hex(stableJson(input.body))).slice(0, 32);
      const registered = await store.webhook(row.documentId, digest, {
        status: data.status,
        status_sefaz: data.status_sefaz,
      });
      if (registered.duplicate) return { ok: true, duplicate: true };
      try {
        await syncDocument(row, "aviso", null);
      } catch {
        await store.reschedule(row.documentId).catch(() => undefined);
      }
      return { ok: true, duplicate: false };
    },

    /** Cancelamento (18): justificativa de 15 a 255 caracteres, so de CT-e autorizado. */
    async cancel(input: { accessToken: string; documentId: string; reason: string }) {
      const row = await store.document(input.documentId);
      if (!row) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(
        input.accessToken,
        row.freightId,
        "smartflow.documents.cancel",
      );
      const reason = input.reason.replace(/\s+/g, " ").trim();
      if (reason.length < 15 || reason.length > 255) {
        throw new CteServerError("SMARTFLOW_CTE_CANCEL_REASON", 400);
      }
      if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const access = await store.focusAccess(row.tenantId);
      const token = await tokenFor(access, row.environment);
      const begun = await store.beginCancel(row.documentId, actor.userId, reason);
      const correlationId = deps.uuid();
      const call = await focus.cancel(row.environment, token, row.reference, begun.reason);
      const interpretation = interpretCancel(call, focus.baseUrl(row.environment));
      await store.attempt(
        row.documentId,
        actor.userId,
        callAttempt("cancelamento", row.environment, correlationId, call, interpretation.outcome, {
          request: { justificativa: begun.reason },
          errorCode:
            interpretation.kind === "erro"
              ? interpretation.code
              : (interpretation.sefazStatus ?? null),
          errorMessage: interpretation.kind === "cancelado" ? null : interpretation.message,
        }),
      );
      if (interpretation.kind === "cancelado") {
        await store.finishCancel(row.documentId, actor.userId, {
          outcome: "cancelado",
          sefazStatus: interpretation.sefazStatus,
          sefazMessage: interpretation.message,
          files: interpretation.files,
        });
        if (interpretation.files?.cancelXml) {
          const fresh = await store.document(row.documentId);
          if (fresh) await copyFiles(fresh, interpretation.files, token).catch(() => undefined);
        }
        return { documentId: row.documentId, status: "cancelado" };
      }
      await store.finishCancel(row.documentId, actor.userId, {
        outcome: interpretation.kind,
        sefazStatus: interpretation.kind === "recusado" ? interpretation.sefazStatus : undefined,
        message: interpretation.message,
      });
      return {
        documentId: row.documentId,
        status: "autorizado",
        refused: interpretation.kind === "recusado",
        message: interpretation.message,
      };
    },

    /** Carta de correcao (19): so os campos permitidos, uma por vez, com o numero da SEFAZ. */
    async correct(input: {
      accessToken: string;
      documentId: string;
      field: string;
      value: string;
    }) {
      const row = await store.document(input.documentId);
      if (!row) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(
        input.accessToken,
        row.freightId,
        "smartflow.documents.correct",
      );
      const check = checkCorrection(input.field, input.value);
      if (!check.ok) {
        throw new CteServerError(
          correctionField(input.field)
            ? "SMARTFLOW_CCE_VALUE_INVALID"
            : "SMARTFLOW_CCE_FIELD_BLOCKED",
          400,
          { problem: check.problem },
        );
      }
      if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const access = await store.focusAccess(row.tenantId);
      const token = await tokenFor(access, row.environment);
      const correlationId = deps.uuid();
      const begun = await store.beginCorrection({
        documentId: row.documentId,
        actorId: actor.userId,
        field: check.field.field,
        value: check.value,
        correlationId,
      });
      const body = { campo_corrigido: check.field.field, valor_corrigido: check.value };
      const call = await focus.correction(row.environment, token, row.reference, body);
      const interpretation = interpretCorrection(call, focus.baseUrl(row.environment));
      await store.attempt(
        row.documentId,
        actor.userId,
        callAttempt(
          "carta_correcao",
          row.environment,
          correlationId,
          call,
          interpretation.outcome,
          {
            request: body,
            errorCode:
              interpretation.kind === "rejeitada" ? (interpretation.sefazStatus ?? null) : null,
            errorMessage: interpretation.kind === "rejeitada" ? interpretation.message : null,
          },
        ),
      );
      if (interpretation.kind === "rejeitada") {
        await store.finishCorrection(begun.correctionId, actor.userId, {
          outcome: "rejeitada",
          sefazStatus: interpretation.sefazStatus,
          message: interpretation.message,
        });
        return {
          correctionId: begun.correctionId,
          status: "rejeitada",
          message: interpretation.message,
        };
      }
      let xml: StoredFile | undefined;
      if (interpretation.xmlUrl) {
        const download = await focus.download(row.environment, token, interpretation.xmlUrl);
        if (
          download.ok &&
          looksLikeXml(download.bytes) &&
          download.bytes.byteLength <= FILE_LIMIT_BYTES
        ) {
          const path = `${row.tenantId}/${row.freightId}/cte/${row.documentId}/cce-${interpretation.sequence ?? "n"}-${row.reference}.xml`;
          try {
            await store.upload(path, download.bytes, "application/xml");
            xml = { path, sha256: await crypto.sha256Hex(download.bytes) };
          } catch {
            xml = undefined;
          }
        }
      }
      await store.finishCorrection(begun.correctionId, actor.userId, {
        outcome: "autorizada",
        sequence: interpretation.sequence,
        sefazStatus: interpretation.sefazStatus,
        message: interpretation.message,
        xml,
      });
      return {
        correctionId: begun.correctionId,
        status: "autorizada",
        sequence: interpretation.sequence ?? null,
      };
    },
  };
}

export type CteServer = ReturnType<typeof createCteServer>;
