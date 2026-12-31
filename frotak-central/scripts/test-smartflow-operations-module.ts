// Ativação conferida e monitoramento do SmartFlow no Central (Onda 8, demandas 44 e 46, D81 a
// D83), sem banco: textos e regras da tela, leitura do formato do banco, casos de uso com
// permissão e auditoria, a regra do painel de módulos e os adaptadores (RPC e agente).
// npm run test:smartflow-operations
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformActor } from "../src/core/domain/platform-actor.ts";
import { isDomainError } from "../src/core/domain/domain-error.ts";
import {
  activationElsewhere,
  planModuleChange,
} from "../src/modules/entitlements/domain/entitlements.ts";
import {
  activateSmartflow,
  deactivateSmartflow,
  loadMonitor,
  resolveSmartflowAlert,
  traceSmartflow,
} from "../src/modules/smartflow-fiscal/application/manage-operations.ts";
import type {
  OperationsAuditAction,
  OperationsDeps,
} from "../src/modules/smartflow-fiscal/application/ports.ts";
import {
  activationResultMessage,
  activationView,
  deactivationResultMessage,
  alertResolutionText,
  formatMs,
  isMonitorWindow,
  normalizeTraceQuery,
  operationLabel,
  OPERATION_LABEL,
  outcomeTone,
  shortId,
  stageLabel,
  statsView,
  traceDocumentLabel,
  traceDocumentTone,
  type ActivationReport,
  type MonitorStats,
  type SmartflowAlert,
} from "../src/modules/smartflow-fiscal/domain/operations.ts";
import { fiscalDomainError } from "../src/modules/smartflow-fiscal/infrastructure/fiscal-rows.ts";
import {
  AgentOperationsRepository,
  CentralModuleRecord,
  SupabaseOperationsRepository,
} from "../src/modules/smartflow-fiscal/infrastructure/operations-repositories.ts";
import {
  toActivationOutcome,
  toMonitorSnapshot,
  toTraceResult,
} from "../src/modules/smartflow-fiscal/infrastructure/operations-rows.ts";

const admin: PlatformActor = { userId: "a", email: "admin@frotak", role: "super_admin" };
const support: PlatformActor = { userId: "s", email: "sup@frotak", role: "support" };
const TENANT = "11111111-1111-4111-8111-111111111111";
const ALERT = "22222222-2222-4222-8222-222222222222";
const migration = readFileSync(
  new URL("../../supabase/migrations/202612310003_smartflow_operations.sql", import.meta.url),
  "utf8",
);

function report(patch: Partial<ActivationReport> = {}): ActivationReport {
  return {
    moduleEnabled: false,
    ready: true,
    problems: [],
    warnings: [],
    alertRecipients: 2,
    legacyFreights: 0,
    pendingLegacy: [],
    ...patch,
  };
}

function stats(patch: Partial<MonitorStats> = {}): MonitorStats {
  return {
    provider: "focus_nfe",
    docType: "cte",
    operation: "emissao",
    total: 10,
    success: 8,
    pending: 1,
    business: 0,
    technical: 1,
    p50: 850,
    p95: 2400,
    max: 3100,
    lastAt: "2026-12-31T12:00:00Z",
    ...patch,
  };
}

async function rejects(work: () => Promise<unknown>, code: string, text?: RegExp) {
  await assert.rejects(work, (error: unknown) => {
    assert.ok(isDomainError(error), `esperava DomainError, veio ${String(error)}`);
    assert.equal(error.code, code);
    if (text) assert.match(error.message, text);
    return true;
  });
}

type Call = { kind: string; args: unknown[] };

function fakeDeps(state: { report: ActivationReport; products?: string[] | null }) {
  const calls: Call[] = [];
  const deps: OperationsDeps = {
    repository: {
      async activation() {
        calls.push({ kind: "activation", args: [] });
        return state.report;
      },
      async activate(tenantId, actor) {
        calls.push({ kind: "activate", args: [tenantId, actor] });
        const marked = state.report.moduleEnabled ? 0 : state.report.pendingLegacy.length;
        const activated = !state.report.moduleEnabled;
        state.report = {
          ...state.report,
          moduleEnabled: true,
          legacyFreights: state.report.legacyFreights + marked,
          pendingLegacy: [],
        };
        return { ...state.report, activated, legacyMarked: marked };
      },
      async deactivate(tenantId, actor) {
        calls.push({ kind: "deactivate", args: [tenantId, actor] });
        state.report = { ...state.report, moduleEnabled: false };
        return { ...state.report, deactivated: true };
      },
      async monitor(tenantId, hours) {
        calls.push({ kind: "monitor", args: [tenantId, hours] });
        return toMonitorSnapshot({ hours });
      },
      async trace(tenantId, query) {
        calls.push({ kind: "trace", args: [tenantId, query] });
        return toTraceResult({ query });
      },
      async resolveAlert(tenantId, alertId, actor) {
        calls.push({ kind: "resolve", args: [tenantId, alertId, actor] });
      },
    },
    catalog: {
      async modules() {
        calls.push({ kind: "catalog.modules", args: [] });
        return state.products === null
          ? null
          : { products: state.products ?? ["tms"], modules: ["fleet_core"] };
      },
      async setSmartflow(tenantId, enabled, actorUserId) {
        calls.push({ kind: "catalog.set", args: [tenantId, enabled, actorUserId] });
      },
    },
    audit: {
      async record(actor, tenantId, action: OperationsAuditAction, metadata) {
        calls.push({ kind: `audit.${action}`, args: [actor.email, tenantId, metadata] });
      },
    },
  };
  return { deps, calls, kinds: () => calls.map((call) => call.kind) };
}

test("textos e regras da tela: janela, busca, operação, taxa e tempo", () => {
  assert.equal(isMonitorWindow(24), true);
  assert.equal(isMonitorWindow(168), true);
  assert.equal(isMonitorWindow(48), false);
  assert.equal(isMonitorWindow("24"), false);

  assert.equal(normalizeTraceQuery("  ab "), null);
  assert.equal(normalizeTraceQuery(" ABC1D23 "), "ABC1D23");
  assert.equal(normalizeTraceQuery("x".repeat(121)), null);
  assert.equal(normalizeTraceQuery("abc\u0000def"), null);

  assert.equal(operationLabel("emissao", "cte"), "CT-e · Emissão");
  assert.equal(operationLabel("encerramento", "mdfe"), "MDF-e · Encerramento");
  assert.equal(operationLabel("declaracao", null), "Declaração do CIOT");
  assert.equal(operationLabel("operacao_nova", null), "operacao nova");
  assert.equal(operationLabel(null), "-");

  // Toda operação que o TMS grava nas tentativas tem texto (Ondas 4 a 6).
  for (const operation of [
    "emissao",
    "consulta",
    "cancelamento",
    "carta_correcao",
    "arquivos",
    "aviso",
    "encerramento",
    "validacao_transportador",
    "validacao_frota",
    "declaracao",
    "retificacao",
  ]) {
    assert.ok(OPERATION_LABEL[operation], `sem texto para ${operation}`);
  }

  const healthy = statsView(stats({ total: 20, success: 19, technical: 1, pending: 0 }));
  assert.equal(healthy.rate, 95);
  assert.equal(healthy.tone, "success");
  assert.equal(healthy.rateLabel, "95% respondidas");
  assert.equal(healthy.latency, "850 ms mediana · 2,4 s p95 · 3,1 s máx.");
  assert.equal(
    statsView(stats({ total: 10, success: 8, pending: 0, technical: 2 })).tone,
    "warning",
  );
  assert.equal(
    statsView(stats({ total: 10, success: 5, pending: 0, technical: 5 })).tone,
    "danger",
  );
  const empty = statsView(stats({ total: 0, success: 0, pending: 0, technical: 0, p50: null }));
  assert.equal(empty.rate, null);
  assert.equal(empty.rateLabel, "sem chamadas");
  assert.equal(empty.latency, "-");
  // Recusa da Focus ou da ANTT é resposta: não derruba a taxa.
  assert.equal(
    statsView(stats({ total: 4, success: 1, pending: 0, business: 3, technical: 0 })).rate,
    100,
  );

  assert.equal(formatMs(null), "-");
  assert.equal(formatMs(999), "999 ms");
  assert.equal(formatMs(19000), "19 s");
  assert.equal(shortId("0f8e2a6c-1111-4111-8111-111111111111"), "0f8e2a6c");
  assert.equal(stageLabel("NOTA_EM_CONFERENCIA"), "Nota em conferência");
  assert.equal(stageLabel(null), "-");
  assert.equal(outcomeTone("sucesso"), "success");
  assert.equal(outcomeTone("pendente"), "warning");
  assert.equal(outcomeTone("erro_tecnico"), "danger");
  assert.equal(
    traceDocumentLabel({
      id: "d",
      docType: "ciot",
      status: "gerado",
      number: null,
      accessKey: null,
      ciotCode: "260000000503",
      reference: null,
    }),
    "CIOT 260000000503 · gerado",
  );
  assert.equal(
    traceDocumentLabel({
      id: "d",
      docType: "cte",
      status: "processando",
      number: "123",
      accessKey: null,
      ciotCode: null,
      reference: "r",
    }),
    "CT-e 123 · em processamento",
  );
  assert.equal(traceDocumentTone("autorizado"), "success");
  assert.equal(traceDocumentTone("rejeitado"), "danger");
  assert.equal(traceDocumentTone("contingencia"), "warning");
  assert.equal(traceDocumentTone("cancelado"), "neutral");
});

test("ativação na tela: pendência trava, aviso não, e o resultado conta o fluxo antigo", () => {
  assert.equal(
    activationView(report({ problems: [{ code: "FOCUS", message: "m" }] })).state,
    "bloqueado",
  );
  const ready = activationView(report({ warnings: [{ code: "HOMOLOGACAO", message: "m" }] }));
  assert.equal(ready.state, "pronto");
  assert.match(ready.hint, /avisos/);
  assert.equal(activationView(report()).hint, "Tudo conferido. O SmartFlow pode ser ligado.");
  const on = activationView(report({ moduleEnabled: true, legacyFreights: 2 }));
  assert.equal(on.state, "ligado");
  // A contagem do fluxo antigo fica na linha da ativação, não repete no resumo.
  assert.equal(on.hint, "Os fretes novos seguem o SmartFlow.");

  assert.equal(
    activationResultMessage({ ...report(), activated: true, legacyMarked: 0 }),
    "SmartFlow ligado. Os fretes novos já seguem o SmartFlow.",
  );
  assert.equal(
    activationResultMessage({ ...report(), activated: true, legacyMarked: 1 }),
    "SmartFlow ligado. 1 frete em andamento termina no fluxo antigo.",
  );
  assert.equal(
    activationResultMessage({ ...report(), activated: true, legacyMarked: 3 }),
    "SmartFlow ligado. 3 fretes em andamento terminam no fluxo antigo.",
  );
  assert.equal(
    activationResultMessage({ ...report(), activated: false }),
    "O SmartFlow já estava ligado.",
  );
  assert.equal(
    deactivationResultMessage({ ...report(), deactivated: true, freightsNotified: 2 }),
    "SmartFlow desligado. Os documentos emitidos continuam nos fretes. 2 fretes em andamento receberam o aviso na timeline.",
  );
  assert.equal(
    deactivationResultMessage({ ...report(), deactivated: true, freightsNotified: 0 }),
    "SmartFlow desligado. Os documentos emitidos continuam nos fretes.",
  );
  assert.equal(
    deactivationResultMessage({ ...report(), deactivated: false }),
    "O SmartFlow já estava desligado.",
  );

  const open: SmartflowAlert = {
    id: ALERT,
    code: "integracao_falhando",
    severity: "critico",
    provider: "focus_nfe",
    message: "m",
    occurrences: 3,
    notified: 2,
    openedAt: "2026-12-31T10:00:00Z",
    lastSeenAt: "2026-12-31T10:05:00Z",
    resolvedAt: null,
    resolvedBy: null,
    resolution: null,
    plate: null,
  };
  assert.equal(alertResolutionText(open), null);
  assert.equal(
    alertResolutionText({ ...open, resolvedAt: "x", resolution: "manual", resolvedBy: "sup@f" }),
    "Encerrado à mão por sup@f",
  );
  assert.match(
    alertResolutionText({ ...open, resolvedAt: "x", resolution: "automatico" }) ?? "",
    /sozinho/,
  );
});

test("formato do banco: números em texto, linhas quebradas ficam de fora", () => {
  const outcome = toActivationOutcome({
    moduleEnabled: true,
    ready: true,
    problems: [{ code: "EMITENTE", message: "Grave a empresa." }, { message: "sem código" }],
    warnings: "lixo",
    alertRecipients: "2",
    legacyFreights: 3,
    pendingLegacy: [{ freightId: "f1", plate: "ABC1D23", stage: "AGUARDANDO_NOTA" }, {}],
    activated: true,
    legacyMarked: "3",
    freightsNotified: "4",
  });
  assert.equal(outcome.freightsNotified, 4);
  assert.deepEqual(outcome.problems, [{ code: "EMITENTE", message: "Grave a empresa." }]);
  assert.deepEqual(outcome.warnings, []);
  assert.equal(outcome.alertRecipients, 2);
  assert.equal(outcome.legacyMarked, 3);
  assert.equal(outcome.activated, true);
  assert.equal(outcome.deactivated, undefined);
  assert.deepEqual(outcome.pendingLegacy, [
    { freightId: "f1", plate: "ABC1D23", stage: "AGUARDANDO_NOTA" },
  ]);

  const snapshot = toMonitorSnapshot({
    hours: 168,
    since: "s",
    generatedAt: "g",
    moduleEnabled: true,
    providers: [{ provider: "antt", total: 4, technical: 4, p50: null }],
    operations: [
      {
        provider: "focus_nfe",
        docType: "mdfe",
        operation: "encerramento",
        total: "2",
        p95: "30000",
      },
      { total: 1 },
    ],
    alerts: [
      {
        id: ALERT,
        code: "documento_parado",
        severity: "aviso",
        message: "m",
        occurrences: 1,
        notified: 2,
        openedAt: "o",
        lastSeenAt: "l",
        resolution: "estranho",
      },
      { code: "sem id" },
    ],
    failures: [{ id: "t1", outcome: "erro_tecnico", latencyMs: 15000, httpStatus: 503 }],
  });
  assert.equal(snapshot.hours, 168);
  assert.equal(snapshot.providers[0].p50, null);
  assert.equal(snapshot.operations.length, 1);
  assert.equal(snapshot.operations[0].docType, "mdfe");
  assert.equal(snapshot.operations[0].total, 2);
  assert.equal(snapshot.operations[0].p95, 30000);
  assert.equal(snapshot.alerts.length, 1);
  assert.equal(snapshot.alerts[0].resolution, null);
  assert.equal(snapshot.failures[0].httpStatus, 503);
  assert.equal(toMonitorSnapshot(null).hours, 24);

  const trace = toTraceResult({
    query: "ABC1D23",
    freights: [
      {
        freightId: "f1",
        plate: "ABC1D23",
        lifecycle: "active",
        documents: [{ id: "d1", docType: "cte", status: "autorizado" }, { docType: "x" }],
      },
    ],
    attempts: [{ id: "t1", correlationId: "c" }, {}],
  });
  assert.equal(trace.freights[0].documents.length, 1);
  assert.equal(trace.attempts.length, 1);
  assert.equal(trace.attempts[0].correlationId, "c");
});

test("erros do banco viram mensagem e tipo certos", () => {
  const blocked = fiscalDomainError("ERROR: SMARTFLOW_ACTIVATION_BLOCKED:EMITENTE,FOCUS");
  assert.equal(blocked?.code, "RULE_VIOLATION");
  assert.match(blocked?.message ?? "", /resolva as pendências/);
  const gone = fiscalDomainError("SMARTFLOW_ALERT_NOT_FOUND");
  assert.equal(gone?.code, "NOT_FOUND");
  assert.equal(gone?.message, "Este alerta já foi encerrado.");
  assert.equal(fiscalDomainError("SMARTFLOW_TRACE_QUERY_INVALID")?.code, "INVALID_INPUT");
  assert.equal(fiscalDomainError("SMARTFLOW_TENANT_NOT_FOUND")?.code, "NOT_FOUND");
  // Os códigos de erro novos da migration estão no texto do Central.
  for (const code of migration.matchAll(/'(SMARTFLOW_[A-Z_]+)/g)) {
    if (
      [
        "SMARTFLOW_LEGACY_FLOW",
        "SMARTFLOW_RELEASE_BLOCKED",
        "SMARTFLOW_FREIGHT_NOT_FOUND",
      ].includes(code[1])
    ) {
      continue; // erros do TMS, não da aba Fiscal
    }
    const known = fiscalDomainError(code[1]);
    assert.ok(known, `sem mensagem para ${code[1]}`);
    assert.notEqual(known.message, "O banco do cliente recusou a configuração.", code[1]);
  }
});

test("ligar: só operador, com o TMS, sem pendência; auditoria antes de mudar", async () => {
  const blocked = fakeDeps({
    report: report({ problems: [{ code: "EMITENTE", message: "Grave a empresa emitente." }] }),
  });
  await rejects(() => activateSmartflow(blocked.deps, support, TENANT), "FORBIDDEN");
  assert.deepEqual(blocked.kinds(), []);
  await rejects(
    () => activateSmartflow(blocked.deps, admin, TENANT),
    "RULE_VIOLATION",
    /Grave a empresa emitente/,
  );
  assert.deepEqual(blocked.kinds(), ["catalog.modules", "activation"]);

  const noTms = fakeDeps({ report: report(), products: [] });
  await rejects(() => activateSmartflow(noTms.deps, admin, TENANT), "RULE_VIOLATION", /TMS/);
  const missing = fakeDeps({ report: report(), products: null });
  await rejects(() => activateSmartflow(missing.deps, admin, TENANT), "NOT_FOUND");

  const ready = fakeDeps({
    report: report({
      warnings: [{ code: "HOMOLOGACAO", message: "m" }],
      pendingLegacy: [
        { freightId: "f1", plate: "ABC1D23", stage: null },
        { freightId: "f2", plate: "DEF4G56", stage: null },
      ],
    }),
  });
  const outcome = await activateSmartflow(ready.deps, admin, TENANT);
  assert.equal(outcome.activated, true);
  assert.equal(outcome.legacyMarked, 2);
  assert.deepEqual(ready.kinds(), [
    "catalog.modules",
    "activation",
    "audit.smartflow_activated",
    "activate",
    "catalog.set",
  ]);
  const audit = ready.calls.find((call) => call.kind === "audit.smartflow_activated");
  assert.deepEqual(audit?.args, [
    "admin@frotak",
    TENANT,
    { legacy_pending: 2, warnings: ["HOMOLOGACAO"] },
  ]);
  assert.deepEqual(ready.calls.find((call) => call.kind === "activate")?.args, [
    TENANT,
    "Equipe FrotaK",
  ]);
  assert.deepEqual(ready.calls.find((call) => call.kind === "catalog.set")?.args, [
    TENANT,
    true,
    "a",
  ]);

  // Já ligado: nada novo na auditoria, o catálogo confirma o mesmo estado.
  ready.calls.length = 0;
  const again = await activateSmartflow(ready.deps, admin, TENANT);
  assert.equal(again.activated, false);
  assert.deepEqual(ready.kinds(), ["catalog.modules", "activation", "activate", "catalog.set"]);
});

test("desligar não apaga nada e só audita quando estava ligado", async () => {
  const on = fakeDeps({ report: report({ moduleEnabled: true, legacyFreights: 2 }) });
  await rejects(() => deactivateSmartflow(on.deps, support, TENANT), "FORBIDDEN");
  const outcome = await deactivateSmartflow(on.deps, admin, TENANT);
  assert.equal(outcome.deactivated, true);
  assert.equal(outcome.legacyFreights, 2);
  assert.deepEqual(on.kinds(), [
    "activation",
    "audit.smartflow_deactivated",
    "deactivate",
    "catalog.set",
  ]);
  // O cliente vê "Equipe FrotaK" no histórico; o e-mail fica na auditoria.
  assert.deepEqual(on.calls.find((call) => call.kind === "deactivate")?.args, [
    TENANT,
    "Equipe FrotaK",
  ]);
  assert.equal(
    on.calls.find((call) => call.kind === "audit.smartflow_deactivated")?.args[0],
    "admin@frotak",
  );
  assert.deepEqual(on.calls.find((call) => call.kind === "catalog.set")?.args, [
    TENANT,
    false,
    "a",
  ]);
  on.calls.length = 0;
  await deactivateSmartflow(on.deps, admin, TENANT);
  assert.deepEqual(on.kinds(), ["activation", "deactivate", "catalog.set"]);
});

test("monitoramento, busca e encerrar alerta: entrada conferida antes do banco", async () => {
  const fake = fakeDeps({ report: report() });
  await rejects(() => loadMonitor(fake.deps, TENANT, 48), "INVALID_INPUT", /24 horas ou 7 dias/);
  assert.equal((await loadMonitor(fake.deps, TENANT, 168)).hours, 168);
  // Leitura: o suporte também vê.
  await rejects(() => traceSmartflow(fake.deps, TENANT, " a "), "INVALID_INPUT", /3 a 120/);
  assert.equal((await traceSmartflow(fake.deps, TENANT, "  ABC1D23  ")).query, "ABC1D23");

  await rejects(() => resolveSmartflowAlert(fake.deps, support, TENANT, ALERT), "FORBIDDEN");
  await rejects(() => resolveSmartflowAlert(fake.deps, admin, TENANT, "1; drop"), "INVALID_INPUT");
  fake.calls.length = 0;
  assert.deepEqual(await resolveSmartflowAlert(fake.deps, admin, TENANT, ALERT), { ok: true });
  assert.deepEqual(fake.kinds(), ["audit.smartflow_alert_resolved", "resolve"]);
  assert.deepEqual(fake.calls[1].args, [TENANT, ALERT, "admin@frotak"]);
});

test("painel de módulos: o SmartFlow não liga por lá, mas desliga", () => {
  const off = { products: ["tms" as const], modules: ["fleet_core" as const] };
  assert.throws(
    () => planModuleChange(off, "smartflow_docs", true),
    (error: unknown) =>
      isDomainError(error) && error.code === "RULE_VIOLATION" && /aba Fiscal/.test(error.message),
  );
  const on = {
    products: ["tms" as const],
    modules: ["fleet_core" as const, "smartflow_docs" as const],
  };
  assert.deepEqual(planModuleChange(on, "smartflow_docs", false), [
    { kind: "module", code: "smartflow_docs", enabled: false },
  ]);
  assert.deepEqual(planModuleChange(on, "smartflow_docs", true), []);
  assert.equal(activationElsewhere("fleet_core"), null);
  assert.match(activationElsewhere("smartflow_docs") ?? "", /Ativação/);
});

type RpcCall = { name: string; args: Record<string, unknown> };

function fakeSupabase(reply: (call: RpcCall) => { data?: unknown; error?: { message: string } }) {
  const calls: RpcCall[] = [];
  const client = {
    async rpc(name: string, args: Record<string, unknown>) {
      const call = { name, args };
      calls.push(call);
      const result = reply(call);
      return { data: result.data ?? null, error: result.error ?? null };
    },
    from(table: string) {
      assert.equal(table, "client_databases");
      return {
        select: () => ({
          eq: (_column: string, tenantId: string) => ({
            maybeSingle: async () => ({
              data: tenantId === TENANT ? { slug: "sf-teste" } : null,
              error: null,
            }),
          }),
        }),
      };
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

test("banco único: cada função com o operador, e os erros traduzidos", async () => {
  const fake = fakeSupabase(({ name }) => {
    if (name === "smartflow_admin_activate") {
      return { error: { message: "SMARTFLOW_ACTIVATION_BLOCKED:FOCUS" } };
    }
    if (name === "smartflow_admin_deactivate") return { error: { message: "ACTOR_FORBIDDEN" } };
    if (name === "smartflow_admin_resolve_alert") {
      return { error: { message: "SMARTFLOW_ALERT_NOT_FOUND" } };
    }
    return { data: { hours: 24, query: "x", moduleEnabled: true } };
  });
  const repository = new SupabaseOperationsRepository(fake.client, "op-1");
  assert.equal((await repository.activation(TENANT)).moduleEnabled, true);
  await rejects(() => repository.activate(TENANT, "admin@frotak"), "RULE_VIOLATION");
  await rejects(() => repository.deactivate(TENANT, "admin@frotak"), "FORBIDDEN");
  await repository.monitor(TENANT, 168);
  await repository.trace(TENANT, "ABC1D23");
  await rejects(() => repository.resolveAlert(TENANT, ALERT, "admin@frotak"), "NOT_FOUND");
  assert.deepEqual(fake.calls, [
    { name: "smartflow_admin_activation", args: { p_tenant_id: TENANT } },
    {
      name: "smartflow_admin_activate",
      args: { p_tenant_id: TENANT, p_actor: "admin@frotak", p_actor_user_id: "op-1" },
    },
    {
      name: "smartflow_admin_deactivate",
      args: { p_tenant_id: TENANT, p_actor: "admin@frotak", p_actor_user_id: "op-1" },
    },
    { name: "smartflow_admin_monitor", args: { p_tenant_id: TENANT, p_hours: 168 } },
    { name: "smartflow_admin_trace", args: { p_tenant_id: TENANT, p_query: "ABC1D23" } },
    {
      name: "smartflow_admin_resolve_alert",
      args: { p_tenant_id: TENANT, p_alert_id: ALERT, p_actor: "admin@frotak" },
    },
  ]);
});

test("catálogo: banco por cliente espelha na ficha; banco único não grava duas vezes", async () => {
  const writes: unknown[] = [];
  const central = {
    async findByTenant(tenantId: string) {
      return tenantId === TENANT
        ? { products: ["tms" as const], modules: ["fleet_core" as const] }
        : null;
    },
    async setModule(input: unknown) {
      writes.push(input);
    },
  };
  assert.deepEqual(await new CentralModuleRecord(central, false).modules(TENANT), {
    products: ["tms"],
    modules: ["fleet_core"],
  });
  assert.equal(await new CentralModuleRecord(central, false).modules(ALERT), null);
  await new CentralModuleRecord(central, false).setSmartflow(TENANT, true, "op-1");
  assert.deepEqual(writes, []);
  await new CentralModuleRecord(central, true).setSmartflow(TENANT, false, "op-1");
  assert.deepEqual(writes, [
    { tenantId: TENANT, module: "smartflow_docs", enabled: false, actorUserId: "op-1" },
  ]);
});

test("banco por cliente: caminhos do agente, busca codificada e erro do banco traduzido", async () => {
  const seen: Array<{ method: string; url: string; body: unknown }> = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      seen.push({
        method: request.method ?? "",
        url: request.url ?? "",
        body: raw ? JSON.parse(raw) : null,
      });
      response.setHeader("Content-Type", "application/json");
      if (request.url?.endsWith("/activate")) {
        response.statusCode = 400;
        response.end(
          JSON.stringify({
            code: "SMARTFLOW_ACTIVATION_BLOCKED",
            message: "SMARTFLOW_ACTIVATION_BLOCKED:EMITENTE",
          }),
        );
        return;
      }
      response.end(JSON.stringify({ hours: 168, query: "a b", moduleEnabled: false, ok: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previous = { url: process.env.FROTAK_AGENT_URL, token: process.env.FROTAK_AGENT_TOKEN };
  process.env.FROTAK_AGENT_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.FROTAK_AGENT_TOKEN = "t";
  const errors = console.error;
  console.error = () => {};
  try {
    const repository = new AgentOperationsRepository(fakeSupabase(() => ({})).client);
    await repository.activation(TENANT);
    await rejects(() => repository.activate(TENANT, "admin@frotak"), "RULE_VIOLATION");
    await repository.deactivate(TENANT, "admin@frotak");
    assert.equal((await repository.monitor(TENANT, 168)).hours, 168);
    await repository.trace(TENANT, "a b&c=1");
    await repository.resolveAlert(TENANT, ALERT, "admin@frotak");
    await rejects(
      () => repository.activation("33333333-3333-4333-8333-333333333333"),
      "NOT_FOUND",
      /Banco deste cliente/,
    );
  } finally {
    console.error = errors;
    process.env.FROTAK_AGENT_URL = previous.url;
    process.env.FROTAK_AGENT_TOKEN = previous.token;
    if (previous.url === undefined) delete process.env.FROTAK_AGENT_URL;
    if (previous.token === undefined) delete process.env.FROTAK_AGENT_TOKEN;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.deepEqual(seen, [
    { method: "GET", url: "/clients/sf-teste/smartflow/activation", body: null },
    {
      method: "POST",
      url: "/clients/sf-teste/smartflow/activate",
      body: { actor: "admin@frotak" },
    },
    {
      method: "POST",
      url: "/clients/sf-teste/smartflow/deactivate",
      body: { actor: "admin@frotak" },
    },
    { method: "GET", url: "/clients/sf-teste/smartflow/monitor?hours=168", body: null },
    { method: "GET", url: "/clients/sf-teste/smartflow/trace?q=a%20b%26c%3D1", body: null },
    {
      method: "POST",
      url: `/clients/sf-teste/smartflow/alerts/${ALERT}/resolve`,
      body: { actor: "admin@frotak" },
    },
  ]);
});
