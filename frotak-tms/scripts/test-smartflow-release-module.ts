import assert from "node:assert/strict";
import test from "node:test";

import {
  authorizeReleaseOverride,
  openPackageItem,
  reconcileTrip,
  registerPackageDelivery,
  sendDriverPackage,
} from "@/modules/smartflow-docs/application/release";
import type { SmartflowReleaseRepository } from "@/modules/smartflow-docs/application/ports";
import {
  releaseBlockedReasons,
  smartflowErrorMessage,
} from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent } from "@/modules/smartflow-docs/domain/events";
import {
  currentPackage,
  deliveryProblem,
  itemViewedAt,
  officialDocumentLabel,
  overrideCovers,
  overrideProblem,
  packageView,
  previousPackages,
  reconcileAttachmentPath,
  reconcileProblem,
  reconciliationChange,
  releaseView,
  tripActions,
  uncoveredBlockers,
  type ReconcileDraft,
  type TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";
import type { DocEvent } from "@/modules/smartflow-docs/domain/types";
import { tripFromRpc } from "@/modules/smartflow-docs/infrastructure/releaseRows";
import {
  manualMoveErrorMessage,
  manualMoveRequirements,
  manualTargetByCode,
  releaseBlockedMessage,
  smartflowCteReady,
} from "@/modules/fleet-core/domain/freightKanban";
import type { FreightDocument } from "@/lib/types";

// Onda 7, demandas 37 a 40: pacote documental, liberacao da viagem e conciliacao manual.

const FREIGHT = "11111111-1111-4111-8111-111111111111";
const TENANT = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-31T15:00:00.000Z");

const ITEMS = [
  {
    key: "dacte:a",
    kind: "dacte",
    docType: "cte",
    documentId: "a",
    label: "DACTE 120",
    detail: "Chave 2826",
    notice: null,
    storageBucket: "freight-documents",
    storagePath: `${TENANT}/${FREIGHT}/cte/a/dacte.pdf`,
    fileName: "dacte.pdf",
    mimeType: "application/pdf",
  },
  {
    key: "damdfe:b",
    kind: "damdfe",
    documentId: "b",
    label: "DAMDFE 330",
    storageBucket: "freight-documents",
    storagePath: `${TENANT}/${FREIGHT}/mdfe/b/damdfe.pdf`,
  },
  {
    key: "ciot:c",
    kind: "ciot",
    documentId: "c",
    label: "CIOT 900000000044",
    notice: "Pagamento por conta bancária.",
    storageBucket: "freight-documents",
    storagePath: `${TENANT}/${FREIGHT}/ciot/c.pdf`,
  },
  { key: "nfe:d", kind: "nfe", label: "NF-e 4512", storageBucket: "freight-documents" },
  { key: "x:e", kind: "planilha", label: "Tipo desconhecido" },
];

function rawTrip(overrides: Record<string, unknown> = {}) {
  return {
    freightId: FREIGHT,
    active: true,
    preview: { items: ITEMS, fingerprint: "f1", pendencias: [] },
    packages: [],
    outdated: false,
    driver: { name: "Motorista Um", app: true },
    driverConfirmedAt: null,
    confirmationRequired: true,
    requirements: {},
    release: {
      blockers: [
        {
          code: "PACOTE_NAO_ENVIADO",
          stream: "motorista",
          message: "O pacote documental ainda não foi enviado ao motorista.",
        },
      ],
      warnings: [],
      releasedAt: null,
      mode: null,
      override: null,
    },
    reconciliations: [],
    officialDocuments: [],
    can: { send: true, override: true, reconcile: true },
    ...overrides,
  };
}

function pkg(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    version: 1,
    status: "enviado",
    items: ITEMS.slice(0, 4),
    fingerprint: "f1",
    channel: "app",
    note: null,
    sentAt: "2026-12-31T14:00:00.000Z",
    sentByLabel: "Operadora",
    viewedAt: null,
    views: {},
    confirmedAt: null,
    confirmedSource: null,
    ...overrides,
  };
}

function trip(overrides: Record<string, unknown> = {}): TripSnapshot {
  return tripFromRpc(rawTrip(overrides), FREIGHT);
}

test("tripFromRpc le o retorno do banco e descarta item de tipo desconhecido", () => {
  const value = trip({
    packages: [
      pkg({ views: { "dacte:a": "2026-12-31T14:10:00Z", lixo: 3 } }),
      pkg({ id: "p0", version: 0, status: "substituido" }),
    ],
    release: {
      blockers: [
        {
          code: "MDFE_REJEITADO",
          stream: "mdfe",
          message: "MDF-e rejeitado pela SEFAZ (611: placa).",
        },
      ],
      warnings: [{ code: "CIOT_CONTINGENCIA", stream: "ciot", message: "CIOT em contingência." }],
      releasedAt: null,
      mode: "qualquer",
      override: {
        at: "2026-12-31T14:30:00Z",
        byLabel: "Dono",
        reason: "Carga urgente liberada pela diretoria",
        codes: ["MDFE_REJEITADO"],
        blockers: [{ code: "MDFE_REJEITADO", stream: "mdfe", message: "x" }],
        expiresAt: "2026-12-31T18:30:00Z",
      },
    },
    officialDocuments: [
      { id: "m", docType: "mdfe", status: "rejeitado", number: "330", reference: "sf-mdfe-1" },
      { id: "z", docType: "nfe", status: "aprovada", reference: "?" },
    ],
  });
  assert.equal(value.freightId, FREIGHT);
  assert.deepEqual(
    value.preview.items.map((item) => item.kind),
    ["dacte", "damdfe", "ciot", "nfe"],
  );
  assert.equal(value.preview.items[2]?.notice, "Pagamento por conta bancária.");
  assert.equal(value.preview.items[3]?.storagePath, null);
  assert.equal(currentPackage(value)?.id, "p1");
  assert.deepEqual(
    previousPackages(value).map((item) => item.version),
    [0],
  );
  assert.deepEqual(currentPackage(value)?.views, { "dacte:a": "2026-12-31T14:10:00Z" });
  assert.equal(value.release.mode, null);
  assert.equal(value.release.override?.byLabel, "Dono");
  assert.deepEqual(value.release.override?.codes, ["MDFE_REJEITADO"]);
  assert.equal(value.release.warnings[0]?.code, "CIOT_CONTINGENCIA");
  assert.deepEqual(
    value.officialDocuments.map((doc) => doc.docType),
    ["mdfe"],
  );
  assert.equal(
    officialDocumentLabel(value.officialDocuments[0]!),
    "MDF-e 330 · rejeitado · ref. sf-mdfe-1",
  );
  assert.equal(value.driver?.app, true);
  assert.deepEqual(value.can, { send: true, override: true, reconcile: true });
});

test("tripFromRpc com retorno vazio nao quebra a tela", () => {
  const value = tripFromRpc(null, FREIGHT);
  assert.equal(value.freightId, FREIGHT);
  assert.equal(value.active, true);
  assert.deepEqual(value.packages, []);
  assert.equal(value.driver, null);
  assert.deepEqual(value.can, { send: false, override: false, reconcile: false });
  assert.deepEqual(tripActions(value), {
    send: false,
    sendLabel: "Enviar pacote ao motorista",
    deliver: false,
    override: false,
    reconcile: false,
  });
});

test("packageView: sem documentos, pronto, enviado, visto, confirmado e desatualizado", () => {
  const missing = trip({
    preview: {
      items: [],
      fingerprint: "",
      pendencias: [{ code: "MDFE", stream: "mdfe", message: "MDF-e" }],
    },
  });
  assert.equal(packageView(missing).state, "sem_documentos");
  assert.match(packageView(missing).hint, /CT-e, o CIOT e o MDF-e/);

  assert.equal(packageView(trip()).state, "pronto");
  assert.match(packageView(trip()).hint, /App Motorista/);
  assert.match(packageView(trip({ driver: { name: "Três", app: false } })).hint, /WhatsApp/);

  const sent = trip({ packages: [pkg()] });
  assert.equal(packageView(sent).state, "enviado");
  assert.match(packageView(sent).hint, /abrir e confirmar/);

  const seen = trip({ packages: [pkg({ views: { "dacte:a": "2026-12-31T14:10:00Z" } })] });
  assert.equal(packageView(seen).state, "visto");
  assert.match(packageView(seen).hint, /abriu 1 de 4 arquivos/);
  const pkgSeen = currentPackage(seen)!;
  assert.equal(itemViewedAt(pkgSeen, pkgSeen.items[0]!), "2026-12-31T14:10:00Z");
  assert.equal(itemViewedAt(pkgSeen, pkgSeen.items[1]!), null);

  const office = trip({ packages: [pkg({ channel: "expedicao" })] });
  assert.match(packageView(office).hint, /registre a entrega/);

  const confirmed = trip({
    packages: [pkg({ confirmedAt: "2026-12-31T14:20:00Z", confirmedSource: "app" })],
  });
  assert.equal(packageView(confirmed).state, "confirmado");
  assert.equal(packageView(confirmed).hint, "Confirmação pelo App Motorista.");

  const outdated = trip({
    packages: [pkg({ confirmedAt: "2026-12-31T14:20:00Z" })],
    outdated: true,
  });
  assert.equal(packageView(outdated).state, "desatualizado");
  assert.equal(packageView(outdated).title, "Pacote desatualizado (versão 1)");
});

test("releaseView: bloqueada, pronta, liberada e liberada por excecao", () => {
  assert.equal(releaseView(trip()).state, "bloqueada");
  const ready = trip({
    release: { blockers: [], warnings: [], releasedAt: null, mode: null, override: null },
  });
  assert.equal(releaseView(ready).state, "pronta");
  const released = trip({
    release: {
      blockers: [],
      warnings: [],
      releasedAt: "2026-12-31T15:00:00Z",
      mode: "regular",
      override: null,
    },
  });
  assert.equal(releaseView(released).state, "liberada");
  assert.equal(releaseView(released).tone, "success");
  const exception = trip({
    release: {
      blockers: [],
      warnings: [],
      releasedAt: "2026-12-31T15:00:00Z",
      mode: "excecao",
      override: null,
    },
  });
  assert.equal(releaseView(exception).state, "liberada_excecao");
  assert.equal(releaseView(exception).tone, "warning");
});

test("excecao cobre so as pendencias da autorizacao", () => {
  const override = {
    at: "2026-12-31T14:30:00Z",
    byLabel: "Dono",
    reason: "Carga urgente liberada pela diretoria",
    codes: ["MDFE_REJEITADO"],
    blockers: [],
    expiresAt: "2026-12-31T18:30:00Z",
  };
  const covered = trip({
    release: {
      blockers: [{ code: "MDFE_REJEITADO", stream: "mdfe", message: "MDF-e rejeitado." }],
      warnings: [],
      releasedAt: null,
      mode: null,
      override,
    },
  });
  assert.equal(overrideCovers(covered), true);
  assert.deepEqual(uncoveredBlockers(covered), []);
  assert.equal(tripActions(covered).override, false);

  const grew = trip({
    release: {
      blockers: [
        { code: "MDFE_REJEITADO", stream: "mdfe", message: "MDF-e rejeitado." },
        { code: "CTE_REJEITADO", stream: "cte", message: "CT-e rejeitado." },
      ],
      warnings: [],
      releasedAt: null,
      mode: null,
      override,
    },
  });
  assert.equal(overrideCovers(grew), false);
  assert.deepEqual(
    uncoveredBlockers(grew).map((item) => item.code),
    ["CTE_REJEITADO"],
  );
  assert.equal(tripActions(grew).override, true);
  assert.equal(overrideCovers(trip()), false);
  assert.equal(uncoveredBlockers(trip()).length, 1);
});

test("tripActions: enviar, reenviar, registrar entrega, excecao e conciliacao", () => {
  const fresh = tripActions(trip());
  assert.equal(fresh.send, true);
  assert.equal(fresh.sendLabel, "Enviar pacote ao motorista");
  assert.equal(fresh.deliver, false);
  assert.equal(fresh.override, true);
  assert.equal(fresh.reconcile, true);

  const notReady = tripActions(
    trip({
      preview: {
        items: [],
        fingerprint: "",
        pendencias: [{ code: "CTE", stream: "cte", message: "CT-e" }],
      },
    }),
  );
  assert.equal(notReady.send, false);

  const sent = tripActions(trip({ packages: [pkg()] }));
  assert.equal(sent.send, false);
  assert.equal(sent.deliver, true);

  const outdated = tripActions(trip({ packages: [pkg()], outdated: true }));
  assert.equal(outdated.send, true);
  assert.equal(outdated.sendLabel, "Reenviar pacote (versão 2)");
  assert.equal(outdated.deliver, false);

  const confirmed = tripActions(trip({ packages: [pkg({ confirmedAt: "2026-12-31T14:20:00Z" })] }));
  assert.equal(confirmed.deliver, false);

  const viewer = tripActions(trip({ can: { send: false, override: false, reconcile: false } }));
  assert.deepEqual(
    [viewer.send, viewer.deliver, viewer.override, viewer.reconcile],
    [false, false, false, false],
  );

  const released = tripActions(
    trip({
      release: {
        blockers: [{ code: "X", stream: "x", message: "x" }],
        warnings: [],
        releasedAt: "2026-12-31T15:00:00Z",
        mode: "excecao",
        override: null,
      },
    }),
  );
  assert.equal(released.override, false);

  const closed = tripActions(trip({ active: false }));
  assert.deepEqual(
    [closed.send, closed.deliver, closed.override, closed.reconcile],
    [false, false, false, false],
  );
});

test("deliveryProblem e overrideProblem conferem antes de chamar o banco", () => {
  const base = {
    channel: "whatsapp",
    reason: "Enviado no grupo da expedição",
    occurredAt: null,
    sentAt: "2026-12-31T14:00:00Z",
    now: NOW,
  };
  assert.equal(deliveryProblem(base), null);
  assert.equal(deliveryProblem({ ...base, channel: "pombo" }), "SMARTFLOW_PACKAGE_CHANNEL_INVALID");
  assert.equal(
    deliveryProblem({ ...base, reason: "  curto   " }),
    "SMARTFLOW_PACKAGE_REASON_REQUIRED",
  );
  assert.equal(
    deliveryProblem({ ...base, reason: "x".repeat(501) }),
    "SMARTFLOW_PACKAGE_REASON_REQUIRED",
  );
  assert.equal(
    deliveryProblem({ ...base, occurredAt: "2026-12-31T16:00:00Z" }),
    "SMARTFLOW_PACKAGE_DATE_INVALID",
  );
  assert.equal(
    deliveryProblem({ ...base, occurredAt: "2026-12-31T13:00:00Z" }),
    "SMARTFLOW_PACKAGE_DATE_INVALID",
  );
  assert.equal(deliveryProblem({ ...base, occurredAt: "ontem" }), "SMARTFLOW_PACKAGE_DATE_INVALID");
  assert.equal(deliveryProblem({ ...base, occurredAt: "2026-12-31T14:30:00Z" }), null);

  assert.equal(overrideProblem("curto demais"), "SMARTFLOW_RELEASE_REASON_REQUIRED");
  assert.equal(overrideProblem("Carga urgente liberada pela diretoria"), null);
  assert.equal(overrideProblem("x".repeat(501)), "SMARTFLOW_RELEASE_REASON_REQUIRED");
});

test("reconcileProblem: fonte, data, motivo, mudanca real e anexo para dispensar documento oficial", () => {
  const base: ReconcileDraft = {
    step: "motorista_confirmou",
    source: "telefone",
    occurredAt: "2026-12-31T14:00:00Z",
    reason: "Motorista confirmou por telefone com a expedição",
    hasAttachment: false,
  };
  const open = trip();
  assert.equal(reconcileProblem(open, base, NOW), null);
  assert.equal(
    reconcileProblem(open, { ...base, source: "" }, NOW),
    "SMARTFLOW_RECONCILE_SOURCE_INVALID",
  );
  assert.equal(
    reconcileProblem(open, { ...base, occurredAt: "2027-01-02T00:00:00Z" }, NOW),
    "SMARTFLOW_RECONCILE_DATE_INVALID",
  );
  assert.equal(
    reconcileProblem(open, { ...base, occurredAt: "" }, NOW),
    "SMARTFLOW_RECONCILE_DATE_INVALID",
  );
  assert.equal(
    reconcileProblem(open, { ...base, reason: "curto" }, NOW),
    "SMARTFLOW_RECONCILE_REASON_REQUIRED",
  );

  const confirmed = trip({ driverConfirmedAt: "2026-12-31T14:20:00Z" });
  assert.equal(reconcileProblem(confirmed, base, NOW), "SMARTFLOW_RECONCILE_UNCHANGED");
  assert.equal(reconcileProblem(confirmed, { ...base, step: "motorista_pendente" }, NOW), null);
  assert.equal(
    reconcileProblem(open, { ...base, step: "motorista_pendente" }, NOW),
    "SMARTFLOW_RECONCILE_UNCHANGED",
  );

  const rule = { ...base, step: "exigencia" as const };
  assert.equal(reconcileProblem(open, rule, NOW), "SMARTFLOW_RECONCILE_STREAM_INVALID");
  assert.equal(
    reconcileProblem(open, { ...rule, stream: "mdfe", required: true }, NOW),
    "SMARTFLOW_RECONCILE_UNCHANGED",
  );
  assert.equal(
    reconcileProblem(open, { ...rule, stream: "mdfe", required: false }, NOW),
    "SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED",
  );
  assert.equal(
    reconcileProblem(open, { ...rule, stream: "mdfe", required: false, hasAttachment: true }, NOW),
    null,
  );
  assert.equal(
    reconcileProblem(open, { ...rule, stream: "motorista", required: false }, NOW),
    null,
  );
  const waived = trip({ requirements: { mdfe: false } });
  assert.equal(reconcileProblem(waived, { ...rule, stream: "mdfe", required: true }, NOW), null);

  const doc = { ...base, step: "consulta_documento" as const };
  assert.equal(reconcileProblem(open, doc, NOW), "SMARTFLOW_RECONCILE_DOCUMENT_INVALID");
  assert.equal(reconcileProblem(open, { ...doc, documentId: "m" }, NOW), null);
});

test("reconciliationChange e o caminho do anexo da conciliacao", () => {
  assert.equal(
    reconciliationChange({
      before: { motorista: "não confirmou", confirmadoEm: null },
      after: { motorista: "confirmou", confirmadoEm: "2026-12-31T14:00:00Z" },
    }),
    "Confirmação do motorista: não confirmou → confirmou",
  );
  assert.equal(
    reconciliationChange({ before: { mdfe: "exigido" }, after: { mdfe: "dispensado" } }),
    "MDF-e: exigido → dispensado",
  );
  assert.equal(
    reconciliationChange({
      before: { documento: "mdfe", situacao: "autorizado" },
      after: { documento: "mdfe", situacao: "autorizado", consulta: "pedida à integração" },
    }),
    "Documento: MDF-e · Situação: autorizado · Consulta: - → pedida à integração",
  );
  assert.equal(
    reconcileAttachmentPath(TENANT, FREIGHT, "Comprovante SEFAZ (1).pdf", 1767193200000),
    `${TENANT}/${FREIGHT}/smartflow/conciliacao/1767193200000-Comprovante-SEFAZ-1-.pdf`,
  );
  assert.match(
    reconcileAttachmentPath(TENANT, FREIGHT, "ação.png", 1),
    /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/smartflow\/conciliacao\/[A-Za-z0-9._-]{1,200}$/,
  );
});

test("mensagens da Onda 7 e o bloqueio da liberacao", () => {
  const blocked =
    "SMARTFLOW_RELEASE_BLOCKED: Falta emitir o MDF-e. O motorista ainda não confirmou o recebimento do pacote (versão 1).";
  assert.equal(
    releaseBlockedReasons(blocked),
    "Falta emitir o MDF-e. O motorista ainda não confirmou o recebimento do pacote (versão 1).",
  );
  assert.equal(releaseBlockedReasons("outro erro"), null);
  assert.equal(releaseBlockedReasons("SMARTFLOW_RELEASE_BLOCKED"), "");
  assert.equal(
    smartflowErrorMessage(blocked),
    "Viagem não liberada: Falta emitir o MDF-e. O motorista ainda não confirmou o recebimento do pacote (versão 1).",
  );
  assert.equal(
    smartflowErrorMessage("SMARTFLOW_RELEASE_BLOCKED:"),
    "Viagem não liberada: há pendências documentais.",
  );
  assert.match(smartflowErrorMessage("SMARTFLOW_PACKAGE_NOT_READY"), /CT-e, o CIOT e o MDF-e/);
  assert.match(smartflowErrorMessage("SMARTFLOW_PACKAGE_REASON_REQUIRED"), /10 caracteres/);
  assert.match(smartflowErrorMessage("SMARTFLOW_RELEASE_REASON_REQUIRED"), /15 caracteres/);
  assert.match(smartflowErrorMessage("SMARTFLOW_RECONCILE_REASON_REQUIRED"), /15 caracteres/);
  // O motivo da reclassificacao (Onda 1) continua com 8 caracteres.
  assert.match(smartflowErrorMessage("SMARTFLOW_REASON_REQUIRED"), /8 caracteres/);
  assert.match(smartflowErrorMessage("SMARTFLOW_RECONCILE_OFFICIAL"), /SEFAZ ou da ANTT/);
  assert.match(smartflowErrorMessage("SMARTFLOW_PACKAGE_SUPERSEDED"), /versão mais nova/);
  assert.match(smartflowErrorMessage("SMARTFLOW_PACKAGE_OUTDATED"), /reenvie o pacote/);
  for (const code of [
    "SMARTFLOW_PACKAGE_UNCHANGED",
    "SMARTFLOW_PACKAGE_NOTE_TOO_LONG",
    "SMARTFLOW_PACKAGE_CHANNEL_INVALID",
    "SMARTFLOW_PACKAGE_NOT_SENT",
    "SMARTFLOW_PACKAGE_ALREADY_CONFIRMED",
    "SMARTFLOW_PACKAGE_DATE_INVALID",
    "SMARTFLOW_PACKAGE_NOT_FOUND",
    "SMARTFLOW_PACKAGE_ITEM_NOT_FOUND",
    "SMARTFLOW_RELEASE_NOT_BLOCKED",
    "SMARTFLOW_RECONCILE_STEP_INVALID",
    "SMARTFLOW_RECONCILE_SOURCE_INVALID",
    "SMARTFLOW_RECONCILE_DATE_INVALID",
    "SMARTFLOW_RECONCILE_FILE_INVALID",
    "SMARTFLOW_RECONCILE_FILE_MISSING",
    "SMARTFLOW_RECONCILE_UNCHANGED",
    "SMARTFLOW_RECONCILE_STREAM_INVALID",
    "SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED",
    "SMARTFLOW_RECONCILE_DOCUMENT_IN_FLIGHT",
    "SMARTFLOW_RECONCILE_DOCUMENT_INVALID",
  ]) {
    assert.notEqual(smartflowErrorMessage(code), code, code);
  }
});

test("quadro de fretes: o bloqueio da liberacao vira texto para a expedicao", () => {
  const blocked =
    "SMARTFLOW_RELEASE_BLOCKED: Falta emitir o CT-e. O pacote documental ainda não foi enviado ao motorista.";
  assert.equal(
    releaseBlockedMessage(blocked),
    "Viagem não liberada pelo SmartFlow. Falta emitir o CT-e. O pacote documental ainda não foi enviado ao motorista.",
  );
  assert.equal(releaseBlockedMessage("MANUAL_MOVE_SAME_STAGE"), null);
  assert.equal(manualMoveErrorMessage(blocked), releaseBlockedMessage(blocked));
  assert.equal(
    manualMoveErrorMessage("MANUAL_MOVE_SAME_STAGE"),
    "O frete já está nesta microetapa.",
  );
  assert.match(releaseBlockedMessage("SMARTFLOW_RELEASE_BLOCKED") ?? "", /pendências documentais/);
});

function event(
  eventType: string,
  details: Record<string, unknown>,
  extra: Partial<DocEvent> = {},
): DocEvent {
  return {
    id: "e",
    freightId: FREIGHT,
    documentId: null,
    docType: null,
    eventType,
    actorKind: "usuario",
    actorLabel: "Operadora Liberação",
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

test("timeline: eventos do pacote, da liberacao e da conciliacao", () => {
  const sent = describeDocEvent(
    event(
      "pacote.enviado",
      { versao: 2, canal: "app", itens: 2, documentos: ["DACTE 120", "DAMDFE 330"] },
      { message: "Leve a via impressa" },
    ),
  );
  assert.equal(sent.title, "Pacote documental enviado (versão 2)");
  assert.equal(
    sent.description,
    "Pelo app do motorista. Documentos: DACTE 120, DAMDFE 330. Observação: Leve a via impressa.",
  );
  assert.equal(sent.tone, "info");

  assert.equal(
    describeDocEvent(event("pacote.substituido", { versao: 1 })).title,
    "Pacote substituído (versão 1)",
  );

  const delivered = describeDocEvent(
    event(
      "pacote.entregue",
      { versao: 1, canal: "whatsapp" },
      { message: "Enviado no grupo da expedição" },
    ),
  );
  assert.equal(delivered.title, "Entrega do pacote registrada (versão 1)");
  assert.equal(delivered.description, "Canal: WhatsApp. Como foi: Enviado no grupo da expedição.");

  const viewed = describeDocEvent(
    event(
      "pacote.visualizado",
      { versao: 1, documento: "DACTE 120" },
      { actorKind: "motorista", actorLabel: "Um" },
    ),
  );
  assert.equal(viewed.title, "Motorista abriu o pacote");
  assert.equal(viewed.actor, "Motorista Um");
  assert.equal(viewed.description, "Primeiro documento aberto: DACTE 120. Versão 1 do pacote.");

  const confirmed = describeDocEvent(event("motorista.confirmou", { versao: 2, canal: "app" }));
  assert.equal(confirmed.title, "Motorista confirmou o recebimento");
  assert.equal(confirmed.tone, "success");

  const released = describeDocEvent(
    event("liberacao.liberada", { etapa: "EM_ROTA_ENTREGA", origem: "driver_app" }),
  );
  assert.equal(released.title, "Viagem liberada");
  assert.equal(
    released.description,
    "Saída para a entrega com a documentação em dia. Origem: app do motorista.",
  );

  const exception = describeDocEvent(
    event(
      "liberacao.liberada_excecao",
      {
        etapa: "EM_ROTA_ENTREGA",
        origem: "manual_override",
        autorizada_por: "Dono Liberação",
        pendencias: [
          { code: "MDFE_REJEITADO", message: "MDF-e rejeitado pela SEFAZ (611: placa)" },
        ],
      },
      { message: "Carga urgente liberada pela diretoria" },
    ),
  );
  assert.equal(exception.title, "Viagem liberada por exceção");
  assert.equal(exception.tone, "warning");
  assert.equal(
    exception.description,
    "Saída para a entrega com pendência. Autorizada por Dono Liberação. Motivo: Carga urgente liberada pela diretoria. Pendências: MDF-e rejeitado pela SEFAZ (611: placa). Origem: movimentação manual no quadro.",
  );

  const authorized = describeDocEvent(
    event(
      "liberacao.excecao_autorizada",
      { pendencias: [{ code: "X", message: "Falta emitir o MDF-e." }] },
      { message: "Motivo longo o bastante" },
    ),
  );
  assert.equal(authorized.title, "Exceção da liberação autorizada");
  assert.match(
    authorized.description ?? "",
    /Pendências cobertas: Falta emitir o MDF-e\. Vale por 4 horas/,
  );

  const reconciled = describeDocEvent(
    event(
      "conciliacao.registrada",
      {
        microetapa: "exigencia",
        fonte: "portal_oficial",
        antes: { mdfe: "exigido" },
        depois: { mdfe: "dispensado" },
        anexo: "sefaz.pdf",
      },
      { message: "Viagem municipal sem MDF-e conforme consulta" },
    ),
  );
  assert.equal(reconciled.title, "Conciliação: Exigência de documento");
  assert.equal(
    reconciled.description,
    "MDF-e: exigido → dispensado. Fonte: Portal oficial (SEFAZ ou ANTT). Motivo: Viagem municipal sem MDF-e conforme consulta. Comprovante: sefaz.pdf.",
  );
});

type Calls = { name: string; input: unknown }[];

function fakeRepo(overrides: Partial<SmartflowReleaseRepository> = {}) {
  const calls: Calls = [];
  const repo: SmartflowReleaseRepository = {
    async getTrip(freightId) {
      calls.push({ name: "getTrip", input: freightId });
      return trip();
    },
    async sendPackage(input) {
      calls.push({ name: "sendPackage", input });
      return { packageId: "p1", version: 1, channel: "app", items: 4 };
    },
    async registerDelivery(input) {
      calls.push({ name: "registerDelivery", input });
      return { packageId: "p1", version: 1, confirmedAt: "2026-12-31T14:30:00Z" };
    },
    async authorizeOverride(input) {
      calls.push({ name: "authorizeOverride", input });
      return {
        at: "",
        byLabel: "Dono",
        reason: input.reason,
        codes: [],
        blockers: [],
        expiresAt: "",
      };
    },
    async reconcile(input) {
      calls.push({ name: "reconcile", input });
      return { id: "r1" };
    },
    async uploadFile(input) {
      calls.push({
        name: "uploadFile",
        input: { path: input.path, contentType: input.contentType },
      });
    },
    async removeFile(path) {
      calls.push({ name: "removeFile", input: path });
    },
    async fileUrl(bucket, path) {
      calls.push({ name: "fileUrl", input: { bucket, path } });
      return "https://signed";
    },
    ...overrides,
  };
  return { repo, calls };
}

test("enviar pacote: observacao longa nao chega ao banco e erro do banco vira texto", async () => {
  const { repo, calls } = fakeRepo();
  const long = await sendDriverPackage(repo, { freightId: FREIGHT, note: "x".repeat(501) });
  assert.equal(long.ok, false);
  assert.equal(calls.length, 0);

  const ok = await sendDriverPackage(repo, { freightId: FREIGHT, note: "  " });
  assert.equal(ok.ok, true);
  assert.deepEqual(calls[0], { name: "sendPackage", input: { freightId: FREIGHT, note: null } });

  const failing = fakeRepo({
    async sendPackage() {
      throw new Error("SMARTFLOW_PACKAGE_UNCHANGED");
    },
  });
  const unchanged = await sendDriverPackage(failing.repo, { freightId: FREIGHT, note: "" });
  assert.deepEqual(unchanged, {
    ok: false,
    message: "O motorista já tem este pacote: nada mudou desde o último envio.",
  });
});

test("registrar entrega e excecao conferem antes e mandam o que o banco espera", async () => {
  const { repo, calls } = fakeRepo();
  const bad = await registerPackageDelivery(repo, {
    freightId: FREIGHT,
    channel: "",
    reason: "Enviado no grupo da expedição",
    occurredAt: null,
    sentAt: "2026-12-31T14:00:00Z",
  });
  assert.equal(bad.ok, false);
  assert.equal(calls.length, 0);

  const ok = await registerPackageDelivery(repo, {
    freightId: FREIGHT,
    channel: "impresso",
    reason: "  Entregue em mãos na portaria  ",
    occurredAt: "2026-12-31T14:30:00.000Z",
    sentAt: "2026-12-31T14:00:00Z",
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(calls[0]?.input, {
    freightId: FREIGHT,
    channel: "impresso",
    reason: "Entregue em mãos na portaria",
    occurredAt: "2026-12-31T14:30:00.000Z",
  });

  const short = await authorizeReleaseOverride(repo, { freightId: FREIGHT, reason: "curto" });
  assert.equal(short.ok, false);
  const fine = await authorizeReleaseOverride(repo, {
    freightId: FREIGHT,
    reason: " Carga urgente liberada pela diretoria ",
  });
  assert.equal(fine.ok, true);
  assert.deepEqual(calls[1]?.input, {
    freightId: FREIGHT,
    reason: "Carga urgente liberada pela diretoria",
  });
});

function file(name: string, type: string, size = 2048) {
  return { name, type, size } as unknown as File;
}

test("conciliacao: sobe o anexo, chama o banco e apaga o anexo se o banco recusar", async () => {
  const draft: ReconcileDraft = {
    step: "exigencia",
    source: "portal_oficial",
    occurredAt: "2026-12-31T14:00:00Z",
    reason: "Viagem municipal sem MDF-e conforme consulta",
    stream: "mdfe",
    required: false,
    hasAttachment: false,
  };
  const { repo, calls } = fakeRepo();
  const missing = await reconcileTrip(repo, trip(), {
    tenantId: TENANT,
    draft,
    file: null,
    now: NOW,
  });
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? "" : missing.message, /comprovante anexado/);
  assert.equal(calls.length, 0);

  const exe = await reconcileTrip(repo, trip(), {
    tenantId: TENANT,
    draft,
    file: file("virus.exe", "application/x-msdownload"),
    now: NOW,
  });
  assert.equal(exe.ok, false);
  assert.equal(calls.length, 0);

  const ok = await reconcileTrip(repo, trip(), {
    tenantId: TENANT,
    draft,
    file: file("sefaz.pdf", "application/pdf"),
    now: NOW,
  });
  assert.equal(ok.ok, true);
  const path = `${TENANT}/${FREIGHT}/smartflow/conciliacao/${NOW}-sefaz.pdf`;
  assert.deepEqual(calls[0], {
    name: "uploadFile",
    input: { path, contentType: "application/pdf" },
  });
  assert.deepEqual(calls[1], {
    name: "reconcile",
    input: {
      freightId: FREIGHT,
      step: "exigencia",
      input: {
        source: "portal_oficial",
        occurredAt: "2026-12-31T14:00:00.000Z",
        reason: "Viagem municipal sem MDF-e conforme consulta",
        stream: "mdfe",
        required: false,
        attachmentPath: path,
        attachmentName: "sefaz.pdf",
      },
    },
  });

  const refused = fakeRepo({
    async reconcile() {
      throw new Error("SMARTFLOW_RECONCILE_DOCUMENT_IN_FLIGHT");
    },
  });
  const inFlight = await reconcileTrip(refused.repo, trip(), {
    tenantId: TENANT,
    draft,
    file: file("sefaz.pdf", "application/pdf"),
    now: NOW,
  });
  assert.equal(inFlight.ok, false);
  assert.match(inFlight.ok ? "" : inFlight.message, /em processamento/);
  assert.deepEqual(
    refused.calls.map((call) => call.name),
    ["uploadFile", "removeFile"],
  );

  const check = await reconcileTrip(repo, trip(), {
    tenantId: TENANT,
    draft: {
      ...draft,
      step: "consulta_documento",
      documentId: "m",
      stream: "",
      required: undefined,
    },
    file: null,
    now: NOW,
  });
  assert.equal(check.ok, true);
  assert.deepEqual((calls.at(-1)?.input as { input: unknown }).input, {
    source: "portal_oficial",
    occurredAt: "2026-12-31T14:00:00.000Z",
    reason: "Viagem municipal sem MDF-e conforme consulta",
    documentId: "m",
  });
});

test("abrir arquivo do pacote: sem caminho nao chama o armazenamento", async () => {
  const { repo, calls } = fakeRepo();
  const none = await openPackageItem(repo, {
    storageBucket: "freight-documents",
    storagePath: null,
  });
  assert.equal(none.ok, false);
  assert.equal(calls.length, 0);
  const ok = await openPackageItem(repo, {
    storageBucket: "freight-documents",
    storagePath: `${TENANT}/${FREIGHT}/cte/a/dacte.pdf`,
  });
  assert.deepEqual(ok, { ok: true, value: "https://signed" });
  assert.deepEqual(calls[0]?.input, {
    bucket: "freight-documents",
    path: `${TENANT}/${FREIGHT}/cte/a/dacte.pdf`,
  });
});

test("movimentacao manual com o SmartFlow: o CT-e emitido ou dispensado vale como o anexo", () => {
  const vehicle = {
    currentFreightId: FREIGHT,
    freightStage: "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA" as const,
    status: "aguardando-confirmacao" as const,
  };
  const note = {
    id: "n",
    freightId: FREIGHT,
    kind: "nota_fiscal",
    status: "aprovado",
  } as unknown as FreightDocument;
  const target = manualTargetByCode("DELIVERY_ROUTE");
  assert.deepEqual(manualMoveRequirements(vehicle, target, [note]).missingDocuments, ["cte_mdfe"]);
  assert.deepEqual(
    manualMoveRequirements(vehicle, target, [note], { smartflowCteReady: true }).missingDocuments,
    [],
  );
  assert.equal(smartflowCteReady({ cte: "autorizado" }), true);
  assert.equal(smartflowCteReady({ cte: "encerrado" }), true);
  assert.equal(smartflowCteReady({ cte: "dispensado" }), true);
  assert.equal(smartflowCteReady({ cte: "rejeitado" }), false);
  assert.equal(smartflowCteReady({ cte: "processando" }), false);
  assert.equal(smartflowCteReady(undefined), false);
});
