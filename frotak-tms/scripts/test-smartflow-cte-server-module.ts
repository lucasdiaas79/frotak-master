import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import test from "node:test";

import { context, FOCUS, NOW, ready } from "./smartflow-cte-fixture.ts";
import {
  createCteServer,
  CteServerError,
  FOCUS_WEBHOOK_HEADER,
  sameSecret,
  type ApplyOutcome,
  type ApplySource,
  type AttemptRecord,
  type CteDocumentRow,
  type CteServerStore,
  type CteUserGate,
  type FocusAccess,
  type FocusCall,
  type FocusDownload,
  type FocusEnvironment,
  type FocusGateway,
  type SealedSecret,
  type StoredFile,
} from "@/modules/smartflow-docs/application/cteServer";
import type { CteFiles, CteResult } from "@/modules/smartflow-docs/domain/cteFocus";
import { buildCteConference, type CtePayload } from "@/modules/smartflow-docs/domain/cteMapping";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import { FocusNfeHttpGateway } from "@/modules/smartflow-docs/infrastructure/focusNfeHttp";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";

// Servidor do CT-e (Onda 4, demandas 13 a 19) com loja, portao e Focus em memoria. A cifra e a
// de verdade (WebCrypto), aberta sobre um envelope selado como o Central sela (D29).

const KEY = Buffer.alloc(32, 0x5f);
process.env.SMARTFLOW_SECRETS_KEY = KEY.toString("base64");
const TENANT = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://homologacao.frotak.com";
const XML = new TextEncoder().encode('<?xml version="1.0"?><cteProc/>');
const PDF = new TextEncoder().encode("%PDF-1.4 dacte");
const KEY44 = "28261214725836000168570010000000151000000150";

/** Mesmo envelope do Central (frotak-central node-secret-box.ts). */
function seal(plain: string, aad: string, key = KEY): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    v: 1,
    alg: "A256GCM",
    kid: createHash("sha256").update(key).digest("hex").slice(0, 16),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    data: data.toString("base64url"),
  };
}

const crypto = new WebCryptoCte();

type Call = { name: string; args: Record<string, unknown> };

class MemoryStore implements CteServerStore {
  ctx: DocumentContext = ready();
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
  docs = new Map<string, CteDocumentRow & { accessKey?: string }>();
  calls: Call[] = [];
  uploads = new Map<string, Uint8Array>();
  digests = new Set<string>();
  dueIds: string[] = [];
  failUpload = false;

  log(name: string, args: Record<string, unknown> = {}) {
    this.calls.push({ name, args });
  }

  named(name: string) {
    return this.calls.filter((call) => call.name === name).map((call) => call.args);
  }

  attempts() {
    return this.named("attempt").map((args) => args.attempt as AttemptRecord);
  }

  add(doc: Partial<CteDocumentRow> & { documentId: string; accessKey?: string }) {
    const row: CteDocumentRow & { accessKey?: string } = {
      tenantId: TENANT,
      freightId: "f1",
      reference: `FK${doc.documentId.toUpperCase()}`,
      environment: "homologacao",
      status: "processando",
      lastSyncedAt: null,
      lastSyncSource: null,
      focusFiles: {},
      hasXml: false,
      hasPdf: false,
      hasCancelXml: false,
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
    event: "cte";
    hookId: string;
    url: string;
    cnpj: string;
  }) {
    this.log("saveHook", input);
    this.access.hooks[`${input.environment}:cte`] = {
      id: input.hookId,
      url: input.url,
      cnpj: input.cnpj,
    };
  }

  async begin(input: {
    freightId: string;
    actorId: string;
    payload: CtePayload;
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

  async attempt(documentId: string, actorId: string | null, attempt: AttemptRecord) {
    this.log("attempt", { documentId, actorId, attempt });
  }

  async apply(
    documentId: string,
    result: CteResult,
    source: ApplySource,
    actorId: string | null,
  ): Promise<ApplyOutcome> {
    this.log("apply", { documentId, result, source, actorId });
    const doc = this.docs.get(documentId)!;
    doc.status = result.status;
    if (result.accessKey) doc.accessKey = result.accessKey;
    if (result.files) doc.focusFiles = { ...doc.focusFiles, ...result.files };
    if (source !== "emissao") {
      doc.lastSyncSource = source;
      doc.lastSyncedAt = NOW.toISOString();
    }
    const needFiles =
      (doc.status === "autorizado" &&
        ((!doc.hasXml && !!doc.focusFiles.xml) || (!doc.hasPdf && !!doc.focusFiles.dacte))) ||
      (doc.status === "cancelado" && !doc.hasCancelXml && !!doc.focusFiles.cancelXml);
    return {
      documentId,
      status: doc.status,
      applied: true,
      needFiles,
      files: doc.focusFiles,
      reference: doc.reference,
      environment: doc.environment,
      tenantId: doc.tenantId,
      freightId: doc.freightId,
    };
  }

  async setFiles(
    documentId: string,
    files: {
      xml?: StoredFile;
      pdf?: StoredFile;
      cancelXml?: StoredFile;
      failed?: boolean;
      message?: string;
    },
  ) {
    this.log("setFiles", { documentId, ...files });
    const doc = this.docs.get(documentId)!;
    if (files.xml) doc.hasXml = true;
    if (files.pdf) doc.hasPdf = true;
    if (files.cancelXml) doc.hasCancelXml = true;
  }

  async due() {
    return this.dueIds.map((id) => ({ ...this.docs.get(id)! }));
  }

  async reschedule(documentId: string) {
    this.log("reschedule", { documentId });
  }

  async document(documentId: string) {
    const doc = this.docs.get(documentId);
    return doc ? { ...doc } : null;
  }

  async byReference(tenantId: string, reference: string) {
    if (tenantId !== TENANT) return null;
    const doc = [...this.docs.values()].find(
      (item) => item.reference === reference || item.accessKey === reference,
    );
    return doc ? { ...doc } : null;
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
      files?: CteFiles;
    },
  ) {
    this.log("finishCancel", { documentId, actorId, ...result });
    const doc = this.docs.get(documentId)!;
    if (result.outcome === "cancelado") {
      doc.status = "cancelado";
      doc.focusFiles = { ...doc.focusFiles, ...result.files };
    }
  }

  async beginCorrection(input: {
    documentId: string;
    actorId: string;
    field: string;
    value: string;
    correlationId: string;
  }) {
    this.log("beginCorrection", input);
    return { correctionId: "cce-1" };
  }

  async finishCorrection(
    correctionId: string,
    actorId: string,
    result: {
      outcome: "autorizada" | "rejeitada";
      sequence?: number;
      sefazStatus?: string;
      message?: string;
      xml?: StoredFile;
    },
  ) {
    this.log("finishCorrection", { correctionId, actorId, ...result });
  }

  async upload(path: string, bytes: Uint8Array) {
    if (this.failUpload) throw new Error("storage fora");
    this.uploads.set(path, bytes);
  }
}

type Reply = { status: number | null; body?: unknown; error?: "timeout" | "network" };
type Operation = "emit" | "consult" | "cancel" | "correction" | "createHook";

class MemoryFocus implements FocusGateway {
  replies: Record<Operation, Reply[]> = {
    emit: [],
    consult: [],
    cancel: [],
    correction: [],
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
      endpoint: `/v2/cte/${reference ?? ""}`,
      startedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      latencyMs: 12,
    };
  }

  sentOf(operation: Operation) {
    return this.sent.filter((item) => item.operation === operation);
  }

  async emit(_env: FocusEnvironment, token: string, reference: string, payload: CtePayload) {
    return this.reply("emit", token, reference, payload);
  }

  async consult(_env: FocusEnvironment, token: string, reference: string) {
    return this.reply("consult", token, reference);
  }

  async cancel(_env: FocusEnvironment, token: string, reference: string, reason: string) {
    return this.reply("cancel", token, reference, { justificativa: reason });
  }

  async correction(
    _env: FocusEnvironment,
    token: string,
    reference: string,
    body: { campo_corrigido: string; valor_corrigido: string },
  ) {
    return this.reply("correction", token, reference, body);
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
  const server = createCteServer({
    store,
    gate,
    focus,
    crypto,
    now: () => NOW,
    uuid: () => `corr-${(counter += 1)}`,
  });
  return { store, focus, server };
}

function fingerprint(ctx: DocumentContext = ready()) {
  return buildCteConference(ctx, NOW).fingerprint;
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
    mensagem_sefaz: "Autorizado o uso do CT-e",
    chave: `CTe${KEY44}`,
    numero: "15",
    serie: "1",
    protocolo: "328260000000015",
    caminho_xml: "/arquivos/cte.xml",
    caminho_dacte: "/arquivos/dacte.pdf",
  };
}

// Cifra (D29) -------------------------------------------------------------------------------------

test("cifra: abre o token selado pelo Central e recusa outro cliente ou outra chave", async () => {
  const aad = `${TENANT}:focus_nfe:token_homologacao`;
  assert.equal(await crypto.open(seal("token-secreto", aad), aad), "token-secreto");
  await assert.rejects(
    crypto.open(seal("token-secreto", aad), `${TENANT}:focus_nfe:token_producao`),
  );
  await assert.rejects(
    crypto.open(seal("token-secreto", aad, Buffer.alloc(32, 0x21)), aad),
    /OTHER_KEY/,
  );
  const first = await crypto.webhookSecret(TENANT);
  assert.equal(first, await crypto.webhookSecret(TENANT));
  assert.notEqual(first, await crypto.webhookSecret("22222222-2222-4222-8222-222222222222"));
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    await crypto.sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assert.equal(sameSecret(first, first), true);
  assert.equal(sameSecret(first, `${first}x`), false);
  assert.equal(sameSecret("", ""), false);
});

test("cifra: sem a chave do servidor a rota responde servidor nao configurado", async () => {
  const saved = process.env.SMARTFLOW_SECRETS_KEY;
  process.env.SMARTFLOW_SECRETS_KEY = "curta";
  try {
    await assert.rejects(crypto.webhookSecret(TENANT), /SMARTFLOW_SERVER_NOT_CONFIGURED/);
  } finally {
    process.env.SMARTFLOW_SECRETS_KEY = saved;
  }
});

// Emissao (13, 16) --------------------------------------------------------------------------------

test("emissao: envia o JSON conferido com o token do cliente e cadastra o aviso uma vez", async () => {
  const { store, focus, server } = setup();
  focus.replies.createHook.push({ status: 200, body: { id: "hook-1" } });
  focus.replies.emit.push({ status: 202, body: { status: "processando_autorizacao" } });
  const conference = buildCteConference(ready(), NOW);
  const result = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: conference.fingerprint,
    origin: ORIGIN,
  });
  assert.equal(result.status, "processando");
  const [emit] = focus.sentOf("emit");
  assert.equal(emit.token, "token-hml");
  assert.deepEqual(emit.body, conference.payload);
  assert.equal(emit.reference, result.reference);

  const [hook] = focus.sentOf("createHook");
  assert.deepEqual(hook.body, {
    cnpj: "14725836000168",
    event: "cte",
    url: `${ORIGIN}/api/smartflow/focus/webhook/${TENANT}`,
    authorization: await crypto.webhookSecret(TENANT),
    authorization_header: FOCUS_WEBHOOK_HEADER,
  });
  assert.equal(store.named("saveHook")[0].hookId, "hook-1");

  const [begin] = store.named("begin");
  assert.equal(begin.fingerprint, conference.fingerprint);
  assert.equal(begin.environment, "homologacao");
  const origins = begin.origins as Record<string, { origem: string }>;
  assert.equal(origins["destinatario.logradouro"].origem, "manual");
  assert.deepEqual(
    store.attempts().map((item) => [item.operation, item.outcome]),
    [
      ["aviso", "sucesso"],
      ["emissao", "pendente"],
    ],
  );
  assert.deepEqual(store.attempts()[1].request, conference.payload);
  // Segunda emissao (outro frete do mesmo cliente) nao cadastra o aviso de novo.
  store.docs.clear();
  focus.replies.emit.push({ status: 202, body: { status: "processando_autorizacao" } });
  await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: conference.fingerprint,
    origin: ORIGIN,
  });
  assert.equal(focus.sentOf("createHook").length, 1);
});

test("emissao: falha no aviso nao segura o envio do CT-e", async () => {
  const { store, focus, server } = setup();
  focus.replies.createHook.push({ status: 422, body: { codigo: "permissao_negada" } });
  focus.replies.emit.push({ status: 202, body: { status: "processando_autorizacao" } });
  const result = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(result.status, "processando");
  assert.equal(store.named("saveHook").length, 0);
  assert.equal(store.attempts()[0].outcome, "erro_tecnico");
  assert.match(String(store.attempts()[0].errorMessage), /consulta a situação sozinho/);
});

test("emissao: barra sessao, permissao, pendencia, conferencia mudada e Focus fora do ar", async () => {
  let ctx = setup();
  await rejects(
    ctx.server.issue({
      accessToken: "",
      freightId: "f1",
      fingerprint: fingerprint(),
      origin: ORIGIN,
    }),
    "SMARTFLOW_SESSION_REQUIRED",
    401,
  );
  ctx = setup({ denied: ["smartflow.documents.issue"] });
  await rejects(
    ctx.server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: fingerprint(),
      origin: ORIGIN,
    }),
    "SMARTFLOW_ACCESS_DENIED",
    403,
  );
  assert.equal(ctx.store.named("begin").length, 0);

  ctx = setup();
  ctx.store.ctx = context();
  await assert.rejects(
    ctx.server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: fingerprint(context()),
      origin: ORIGIN,
    }),
    (error: unknown) => {
      assert.ok(error instanceof CteServerError);
      assert.equal(error.code, "SMARTFLOW_CTE_NOT_READY");
      const details = error.details as { pendencias: Array<{ label: string }> };
      assert.ok(details.pendencias.length > 0);
      return true;
    },
  );

  ctx = setup();
  await rejects(
    ctx.server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: "0000000000",
      origin: ORIGIN,
    }),
    "SMARTFLOW_CTE_CHANGED",
    409,
  );

  ctx = setup();
  ctx.store.access.ready = false;
  await rejects(
    ctx.server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: fingerprint(),
      origin: ORIGIN,
    }),
    "SMARTFLOW_CTE_FOCUS_NOT_READY",
  );

  ctx = setup();
  ctx.store.access.tokens = {
    homologacao: seal("x", `${TENANT}:focus_nfe:token_homologacao`, Buffer.alloc(32, 1)),
  };
  await rejects(
    ctx.server.issue({
      accessToken: "sessao-ok",
      freightId: "f1",
      fingerprint: fingerprint(),
      origin: ORIGIN,
    }),
    "SMARTFLOW_CTE_FOCUS_NOT_READY",
  );
  assert.equal(ctx.focus.sentOf("emit").length, 0);
});

test("emissao: recusa da Focus vira rejeicao com os erros; timeout fica em processamento", async () => {
  let ctx = setup();
  ctx.store.access.hooks["homologacao:cte"] = {
    id: "h",
    url: `${ORIGIN}/api/smartflow/focus/webhook/${TENANT}`,
    cnpj: "14725836000168",
  };
  ctx.focus.replies.emit.push({
    status: 400,
    body: {
      codigo: "requisicao_invalida",
      mensagem: "Parâmetro inválido",
      erros: [{ codigo: "cfop", mensagem: "CFOP inválido" }],
    },
  });
  let result = await ctx.server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(result.status, "rejeitado");
  assert.equal(ctx.focus.sentOf("createHook").length, 0, "aviso ja cadastrado");
  const applied = ctx.store.named("apply")[0].result as CteResult;
  assert.equal(applied.errorCode, "focus_requisicao_invalida");
  assert.deepEqual(applied.errors, [{ codigo: "cfop", mensagem: "CFOP inválido" }]);

  // Reenvio depois da correcao reaproveita o documento rejeitado (mesma referencia, D8).
  ctx.focus.replies.emit.push({ status: 202, body: {} });
  const again = await ctx.server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: ORIGIN,
  });
  assert.equal(again.reference, result.reference);
  assert.equal(again.documentId, result.documentId);

  ctx = setup();
  ctx.focus.replies.emit.push({ status: null, error: "timeout" });
  result = await ctx.server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: null,
  });
  assert.equal(result.status, "processando");
  assert.ok("warning" in result && result.warning);
  assert.equal(ctx.focus.sentOf("createHook").length, 0, "sem endereco publico, sem aviso");
  assert.equal(ctx.store.attempts()[0].errorCode, "focus_timeout");

  ctx = setup();
  ctx.focus.replies.emit.push({ status: 429, body: "Too many" });
  result = await ctx.server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: null,
  });
  assert.equal(result.status, "pendente");
});

test("emissao: referencia que ja existe na Focus (409) consulta e guarda XML e DACTE", async () => {
  const { store, focus, server } = setup();
  focus.replies.emit.push({ status: 409, body: { codigo: "cte_ja_autorizado" } });
  const issued = { reference: "" };
  focus.replies.consult.push({ status: 200, body: authorizedBody("x") });
  focus.files.set(`${FOCUS}/arquivos/cte.xml`, {
    ok: true,
    bytes: XML,
    contentType: "application/xml",
  });
  focus.files.set(`${FOCUS}/arquivos/dacte.pdf`, {
    ok: true,
    bytes: PDF,
    contentType: "application/pdf",
  });
  const result = await server.issue({
    accessToken: "sessao-ok",
    freightId: "f1",
    fingerprint: fingerprint(),
    origin: null,
  });
  issued.reference = result.reference;
  assert.equal(result.status, "autorizado");
  assert.deepEqual(
    store.named("apply").map((call) => [(call.result as CteResult).status, call.source]),
    [
      ["processando", "emissao"],
      ["autorizado", "emissao"],
    ],
  );
  const base = `${TENANT}/f1/cte/${result.documentId}`;
  assert.deepEqual([...store.uploads.keys()].sort(), [
    `${base}/cte-${issued.reference}.xml`,
    `${base}/dacte-${issued.reference}.pdf`,
  ]);
  const [files] = store.named("setFiles");
  assert.equal((files.xml as StoredFile).sha256, await crypto.sha256Hex(XML));
  assert.equal(files.failed, undefined);
});

// Consulta (15) e fila (D10) ----------------------------------------------------------------------

test("consulta: respeita 15 segundos, Focus fora nao muda nada e 404 volta para pendente", async () => {
  const { store, focus, server } = setup();
  store.add({ documentId: "a" });
  focus.replies.consult.push({ status: 200, body: { status: "processando_autorizacao" } });
  const first = await server.consult({ accessToken: "sessao-ok", documentId: "a" });
  assert.equal(first.status, "processando");
  assert.equal(first.changed, false, "mesma situacao: nada mudou, mesmo com o banco aplicando");
  assert.equal(store.named("apply")[0].source, "operador");
  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "a" }),
    "SMARTFLOW_CTE_CONSULT_TOO_SOON",
    429,
  );

  store.docs.get("a")!.lastSyncedAt = new Date(NOW.getTime() - 16_000).toISOString();
  focus.replies.consult.push({ status: 503, body: null });
  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "a" }),
    "SMARTFLOW_FOCUS_UNAVAILABLE",
    503,
  );
  assert.equal(store.named("reschedule").length, 0, "consulta do operador nao mexe na fila");
  assert.equal(store.named("apply").length, 1);

  focus.replies.consult.push({ status: 404, body: { codigo: "nao_encontrado" } });
  const missing = await server.consult({ accessToken: "sessao-ok", documentId: "a" });
  assert.equal(missing.status, "pendente");
  assert.equal(missing.changed, true);

  await rejects(
    server.consult({ accessToken: "sessao-ok", documentId: "zz" }),
    "SMARTFLOW_DOCUMENT_NOT_FOUND",
    404,
  );
});

test("fila: so copia arquivos quando ja autorizado, consulta os demais e reagenda falhas", async () => {
  const { store, focus, server } = setup();
  store.add({
    documentId: "pronto",
    status: "autorizado",
    hasXml: true,
    focusFiles: { xml: `${FOCUS}/a.xml`, dacte: `${FOCUS}/a.pdf` },
  });
  store.add({ documentId: "andando" });
  store.add({ documentId: "quebrado", environment: null });
  store.dueIds = ["pronto", "andando", "quebrado"];
  focus.files.set(`${FOCUS}/a.pdf`, {
    ok: true,
    bytes: new TextEncoder().encode("<html>erro</html>"),
    contentType: "text/html",
  });
  focus.replies.consult.push({ status: 200, body: { status: "processando_autorizacao" } });
  const stats = await server.syncDue();
  assert.deepEqual(stats, { due: 3, consulted: 1, files: 1, failed: 1 });
  assert.equal(focus.sentOf("consult").length, 1, "documento autorizado nao e consultado de novo");
  const [files] = store.named("setFiles");
  assert.equal(files.documentId, "pronto");
  assert.equal(files.failed, true);
  assert.match(String(files.message), /dacte-FKPRONTO\.pdf: arquivo inválido/);
  assert.deepEqual(
    store.named("reschedule").map((call) => call.documentId),
    ["quebrado"],
  );
  assert.equal(store.named("apply")[0].source, "agendada");

  // Focus fora durante a fila: reagenda sem aplicar.
  store.calls = [];
  store.dueIds = ["andando"];
  focus.replies.consult.push({ status: 502, body: null });
  await server.syncDue();
  assert.equal(store.named("apply").length, 0);
  assert.deepEqual(
    store.named("reschedule").map((call) => call.documentId),
    ["andando"],
  );
});

test("fila: falha ao guardar o arquivo fica registrada para tentar de novo", async () => {
  const { store, focus, server } = setup();
  store.add({ documentId: "a", status: "autorizado", focusFiles: { xml: `${FOCUS}/x.xml` } });
  store.dueIds = ["a"];
  store.failUpload = true;
  focus.files.set(`${FOCUS}/x.xml`, { ok: true, bytes: XML, contentType: "application/xml" });
  await server.syncDue();
  const [files] = store.named("setFiles");
  assert.equal(files.xml, undefined);
  assert.equal(files.failed, true);
  assert.match(String(files.message), /storage fora/);
});

// Aviso da Focus (14, D9) -------------------------------------------------------------------------

test("aviso: segredo errado barra; desconhecido confirma; repetido nao consulta", async () => {
  const { store, focus, server } = setup();
  const doc = store.add({ documentId: "a" });
  const secret = await crypto.webhookSecret(TENANT);
  await rejects(
    server.webhook({ tenantId: TENANT, secret: "errado", body: { ref: doc.reference } }),
    "SMARTFLOW_ACCESS_DENIED",
    401,
  );
  await rejects(
    server.webhook({ tenantId: TENANT, secret: null, body: { ref: doc.reference } }),
    "SMARTFLOW_ACCESS_DENIED",
    401,
  );
  await rejects(
    server.webhook({ tenantId: TENANT, secret, body: { ref: "com espaco!" } }),
    "SMARTFLOW_REQUEST_INVALID",
    400,
  );
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body: { ref: "OUTRO1" } }), {
    ok: true,
    ignored: true,
  });

  const body = authorizedBody(doc.reference);
  focus.replies.consult.push({ status: 200, body });
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body }), {
    ok: true,
    duplicate: false,
  });
  assert.equal(store.named("apply")[0].source, "aviso");
  assert.equal(focus.sentOf("consult").length, 1, "o aviso e confirmado pela consulta");
  assert.deepEqual(await server.webhook({ tenantId: TENANT, secret, body }), {
    ok: true,
    duplicate: true,
  });
  assert.equal(focus.sentOf("consult").length, 1);

  // Sem a referencia, a chave acha o mesmo documento.
  const withoutRef = { ...body, ref: undefined, status_sefaz: "101" };
  focus.replies.consult.push({ status: 200, body });
  const byKey = await server.webhook({ tenantId: TENANT, secret, body: withoutRef });
  assert.equal(byKey.duplicate, false);
  assert.equal(store.named("webhook").at(-1)!.documentId, "a");

  // Aviso de outro cliente com o segredo deste nao passa.
  await rejects(
    server.webhook({
      tenantId: "22222222-2222-4222-8222-222222222222",
      secret,
      body,
    }),
    "SMARTFLOW_ACCESS_DENIED",
  );
});

test("aviso: Focus fora na confirmacao reagenda a consulta", async () => {
  const { store, focus, server } = setup();
  const doc = store.add({ documentId: "a" });
  focus.replies.consult.push({ status: 500, body: null });
  const result = await server.webhook({
    tenantId: TENANT,
    secret: await crypto.webhookSecret(TENANT),
    body: { ref: doc.reference, status: "autorizado" },
  });
  assert.equal(result.duplicate, false);
  assert.equal(store.named("apply").length, 0);
  assert.equal(store.named("reschedule").length, 1);
});

// Cancelamento (18) -------------------------------------------------------------------------------

test("cancelamento: justificativa, sucesso com XML, recusa da SEFAZ e falha tecnica", async () => {
  let ctx = setup();
  ctx.store.add({ documentId: "a", status: "autorizado", hasXml: true, hasPdf: true });
  await rejects(
    ctx.server.cancel({ accessToken: "sessao-ok", documentId: "a", reason: "curta   demais" }),
    "SMARTFLOW_CTE_CANCEL_REASON",
    400,
  );
  assert.equal(ctx.focus.sentOf("cancel").length, 0);

  ctx = setup({ denied: ["smartflow.documents.cancel"] });
  ctx.store.add({ documentId: "a", status: "autorizado" });
  await rejects(
    ctx.server.cancel({
      accessToken: "sessao-ok",
      documentId: "a",
      reason: "Frete cancelado pelo cliente",
    }),
    "SMARTFLOW_ACCESS_DENIED",
    403,
  );

  ctx = setup();
  const doc = ctx.store.add({ documentId: "a", status: "autorizado", hasXml: true, hasPdf: true });
  ctx.focus.replies.cancel.push({
    status: 200,
    body: { status: "cancelado", status_sefaz: "135", caminho_xml: "/arquivos/canc.xml" },
  });
  ctx.focus.files.set(`${FOCUS}/arquivos/canc.xml`, {
    ok: true,
    bytes: XML,
    contentType: "application/xml",
  });
  const done = await ctx.server.cancel({
    accessToken: "sessao-ok",
    documentId: "a",
    reason: "  Frete   cancelado pelo cliente ",
  });
  assert.equal(done.status, "cancelado");
  assert.deepEqual(ctx.focus.sentOf("cancel")[0].body, {
    justificativa: "Frete cancelado pelo cliente",
  });
  const [finish] = ctx.store.named("finishCancel");
  assert.equal(finish.outcome, "cancelado");
  assert.equal(finish.sefazStatus, "135");
  assert.ok(ctx.store.uploads.has(`${TENANT}/f1/cte/a/cancelamento-${doc.reference}.xml`));
  assert.ok(ctx.store.named("setFiles")[0].cancelXml);

  ctx = setup();
  ctx.store.add({ documentId: "a", status: "autorizado" });
  ctx.focus.replies.cancel.push({
    status: 200,
    body: {
      status: "erro_cancelamento",
      status_sefaz: "220",
      mensagem_sefaz: "Prazo de cancelamento superior ao previsto",
    },
  });
  const refused = await ctx.server.cancel({
    accessToken: "sessao-ok",
    documentId: "a",
    reason: "Frete cancelado pelo cliente",
  });
  assert.equal(refused.status, "autorizado");
  assert.equal("refused" in refused && refused.refused, true);
  assert.equal(ctx.store.named("finishCancel")[0].outcome, "recusado");
  assert.equal(ctx.store.named("finishCancel")[0].sefazStatus, "220");

  ctx = setup();
  ctx.store.add({ documentId: "a", status: "autorizado" });
  ctx.focus.replies.cancel.push({ status: null, error: "network" });
  const failed = await ctx.server.cancel({
    accessToken: "sessao-ok",
    documentId: "a",
    reason: "Frete cancelado pelo cliente",
  });
  assert.equal("refused" in failed && failed.refused, false);
  assert.equal(ctx.store.named("finishCancel")[0].outcome, "erro");
  assert.match(String(ctx.store.named("finishCancel")[0].message), /vai consultar a situação/);
});

// Carta de correcao (19) --------------------------------------------------------------------------

test("carta de correcao: campo bloqueado, valor invalido, autorizada com XML e rejeitada", async () => {
  let ctx = setup();
  ctx.store.add({ documentId: "a", status: "autorizado" });
  await assert.rejects(
    ctx.server.correct({
      accessToken: "sessao-ok",
      documentId: "a",
      field: "valor_total",
      value: "10",
    }),
    (error: unknown) => {
      assert.ok(error instanceof CteServerError);
      assert.equal(error.code, "SMARTFLOW_CCE_FIELD_BLOCKED");
      assert.match(String((error.details as { problem: string }).problem), /não pode/);
      return true;
    },
  );
  await rejects(
    ctx.server.correct({
      accessToken: "sessao-ok",
      documentId: "a",
      field: "cep_destinatario",
      value: "123",
    }),
    "SMARTFLOW_CCE_VALUE_INVALID",
    400,
  );
  assert.equal(ctx.focus.sentOf("correction").length, 0);

  ctx = setup({ denied: ["smartflow.documents.correct"] });
  ctx.store.add({ documentId: "a", status: "autorizado" });
  await rejects(
    ctx.server.correct({
      accessToken: "sessao-ok",
      documentId: "a",
      field: "observacao",
      value: "Entrega no portão 2",
    }),
    "SMARTFLOW_ACCESS_DENIED",
    403,
  );

  ctx = setup();
  const doc = ctx.store.add({ documentId: "a", status: "autorizado" });
  ctx.focus.replies.correction.push({
    status: 200,
    body: {
      status: "autorizado",
      status_sefaz: "135",
      numero_carta_correcao: 1,
      caminho_xml: "/arquivos/cce1.xml",
    },
  });
  ctx.focus.files.set(`${FOCUS}/arquivos/cce1.xml`, {
    ok: true,
    bytes: XML,
    contentType: "application/xml",
  });
  const ok = await ctx.server.correct({
    accessToken: "sessao-ok",
    documentId: "a",
    field: "cep_destinatario",
    value: "40.000-123",
  });
  assert.equal(ok.status, "autorizada");
  assert.deepEqual(ctx.focus.sentOf("correction")[0].body, {
    campo_corrigido: "cep_destinatario",
    valor_corrigido: "40000123",
  });
  const [finish] = ctx.store.named("finishCorrection");
  assert.equal(finish.outcome, "autorizada");
  assert.equal(finish.sequence, 1);
  assert.equal((finish.xml as StoredFile).path, `${TENANT}/f1/cte/a/cce-1-${doc.reference}.xml`);

  ctx = setup();
  ctx.store.add({ documentId: "a", status: "autorizado" });
  ctx.focus.replies.correction.push({
    status: 400,
    body: {
      codigo: "requisicao_invalida",
      erros: [{ numero_correcao: 1, erros: [{ codigo: "999", mensagem: "Grupo inválido" }] }],
    },
  });
  const refused = await ctx.server.correct({
    accessToken: "sessao-ok",
    documentId: "a",
    field: "observacao",
    value: "Entrega no portão 2",
  });
  assert.equal(refused.status, "rejeitada");
  assert.equal(ctx.store.named("finishCorrection")[0].outcome, "rejeitada");
  assert.match(String(ctx.store.named("finishCorrection")[0].message), /Grupo inválido/);
});

// Focus por HTTP ----------------------------------------------------------------------------------

type FetchCall = { url: string; init: RequestInit };

async function withFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  run: (calls: FetchCall[]) => Promise<void>,
) {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

function authOf(call: FetchCall) {
  return (call.init.headers as Record<string, string> | undefined)?.Authorization;
}

test("focus http: Basic com o token, enderecos da API v2 e falha de rede sem excecao", async () => {
  const gateway = new FocusNfeHttpGateway();
  assert.equal(gateway.baseUrl("homologacao"), "https://homologacao.focusnfe.com.br");
  assert.equal(gateway.baseUrl("producao"), "https://api.focusnfe.com.br");
  process.env.SMARTFLOW_FOCUS_URL_HOMOLOGACAO = "http://127.0.0.1:57591/hml/";
  assert.equal(gateway.baseUrl("homologacao"), "http://127.0.0.1:57591/hml");
  delete process.env.SMARTFLOW_FOCUS_URL_HOMOLOGACAO;

  await withFetch(
    () => Response.json({ status: "processando_autorizacao" }, { status: 202 }),
    async (calls) => {
      const emitted = await gateway.emit("homologacao", "tok", "FK 1", { modal: "01" } as never);
      assert.equal(emitted.status, 202);
      assert.deepEqual(emitted.body, { status: "processando_autorizacao" });
      assert.equal(calls[0].url, `${FOCUS}/v2/cte?ref=FK%201`);
      assert.equal(calls[0].init.method, "POST");
      assert.equal(authOf(calls[0]), `Basic ${btoa("tok:")}`);
      assert.equal(calls[0].init.body, JSON.stringify({ modal: "01" }));
      await gateway.consult("homologacao", "tok", "FK1");
      assert.equal(calls[1].url, `${FOCUS}/v2/cte/FK1?completa=1`);
      await gateway.cancel("homologacao", "tok", "FK1", "Motivo do cancelamento");
      assert.equal(calls[2].init.method, "DELETE");
      assert.equal(calls[2].init.body, JSON.stringify({ justificativa: "Motivo do cancelamento" }));
      await gateway.correction("homologacao", "tok", "FK1", {
        campo_corrigido: "observacao",
        valor_corrigido: "x",
      });
      assert.equal(calls[3].url, `${FOCUS}/v2/cte/FK1/carta_correcao`);
    },
  );
  await withFetch(
    () => new Response("Unauthorized", { status: 401 }),
    async () => {
      const reply = await gateway.consult("homologacao", "tok", "FK1");
      assert.equal(reply.status, 401);
      assert.equal(reply.body, "Unauthorized");
    },
  );
  await withFetch(
    () => {
      const error = new Error("timeout");
      error.name = "TimeoutError";
      throw error;
    },
    async () => {
      const reply = await gateway.emit("homologacao", "tok", "FK1", {} as never);
      assert.equal(reply.status, null);
      assert.equal(reply.error, "timeout");
    },
  );
  await withFetch(
    () => {
      throw new TypeError("fetch failed");
    },
    async () => {
      assert.equal((await gateway.consult("producao", "tok", "FK1")).error, "network");
    },
  );
});

test("focus http: arquivo so da Focus, token so no endereco dela e redirecionamento conferido", async () => {
  const gateway = new FocusNfeHttpGateway();
  await withFetch(
    (url) => {
      if (url.endsWith("/arquivos/cte.xml")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://focus-arquivos.s3.amazonaws.com/cte.xml?sig=1" },
        });
      }
      if (url.includes("amazonaws.com")) return new Response(XML, { status: 200 });
      if (url.endsWith("/arquivos/fuga.xml")) {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/" },
        });
      }
      if (url.endsWith("/arquivos/loop.xml")) {
        return new Response(null, { status: 302, headers: { location: "/arquivos/loop.xml" } });
      }
      return new Response("x", { status: 404 });
    },
    async (calls) => {
      const ok = await gateway.download("homologacao", "tok", `${FOCUS}/arquivos/cte.xml`);
      assert.equal(ok.ok, true);
      assert.equal(calls[0].init.redirect, "manual");
      assert.equal(authOf(calls[0]), `Basic ${btoa("tok:")}`);
      assert.equal(authOf(calls[1]), undefined, "token nao vai para o S3");

      const before = calls.length;
      assert.deepEqual(await gateway.download("homologacao", "tok", "http://10.0.0.5/x.xml"), {
        ok: false,
        message: "endereço fora da Focus NF",
      });
      assert.deepEqual(
        await gateway.download("homologacao", "tok", "http://arquivos.focusnfe.com.br/x.xml"),
        { ok: false, message: "endereço fora da Focus NF" },
      );
      assert.equal(calls.length, before, "endereco recusado nem e chamado");
      assert.deepEqual(await gateway.download("homologacao", "tok", "nao e url"), {
        ok: false,
        message: "endereço inválido",
      });
      assert.deepEqual(await gateway.download("homologacao", "tok", `${FOCUS}/arquivos/fuga.xml`), {
        ok: false,
        message: "endereço fora da Focus NF",
      });
      assert.deepEqual(await gateway.download("homologacao", "tok", `${FOCUS}/arquivos/loop.xml`), {
        ok: false,
        message: "redirecionamentos demais",
      });
      assert.deepEqual(
        await gateway.download("homologacao", "tok", `${FOCUS}/arquivos/sumiu.xml`),
        { ok: false, message: "HTTP 404" },
      );
    },
  );
  await withFetch(
    () =>
      new Response("x", { status: 200, headers: { "content-length": String(11 * 1024 * 1024) } }),
    async () => {
      assert.deepEqual(await gateway.download("homologacao", "tok", `${FOCUS}/a.pdf`), {
        ok: false,
        message: "arquivo grande demais",
      });
    },
  );
});
