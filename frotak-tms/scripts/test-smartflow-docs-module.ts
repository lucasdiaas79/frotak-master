import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { SmartflowRepository } from "@/modules/smartflow-docs/application/ports";
import {
  loadSmartflowAccess,
  reclassifyFreight,
} from "@/modules/smartflow-docs/application/smartflowDocs";
import {
  RECLASSIFY_MIN_REASON,
  SMARTFLOW_PERMISSIONS,
  canSmartflow,
  reclassifyProblem,
  type SmartflowAccess,
} from "@/modules/smartflow-docs/domain/access";
import {
  belongsToSegment,
  countBySegment,
  resolveFleetType,
  smartflowSearchText,
} from "@/modules/smartflow-docs/domain/board";
import {
  currentDocumentOf,
  documentAttempts,
  formatAccessKey,
  issuedAtLabel,
} from "@/modules/smartflow-docs/domain/documents";
import {
  isSmartflowUnavailable,
  smartflowErrorMessage,
} from "@/modules/smartflow-docs/domain/errors";
import {
  describeDocEvent,
  docEventActor,
  eventInstant,
  sortDocEvents,
} from "@/modules/smartflow-docs/domain/events";
import {
  FLEET_TYPE_LOCK_HINT,
  fleetTypeOfComposition,
  fleetTypeOfSegment,
  fleetTypeSourceLabel,
  parseFleetSegment,
  segmentOfFleetType,
} from "@/modules/smartflow-docs/domain/fleetType";
import {
  DOC_STATUS_CODES,
  DOC_WAITING_LOADING,
  docPanelView,
  docStatusInfo,
  docStreamViews,
  isStreamDone,
  parseDocSummary,
  streamStatusLabel,
  streamTone,
} from "@/modules/smartflow-docs/domain/microstatus";
import type {
  DocEvent,
  FiscalDocument,
  FreightSmartflowState,
} from "@/modules/smartflow-docs/domain/types";
import {
  accessFromRpc,
  documentFromRow,
  eventFromRow,
  stateFromRow,
} from "@/modules/smartflow-docs/infrastructure/rows";

// Testes do modulo smartflow_docs (docs/smartflow, onda 1). As regras do banco ficam nas
// migrations 202612280001 e 202612280002; aqui a tela e conferida contra elas.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const migration = (name: string) =>
  readFileSync(resolve(root, "supabase/migrations", name), "utf8");
const moduleSql = migration("202612280001_smartflow_docs_module.sql");
const baseSql = migration("202612280002_smartflow_documents_base.sql");

function between(text: string, start: string, end: string) {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `trecho "${start}" nao encontrado na migration`);
  const to = text.indexOf(end, from + start.length);
  assert.ok(to > from, `fim "${end}" nao encontrado depois de "${start}"`);
  return text.slice(from + start.length, to);
}

const literals = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => match[1]);

// ------------------------------------------------------------------ catalogo x banco

test("microstatus: catalogo igual ao check da migration 202612280002", () => {
  const check = between(
    baseSql,
    "freight_smartflow_doc_status_chk",
    "freight_smartflow_requirements_chk",
  );
  assert.deepEqual(literals(check, /'([A-Z_]+)'/g), [...DOC_STATUS_CODES]);
});

test("microstatus: todo codigo que o banco calcula tem rotulo, tom e dica", () => {
  const precedence = between(baseSql, "v_status := case", "end;");
  const computed = literals(precedence, /(?:then|else) '([A-Z_]+)'/g);
  assert.equal(computed.length, DOC_STATUS_CODES.length, "um codigo por ramo da precedencia");
  assert.deepEqual(new Set(computed), new Set(DOC_STATUS_CODES));
  // Precedencia D5: rejeicao, processamento, primeira pendencia, motorista, concluido.
  assert.deepEqual(computed.slice(0, 4), [
    "NFE_REPROVADA",
    "CTE_REJEITADO",
    "CIOT_REJEITADO",
    "MDFE_REJEITADO",
  ]);
  assert.deepEqual(computed.slice(-2), ["AGUARDANDO_MOTORISTA", "DOCUMENTACAO_CONCLUIDA"]);

  const toneOfPhase = {
    erro: "danger",
    processando: "info",
    pendente: "warning",
    concluido: "success",
  };
  for (const code of DOC_STATUS_CODES) {
    const info = docStatusInfo(code);
    assert.ok(info, code);
    assert.ok(info.label.trim(), `${code} sem rotulo`);
    assert.match(info.hint, /\.$/, `${code}: dica sem ponto final`);
    assert.equal(info.tone, toneOfPhase[info.phase], `${code}: tom fora da fase`);
    const prefix = code.split("_")[0].toLowerCase();
    if (["nfe", "cte", "ciot", "mdfe"].includes(prefix)) assert.equal(info.stream, prefix);
  }
  assert.equal(docStatusInfo("AGUARDANDO_MOTORISTA")?.stream, "motorista");
  assert.equal(docStatusInfo("AGUARDANDO_MOTORISTA")?.shortLabel, "Confirmação pendente");
  // O selo do card cabe numa linha na coluna do desktop: no maximo o tamanho de "Documentação concluída".
  for (const code of DOC_STATUS_CODES) {
    const info = docStatusInfo(code)!;
    const onCard = info.shortLabel ?? info.label;
    assert.ok(onCard.length <= 22, `${code}: "${onCard}" nao cabe numa linha do card`);
  }
  assert.equal(docStatusInfo("DOCUMENTACAO_CONCLUIDA")?.stream, null);
  assert.equal(docStatusInfo("OUTRO_CODIGO"), null);
  assert.equal(docStatusInfo(null), null);
});

test("frentes: toda situacao gravada no resumo tem rotulo em portugues", () => {
  const streamFn = between(
    baseSql,
    "create or replace function private.smartflow_stream_status",
    "$$;",
  );
  const driver = between(baseSql, "v_driver := case", "end;");
  const statuses = new Set([
    ...literals(streamFn.slice(streamFn.indexOf("select case")), /(?:then|else) '([a-z_]+)'/g),
    ...literals(driver, /(?:then|else) '([a-z_]+)'/g),
    ...literals(between(baseSql, "v_nfe := case", ";"), /else '([a-z_]+)'/g),
    ...literals(between(baseSql, "v_cte := case", ";"), /else '([a-z_]+)'/g),
  ]);
  assert.ok(statuses.size >= 14, `poucas situacoes lidas da migration: ${[...statuses]}`);
  for (const status of statuses) {
    assert.notEqual(streamStatusLabel("cte", status), status, `situacao ${status} sem rotulo`);
  }
  assert.equal(streamStatusLabel("nfe", "pendente"), "Aguardando");
  assert.equal(streamStatusLabel("cte", "pendente"), "Pendente");
});

test("permissoes: as mesmas 10 da migration 202612280001", () => {
  const codes = [...new Set(literals(moduleSql, /\('(smartflow\.[a-z.]+)', '/g))];
  assert.deepEqual(codes, [...SMARTFLOW_PERMISSIONS]);
});

test("erros: todo codigo que as migrations levantam tem mensagem em portugues", () => {
  // 'MODULE_DISABLED:smartflow_docs' e 'SMARTFLOW_PERMISSION_DENIED:%' levam um complemento.
  const codes = new Set([
    ...literals(moduleSql, /raise exception '([A-Z][A-Z_]+)/g),
    ...literals(baseSql, /raise exception '([A-Z][A-Z_]+)/g),
  ]);
  assert.ok(codes.size >= 12, `poucos codigos lidos: ${[...codes]}`);
  for (const code of codes) {
    const raw = `ERROR:  ${code}`;
    const message = smartflowErrorMessage(raw);
    assert.notEqual(message, raw, `${code} sem mensagem`);
    assert.ok(!message.includes("_"), `${code}: mensagem com codigo tecnico`);
  }
  assert.equal(smartflowErrorMessage("timeout de rede"), "timeout de rede");
  assert.equal(isSmartflowUnavailable("PGRST202: function not found"), true);
  assert.equal(
    isSmartflowUnavailable("Could not find the function public.get_smartflow_access"),
    true,
  );
  assert.equal(isSmartflowUnavailable("MODULE_DISABLED"), true);
  assert.equal(isSmartflowUnavailable("SMARTFLOW_ACCESS_DENIED"), false);
});

// ------------------------------------------------------------------ tipo de frota

test("tipo de frota: qualquer item de terceiro torna o frete terceiro (D3)", () => {
  assert.equal(
    fleetTypeOfComposition({ vehicle: "propria", driver: "propria", trailers: ["propria"] }),
    "propria",
  );
  assert.equal(fleetTypeOfComposition({ vehicle: "terceiro", driver: "propria" }), "terceiro");
  assert.equal(fleetTypeOfComposition({ vehicle: "propria", driver: "terceiro" }), "terceiro");
  assert.equal(
    fleetTypeOfComposition({
      vehicle: "propria",
      driver: "propria",
      trailers: ["propria", "terceiro"],
    }),
    "terceiro",
  );
  // Item sem cadastro nao torna o frete terceiro.
  assert.equal(
    fleetTypeOfComposition({ vehicle: "propria", driver: null, trailers: [undefined] }),
    "propria",
  );
  assert.equal(fleetTypeOfComposition({}), "propria");
});

test("tipo de frota: segmentos do Kanban e origem da classificacao", () => {
  assert.equal(parseFleetSegment("propria"), "propria");
  assert.equal(parseFleetSegment("terceiros"), "terceiros");
  assert.equal(parseFleetSegment("terceiro"), null);
  assert.equal(parseFleetSegment(undefined), null);
  assert.equal(segmentOfFleetType("terceiro"), "terceiros");
  assert.equal(fleetTypeOfSegment(segmentOfFleetType("propria")), "propria");
  assert.equal(fleetTypeSourceLabel("auto", false), "Automática pelos cadastros");
  assert.equal(fleetTypeSourceLabel("manual", true), "Definida pela expedição · travada");
  // A trava do banco (D3) vem do primeiro envio de CT-e, CIOT ou MDF-e, nao da emissao.
  assert.match(FLEET_TYPE_LOCK_HINT, /já enviou CT-e, CIOT ou MDF-e ou foi encerrado/);
  const lock = between(baseSql, "v_lock := v_state.fleet_type_locked or exists (", ");");
  assert.match(lock, /d\.doc_type in \('cte', 'ciot', 'mdfe'\)/);
  assert.match(lock, /d\.status <> 'pendente'/);
});

const state = (overrides: Partial<FreightSmartflowState> = {}): FreightSmartflowState => ({
  freightId: "f1",
  tenantId: "t1",
  fleetType: "propria",
  fleetTypeSource: "auto",
  fleetTypeLocked: false,
  fleetTypeReason: null,
  fleetTypeChangedAt: null,
  docStatus: "CTE_PENDENTE",
  docSummary: parseDocSummary({ nfe: "aprovada" }),
  requirements: { nfe: true, cte: true, ciot: true, mdfe: true, motorista: true },
  docStatusUpdatedAt: null,
  driverPackageSentAt: null,
  driverConfirmedAt: null,
  legacyFlow: false,
  legacyFlowAt: null,
  updatedAt: "2026-12-28T10:00:00+00:00",
  ...overrides,
});

test("quadro: o frete ativo segue o banco; sem frete, a composicao", () => {
  const terceiro = { vehicle: "terceiro" };
  // Reclassificado a mao para propria: o cadastro de terceiro nao puxa de volta.
  assert.equal(resolveFleetType(state({ fleetType: "propria" }), terceiro), "propria");
  assert.equal(resolveFleetType(undefined, terceiro), "terceiro");
  assert.equal(resolveFleetType(null, {}), "propria");
  assert.equal(belongsToSegment("terceiro", "terceiros"), true);
  assert.equal(belongsToSegment("terceiro", "propria"), false);
  assert.deepEqual(
    countBySegment(["propria", "terceiro", "terceiro"] as const, (item) => item),
    { propria: 1, terceiros: 2 },
  );
  assert.equal(smartflowSearchText(state({ docStatus: "CTE_REJEITADO" })), "CT-e rejeitado");
  assert.equal(smartflowSearchText(state({ docStatus: null })), "");
  assert.equal(smartflowSearchText(undefined), "");
});

// ------------------------------------------------------------------ frentes do card

test("frentes: resumo do banco vira as cinco bolinhas do card", () => {
  assert.deepEqual(parseDocSummary(null), {
    nfe: "pendente",
    cte: "pendente",
    ciot: "pendente",
    mdfe: "pendente",
    motorista: "aguardando_documentos",
  });
  assert.equal(parseDocSummary({ nfe: " aprovada ", cte: 3, ciot: "" }).nfe, "aprovada");
  assert.equal(parseDocSummary({ cte: 3 }).cte, "pendente");

  const views = docStreamViews(parseDocSummary({ nfe: "aprovada" }), "CTE_PENDENTE");
  assert.deepEqual(
    views.map((view) => [view.label, view.statusLabel, view.tone, view.current]),
    [
      ["NF-e", "Aprovada", "success", false],
      ["CT-e", "Pendente", "warning", true],
      ["CIOT", "Pendente", "muted", false],
      ["MDF-e", "Pendente", "muted", false],
      ["Motorista", "Aguardando documentos", "muted", false],
    ],
  );

  const rejected = docStreamViews(
    parseDocSummary({ nfe: "aprovada", cte: "rejeitado", ciot: "processando", mdfe: "dispensado" }),
    "CTE_REJEITADO",
  );
  assert.deepEqual(
    rejected.map((view) => view.tone),
    ["success", "danger", "info", "muted", "muted"],
  );
  assert.equal(rejected[1].current, true);

  const done = docStreamViews(
    parseDocSummary({
      nfe: "aprovada",
      cte: "autorizado",
      ciot: "gerado",
      mdfe: "encerrado",
      motorista: "confirmado",
    }),
    "DOCUMENTACAO_CONCLUIDA",
  );
  assert.ok(done.every((view) => view.tone === "success" && !view.current));
  assert.ok(docStreamViews(parseDocSummary({}), null).every((view) => !view.current));

  assert.equal(streamTone("reprovada", false), "danger");
  assert.equal(streamTone("pendente", true), "warning");
  for (const status of [
    "aprovada",
    "autorizado",
    "gerado",
    "encerrado",
    "confirmado",
    "dispensada",
    "dispensado",
  ]) {
    assert.equal(isStreamDone(status), true, status);
  }
  for (const status of ["pendente", "processando", "rejeitado", "aguardando_confirmacao"]) {
    assert.equal(isStreamDone(status), false, status);
  }
});

test("painel: antes da coluna Documentacao espera o carregamento, sem frente em destaque (D27)", () => {
  // Frete criado agora: o banco ja calcula "Aguardando NF-e", que quer dizer carregado e sem nota.
  const fresh = parseDocSummary({});
  const before = docPanelView("NFE_PENDENTE", fresh, false);
  assert.equal(before.status, null);
  assert.equal(before.hint, DOC_WAITING_LOADING.hint);
  assert.doesNotMatch(before.hint, /Carregamento confirmado/);
  assert.equal(DOC_WAITING_LOADING.label, "Aguardando carregamento");
  assert.deepEqual(
    before.streams.map((view) => [view.label, view.statusLabel, view.tone, view.current]),
    [
      ["NF-e", "Aguardando", "muted", false],
      ["CT-e", "Pendente", "muted", false],
      ["CIOT", "Pendente", "muted", false],
      ["MDF-e", "Pendente", "muted", false],
      ["Motorista", "Aguardando documentos", "muted", false],
    ],
  );

  // Na coluna Documentacao (e depois dela) vale o microstatus do banco, com a frente da vez.
  const inDocs = docPanelView("NFE_PENDENTE", fresh, true);
  assert.equal(inDocs.status?.code, "NFE_PENDENTE");
  assert.equal(inDocs.hint, docStatusInfo("NFE_PENDENTE")?.hint);
  assert.equal(inDocs.streams[0].current, true);
  assert.equal(inDocs.streams[0].tone, "warning");

  // Documento pronto continua verde e erro continua vermelho mesmo antes da coluna.
  const early = docPanelView(
    "CTE_REJEITADO",
    parseDocSummary({ nfe: "aprovada", cte: "rejeitado" }),
    false,
  );
  assert.deepEqual(
    early.streams.map((view) => view.tone),
    ["success", "danger", "muted", "muted", "muted"],
  );

  // Sem microstatus conhecido: o texto padrao do painel.
  assert.match(docPanelView(null, fresh, true).hint, /NF-e, CT-e, CIOT, MDF-e/);
});

// ------------------------------------------------------------------ timeline

const event = (overrides: Partial<DocEvent>): DocEvent => ({
  id: "e1",
  freightId: "f1",
  documentId: null,
  docType: null,
  eventType: "microstatus.alterado",
  actorKind: "sistema",
  actorLabel: "FrotaK",
  fromStatus: null,
  toStatus: null,
  message: null,
  integration: null,
  correlationId: null,
  details: {},
  occurredAt: "2026-12-28T10:00:00+00:00",
  createdAt: "2026-12-28T10:00:00+00:00",
  ...overrides,
});

test("timeline: eventos do frete e da classificacao", () => {
  assert.deepEqual(
    describeDocEvent(
      event({ eventType: "frota.classificada", details: { tipo_frota: "terceiro" } }),
    ),
    {
      title: "Frete classificado",
      description: "Frete classificado como Terceiros.",
      tone: "muted",
      actor: "Sistema FrotaK",
    },
  );
  // Sem o detalhe, o tipo vem do status novo do evento.
  assert.equal(
    describeDocEvent(event({ eventType: "frota.classificada", toStatus: "propria" })).description,
    "Frete classificado como Frota própria.",
  );
  // D27: a Documentacao comeca quando o frete entra na coluna, nao na criacao.
  assert.deepEqual(describeDocEvent(event({ eventType: "documentacao.iniciada" })), {
    title: "Documentação iniciada",
    description: "O frete entrou em Documentação.",
    tone: "muted",
    actor: "Sistema FrotaK",
  });

  const micro = describeDocEvent(
    event({ fromStatus: "NFE_EM_CONFERENCIA", toStatus: "CTE_PENDENTE" }),
  );
  assert.equal(micro.title, "Microstatus: CT-e pendente");
  assert.equal(micro.description, "Antes: NF-e em conferência.");
  assert.equal(micro.tone, "warning");
  assert.equal(
    describeDocEvent(event({ toStatus: "NFE_PENDENTE" })).description,
    "Primeiro microstatus do frete.",
  );

  const recalculated = describeDocEvent(
    event({
      eventType: "frota.recalculada",
      fromStatus: "propria",
      toStatus: "terceiro",
      message: "Composição do frete mudou antes da emissão dos documentos.",
    }),
  );
  assert.equal(recalculated.title, "Tipo de frota recalculado");
  assert.equal(
    recalculated.description,
    "Frota própria → Terceiros. Composição do frete mudou antes da emissão dos documentos.",
  );

  const reclassified = describeDocEvent(
    event({
      eventType: "frota.reclassificada",
      actorKind: "usuario",
      actorLabel: "Gestora Ana",
      fromStatus: "terceiro",
      toStatus: "propria",
      message: "Cavalo agregado com contrato próprio",
      details: { travado_antes: true },
    }),
  );
  assert.equal(reclassified.title, "Frete reclassificado");
  assert.equal(
    reclassified.description,
    "Terceiros → Frota própria. Motivo: Cavalo agregado com contrato próprio. " +
      "Os documentos já emitidos continuam como estavam.",
  );
  assert.equal(reclassified.tone, "warning");
  assert.equal(reclassified.actor, "Gestora Ana");
});

test("timeline: eventos de cada documento", () => {
  const approved = describeDocEvent(
    event({
      eventType: "nfe.aprovada",
      docType: "nfe",
      actorKind: "usuario",
      actorLabel: "Dono",
      fromStatus: "em_conferencia",
      toStatus: "aprovada",
    }),
  );
  assert.deepEqual(approved, {
    title: "NF-e aprovada",
    description: "Antes: em conferência.",
    tone: "success",
    actor: "Dono",
  });

  const resent = describeDocEvent(
    event({
      eventType: "nfe.em_conferencia",
      docType: "nfe",
      details: { substitui: "doc-velho", arquivo: "nf1-correta.pdf" },
    }),
  );
  // Onda 3: chegou um arquivo (do app ou da Central), entao o titulo diz "anexada".
  assert.equal(resent.title, "NF-e anexada para conferência");
  assert.equal(resent.description, "Substitui a NF-e reprovada. Arquivo nf1-correta.pdf.");

  const rejected = describeDocEvent(
    event({
      eventType: "cte.rejeitado",
      docType: "cte",
      actorKind: "integracao",
      integration: "focus_nfe",
      fromStatus: "processando",
      message: "Rejeicao: Duplicidade de CT-e",
      details: { erro: "539", tipo_erro: "negocio" },
    }),
  );
  assert.deepEqual(rejected, {
    title: "CT-e rejeitado",
    description:
      "Rejeicao: Duplicidade de CT-e. Código 539 (erro de negócio). Antes: em processamento.",
    tone: "danger",
    actor: "Integração Focus NF",
  });
  assert.match(
    describeDocEvent(
      event({ eventType: "mdfe.rejeitado", details: { erro: "999", tipo_erro: "tecnico" } }),
    ).description ?? "",
    /Código 999 \(erro técnico\)\./,
  );

  const authorized = describeDocEvent(
    event({
      eventType: "cte.autorizado",
      docType: "cte",
      details: { numero: 1234, chave: "3".repeat(44), protocolo: "135260000000001" },
    }),
  );
  assert.equal(authorized.title, "CT-e autorizado");
  assert.equal(
    authorized.description,
    `Número 1234. Chave ${formatAccessKey("3".repeat(44))}. Protocolo 135260000000001.`,
  );

  const ciot = describeDocEvent(
    event({ eventType: "ciot.gerado", docType: "ciot", details: { ciot: "123456789012" } }),
  );
  assert.deepEqual(
    [ciot.title, ciot.description, ciot.tone],
    ["CIOT gerado", "CIOT 123456789012.", "success"],
  );

  const titles = (types: string[]) =>
    types.map((eventType) => describeDocEvent(event({ eventType })).title);
  assert.deepEqual(
    titles([
      "cte.processando",
      "mdfe.processando",
      "ciot.processando",
      "mdfe.encerrado",
      "nfe.cancelada",
    ]),
    [
      "CT-e enviado para autorização",
      "MDF-e enviado para autorização",
      "CIOT enviado à ANTT",
      "MDF-e encerrado",
      "NF-e removida do frete",
    ],
  );
  assert.equal(describeDocEvent(event({ eventType: "cte.processando" })).tone, "info");

  const unknown = describeDocEvent(event({ eventType: "algo.novo", message: "Detalhe" }));
  assert.deepEqual(
    [unknown.title, unknown.description, unknown.tone],
    ["algo.novo", "Detalhe", "muted"],
  );
});

test("timeline: quem fez cada evento", () => {
  const actor = (
    actorKind: DocEvent["actorKind"],
    actorLabel: string,
    integration: string | null = null,
  ) => docEventActor({ actorKind, actorLabel, integration });
  assert.equal(actor("usuario", "Operador Caio"), "Operador Caio");
  assert.equal(actor("motorista", "João"), "Motorista João");
  assert.equal(actor("integracao", "FrotaK", "antt"), "Integração ANTT");
  assert.equal(actor("integracao", "Robô", "outra"), "Integração outra");
  assert.equal(actor("integracao", "Robô"), "Integração Robô");
  assert.equal(actor("sistema", "FrotaK"), "Sistema FrotaK");
  assert.equal(actor("sistema", "  "), "Sistema FrotaK");
});

test("timeline: mais recente primeiro, com microssegundos", () => {
  const base = Date.parse("2026-12-28T10:00:00.123Z") * 1000;
  assert.equal(eventInstant("2026-12-28T10:00:00.123456+00:00"), base + 456);
  assert.equal(eventInstant("2026-12-28 10:00:00.123456+00"), base + 456);
  assert.equal(eventInstant("2026-12-28T10:00:00.123+00:00"), base);
  assert.equal(eventInstant("2026-12-28T10:00:00Z"), base - 123_000);
  assert.equal(eventInstant("sem data"), 0);

  // Nota aprovada e o microstatus que ela causou, no mesmo milissegundo.
  const nota = event({ id: "nota", occurredAt: "2026-12-28T10:00:00.123001+00:00" });
  const micro = event({ id: "micro", occurredAt: "2026-12-28T10:00:00.123999+00:00" });
  const sameTimeOld = event({
    id: "antigo",
    occurredAt: "2026-12-28T09:00:00+00:00",
    createdAt: "2026-12-28T09:00:00.000001+00:00",
  });
  const sameTimeNew = event({
    id: "novo",
    occurredAt: "2026-12-28T09:00:00+00:00",
    createdAt: "2026-12-28T09:00:00.000002+00:00",
  });
  const broken = event({ id: "sem-data", occurredAt: "", createdAt: "" });
  assert.deepEqual(
    sortDocEvents([broken, sameTimeOld, nota, sameTimeNew, micro]).map((item) => item.id),
    ["micro", "nota", "novo", "antigo", "sem-data"],
  );
});

// ------------------------------------------------------------------ documentos

const fiscal = (overrides: Partial<FiscalDocument>): FiscalDocument => ({
  id: "d1",
  freightId: "f1",
  docType: "ciot",
  status: "pendente",
  provider: "antt",
  environment: "homologacao",
  reference: "ref",
  accessKey: null,
  number: null,
  series: null,
  protocol: null,
  ciotCode: null,
  issuerCnpj: null,
  issuedAt: null,
  authorizedAt: null,
  cancelledAt: null,
  closedAt: null,
  hasXml: false,
  hasPdf: false,
  sourceDocumentId: null,
  replacesDocumentId: null,
  lastErrorCode: null,
  lastErrorMessage: null,
  lastErrorKind: null,
  fileName: null,
  createdAt: "2026-12-28T10:00:00+00:00",
  updatedAt: "2026-12-28T10:00:00+00:00",
  ...overrides,
});

test("documentos: vale o mais recente nao substituido; cancelado so se nao houver outro", () => {
  const rejected = fiscal({ id: "ciot-1", status: "rejeitado" });
  const replacement = fiscal({
    id: "ciot-2",
    status: "gerado",
    replacesDocumentId: "ciot-1",
    createdAt: "2026-12-28T11:00:00+00:00",
  });
  const cte = fiscal({ id: "cte-1", docType: "cte", status: "autorizado" });
  assert.equal(currentDocumentOf([rejected, replacement, cte], "ciot")?.id, "ciot-2");
  assert.equal(currentDocumentOf([rejected, replacement, cte], "cte")?.id, "cte-1");
  assert.equal(currentDocumentOf([rejected, replacement, cte], "mdfe"), null);

  const cancelledLater = fiscal({
    id: "mdfe-2",
    docType: "mdfe",
    status: "cancelado",
    createdAt: "2026-12-28T12:00:00+00:00",
  });
  const authorized = fiscal({ id: "mdfe-1", docType: "mdfe", status: "autorizado" });
  assert.equal(currentDocumentOf([authorized, cancelledLater], "mdfe")?.id, "mdfe-1");
  assert.equal(currentDocumentOf([cancelledLater], "mdfe")?.id, "mdfe-2");

  assert.equal(documentAttempts([rejected, replacement, cte], "ciot"), 2);
  assert.equal(formatAccessKey(null), null);
  assert.equal(formatAccessKey("123"), "123");
  assert.equal(
    formatAccessKey("35261200" + "0".repeat(36)),
    "3526 1200 0000 0000 0000 0000 0000 0000 0000 0000 0000",
  );
});

test("documentos: so e emitido o que chegou a valer; antes disso a data e do envio", () => {
  const check = between(
    baseSql,
    "freight_fiscal_documents_status_chk check (",
    "freight_fiscal_documents_provider_chk",
  );
  const byType = new Map(
    [...check.matchAll(/doc_type = '([a-z]+)' and status in \(([^)]*)\)/g)].map((match) => [
      match[1],
      literals(match[2], /'([a-z_]+)'/g),
    ]),
  );
  assert.deepEqual([...byType.keys()], ["nfe", "cte", "ciot", "mdfe"]);

  // Cada situacao que o banco aceita tem uma decisao aqui; uma nova obriga a decidir.
  const expected: Record<string, Record<string, string | null>> = {
    nfe: {
      recebida: "Emitido em",
      em_conferencia: "Emitido em",
      aprovada: "Emitido em",
      reprovada: "Emitido em",
      cancelada: "Emitido em",
    },
    cte: {
      pendente: null,
      processando: "Enviado em",
      autorizado: "Emitido em",
      rejeitado: "Enviado em",
      denegado: "Enviado em",
      cancelado: "Emitido em",
    },
    ciot: {
      pendente: null,
      processando: "Enviado em",
      contingencia: "Enviado em",
      gerado: "Emitido em",
      rejeitado: "Enviado em",
      cancelado: "Emitido em",
      encerrado: "Emitido em",
    },
    mdfe: {
      pendente: null,
      processando: "Enviado em",
      autorizado: "Emitido em",
      rejeitado: "Enviado em",
      cancelado: "Emitido em",
      encerrado: "Emitido em",
    },
  };
  for (const [docType, statuses] of byType) {
    assert.deepEqual(statuses, Object.keys(expected[docType]), `situacoes de ${docType}`);
    for (const status of statuses) {
      assert.equal(
        issuedAtLabel(docType as FiscalDocument["docType"], status),
        expected[docType][status],
        `${docType} ${status}`,
      );
    }
  }
});

// ------------------------------------------------------------------ linhas do banco

test("linhas: estado do frete, com padroes seguros", () => {
  const full = stateFromRow({
    freight_id: "f1",
    tenant_id: "t1",
    fleet_type: "terceiro",
    fleet_type_source: "manual",
    fleet_type_locked: true,
    fleet_type_reason: "Contrato com agregado",
    fleet_type_changed_at: "2026-12-28T10:00:00+00:00",
    doc_status: "CIOT_REJEITADO",
    doc_summary: { nfe: "aprovada", cte: "autorizado", ciot: "rejeitado" },
    doc_requirements: { ciot: false },
    doc_status_updated_at: "2026-12-28T10:05:00+00:00",
    driver_package_sent_at: null,
    driver_confirmed_at: null,
    updated_at: "2026-12-28T10:05:00+00:00",
  });
  assert.equal(full.fleetType, "terceiro");
  assert.equal(full.fleetTypeSource, "manual");
  assert.equal(full.fleetTypeLocked, true);
  assert.equal(full.docStatus, "CIOT_REJEITADO");
  assert.equal(full.docSummary.mdfe, "pendente");
  assert.deepEqual(full.requirements, {
    nfe: true,
    cte: true,
    ciot: false,
    mdfe: true,
    motorista: true,
  });

  const odd = stateFromRow({
    freight_id: "f2",
    tenant_id: "t1",
    fleet_type: "outro",
    fleet_type_source: "x",
    fleet_type_locked: "true",
    doc_status: "INVENTADO",
    doc_requirements: null,
  });
  assert.equal(odd.fleetType, "propria");
  assert.equal(odd.fleetTypeSource, "auto");
  assert.equal(odd.fleetTypeLocked, false);
  assert.equal(odd.docStatus, null);
  assert.equal(odd.updatedAt, new Date(0).toISOString());
  assert.ok(Object.values(odd.requirements).every(Boolean));
});

test("linhas: documento fiscal e evento", () => {
  assert.equal(documentFromRow({ id: "x", freight_id: "f1", doc_type: "rps" }), null);
  const document = documentFromRow({
    id: "d1",
    freight_id: "f1",
    doc_type: "cte",
    status: "rejeitado",
    provider: "focus_nfe",
    environment: "homologacao",
    reference: "cte-f1-1",
    xml_storage_path: "t1/f1/cte.xml",
    pdf_storage_path: "",
    last_error_code: "539",
    last_error_kind: "tecnico",
    metadata: { arquivo: "cte.pdf" },
    created_at: "2026-12-28T10:00:00+00:00",
  });
  assert.ok(document);
  assert.equal(document.provider, "focus_nfe");
  assert.equal(document.environment, "homologacao");
  assert.equal(document.hasXml, true);
  assert.equal(document.hasPdf, false);
  assert.equal(document.fileName, "cte.pdf");
  assert.equal(document.lastErrorKind, "tecnico");
  assert.equal(document.updatedAt, "2026-12-28T10:00:00+00:00");
  assert.equal(
    documentFromRow({ id: "d2", freight_id: "f1", doc_type: "nfe", provider: "x" })?.provider,
    "upload",
  );

  const row = eventFromRow({
    id: "e1",
    freight_id: "f1",
    event_type: "nfe.aprovada",
    actor_kind: "robo",
    actor_label: "",
    doc_type: "rps",
    details: [1, 2],
    created_at: "2026-12-28T10:00:00.000001+00:00",
  });
  assert.equal(row.actorKind, "sistema");
  assert.equal(row.actorLabel, "FrotaK");
  assert.equal(row.docType, null);
  assert.deepEqual(row.details, {});
  assert.equal(row.occurredAt, "2026-12-28T10:00:00.000001+00:00");
});

test("linhas: acesso so com permissoes conhecidas e modulo ligado de verdade", () => {
  assert.deepEqual(
    accessFromRpc(
      {
        workspaceId: "w1",
        tenantId: "t1",
        moduleEnabled: true,
        permissions: ["smartflow.documents.read", "admin.tudo", 3, "smartflow.freights.reclassify"],
      },
      "w-aberto",
    ),
    {
      workspaceId: "w1",
      tenantId: "t1",
      moduleEnabled: true,
      permissions: ["smartflow.documents.read", "smartflow.freights.reclassify"],
    },
  );
  assert.deepEqual(accessFromRpc(null, "w2"), {
    workspaceId: "w2",
    tenantId: "",
    moduleEnabled: false,
    permissions: [],
  });
  assert.equal(accessFromRpc({ moduleEnabled: "true" }, "w3").moduleEnabled, false);
});

// ------------------------------------------------------------------ permissoes e casos de uso

const access = (overrides: Partial<SmartflowAccess> = {}): SmartflowAccess => ({
  workspaceId: "w1",
  tenantId: "t1",
  moduleEnabled: true,
  permissions: ["smartflow.documents.read", "smartflow.freights.reclassify"],
  ...overrides,
});

test("permissoes: a tela so mostra a acao com modulo ligado e permissao", () => {
  assert.equal(canSmartflow(access(), "smartflow.freights.reclassify"), true);
  assert.equal(canSmartflow(access(), "smartflow.release.override"), false);
  assert.equal(canSmartflow(access({ moduleEnabled: false }), "smartflow.documents.read"), false);
  assert.equal(canSmartflow(null, "smartflow.documents.read"), false);

  assert.equal(
    reclassifyProblem("propria", "propria", "motivo longo"),
    "SMARTFLOW_FLEET_TYPE_UNCHANGED",
  );
  assert.equal(
    reclassifyProblem("propria", "terceiro", "   " + "x".repeat(RECLASSIFY_MIN_REASON - 1) + "  "),
    "SMARTFLOW_REASON_REQUIRED",
  );
  assert.equal(reclassifyProblem("propria", "terceiro", "x".repeat(RECLASSIFY_MIN_REASON)), null);
  // O minimo da tela e o mesmo da funcao do banco.
  const fn = between(
    baseSql,
    "create or replace function public.smartflow_reclassify_freight",
    "$$;",
  );
  assert.ok(
    fn.includes("v_reason text := trim(coalesce(p_reason, ''));"),
    "banco sem trim do motivo",
  );
  assert.ok(
    fn.includes(`if char_length(v_reason) < ${RECLASSIFY_MIN_REASON} then`),
    "minimo do motivo diferente do banco",
  );
});

function fakeRepository(overrides: Partial<SmartflowRepository> = {}) {
  const calls: string[] = [];
  const repository: SmartflowRepository = {
    async getAccess(workspaceId) {
      calls.push(`access:${workspaceId}`);
      return access({ workspaceId });
    },
    async listStates() {
      return [];
    },
    async listDocuments() {
      return [];
    },
    async listEvents() {
      return [];
    },
    async getTripSequence(freightId) {
      return { freightId, cycleId: null, total: 1, segments: [] };
    },
    async reclassify(input) {
      calls.push(`reclassify:${input.freightId}:${input.fleetType}:${input.reason}`);
      return { fleetType: input.fleetType, previousFleetType: "propria" };
    },
    ...overrides,
  };
  return { repository, calls };
}

const session = (workspaceId: string | null, enabled = true) => ({
  workspaceId: async () => workspaceId,
  moduleEnabled: async () => enabled,
});

test("acesso: sem workspace ou com o modulo desligado, a tela fica como antes (D2)", async () => {
  const { repository, calls } = fakeRepository();
  assert.equal(await loadSmartflowAccess({ session: session(null), repository }), null);
  assert.equal(await loadSmartflowAccess({ session: session("w1", false), repository }), null);
  assert.deepEqual(calls, [], "nao pergunta ao banco quando o Master desligou");

  assert.deepEqual(await loadSmartflowAccess({ session: session("w1"), repository }), access());
  assert.deepEqual(calls, ["access:w1"]);

  const off = fakeRepository({ getAccess: async () => access({ moduleEnabled: false }) });
  assert.equal(
    await loadSmartflowAccess({ session: session("w1"), repository: off.repository }),
    null,
  );

  const oldDatabase = fakeRepository({
    getAccess: async () => {
      throw new Error("PGRST202: Could not find the function public.get_smartflow_access");
    },
  });
  assert.equal(
    await loadSmartflowAccess({ session: session("w1"), repository: oldDatabase.repository }),
    null,
  );

  const denied = fakeRepository({
    getAccess: async () => {
      throw new Error("SMARTFLOW_ACCESS_DENIED");
    },
  });
  await assert.rejects(
    loadSmartflowAccess({ session: session("w1"), repository: denied.repository }),
    /SMARTFLOW_ACCESS_DENIED/,
  );
});

test("reclassificacao: confere antes, manda o motivo limpo e traduz o erro do banco", async () => {
  const { repository, calls } = fakeRepository();
  const short = await reclassifyFreight(repository, {
    freightId: "f1",
    current: "propria",
    next: "terceiro",
    reason: "curto",
  });
  assert.deepEqual(short, {
    ok: false,
    message: smartflowErrorMessage("SMARTFLOW_REASON_REQUIRED"),
  });
  assert.deepEqual(calls, []);

  const ok = await reclassifyFreight(repository, {
    freightId: "f1",
    current: "propria",
    next: "terceiro",
    reason: "  Cavalo de agregado  ",
  });
  assert.deepEqual(ok, { ok: true, fleetType: "terceiro", previousFleetType: "propria" });
  assert.deepEqual(calls, ["reclassify:f1:terceiro:Cavalo de agregado"]);

  const denied = fakeRepository({
    reclassify: async () => {
      throw new Error("SMARTFLOW_PERMISSION_DENIED");
    },
  });
  const failed = await reclassifyFreight(denied.repository, {
    freightId: "f1",
    current: "terceiro",
    next: "propria",
    reason: "Motivo suficiente",
  });
  assert.deepEqual(failed, {
    ok: false,
    message: "Seu perfil não tem permissão para esta ação no SmartFlow.",
  });
});
