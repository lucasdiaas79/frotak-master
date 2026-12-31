import {
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  sameSecret,
  type CteCrypto,
  type CteUserGate,
  type FocusAccess,
  type FocusCall,
  type FocusDownload,
  type FocusEnvironment,
  type FocusHookEvent,
  type StoredFile,
} from "@/modules/smartflow-docs/application/cteServer";
import type { AttemptOutcome } from "@/modules/smartflow-docs/domain/cteFocus";
import { stableJson } from "@/modules/smartflow-docs/domain/cteMapping";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import {
  interpretMdfeCancel,
  interpretMdfeClose,
  interpretMdfeConsult,
  interpretMdfeEmit,
  mdfeCloseBody,
  type MdfeClosePlace,
  type MdfeFiles,
  type MdfeResult,
} from "@/modules/smartflow-docs/domain/mdfeFocus";
import { buildMdfeConference, type MdfePayload } from "@/modules/smartflow-docs/domain/mdfeMapping";

// Servidor do MDF-e (demandas 30 a 36, D66 a D72). Roda so no servidor do TMS (rotas
// /api/smartflow/mdfe/*): confere a sessao e o perfil no banco do cliente, abre o token da Focus
// com a chave do servidor, chama a Focus e registra cada chamada com a service_role. O navegador
// nunca ve o token nem fala com a Focus. Mesmo desenho do CT-e (D7 a D11).

export interface MdfeCloseRow {
  situacao: string;
  local: MdfeClosePlace | null;
  data: string | null;
  tentativas: number;
}

export interface MdfeDocumentRow {
  documentId: string;
  tenantId: string;
  freightId: string;
  reference: string;
  environment: FocusEnvironment | null;
  status: string;
  lastSyncedAt: string | null;
  lastSyncSource: string | null;
  focusFiles: MdfeFiles;
  hasXml: boolean;
  hasPdf: boolean;
  hasCancelXml: boolean;
  hasCloseXml: boolean;
  close: MdfeCloseRow | null;
  cancelSituation: string | null;
}

export interface MdfeAttemptRecord {
  operation: "emissao" | "consulta" | "cancelamento" | "encerramento" | "arquivos" | "aviso";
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

export interface MdfeApplyOutcome {
  documentId: string;
  status: string;
  applied: boolean;
  needFiles: boolean;
  files: MdfeFiles;
  reference: string;
  environment: FocusEnvironment | null;
  tenantId: string;
  freightId: string;
}

export type MdfeApplySource =
  "emissao" | "aviso" | "agendada" | "operador" | "cancelamento" | "encerramento";

export interface MdfeStoredFiles {
  xml?: StoredFile;
  pdf?: StoredFile;
  cancelXml?: StoredFile;
  closeXml?: StoredFile;
  failed?: boolean;
  message?: string;
}

export interface MdfeCloseResult {
  outcome: "encerrado" | "recusado" | "erro";
  sefazStatus?: string;
  sefazMessage?: string;
  message?: string;
  files?: MdfeFiles;
}

/** Banco do cliente com a service_role (funcoes da migration 202612310001). */
export interface MdfeServerStore {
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
    payload: MdfePayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: FocusEnvironment;
    correlationId: string;
  }): Promise<{ documentId: string; reference: string; reused: boolean }>;
  attempt(documentId: string, actorId: string | null, attempt: MdfeAttemptRecord): Promise<void>;
  apply(
    documentId: string,
    result: MdfeResult,
    source: MdfeApplySource,
    actorId: string | null,
    correlationId?: string | null,
  ): Promise<MdfeApplyOutcome>;
  setFiles(documentId: string, files: MdfeStoredFiles): Promise<void>;
  due(limit: number): Promise<MdfeDocumentRow[]>;
  reschedule(documentId: string): Promise<void>;
  document(documentId: string): Promise<MdfeDocumentRow | null>;
  byReference(tenantId: string, reference: string): Promise<MdfeDocumentRow | null>;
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
      files?: MdfeFiles;
    },
  ): Promise<void>;
  beginClose(
    documentId: string,
    actorId: string | null,
    place: { codigo: string; uf: string; data?: string | null },
    source: "operador" | "agendada",
  ): Promise<{ place: MdfeClosePlace; date: string }>;
  finishClose(documentId: string, actorId: string | null, result: MdfeCloseResult): Promise<void>;
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export interface MdfeFocusGateway {
  baseUrl(environment: FocusEnvironment): string;
  emitMdfe(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    payload: MdfePayload,
  ): Promise<FocusCall>;
  consultMdfe(environment: FocusEnvironment, token: string, reference: string): Promise<FocusCall>;
  cancelMdfe(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    reason: string,
  ): Promise<FocusCall>;
  closeMdfe(
    environment: FocusEnvironment,
    token: string,
    reference: string,
    body: { data: string; sigla_uf: string; nome_municipio: string },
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

export interface MdfeServerDeps {
  store: MdfeServerStore;
  gate: CteUserGate;
  focus: MdfeFocusGateway;
  crypto: CteCrypto;
  now: () => Date;
  uuid: () => string;
}

export const MDFE_CONSULT_MIN_INTERVAL_MS = 15_000;
const FILE_LIMIT_BYTES = 10 * 1024 * 1024;

/** Erros do banco que encerram a tentativa agendada de vez (a tela mostra o motivo). */
const CLOSE_REFUSALS: Record<string, string> = {
  SMARTFLOW_MDFE_TRIP_NOT_FINISHED:
    "A viagem não consta mais como concluída. Confira o frete e encerre o MDF-e na tela.",
  SMARTFLOW_MDFE_CLOSE_PLACE:
    "O município de descarregamento declarado não confere com a tabela do IBGE. Encerre na tela escolhendo o município.",
  SMARTFLOW_MDFE_CLOSE_DATE:
    "A data do encerramento ficou fora do prazo. Encerre na tela com a data de hoje.",
};

function sanitizeResponse(body: unknown) {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return { texto: body.slice(0, 500) };
  const text = JSON.stringify(body);
  return text.length > 20_000 ? { texto: text.slice(0, 20_000) } : body;
}

function callAttempt(
  operation: MdfeAttemptRecord["operation"],
  environment: FocusEnvironment,
  correlationId: string,
  call: FocusCall,
  outcome: AttemptOutcome,
  extra: { request?: unknown; errorCode?: string | null; errorMessage?: string | null } = {},
): MdfeAttemptRecord {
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

/** Arquivo da Focus que ainda falta no armazenamento do cliente (autorizado, cancelado, encerrado). */
export function mdfeNeedsFiles(row: MdfeDocumentRow) {
  const final =
    row.status === "autorizado" || row.status === "cancelado" || row.status === "encerrado";
  if (!final) return false;
  return (
    (!row.hasXml && !!row.focusFiles.xml) ||
    (!row.hasPdf && !!row.focusFiles.damdfe) ||
    (row.status === "cancelado" && !row.hasCancelXml && !!row.focusFiles.cancelXml) ||
    (row.status === "encerrado" && !row.hasCloseXml && !!row.focusFiles.closeXml)
  );
}

export function createMdfeServer(deps: MdfeServerDeps) {
  const { store, gate, focus, crypto } = deps;

  async function tokenFor(access: FocusAccess, environment: FocusEnvironment) {
    const envelope = access.tokens[environment];
    if (!envelope) throw new CteServerError("SMARTFLOW_MDFE_FOCUS_NOT_READY", 409);
    try {
      return await crypto.open(envelope, `${access.tenantId}:focus_nfe:token_${environment}`);
    } catch {
      throw new CteServerError("SMARTFLOW_MDFE_FOCUS_NOT_READY", 409);
    }
  }

  async function readyAccess(tenantId: string) {
    const access = await store.focusAccess(tenantId);
    if (!access.ready || access.status !== "active" || !access.environment) {
      throw new CteServerError("SMARTFLOW_MDFE_FOCUS_NOT_READY", 409);
    }
    return access as FocusAccess & { environment: FocusEnvironment };
  }

  /** Cadastra o aviso de MDF-e da Focus para o CNPJ do cliente, se ainda nao houver. */
  async function ensureHook(
    access: FocusAccess & { environment: FocusEnvironment },
    token: string,
    origin: string | null,
    documentId: string,
    correlationId: string,
  ) {
    if (!origin || !access.emitterCnpj) return;
    const url = `${origin.replace(/\/+$/, "")}/api/smartflow/focus/webhook/${access.tenantId}`;
    const current = access.hooks[`${access.environment}:mdfe`];
    if (current && current.url === url && current.cnpj === access.emitterCnpj) return;
    const call = await focus.createHook(access.environment, token, {
      cnpj: access.emitterCnpj,
      event: "mdfe",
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
          request: { cnpj: access.emitterCnpj, event: "mdfe", url },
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
        event: "mdfe",
        hookId: String(id),
        url,
        cnpj: access.emitterCnpj,
      });
    }
  }

  /** Copia XML, DAMDFE e XML do cancelamento e do encerramento para o cliente (34). */
  async function copyFiles(row: MdfeDocumentRow, files: MdfeFiles, token: string) {
    if (!row.environment) return;
    const base = `${row.tenantId}/${row.freightId}/mdfe/${row.documentId}`;
    const wanted: Array<{
      slot: "xml" | "pdf" | "cancelXml" | "closeXml";
      url: string;
      name: string;
      pdf: boolean;
    }> = [];
    if (!row.hasXml && files.xml)
      wanted.push({ slot: "xml", url: files.xml, name: `mdfe-${row.reference}.xml`, pdf: false });
    if (!row.hasPdf && files.damdfe)
      wanted.push({
        slot: "pdf",
        url: files.damdfe,
        name: `damdfe-${row.reference}.pdf`,
        pdf: true,
      });
    if (!row.hasCancelXml && files.cancelXml) {
      wanted.push({
        slot: "cancelXml",
        url: files.cancelXml,
        name: `cancelamento-${row.reference}.xml`,
        pdf: false,
      });
    }
    if (!row.hasCloseXml && files.closeXml) {
      wanted.push({
        slot: "closeXml",
        url: files.closeXml,
        name: `encerramento-${row.reference}.xml`,
        pdf: false,
      });
    }
    if (!wanted.length) return;
    const saved: Omit<MdfeStoredFiles, "failed" | "message"> = {};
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

  /** Consulta a Focus e aplica a situacao (33). Nao emite de novo. */
  async function syncDocument(
    row: MdfeDocumentRow,
    source: MdfeApplySource,
    actorId: string | null,
    correlationId: string = deps.uuid(),
  ) {
    if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    const access = await store.focusAccess(row.tenantId);
    const token = await tokenFor(access, row.environment);
    const call = await focus.consultMdfe(row.environment, token, row.reference);
    const interpretation = interpretMdfeConsult(call, focus.baseUrl(row.environment));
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

  /** Encerra na SEFAZ pela Focus (36): pedido do operador ou do agendador (frete concluido). */
  async function runClose(
    row: MdfeDocumentRow,
    actorId: string | null,
    place: { codigo: string; uf: string; data?: string | null },
    source: "operador" | "agendada",
  ) {
    if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    const access = await store.focusAccess(row.tenantId);
    const token = await tokenFor(access, row.environment);
    const begun = await store.beginClose(row.documentId, actorId, place, source);
    const correlationId = deps.uuid();
    const body = mdfeCloseBody(begun.place, begun.date);
    const call = await focus.closeMdfe(row.environment, token, row.reference, body);
    const interpretation = interpretMdfeClose(call, focus.baseUrl(row.environment));
    await store.attempt(
      row.documentId,
      actorId,
      callAttempt("encerramento", row.environment, correlationId, call, interpretation.outcome, {
        request: body,
        errorCode:
          interpretation.kind === "erro"
            ? interpretation.code
            : (interpretation.sefazStatus ?? null),
        errorMessage: interpretation.kind === "encerrado" ? null : interpretation.message,
      }),
    );
    if (interpretation.kind === "encerrado") {
      await store.finishClose(row.documentId, actorId, {
        outcome: "encerrado",
        sefazStatus: interpretation.sefazStatus,
        sefazMessage: interpretation.message,
        files: interpretation.files,
      });
      if (interpretation.files?.closeXml) {
        const fresh = await store.document(row.documentId);
        if (fresh) await copyFiles(fresh, fresh.focusFiles, token).catch(() => undefined);
      }
      return {
        documentId: row.documentId,
        status: "encerrado",
        place: begun.place,
        date: begun.date,
      };
    }
    await store.finishClose(row.documentId, actorId, {
      outcome: interpretation.kind,
      sefazStatus: interpretation.kind === "recusado" ? interpretation.sefazStatus : undefined,
      message: interpretation.message,
    });
    return {
      documentId: row.documentId,
      status: "autorizado",
      refused: interpretation.kind === "recusado",
      retrying: interpretation.kind === "erro",
      message: interpretation.message,
      place: begun.place,
      date: begun.date,
    };
  }

  /** Encerramento agendado ou em nova tentativa, pelo agendador (sem usuario). */
  async function scheduledClose(row: MdfeDocumentRow) {
    const close = row.close;
    if (!close?.local) {
      await store.finishClose(row.documentId, null, {
        outcome: "recusado",
        message: CLOSE_REFUSALS.SMARTFLOW_MDFE_CLOSE_PLACE,
      });
      return;
    }
    try {
      // Nova tentativa de um erro tecnico: mesma data, se ainda vale; agendado: hoje.
      await runClose(
        row,
        null,
        {
          codigo: close.local.codigo,
          uf: close.local.uf,
          data: close.situacao === "erro" ? close.data : null,
        },
        "agendada",
      );
    } catch (error) {
      const code = error instanceof CteServerError ? error.code : "";
      if (code === "SMARTFLOW_MDFE_CLOSE_DATE" && close.situacao === "erro" && close.data) {
        await runClose(row, null, { codigo: close.local.codigo, uf: close.local.uf }, "agendada");
        return;
      }
      const refusal = CLOSE_REFUSALS[code];
      if (refusal) {
        await store.finishClose(row.documentId, null, { outcome: "recusado", message: refusal });
        return;
      }
      if (code === "SMARTFLOW_MDFE_ALREADY_CLOSED" || code === "SMARTFLOW_MDFE_NOT_AUTHORIZED") {
        await syncDocument(row, "agendada", null);
        return;
      }
      throw error;
    }
  }

  return {
    /** Emite (ou envia de novo) o MDF-e do frete, exatamente como o operador conferiu (32). */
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
      const conference = buildMdfeConference(context, deps.now());
      if (!conference.ready) {
        throw new CteServerError("SMARTFLOW_MDFE_NOT_READY", 409, {
          pendencias: conference.pendencias.map((item) => ({
            label: item.label,
            message: item.message,
          })),
        });
      }
      if (conference.fingerprint !== input.fingerprint) {
        throw new CteServerError("SMARTFLOW_MDFE_CHANGED", 409);
      }
      const access = await readyAccess(actor.tenantId);
      if (access.environment !== conference.environment) {
        throw new CteServerError("SMARTFLOW_MDFE_CHANGED", 409);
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
      const call = await focus.emitMdfe(
        access.environment,
        token,
        begun.reference,
        conference.payload,
      );
      const interpretation = interpretMdfeEmit(call);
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
        // A referencia ja existe na Focus (mesma referencia em toda tentativa): a consulta diz o que houve.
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
      const result: MdfeResult =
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

    /** "Consultar agora" (33): no maximo uma vez a cada 15 segundos por documento. */
    async consult(input: { accessToken: string; documentId: string }) {
      const row = await store.document(input.documentId);
      if (!row) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, row.freightId, "smartflow.documents.issue");
      if (
        row.lastSyncSource === "operador" &&
        row.lastSyncedAt &&
        deps.now().getTime() - Date.parse(row.lastSyncedAt) < MDFE_CONSULT_MIN_INTERVAL_MS
      ) {
        throw new CteServerError("SMARTFLOW_MDFE_CONSULT_TOO_SOON", 429);
      }
      const synced = await syncDocument(row, "operador", actor.userId);
      if (synced.unavailable) throw new CteServerError("SMARTFLOW_FOCUS_UNAVAILABLE", 503);
      return {
        documentId: row.documentId,
        status: synced.status,
        changed: synced.status !== row.status,
      };
    },

    /**
     * Fila agendada (D10): consultas vencidas com espera crescente, arquivos pendentes e o
     * encerramento agendado (frete concluido) ou em nova tentativa (falha tecnica).
     */
    async syncDue(input: { limit?: number; budgetMs?: number } = {}) {
      const started = deps.now().getTime();
      const rows = await store.due(input.limit ?? 20);
      const stats = { due: rows.length, consulted: 0, files: 0, closed: 0, failed: 0 };
      for (const row of rows) {
        if (deps.now().getTime() - started > (input.budgetMs ?? 45_000)) break;
        try {
          const closing =
            row.status === "autorizado" &&
            (row.close?.situacao === "agendado" || row.close?.situacao === "erro");
          if (closing) {
            await scheduledClose(row);
            stats.closed += 1;
          } else if (row.cancelSituation !== "erro" && mdfeNeedsFiles(row) && row.environment) {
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

    /** Aviso da Focus (33, D9): segredo do cliente, uma vez por conteudo, consulta antes de aplicar. */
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

    /** Cancelamento (35): justificativa de 15 a 255 caracteres, ate 24 horas depois da autorizacao. */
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
        throw new CteServerError("SMARTFLOW_MDFE_CANCEL_REASON", 400);
      }
      if (!row.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const access = await store.focusAccess(row.tenantId);
      const token = await tokenFor(access, row.environment);
      const begun = await store.beginCancel(row.documentId, actor.userId, reason);
      const correlationId = deps.uuid();
      const call = await focus.cancelMdfe(row.environment, token, row.reference, begun.reason);
      const interpretation = interpretMdfeCancel(call, focus.baseUrl(row.environment));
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
          if (fresh) await copyFiles(fresh, fresh.focusFiles, token).catch(() => undefined);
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

    /** Encerramento pelo operador (36): municipio do IBGE, UF e data (padrao hoje). */
    async close(input: {
      accessToken: string;
      documentId: string;
      place: { codigo: string; uf: string };
      date: string | null;
    }) {
      const row = await store.document(input.documentId);
      if (!row) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, row.freightId, "smartflow.documents.close");
      const codigo = String(input.place?.codigo ?? "").trim();
      const uf = String(input.place?.uf ?? "")
        .trim()
        .toUpperCase();
      if (!/^\d{7}$/.test(codigo) || !/^[A-Z]{2}$/.test(uf)) {
        throw new CteServerError("SMARTFLOW_MDFE_CLOSE_PLACE", 400);
      }
      if (input.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
        throw new CteServerError("SMARTFLOW_MDFE_CLOSE_DATE", 400);
      }
      return runClose(row, actor.userId, { codigo, uf, data: input.date }, "operador");
    },
  };
}

export type MdfeServer = ReturnType<typeof createMdfeServer>;
