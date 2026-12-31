import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { mdfeReady, NOW } from "./smartflow-mdfe-fixture.ts";
import {
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  type CteUserGate,
  type FocusAccess,
  type FocusCall,
  type FocusDownload,
  type FocusEnvironment,
  type FocusHookEvent,
  type SealedSecret,
} from "@/modules/smartflow-docs/application/cteServer";
import {
  createMdfeServer,
  mdfeNeedsFiles,
  type MdfeApplyOutcome,
  type MdfeApplySource,
  type MdfeAttemptRecord,
  type MdfeCloseResult,
  type MdfeDocumentRow,
  type MdfeServerStore,
  type MdfeStoredFiles,
} from "@/modules/smartflow-docs/application/mdfeServer";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import type { MdfeFiles, MdfeResult } from "@/modules/smartflow-docs/domain/mdfeFocus";
import { buildMdfeConference, type MdfePayload } from "@/modules/smartflow-docs/domain/mdfeMapping";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";

// Servidor do MDF-e (Onda 6, demandas 32 a 36) com banco, portao e Focus em memoria. A cifra e a de
// verdade (WebCrypto), aberta sobre um envelope selado como o Central sela (D29).

const KEY = Buffer.alloc(32, 0x6a);
process.env.SMARTFLOW_SECRETS_KEY = KEY.toString("base64");
const TENANT = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "https://homologacao.frotak.com";
const FOCUS = "https://homologacao.focusnfe.com.br";
const XML = new TextEncoder().encode('<?xml version="1.0"?><mdfeProc/>');
const PDF = new TextEncoder().encode("%PDF-1.4 damdfe");
const MDFE_KEY = "28261214725836000168580010000000071000000075";
const SALVADOR = { codigo: "2927408", nome: "Salvador", uf: "BA" };

function seal(plain: string, aad: string): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", KEY, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    v: 1,
    alg: "A256GCM",
    kid: createHash("sha256").update(KEY).digest("hex").slice(0, 16),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    data: data.toString("base64url"),
  };
}

const crypto = new WebCryptoCte();

type Call = { name: string; args: Record<string, unknown> };
type Row = MdfeDocumentRow & { accessKey?: string };

class MemoryStore implements MdfeServerStore {
  ctx: DocumentContext = mdfeReady();
  access: FocusAccess = {
    tenantId: TENANT,
    moduleEnabled: true,
    configured: true,
    status: "active",
    environment: "homologacao",
    ready: true,
    tokens: { homologacao: seal("token-hml", `${TENANT}:focus_nfe:token_homologacao`) },
    emitterCnpj: "14725836000168",
    hooks: {},
  };
  docs = new Map<string, Row>();
  calls: Call[] = [];
  uploads = new Map<string, Uint8Array>();
  digests = new Set<string>();
  dueIds: string[] = [];
  closeError: string | null = null;

  log(name: string, args: Record<string, unknown> = {}) {
    this.calls.push({ name, args });
  }

  named(name: string) {
    return this.calls.filter((call) => call.name === name).map((call) => call.args);
  }

  attempts() {
    return this.named("attempt").map((args) => args.attempt as MdfeAttemptRecord);
  }

  add(doc: Partial<Row> & { documentId: string }) {
    const row: Row = {
      tenantId: TENANT,
      freightId: "f1",
      reference: `MDFE${doc.documentId.toUpperCase()}`,
      environment: "homologacao",
      status: "processando",
      lastSyncedAt: null,
      lastSyncSource: null,
      focusFiles: {},
      hasXml: false,
      hasPdf: false,
      hasCancelXml: false,
      hasCloseXml: false,
      close: null,
      cancelSituation: null,
      ...doc,
    };
    this.docs.set(row.documentId, row);
    return row;
  }

  async documentContext() {
    return this.ctx;
  }

  async focusAccess() {
    return structuredClone(this.access);
  }

  async saveHook(input: {
    tenantId: string;
    environment: FocusEnvironment;
    event: FocusHookEvent;
    hookId: string;
    url: string;
    cnpj: string;
  }) {
    this.log("saveHook", input);
    this.access.hooks[`${input.environment}:${input.event}`] = {
      id: input.hookId,
      url: input.url,
      cnpj: input.cnpj,
    };
  }

  async begin(input: {
    freightId: string;
    actorId: string;
    payload: MdfePayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: FocusEnvironment;
    correlationId: string;
  }) {
    this.log("begin", input);
    const reusable = [...this.docs.values()].find(
      (doc) => doc.freightId === input.freightId && ["pendente", "rejeitado"].includes(doc.status),
    );
    if (reusable) {
      reusable.status = "processando";
      return { documentId: reusable.documentId, reference: reusable.reference, reused: true };
    }
    const row = this.add({ documentId: `doc${this.docs.size + 1}` });
    return { documentId: row.documentId, reference: row.reference, reused: false };
  }

  async attempt(documentId: string, actorId: string | null, attempt: MdfeAttemptRecord) {
    this.log("attempt", { documentId, actorId, attempt });
  }

  async apply(
    documentId: string,
    result: MdfeResult,
    source: MdfeApplySource,
    actorId: string | null,
  ): Promise<MdfeApplyOutcome> {
    this.log("apply", { documentId, result, source, actorId });
    const doc = this.docs.get(documentId)!;
    doc.status = result.status;
    if (result.accessKey) doc.accessKey = result.accessKey;
    if (result.files) doc.focusFiles = { ...doc.focusFiles, ...result.files };
    if (source !== "emissao") {
      doc.lastSyncSource = source;
      doc.lastSyncedAt = NOW.toISOString();
    }
    return {
      documentId,
      status: doc.status,
      applied: true,
      needFiles: mdfeNeedsFiles(doc),
      files: doc.focusFiles,
      reference: doc.reference,
      environment: doc.environment,
      tenantId: doc.tenantId,
      freightId: doc.freightId,
    };
  }

  async setFiles(documentId: string, files: MdfeStoredFiles) {
    this.log("setFiles", { documentId, ...files });
    const doc = this.docs.get(documentId)!;
    if (files.xml) doc.hasXml = true;
    if (files.pdf) doc.hasPdf = true;
    if (files.cancelXml) doc.hasCancelXml = true;
    if (files.closeXml) doc.hasCloseXml = true;
  }

  async due() {
    return this.dueIds.map((id) => structuredClone(this.docs.get(id)!));
  }

  async reschedule(documentId: string) {
    this.log("reschedule", { documentId });
  }

  async document(documentId: string) {
    const doc = this.docs.get(documentId);
    return doc ? structuredClone(doc) : null;
  }

  async byReference(tenantId: string, reference: string) {
    if (tenantId !== TENANT) return null;
    const doc = [...this.docs.values()].find(
      (item) => item.reference === reference || item.accessKey === reference,
    );
    return doc ? structuredClone(doc) : null;
  }

  async webhook(documentId: string, digest: string, summary: Record<string, unknown>) {
    this.log("webhook", { documentId, digest, summary });
    const duplicate = this.digests.has(`${documentId}:${digest}`);
    this.digests.add(`${documentId}:${digest}`);
    return { duplicate };
  }

  async beginCancel(documentId: string, actorId: string, reason: string) {
    this.log("beginCancel", { documentId, actorId, reason });
    return { reason };
  }

  async finishCancel(
    documentId: string,
    actorId: string,
    result: {
      outcome: "cancelado" | "recusado" | "erro";
      sefazStatus?: string;
      sefazMessage?: string;
      message?: string;
      files?: MdfeFiles;
    },
  ) {
    this.log("finishCancel", { documentId, actorId, ...result });
    const doc = this.docs.get(documentId)!;
    if (result.outcome === "cancelado") {
      doc.status = "cancelado";
      doc.focusFiles = { ...doc.focusFiles, ...result.files };
    }
  }

  async beginClose(
    documentId: string,
    actorId: string | null,
    place: { codigo: string; uf: string; data?: string | null },
    source: "operador" | "agendada",
  ) {
    this.log("beginClose", { documentId, actorId, place, source });
    if (this.closeError) {
      const code = this.closeError;
      this.closeError = null;
      throw new CteServerError(code, 409);
    }
    if (place.codigo !== SALVADOR.codigo || place.uf !== SALVADOR.uf) {
      throw new CteServerError("SMARTFLOW_MDFE_CLOSE_PLACE", 400);
    }
    return { place: SALVADOR, date: place.data ?? "2026-12-30" };
  }

  async finishClose(documentId: string, actorId: string | null, result: MdfeCloseResult) {
    this.log("finishClose", { documentId, actorId, ...result });
    const doc = this.docs.get(documentId)!;
    if (result.outcome === "encerrado") {
      doc.status = "encerrado";
      doc.close = null;
      doc.focusFiles = { ...doc.focusFiles, ...result.files };
    }
  }

  async upload(path: string, bytes: Uint8Array) {
    this.uploads.set(path, bytes);
  }
}

type Reply = { status: number | null; body?: unknown; error?: "timeout" | "network" };
type Operation = "emit" | "consult" | "cancel" | "close" | "createHook";

class MemoryFocus {
  replies: Record<Operation, Reply[]> = {
    emit: [],
    consult: [],
    cancel: [],
    close: [],
    createHook: [],
  };
  files = new Map<string, FocusDownload>();
  sent: Array<{ operation: Operation; token: string; reference?: string; body?: unknown }> = [];

  baseUrl() {
    return FOCUS;
  }

  private reply(
    operation: Operation,
    token: string,
    reference?: string,
    body?: unknown,
  ): FocusCall {
    this.sent.push({ operation, token, reference, body });
    const next = this.replies[operation].shift() ?? { status: 500, body: null };
    return {
      status: next.status,
      body: next.body ?? null,
      ...(next.error ? { error: next.error } : {}),
      method: operation === "consult" ? "GET" : operation === "cancel" ? "DELETE" : "POST",
      endpoint: `/v2/mdfe/${reference ?? ""}`,
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      latencyMs: 9,
    };
  }

  sentOf(operation: Operation) {
    return this.sent.filter((item) => item.operation === operation);
  }

  async emitMdfe(_env: FocusEnvironment, token: string, reference: string, payload: MdfePayload) {
    return this.reply("emit", token, reference, payload);
  }

  async consultMdfe(_env: FocusEnvironment, token: string, reference: string) {
    return this.reply("consult", token, reference);
  }

  async cancelMdfe(_env: FocusEnvironment, token: string, reference: string, reason: string) {
    return this.reply("cancel", token, reference, { justificativa: reason });
  }

  async closeMdfe(
    _env: FocusEnvironment,
    token: string,
    reference: string,
    body: { data: string; sigla_uf: string; nome_municipio: string },
  ) {
    return this.reply("close", token, reference, body);
  }

  async createHook(_env: FocusEnvironment, token: string, body: Record<string, unknown>) {
    return this.reply("createHook", token, undefined, body);
  }

  async download(_env: FocusEnvironment, _token: string, url: string): Promise<FocusDownload> {
    return this.files.get(url) ?? { ok: false, message: "HTTP 404" };
  }
}

function setup(options: { denied?: string[] } = {}) {
  const store = new MemoryStore();
  const focus = new MemoryFocus();
  const gate: CteUserGate = {
    async actor(accessToken, freightId, permission) {
      if (accessToken !== "sessao-ok") throw new CteServerError("SMARTFLOW_SESSION_REQUIRED", 401);
      if (options.denied?.includes(permission)) {
        throw new CteServerError("SMARTFLOW_ACCESS_DENIED", 403);
      }
      return { userId: "u1", label: "Operadora Emissora", tenantId: TENANT, freightId };
    },
  };
  let counter = 0;
  const server = createMdfeServer({
    store,
    gate,
    focus,
    crypto,
    now: () => NOW,
    uuid: () => `corr-${(counter += 1)}`,
  });
  return { store, focus, server };
}

function fingerprint(ctx: DocumentContext = mdfeReady()) {
  return buildMdfeConference(ctx, NOW).fingerprint;
}

async function rejects(promise: Promise<unknown>, code: string, status?: number) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof CteServerError, `CteServerError esperado, veio ${String(error)}`);
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return true;
  });
}

function authorizedBody(reference: string) {
  return {
    ref: reference,
    status: "autorizado",
    status_sefaz: "100",
    mensagem_sefaz: "Autorizado o uso do MDF-e",
    chave: `MDFe${MDFE_KEY}`,
    numero: "7",
    serie: "1",
    protocolo: "928260000000007",
    caminho_xml: "/arquivos/mdfe.xml",
    caminho_damdfe: "/arquivos/damdfe.pdf",
  };
}

function withFiles(focus: MemoryFocus) {
  focus.files.set(`${FOCUS}/arquivos/mdfe.xml`, { ok: true, bytes: XML });
  focus.files.set(`${FOCUS}/arquivos/damdfe.pdf`, { ok: true, bytes: PDF });
  focus.files.set(`${FOCUS}/arquivos/cancelamento.xml`, { ok: true, bytes: XML });
  focus.files.set(`${FOCUS}/arquivos/encerramento.xml`, { ok: true, bytes: XML });
}

// Emissao (32) ------------------------------------------------------------------------------------

test("emissao: sessao e perfil vem antes de qualquer chamada", async () => {
  const { server, focus } = setup({ denied: ["smartflow.documents.issue"] });
  await rejects(
    server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: fingerprint(),
      origin: ORIGIN,
    }),
    "SMARTFLOW_ACCESS_DENIED",
    403,
  );
  await rejects(
    setup().server.issue({ accessToken: "", freightId: "f1", fingerprint: "x", origin: ORIGIN }),
    "SMARTFLOW_SESSION_REQUIRED",
    401,
  );
  assert.equal(focus.sent.length, 0);
});

test("emissao: pendencia segura o envio e volta a lista; dado mudado pede nova conferencia", async () => {
  const { server, store, focus } = setup();
  delete store.ctx.drafts.mdfe!["seguro.averbacao"];
  await assert.rejects(
    server.issue({ accessToken: "sessao-ok", freightId: "f1", fingerprint: "x", origin: ORIGIN }),
    (error: unknown) => {
      assert.ok(error instanceof CteServerError);
      assert.equal(error.code, "SMARTFLOW_MDFE_NOT_READY");
      const details = error.details as { pendencias: Array<{ label: string }> };
      assert.deepEqual(
        details.pendencias.map((item) => item.label),
        ["Número da averbação"],
      );
      return true;
    },
  );
  store.ctx = mdfeReady();
  await rejects(
    server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: "antiga",
      origin: ORIGIN,
    }),
    "SMARTFLOW_MDFE_CHANGED",
    409,
  );
  assert.equal(focus.sent.length, 0);
  assert.equal(store.named("begin").length, 0);
});

test("emissao: cadastra o aviso de MDF-e uma vez, envia o conferido com a referencia e fica processando", async () => {
  const { server, store, focus } = setup();
  focus.replies.createHook.push({ status: 201, body: { id: "hook-mdfe-1" } });
  focus.replies.emit.push({ status: 202, body: { status: "processando_autorizacao" } });
  const result = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(result.status, "processando");
  assert.equal(result.reference, "MDFEDOC1");
  const hook = focus.sentOf("createHook")[0].body as Record<string, string>;
  assert.equal(hook.event, "mdfe");
  assert.equal(hook.url, `${ORIGIN}/api/smartflow/focus/webhook/${TENANT}`);
  assert.equal(hook.authorization_header, FOCUS_WEBHOOK_HEADER);
  assert.equal(hook.authorization, await crypto.webhookSecret(TENANT));
  assert.equal(store.access.hooks["homologacao:mdfe"]?.id, "hook-mdfe-1");
  const emit = focus.sentOf("emit")[0];
  assert.equal(emit.token, "token-hml");
  assert.equal(emit.reference, "MDFEDOC1");
  assert.deepEqual(emit.body, buildMdfeConference(mdfeReady(), NOW).payload);
  const begin = store.named("begin")[0] as { origins: Record<string, { origem: string }> };
  assert.equal(begin.origins["documentos.cte"].origem, "auto");
  assert.equal(begin.origins["carga.ncm"].origem, "manual");
  const attempt = store.attempts().find((item) => item.operation === "emissao")!;
  assert.equal(attempt.outcome, "pendente");
  assert.equal(attempt.correlationId, "corr-1");
  assert.deepEqual(attempt.request, emit.body);
  assert.ok(!JSON.stringify(store.attempts()).includes("token-hml"), "token fora do registro");
  // Segundo envio do mesmo cliente: o aviso ja esta cadastrado.
  store.docs.get("doc1")!.status = "rejeitado";
  focus.replies.emit.push({ status: 202, body: {} });
  await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(focus.sentOf("createHook").length, 1);
});

test("emissao: recusa da Focus vira rejeitado com o motivo e o reenvio usa a mesma referencia", async () => {
  const { server, store, focus } = setup();
  store.access.hooks["homologacao:mdfe"] = {
    id: "h",
    url: `${ORIGIN}/api/smartflow/focus/webhook/${TENANT}`,
    cnpj: "14725836000168",
  };
  focus.replies.emit.push({
    status: 422,
    body: { codigo: "requisicao_invalida", mensagem: "CEP de carregamento invalido" },
  });
  const first = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(first.status, "rejeitado");
  const applied = store.named("apply")[0] as { result: MdfeResult };
  assert.equal(applied.result.errorMessage, "CEP de carregamento invalido");
  assert.equal(store.attempts()[0].outcome, "erro_negocio");
  focus.replies.emit.push({ status: 202, body: {} });
  const second = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(second.reference, first.reference);
  assert.equal(second.documentId, first.documentId);
  assert.deepEqual(
    focus.sentOf("emit").map((item) => item.reference),
    [first.reference, first.reference],
  );
});

test("emissao: sem resposta da Focus fica processando com aviso; conflito consulta e guarda os arquivos", async () => {
  const { server, store, focus } = setup();
  focus.replies.emit.push({ status: null, error: "timeout" });
  const uncertain = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: null,
  });
  assert.equal(uncertain.status, "processando");
  assert.match(uncertain.warning ?? "", /não respondeu/);
  assert.equal(focus.sentOf("createHook").length, 0, "sem endereco publico nao cadastra aviso");

  const other = setup();
  withFiles(other.focus);
  other.focus.replies.emit.push({ status: 409, body: { codigo: "ja_autorizado" } });
  other.focus.replies.consult.push({ status: 200, body: authorizedBody("MDFEDOC1") });
  const conflict = await other.server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: null,
  });
  assert.equal(conflict.status, "autorizado");
  const base = `${TENANT}/f1/mdfe/doc1`;
  assert.deepEqual([...other.store.uploads.keys()].sort(), [
    `${base}/damdfe-MDFEDOC1.pdf`,
    `${base}/mdfe-MDFEDOC1.xml`,
  ]);
  const files = other.store.named("setFiles")[0] as MdfeStoredFiles;
  assert.equal(files.xml?.sha256.length, 64);
  assert.equal(files.failed, undefined);
  void store;
});

// Consulta e aviso (33) ---------------------------------------------------------------------------

test("consulta: recupera o aviso perdido, espera 15 segundos e avisa a Focus fora do ar", async () => {
  const { server, store, focus } = setup();
  withFiles(focus);
  store.add({ documentId: "m1" });
  focus.replies.consult.push({ status: 200, body: authorizedBody("MDFEM1") });
  const result = await server.consult({ accessToken: "sessao-ok", documentId: "m1" });
  assert.equal(result.status, "autorizado");
  assert.equal(result.changed, true);
  assert.equal(store.docs.get("m1")!.hasXml, true);
  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "m1" }),
    "SMARTFLOW_MDFE_CONSULT_TOO_SOON",
    429,
  );
  store.docs.get("m1")!.lastSyncedAt = new Date(NOW.getTime() - 20_000).toISOString();
  focus.replies.consult.push({ status: 503 });
  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "m1" }),
    "SMARTFLOW_FOCUS_UNAVAILABLE",
    503,
  );
  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "nao-existe" }),
    "SMARTFLOW_DOCUMENT_NOT_FOUND",
    404,
  );
});

test("aviso: segredo do cliente, referencia valida, documento de outro sistema ignorado e repeticao uma vez so", async () => {
  const { server, store, focus } = setup();
  store.add({ documentId: "m1" });
  const secret = await crypto.webhookSecret(TENANT);
  await rejects(
    server.webhook({ tenantId: TENANT, secret: "errado", body: { ref: "MDFEM1" } }),
    "SMARTFLOW_ACCESS_DENIED",
    401,
  );
  await rejects(
    server.webhook({ tenantId: TENANT, secret, body: { ref: "MDFE M1 ;" } }),
    "SMARTFLOW_REQUEST_INVALID",
    400,
  );
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body: { ref: "MDFEOUTRO" } }), {
    ok: true,
    ignored: true,
  });
  focus.replies.consult.push({ status: 200, body: authorizedBody("MDFEM1") });
  const body = { ref: "MDFEM1", status: "autorizado", status_sefaz: "100" };
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body }), {
    ok: true,
    duplicate: false,
  });
  assert.equal(store.docs.get("m1")!.status, "autorizado");
  assert.equal(store.docs.get("m1")!.lastSyncSource, "aviso");
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body }), {
    ok: true,
    duplicate: true,
  });
  assert.equal(focus.sentOf("consult").length, 1, "o aviso repetido nao consulta de novo");
  // Aviso pela chave (sem referencia): acha o MDF-e autorizado.
  focus.replies.consult.push({
    status: 200,
    body: { ...authorizedBody("MDFEM1"), status: "encerrado" },
  });
  await server.webhook({
    tenantId: TENANT,
    secret,
    body: { chave: `MDFe${MDFE_KEY}`, status: "encerrado" },
  });
  assert.equal(store.docs.get("m1")!.status, "encerrado");
});

test("aviso: Focus fora na consulta do aviso reagenda em vez de perder", async () => {
  const { server, store, focus } = setup();
  store.add({ documentId: "m1" });
  focus.replies.consult.push({ status: 502 });
  await server.webhook({
    tenantId: TENANT,
    secret: await crypto.webhookSecret(TENANT),
    body: { ref: "MDFEM1", status: "autorizado" },
  });
  assert.equal(store.named("reschedule").length, 1);
  assert.equal(store.docs.get("m1")!.status, "processando");
});

// Cancelamento (35) -------------------------------------------------------------------------------

test("cancelamento: justificativa de 15 a 255, perfil proprio, XML guardado e recusa com o motivo", async () => {
  const denied = setup({ denied: ["smartflow.documents.cancel"] });
  denied.store.add({ documentId: "m1", status: "autorizado" });
  await rejects(
    denied.server.cancel({ accessToken: "sessao-ok", documentId: "m1", reason: "x".repeat(20) }),
    "SMARTFLOW_ACCESS_DENIED",
  );
  const { server, store, focus } = setup();
  withFiles(focus);
  store.add({ documentId: "m1", status: "autorizado", hasXml: true, hasPdf: true });
  await rejects(
    server.cancel({ accessToken: "sessao-ok", documentId: "m1", reason: "curta" }),
    "SMARTFLOW_MDFE_CANCEL_REASON",
    400,
  );
  focus.replies.cancel.push({
    status: 200,
    body: {
      status: "erro_cancelamento",
      status_sefaz: "218",
      mensagem_sefaz: "Prazo de cancelamento vencido",
    },
  });
  const refused = await server.cancel({
    accessToken: "sessao-ok",
    documentId: "m1",
    reason: "  viagem   cancelada antes da saida  ",
  });
  assert.equal(refused.status, "autorizado");
  assert.equal(refused.refused, true);
  assert.equal(
    focus.sentOf("cancel")[0].body &&
      (focus.sentOf("cancel")[0].body as { justificativa: string }).justificativa,
    "viagem cancelada antes da saida",
  );
  const finish = store.named("finishCancel")[0] as { outcome: string; sefazStatus: string };
  assert.equal(finish.outcome, "recusado");
  assert.equal(finish.sefazStatus, "218");
  focus.replies.cancel.push({
    status: 200,
    body: {
      status: "cancelado",
      status_sefaz: "135",
      caminho_xml_cancelamento: "/arquivos/cancelamento.xml",
    },
  });
  const ok = await server.cancel({
    accessToken: "sessao-ok",
    documentId: "m1",
    reason: "viagem cancelada antes da saida",
  });
  assert.equal(ok.status, "cancelado");
  assert.ok(store.uploads.has(`${TENANT}/f1/mdfe/m1/cancelamento-MDFEM1.xml`));
  assert.equal(store.docs.get("m1")!.hasCancelXml, true);
});

// Encerramento (36) -------------------------------------------------------------------------------

test("encerramento: confere municipio e data, envia data, UF e nome e guarda o XML do evento", async () => {
  const denied = setup({ denied: ["smartflow.documents.close"] });
  denied.store.add({ documentId: "m1", status: "autorizado" });
  await rejects(
    denied.server.close({
      accessToken: "sessao-ok",
      documentId: "m1",
      place: SALVADOR,
      date: null,
    }),
    "SMARTFLOW_ACCESS_DENIED",
  );
  const { server, store, focus } = setup();
  withFiles(focus);
  store.add({ documentId: "m1", status: "autorizado", hasXml: true, hasPdf: true });
  await rejects(
    server.close({
      accessToken: "sessao-ok",
      documentId: "m1",
      place: { codigo: "29", uf: "BA" },
      date: null,
    }),
    "SMARTFLOW_MDFE_CLOSE_PLACE",
    400,
  );
  await rejects(
    server.close({
      accessToken: "sessao-ok",
      documentId: "m1",
      place: SALVADOR,
      date: "30/12/2026",
    }),
    "SMARTFLOW_MDFE_CLOSE_DATE",
    400,
  );
  assert.equal(focus.sentOf("close").length, 0);
  focus.replies.close.push({
    status: 200,
    body: {
      status: "encerrado",
      status_sefaz: "135",
      caminho_xml_encerramento: "/arquivos/encerramento.xml",
    },
  });
  const result = await server.close({
    accessToken: "sessao-ok",
    documentId: "m1",
    place: { codigo: "2927408", uf: "ba" },
    date: "2026-12-30",
  });
  assert.equal(result.status, "encerrado");
  assert.deepEqual(result.place, SALVADOR);
  assert.deepEqual(focus.sentOf("close")[0].body, {
    data: "2026-12-30",
    sigla_uf: "BA",
    nome_municipio: "Salvador",
  });
  const begin = store.named("beginClose")[0] as { source: string; actorId: string };
  assert.equal(begin.source, "operador");
  assert.equal(begin.actorId, "u1");
  const finish = store.named("finishClose")[0] as { outcome: string; sefazStatus: string };
  assert.equal(finish.outcome, "encerrado");
  assert.equal(finish.sefazStatus, "135");
  assert.ok(store.uploads.has(`${TENANT}/f1/mdfe/m1/encerramento-MDFEM1.xml`));
  const attempt = store.attempts().find((item) => item.operation === "encerramento")!;
  assert.equal(attempt.outcome, "sucesso");
  assert.deepEqual(attempt.request, focus.sentOf("close")[0].body);
});

test("encerramento: recusa da SEFAZ fica pendente com o motivo; falha tecnica tenta de novo", async () => {
  const { server, store, focus } = setup();
  store.add({ documentId: "m1", status: "autorizado" });
  focus.replies.close.push({
    status: 200,
    body: {
      status: "erro_encerramento",
      status_sefaz: "615",
      mensagem_sefaz: "Municipio de encerramento diverge",
    },
  });
  const refused = await server.close({
    accessToken: "sessao-ok",
    documentId: "m1",
    place: SALVADOR,
    date: null,
  });
  assert.equal(refused.status, "autorizado");
  assert.equal(refused.refused, true);
  assert.equal(refused.message, "Municipio de encerramento diverge");
  assert.equal((store.named("finishClose")[0] as { outcome: string }).outcome, "recusado");
  focus.replies.close.push({ status: null, error: "network" });
  const failed = await server.close({
    accessToken: "sessao-ok",
    documentId: "m1",
    place: SALVADOR,
    date: null,
  });
  assert.equal(failed.retrying, true);
  assert.equal((store.named("finishClose")[1] as { outcome: string }).outcome, "erro");
  assert.equal(store.docs.get("m1")!.status, "autorizado");
});

// Agendador (D10) ---------------------------------------------------------------------------------

test("agendador: encerra o frete concluido no descarregamento, tenta de novo o erro e respeita a recusa do banco", async () => {
  const { server, store, focus } = setup();
  withFiles(focus);
  store.add({
    documentId: "m1",
    status: "autorizado",
    hasXml: true,
    hasPdf: true,
    close: { situacao: "agendado", local: SALVADOR, data: null, tentativas: 0 },
  });
  store.add({
    documentId: "m2",
    status: "autorizado",
    hasXml: true,
    hasPdf: true,
    close: { situacao: "erro", local: SALVADOR, data: "2026-12-29", tentativas: 2 },
  });
  store.add({
    documentId: "m3",
    status: "autorizado",
    hasXml: true,
    hasPdf: true,
    close: { situacao: "agendado", local: SALVADOR, data: null, tentativas: 0 },
  });
  store.add({ documentId: "m4", status: "processando" });
  store.add({
    documentId: "m5",
    status: "autorizado",
    focusFiles: { xml: `${FOCUS}/arquivos/mdfe.xml`, damdfe: `${FOCUS}/arquivos/damdfe.pdf` },
  });
  store.dueIds = ["m1", "m2", "m3", "m4", "m5"];
  focus.replies.close.push(
    { status: 200, body: { status: "encerrado", status_sefaz: "135" } },
    { status: 200, body: { status: "encerrado", status_sefaz: "135" } },
  );
  focus.replies.consult.push({ status: 200, body: { status: "processando_autorizacao" } });
  // m3: a viagem deixou de constar como concluida entre o agendamento e o envio.
  const original = store.beginClose.bind(store);
  store.beginClose = async (documentId, actorId, place, source) => {
    if (documentId === "m3") store.closeError = "SMARTFLOW_MDFE_TRIP_NOT_FINISHED";
    return original(documentId, actorId, place, source);
  };
  const stats = await server.syncDue();
  assert.deepEqual(stats, { due: 5, consulted: 1, files: 1, closed: 3, failed: 0 });
  const begins = store.named("beginClose") as Array<{
    documentId: string;
    actorId: string | null;
    source: string;
    place: { data?: string | null };
  }>;
  assert.deepEqual(
    begins.map((item) => [item.documentId, item.source, item.actorId, item.place.data ?? null]),
    [
      ["m1", "agendada", null, null],
      ["m2", "agendada", null, "2026-12-29"],
      ["m3", "agendada", null, null],
    ],
  );
  assert.equal(store.docs.get("m1")!.status, "encerrado");
  assert.equal(store.docs.get("m2")!.status, "encerrado");
  const m3 = (
    store.named("finishClose") as Array<{ documentId: string; outcome: string; message?: string }>
  ).find((item) => item.documentId === "m3");
  assert.equal(m3?.outcome, "recusado");
  assert.match(m3?.message ?? "", /não consta mais como concluída/);
  assert.equal(store.docs.get("m5")!.hasXml, true);
  assert.equal(store.docs.get("m5")!.hasPdf, true);
});

test("agendador: falha de um documento reagenda so ele e segue com os outros", async () => {
  const { server, store, focus } = setup();
  store.add({ documentId: "m1", status: "processando", environment: null });
  store.add({ documentId: "m2", status: "processando" });
  store.dueIds = ["m1", "m2"];
  focus.replies.consult.push({ status: 200, body: authorizedBody("MDFEM2") });
  const stats = await server.syncDue();
  assert.equal(stats.failed, 1);
  assert.equal(stats.consulted, 1);
  assert.deepEqual(store.named("reschedule"), [{ documentId: "m1" }]);
  assert.equal(store.docs.get("m2")!.status, "autorizado");
});

test("arquivos: so pede o que falta em cada situacao final", () => {
  const base = {
    documentId: "m",
    tenantId: TENANT,
    freightId: "f1",
    reference: "MDFEM",
    environment: "homologacao" as const,
    lastSyncedAt: null,
    lastSyncSource: null,
    hasXml: true,
    hasPdf: true,
    hasCancelXml: false,
    hasCloseXml: false,
    close: null,
    cancelSituation: null,
  };
  assert.equal(
    mdfeNeedsFiles({ ...base, status: "processando", focusFiles: { xml: "x" }, hasXml: false }),
    false,
  );
  assert.equal(mdfeNeedsFiles({ ...base, status: "autorizado", focusFiles: { xml: "x" } }), false);
  assert.equal(
    mdfeNeedsFiles({ ...base, status: "encerrado", focusFiles: { closeXml: "x" } }),
    true,
  );
  assert.equal(
    mdfeNeedsFiles({ ...base, status: "cancelado", focusFiles: { cancelXml: "x" } }),
    true,
  );
  assert.equal(mdfeNeedsFiles({ ...base, status: "encerrado", focusFiles: {} }), false);
});
