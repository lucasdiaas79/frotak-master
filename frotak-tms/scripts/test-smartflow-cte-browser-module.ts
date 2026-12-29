import assert from "node:assert/strict";
import test from "node:test";

import {
  cancelCte,
  cancelReasonProblem,
  correctCte,
  emitCte,
} from "@/modules/smartflow-docs/application/cte";
import type { SmartflowCteRepository } from "@/modules/smartflow-docs/application/ports";
import { buildCteConference } from "@/modules/smartflow-docs/domain/cteMapping";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent } from "@/modules/smartflow-docs/domain/events";
import type { DocEvent } from "@/modules/smartflow-docs/domain/types";
import { cteSnapshotFromRpc } from "@/modules/smartflow-docs/infrastructure/cteRows";
import { SupabaseSmartflowCteRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowCte";
import { context, NOW, ready } from "./smartflow-cte-fixture.ts";

// CT-e no navegador (Onda 4): retrato do banco, linha do tempo, casos de uso e a chamada a rota.

const RPC = {
  freightId: "f1",
  currentId: "d2",
  canAudit: false,
  active: true,
  required: true,
  nfeReady: true,
  documents: [
    {
      id: "d1",
      status: "cancelado",
      environment: "homologacao",
      reference: "FKD1",
      cancelReason: "Frete cancelado pelo cliente",
      cancelXmlPath: "t/f1/cte/d1/cancelamento-FKD1.xml",
      metadata: { cancelamento: { situacao: "cancelado", motivo: "Frete cancelado pelo cliente" } },
      createdAt: "2026-12-30T10:00:00Z",
      updatedAt: "2026-12-30T10:00:00Z",
    },
    {
      id: "d2",
      status: "rejeitado",
      environment: "homologacao",
      reference: "FKD2",
      lastErrorCode: "539",
      lastErrorMessage: "Duplicidade de CT-e",
      lastErrorKind: "negocio",
      syncAttempts: "2",
      sentPayload: { modal: "01" },
      metadata: {
        impressao: "abc123",
        focus: { statusSefaz: "539", mensagemSefaz: "Duplicidade" },
        erros: [{ codigo: "539", mensagem: "Duplicidade de CT-e" }, { lixo: true }],
        arquivosErro: { mensagem: "HTTP 404" },
      },
      createdAt: "2026-12-30T11:00:00Z",
      updatedAt: "2026-12-30T11:00:00Z",
    },
    { id: "d3", status: "estranho" },
  ],
  attempts: [
    {
      id: "a1",
      documentId: "d2",
      operation: "emissao",
      outcome: "erro_negocio",
      status: 400,
      latencyMs: 120,
      startedAt: "2026-12-30T11:00:00Z",
    },
    { id: "a2", outcome: "invalido" },
  ],
  corrections: [
    {
      id: "c1",
      documentId: "d2",
      field: "observacao",
      label: "Observações",
      value: "Portão 2",
      status: "autorizada",
      sequence: 1,
      requestedAt: "2026-12-30T12:00:00Z",
    },
  ],
};

test("retrato: le o que o banco devolve e descarta o que nao conhece", () => {
  const snapshot = cteSnapshotFromRpc(RPC, "f1");
  assert.equal(snapshot.documents.length, 2);
  const [cancelled, rejected] = snapshot.documents;
  assert.equal(cancelled.cancel?.situacao, "cancelado");
  assert.equal(cancelled.cancelXmlPath, "t/f1/cte/d1/cancelamento-FKD1.xml");
  assert.equal(rejected.syncAttempts, 2);
  assert.deepEqual(rejected.errors, [{ codigo: "539", mensagem: "Duplicidade de CT-e" }]);
  assert.equal(rejected.sefazStatus, "539");
  assert.equal(rejected.fingerprint, "abc123");
  assert.equal(rejected.filesError, "HTTP 404");
  assert.deepEqual(rejected.sentPayload, { modal: "01" });
  assert.equal(snapshot.attempts.length, 1);
  assert.equal(snapshot.attempts[0].status, 400);
  assert.equal(snapshot.corrections[0].sequence, 1);
  assert.equal(snapshot.nfeReady, true);
  const empty = cteSnapshotFromRpc(null, "f9");
  assert.deepEqual(
    [empty.freightId, empty.currentId, empty.documents.length, empty.nfeReady, empty.active],
    ["f9", null, 0, false, true],
  );
});

function event(eventType: string, extra: Partial<DocEvent> = {}): DocEvent {
  return {
    id: eventType,
    freightId: "f1",
    documentId: "d1",
    docType: "cte",
    eventType,
    fromStatus: null,
    toStatus: null,
    message: null,
    details: {},
    actorKind: "usuario",
    actorLabel: "Operadora Emissora",
    integration: null,
    occurredAt: "2026-12-30T12:00:00Z",
    createdAt: "2026-12-30T12:00:00Z",
    ...extra,
  } as DocEvent;
}

test("linha do tempo: cada evento do CT-e tem titulo e descricao em portugues", () => {
  const authorized = describeDocEvent(
    event("cte.autorizado", {
      toStatus: "autorizado",
      fromStatus: "processando",
      details: { numero: "15", serie: "1", protocolo: "328260000000015" },
      actorKind: "integracao",
      integration: "focus_nfe",
      actorLabel: "Focus NF",
    }),
  );
  assert.equal(authorized.title, "CT-e autorizado");
  assert.match(String(authorized.description), /Número 15, série 1\. Protocolo 328260000000015\./);
  assert.equal(authorized.actor, "Integração Focus NF");
  assert.equal(authorized.tone, "success");

  const consulted = describeDocEvent(
    event("cte.consultado", { details: { situacao: "processando", mudou: false } }),
  );
  assert.equal(consulted.title, "CT-e consultado na Focus NF");
  assert.equal(consulted.description, "Situação: em processamento. Nada mudou.");

  const notice = describeDocEvent(
    event("cte.aviso_recebido", { details: { situacao: "autorizado", statusSefaz: "100" } }),
  );
  assert.match(String(notice.description), /A Focus NF avisou: autorizado\. Código SEFAZ 100\./);

  assert.equal(
    describeDocEvent(event("cte.arquivos_guardados", { message: "XML, PDF guardados" })).title,
    "Arquivos do CT-e guardados",
  );
  assert.equal(
    describeDocEvent(event("cte.cancelamento_solicitado", { message: "Frete cancelado" }))
      .description,
    "Justificativa: Frete cancelado.",
  );
  const refused = describeDocEvent(
    event("cte.cancelamento_recusado", {
      message: "Prazo de cancelamento superior ao previsto",
      details: { statusSefaz: "220" },
    }),
  );
  assert.equal(refused.title, "Cancelamento recusado pela SEFAZ");
  assert.match(String(refused.description), /Código 220\. O CT-e continua autorizado\./);
  assert.equal(describeDocEvent(event("cte.cancelamento_falhou")).tone, "warning");

  const cce = describeDocEvent(
    event("cte.carta_correcao", {
      details: { rotulo: "CEP do destinatário", valor: "40000123", numero: 2 },
    }),
  );
  assert.equal(cce.title, "Carta de correção nº 2 autorizada");
  assert.equal(cce.description, "CEP do destinatário: 40000123.");
  assert.equal(
    describeDocEvent(
      event("cte.carta_correcao_solicitada", { details: { rotulo: "Obs", valor: "x" } }),
    ).title,
    "Carta de correção pedida",
  );
  const cceRefused = describeDocEvent(
    event("cte.carta_correcao_recusada", {
      message: "Grupo inválido",
      details: { rotulo: "Obs", valor: "x" },
    }),
  );
  assert.equal(cceRefused.tone, "danger");
  assert.match(String(cceRefused.description), /Grupo inválido\./);
  assert.equal(
    describeDocEvent(event("cte.cancelado", { toStatus: "cancelado", message: "Motivo: x" })).title,
    "CT-e cancelado",
  );
});

function repository(calls: string[]): SmartflowCteRepository {
  return {
    async getCte() {
      throw new Error("nao usado");
    },
    async emit(input) {
      calls.push(`emit:${input.fingerprint}`);
      return { documentId: "d", status: "processando", reference: "R", warning: null };
    },
    async consult() {
      throw new Error("SMARTFLOW_CTE_CONSULT_TOO_SOON");
    },
    async cancel(input) {
      calls.push(`cancel:${input.reason}`);
      return { documentId: "d", status: "cancelado", refused: false, message: null };
    },
    async correct(input) {
      calls.push(`correct:${input.field}=${input.value}`);
      return { correctionId: "c", status: "autorizada", sequence: 1, message: null };
    },
    async fileUrl() {
      return "https://x";
    },
  };
}

test("casos de uso: conferem antes de chamar o servidor", async () => {
  const calls: string[] = [];
  const repo = repository(calls);
  const notReady = await emitCte(repo, {
    freightId: "f1",
    conference: buildCteConference(context(), NOW),
  });
  assert.deepEqual(notReady, {
    ok: false,
    message: smartflowErrorMessage("SMARTFLOW_CTE_NOT_READY"),
  });
  const conference = buildCteConference(ready(), NOW);
  assert.equal((await emitCte(repo, { freightId: "f1", conference })).ok, true);
  assert.deepEqual(calls, [`emit:${conference.fingerprint}`]);

  assert.ok(cancelReasonProblem("curto"));
  assert.equal(cancelReasonProblem(`  ${"a".repeat(15)}  `), null);
  assert.ok(cancelReasonProblem("a".repeat(256)));
  assert.equal((await cancelCte(repo, { documentId: "d", reason: "curto" })).ok, false);
  await cancelCte(repo, { documentId: "d", reason: "  Frete   cancelado pelo cliente " });
  assert.equal(calls.at(-1), "cancel:Frete cancelado pelo cliente");

  const blocked = await correctCte(repo, { documentId: "d", field: "valor_total", value: "1" });
  assert.equal(blocked.ok, false);
  await correctCte(repo, { documentId: "d", field: "telefone_remetente", value: "(79) 3333-1111" });
  assert.equal(calls.at(-1), "correct:telefone_remetente=7933331111");

  const { consultCte } = await import("@/modules/smartflow-docs/application/cte");
  assert.deepEqual(await consultCte(repo, "d"), {
    ok: false,
    message: smartflowErrorMessage("SMARTFLOW_CTE_CONSULT_TOO_SOON"),
  });
});

async function withFetch(
  reply: () => Response | Promise<Response>,
  run: (calls: Array<{ url: string; init: RequestInit }>) => Promise<void>,
) {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return reply();
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test("rota: Bearer da sessao, codigo conhecido, motivo exato e servidor fora", async () => {
  const repo = new SupabaseSmartflowCteRepository({} as never, async () => "sessao");
  await withFetch(
    () => Response.json({ ok: true, documentId: "d", status: "processando", reference: "R" }),
    async (calls) => {
      const result = await repo.emit({ freightId: "f1", fingerprint: "abc" });
      assert.deepEqual(result, {
        documentId: "d",
        status: "processando",
        reference: "R",
        warning: null,
      });
      assert.equal(calls[0].url, "/api/smartflow/cte/emit");
      assert.equal(
        (calls[0].init.headers as Record<string, string>).Authorization,
        "Bearer sessao",
      );
      assert.equal(calls[0].init.body, JSON.stringify({ freightId: "f1", fingerprint: "abc" }));
    },
  );
  await withFetch(
    () =>
      Response.json(
        { ok: false, code: "SMARTFLOW_CTE_IN_PROGRESS", message: "x" },
        { status: 409 },
      ),
    async () => {
      await assert.rejects(repo.consult("d"), /SMARTFLOW_CTE_IN_PROGRESS/);
    },
  );
  await withFetch(
    () =>
      Response.json(
        {
          ok: false,
          code: "SMARTFLOW_CCE_VALUE_INVALID",
          details: { problem: "O CEP tem 8 números." },
        },
        { status: 400 },
      ),
    async () => {
      await assert.rejects(
        repo.correct({ documentId: "d", field: "cep_destinatario", value: "1" }),
        /O CEP tem 8 números\./,
      );
    },
  );
  await withFetch(
    () =>
      Response.json(
        { ok: false, code: "SMARTFLOW_INTERNAL", message: "Não foi possível concluir agora." },
        { status: 500 },
      ),
    async () => {
      await assert.rejects(repo.consult("d"), /Não foi possível concluir agora\./);
    },
  );
  await withFetch(
    () => new Response("<html>502</html>", { status: 502 }),
    async () => {
      await assert.rejects(repo.consult("d"), /O servidor do FrotaK não respondeu/);
    },
  );
  await withFetch(
    () => {
      throw new TypeError("Failed to fetch");
    },
    async () => {
      await assert.rejects(repo.consult("d"), /O servidor do FrotaK não respondeu/);
    },
  );
  const noSession = new SupabaseSmartflowCteRepository({} as never, async () => null);
  await assert.rejects(noSession.consult("d"), /SMARTFLOW_SESSION_REQUIRED/);
});
