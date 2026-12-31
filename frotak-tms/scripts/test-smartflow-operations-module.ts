import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { loadTripSequence } from "@/modules/smartflow-docs/application/smartflowDocs";
import type { SmartflowRepository } from "@/modules/smartflow-docs/application/ports";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent, docStatusWord } from "@/modules/smartflow-docs/domain/events";
import type { DocType } from "@/modules/smartflow-docs/domain/microstatus";
import {
  eventDocType,
  eventDocumentLabel,
  eventIntegration,
  eventStatusChange,
  filterDocEvents,
  parseTimelineFilter,
  timelineFilters,
} from "@/modules/smartflow-docs/domain/timeline";
import {
  segmentDocumentLabel,
  tripSequenceView,
  type TripSequence,
} from "@/modules/smartflow-docs/domain/tripSequence";
import type { DocEvent, FiscalDocument } from "@/modules/smartflow-docs/domain/types";
import {
  STATE_COLUMNS,
  stateFromRow,
  tripSequenceFromRpc,
} from "@/modules/smartflow-docs/infrastructure/rows";

// Onda 8 (demandas 41 a 46): fluxo antigo na ativação (D83), sequência do tiro longo (D79) e
// histórico com filtro por documento e o texto de cada evento (D80).

const FREIGHT = "11111111-1111-4111-8111-111111111111";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const migrationsDir = resolve(root, "supabase/migrations");

function event(
  eventType: string,
  details: Record<string, unknown> = {},
  extra: Partial<DocEvent> = {},
): DocEvent {
  return {
    id: `e-${eventType}`,
    freightId: FREIGHT,
    documentId: null,
    docType: null,
    eventType,
    actorKind: "usuario",
    actorLabel: "Operadora",
    fromStatus: null,
    toStatus: null,
    message: null,
    integration: null,
    correlationId: null,
    details,
    occurredAt: "2026-12-31T15:00:00Z",
    createdAt: "2026-12-31T15:00:00Z",
    ...extra,
  };
}

function document(extra: Partial<FiscalDocument>): FiscalDocument {
  return {
    id: "d",
    freightId: FREIGHT,
    docType: "cte",
    status: "autorizado",
    provider: "focus_nfe",
    environment: "homologacao",
    reference: "CTE-REF",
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
    createdAt: "2026-12-31T15:00:00Z",
    updatedAt: "2026-12-31T15:00:00Z",
    ...extra,
  };
}

/**
 * Tipos de evento que as migrations do SmartFlow gravam: os literais "prefixo.acao" fora das
 * chaves de sessão (current_setting/set_config) e de nomes de tabela.
 */
function migrationEventTypes() {
  const files = readdirSync(migrationsDir).filter((name) =>
    /^20261[23]\d+_smartflow_.*\.sql$/.test(name),
  );
  assert.ok(files.length >= 9, `migrations do SmartFlow: ${files.join(", ")}`);
  const literals = new Set<string>();
  const settings = new Set<string>();
  for (const name of files) {
    const sql = readFileSync(resolve(migrationsDir, name), "utf8");
    for (const match of sql.matchAll(/'([a-z_]+\.[a-z_]+)'/g)) literals.add(match[1]);
    for (const match of sql.matchAll(/(?:current_setting|set_config)\(\s*'([a-z_]+\.[a-z_]+)'/g)) {
      settings.add(match[1]);
    }
    // Permissões (smartflow.reconcile) também têm um ponto e não são evento.
    for (const match of sql.matchAll(/smartflow_can\([^()']*'([a-z_]+\.[a-z_]+)'\)/g)) {
      settings.add(match[1]);
    }
  }
  return [...literals].filter(
    (value) =>
      !settings.has(value) && !value.startsWith("public.") && !value.startsWith("private."),
  );
}

const DOC_STATUSES: Record<DocType, string[]> = {
  nfe: ["recebida", "em_conferencia", "aprovada", "reprovada", "cancelada"],
  cte: ["pendente", "processando", "autorizado", "rejeitado", "denegado", "cancelado"],
  ciot: [
    "pendente",
    "processando",
    "contingencia",
    "gerado",
    "rejeitado",
    "cancelado",
    "encerrado",
  ],
  mdfe: ["pendente", "processando", "autorizado", "rejeitado", "cancelado", "encerrado"],
};

test("auditoria: todo evento gravado pelas migrations tem o seu texto (43, D80)", () => {
  const types = migrationEventTypes();
  assert.ok(types.includes("smartflow.fluxo_antigo"), "evento da ativação na lista");
  assert.ok(types.includes("liberacao.liberada"), "evento da liberação na lista");
  assert.ok(!types.includes("smartflow.actor_kind"), "chave de sessão fora da lista");
  const missing = types.filter((type) => {
    const view = describeDocEvent(event(type, {}, { message: "Mensagem gravada" }));
    return view.title === type || !view.title.trim();
  });
  assert.deepEqual(missing, [], `eventos sem texto: ${missing.join(", ")}`);

  // O gatilho dos documentos grava "tipo.situacao" para cada mudança de situação.
  for (const [docType, statuses] of Object.entries(DOC_STATUSES) as [DocType, string[]][]) {
    for (const status of statuses) {
      const type = `${docType}.${status}`;
      const view = describeDocEvent(event(type, {}, { docType, toStatus: status }));
      assert.notEqual(view.title, type, `${type} sem texto`);
      assert.ok(view.title.includes(docStatusWord(docType, status)) || view.title.length > 0);
    }
  }
});

test("auditoria: frete do fluxo antigo na timeline (D83)", () => {
  const view = describeDocEvent(
    event(
      "smartflow.fluxo_antigo",
      { ativado_por: "Equipe FrotaK" },
      {
        actorKind: "sistema",
        actorLabel: "Equipe FrotaK",
        message: "Frete em andamento quando o SmartFlow foi ligado: termina no fluxo antigo.",
      },
    ),
  );
  assert.equal(view.title, "Frete no fluxo antigo");
  assert.equal(
    view.description,
    "Frete em andamento quando o SmartFlow foi ligado: termina no fluxo antigo. SmartFlow ligado por Equipe FrotaK. NF-e, CT-e, CIOT e MDF-e seguem como antes do SmartFlow e a saída não depende dele.",
  );
  assert.equal(view.tone, "muted");
  assert.equal(view.actor, "Equipe FrotaK");

  const off = describeDocEvent(
    event(
      "smartflow.desligado",
      { desligado_por: "suporte@frotak.com" },
      {
        actorKind: "sistema",
        actorLabel: "suporte@frotak.com",
        message:
          "SmartFlow desligado: os documentos continuam no frete e a viagem deixa de depender deles.",
      },
    ),
  );
  assert.equal(off.title, "SmartFlow desligado");
  assert.equal(
    off.description,
    "SmartFlow desligado: os documentos continuam no frete e a viagem deixa de depender deles. Desligado por suporte@frotak.com. Os documentos emitidos continuam neste frete; o que a Focus NF e a ANTT mandarem continua chegando.",
  );
  assert.equal(off.tone, "muted");
  assert.ok(migrationEventTypes().includes("smartflow.desligado"), "evento do desligar na lista");
});

test("timeline: filtro por documento com contagem (D80)", () => {
  const events = [
    event("nfe.aprovada", {}, { docType: "nfe", documentId: "n1" }),
    event("cte.autorizado", {}, { docType: "cte", documentId: "c1" }),
    event("cte.processando", {}, { docType: "cte", documentId: "c1" }),
    // Eventos antigos sem doc_type caem pelo prefixo.
    event("mdfe.consultado"),
    event("liberacao.liberada"),
    event("smartflow.fluxo_antigo"),
  ];
  assert.equal(eventDocType(events[3]), "mdfe");
  assert.equal(eventDocType(events[4]), null);
  assert.deepEqual(
    timelineFilters(events).map((option) => `${option.id}:${option.count}`),
    ["todos:6", "nfe:1", "cte:2", "mdfe:1", "frete:2"],
  );
  assert.deepEqual(
    filterDocEvents(events, "cte").map((item) => item.eventType),
    ["cte.autorizado", "cte.processando"],
  );
  assert.deepEqual(
    filterDocEvents(events, "frete").map((item) => item.eventType),
    ["liberacao.liberada", "smartflow.fluxo_antigo"],
  );
  assert.equal(filterDocEvents(events, "todos").length, 6);
  assert.equal(parseTimelineFilter("ciot"), "ciot");
  assert.equal(parseTimelineFilter("frete"), "frete");
  assert.equal(parseTimelineFilter("qualquer"), null);
  assert.deepEqual(
    timelineFilters([]).map((option) => option.id),
    ["todos"],
  );
});

test("timeline: documento, antes e depois e integração em cada evento (D80)", () => {
  const documents = [
    document({ id: "c1", docType: "cte", number: "501" }),
    document({ id: "i1", docType: "ciot", ciotCode: "260000000501", reference: "CIOT-1" }),
    document({ id: "m1", docType: "mdfe", number: null, reference: "MDFE-1" }),
  ];
  assert.equal(
    eventDocumentLabel(
      event("cte.autorizado", {}, { documentId: "c1", docType: "cte" }),
      documents,
    ),
    "CT-e nº 501",
  );
  assert.equal(
    eventDocumentLabel(event("ciot.gerado", {}, { documentId: "i1" }), documents),
    "CIOT 260000000501",
  );
  assert.equal(
    eventDocumentLabel(event("mdfe.pendente", {}, { documentId: "m1" }), documents),
    "MDF-e MDFE-1",
  );
  // Documento que não está mais na lista: o tipo basta.
  assert.equal(
    eventDocumentLabel(event("nfe.aprovada", {}, { documentId: "x", docType: "nfe" }), documents),
    "NF-e",
  );
  assert.equal(eventDocumentLabel(event("liberacao.liberada"), documents), null);

  assert.equal(
    eventStatusChange(
      event(
        "cte.autorizado",
        {},
        { docType: "cte", fromStatus: "processando", toStatus: "autorizado" },
      ),
    ),
    "em processamento → autorizado",
  );
  assert.equal(
    eventStatusChange(
      event("nfe.cancelada", {}, { docType: "nfe", fromStatus: "aprovada", toStatus: "cancelada" }),
    ),
    "aprovada → removida",
  );
  assert.equal(
    eventStatusChange(
      event(
        "cte.consultado",
        {},
        { docType: "cte", fromStatus: "autorizado", toStatus: "autorizado" },
      ),
    ),
    null,
  );
  assert.equal(eventStatusChange(event("liberacao.liberada", {}, { toStatus: "liberada" })), null);

  assert.equal(
    eventIntegration(event("cte.autorizado", {}, { integration: "focus_nfe" })),
    "Focus NF",
  );
  assert.equal(
    eventIntegration(event("ciot.gerado", {}, { integration: "antt", actorKind: "integracao" })),
    null,
    "o autor já diz a integração",
  );
  assert.equal(eventIntegration(event("cte.autorizado")), null);
});

const SEQUENCE_RPC = {
  freightId: FREIGHT,
  cycleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  total: 3,
  segments: [
    {
      freightId: FREIGHT,
      position: 1,
      current: true,
      lifecycle: "active",
      stage: "EM_ROTA_ENTREGA",
      sender: "Pedreira Remetente",
      senderPlace: "Aracaju/SE",
      recipient: "Destino Ltda",
      recipientPlace: "Curitiba/PR",
      product: "Calcario",
      releasedAt: "2026-12-31T15:00:00Z",
      releaseMode: "regular",
      legacyFlow: false,
      documents: [
        { id: "c1", docType: "cte", status: "autorizado", number: "505", reference: "CTE1" },
        {
          id: "i1",
          docType: "ciot",
          status: "gerado",
          ciotCode: "260000000505",
          reference: "CIOT1",
        },
        { id: "m1", docType: "mdfe", status: "processando", number: null, reference: "MDFE1" },
        { id: "", docType: "cte", status: "x" },
        { id: "z", docType: "boleto", status: "x" },
      ],
    },
    {
      freightId: "22222222-2222-4222-8222-222222222222",
      position: 2,
      current: false,
      lifecycle: "planned",
      stage: "DISPONIVEL",
      sender: "Pedreira Remetente",
      senderPlace: "Aracaju/SE",
      recipient: "Porto Sul",
      recipientPlace: "Paranaguá/PR",
      product: "Calcario",
      releasedAt: null,
      releaseMode: null,
      legacyFlow: false,
      documents: [],
    },
    {
      freightId: "33333333-3333-4333-8333-333333333333",
      position: 3,
      current: false,
      lifecycle: "estranho",
      sender: null,
      recipient: null,
      legacyFlow: true,
      releasedAt: "2026-12-31T16:00:00Z",
      releaseMode: "excecao",
      documents: "nada",
    },
  ],
};

test("tiro longo: leitura da sequência (42, D79)", () => {
  const sequence = tripSequenceFromRpc(SEQUENCE_RPC, FREIGHT);
  assert.equal(sequence.total, 3);
  assert.equal(sequence.cycleId, SEQUENCE_RPC.cycleId);
  assert.equal(sequence.segments.length, 3);
  assert.deepEqual(
    sequence.segments[0].documents.map((item) => `${item.docType}:${item.status}`),
    ["cte:autorizado", "ciot:gerado", "mdfe:processando"],
    "documento sem id ou de outro tipo fica de fora",
  );
  assert.equal(sequence.segments[2].lifecycle, "planned", "situação desconhecida vira fila");
  assert.deepEqual(sequence.segments[2].documents, []);
  assert.equal(sequence.segments[2].legacyFlow, true);

  // Frete sem tiro longo: o banco devolve sem trechos.
  const single = tripSequenceFromRpc(
    { freightId: FREIGHT, cycleId: null, total: 1, segments: [] },
    FREIGHT,
  );
  assert.equal(single.total, 1);
  assert.equal(tripSequenceView(single), null);
  assert.equal(tripSequenceView(null), null);
  assert.equal(tripSequenceFromRpc(null, FREIGHT).freightId, FREIGHT);
});

test("tiro longo: trecho atual, rota e documentos de cada trecho (42)", () => {
  const view = tripSequenceView(tripSequenceFromRpc(SEQUENCE_RPC, FREIGHT));
  assert.ok(view);
  assert.equal(view.title, "Tiro longo · trecho 1 de 3");
  assert.equal(
    view.hint,
    "Cada trecho é um frete com os seus documentos. O próximo começa quando este terminar.",
  );
  const [first, second, third] = view.segments;
  assert.equal(first.title, "Trecho 1 · este frete");
  assert.equal(first.route, "Pedreira Remetente (Aracaju/SE) → Destino Ltda (Curitiba/PR)");
  assert.equal(first.status, "Em andamento");
  assert.equal(first.release, "Viagem liberada");
  assert.deepEqual(
    first.documents.map((item) => `${item.label}|${item.tone}`),
    [
      "CT-e nº 505 · autorizado|success",
      "CIOT 260000000505 · gerado|success",
      "MDF-e MDFE1 · em processamento|info",
    ],
  );
  assert.equal(second.title, "Trecho 2");
  assert.equal(second.status, "Na fila");
  assert.equal(second.release, null);
  assert.equal(second.route, "Pedreira Remetente (Aracaju/SE) → Porto Sul (Paranaguá/PR)");
  assert.equal(third.route, "Remetente a definir → Destinatário a definir");
  assert.equal(third.release, "Liberado por exceção");
  assert.equal(third.legacy, true);

  // Olhando do segundo trecho, com o primeiro concluído.
  const fromSecond: TripSequence = tripSequenceFromRpc(
    {
      ...SEQUENCE_RPC,
      freightId: second.freightId,
      segments: SEQUENCE_RPC.segments.map((segment, index) => ({
        ...segment,
        current: index === 1,
        lifecycle: index === 0 ? "completed" : segment.lifecycle,
      })),
    },
    second.freightId,
  );
  const secondView = tripSequenceView(fromSecond);
  assert.equal(secondView?.title, "Tiro longo · trecho 2 de 3");
  assert.equal(secondView?.hint, "1 de 3 trechos concluídos. Cada trecho tem os seus documentos.");
  assert.equal(secondView?.segments[0].status, "Concluído");
  assert.equal(
    segmentDocumentLabel({
      id: "n",
      docType: "nfe",
      status: "em_conferencia",
      number: "1001",
      accessKey: null,
      ciotCode: null,
      reference: "NFE",
    }),
    "NF-e nº 1001 · em conferência",
  );
});

test("tiro longo: a tela chama o banco pelo repositório", async () => {
  const calls: string[] = [];
  const repository = {
    async getTripSequence(freightId: string) {
      calls.push(freightId);
      return tripSequenceFromRpc(SEQUENCE_RPC, freightId);
    },
  } as unknown as SmartflowRepository;
  const sequence = await loadTripSequence(repository, FREIGHT);
  assert.deepEqual(calls, [FREIGHT]);
  assert.equal(sequence.segments.length, 3);
});

test("fluxo antigo: estado do frete e mensagem da recusa (D83)", () => {
  assert.match(STATE_COLUMNS, /legacy_flow, legacy_flow_at/);
  const legacy = stateFromRow({
    freight_id: FREIGHT,
    tenant_id: "t",
    legacy_flow: true,
    legacy_flow_at: "2026-12-31T12:00:00Z",
  });
  assert.equal(legacy.legacyFlow, true);
  assert.equal(legacy.legacyFlowAt, "2026-12-31T12:00:00Z");
  const regular = stateFromRow({ freight_id: FREIGHT, tenant_id: "t" });
  assert.equal(regular.legacyFlow, false);
  assert.equal(regular.legacyFlowAt, null);
  assert.equal(
    smartflowErrorMessage("SMARTFLOW_LEGACY_FLOW"),
    "Este frete segue o fluxo antigo: o CT-e, o CIOT e o MDF-e vão pelos anexos do frete, como antes do SmartFlow.",
  );
});
