// Integracoes por cliente no Central sem banco nem rede: validacao, placas, permissoes, auditoria
// sem senha, leitura das respostas da Sascar e da resposta da sincronizacao.
// npm run test:integrations
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlatformActor } from "../src/core/domain/platform-actor.ts";
import {
  removeTenantIntegration,
  saveTenantIntegration,
  syncTenantIntegration,
  testTenantIntegration,
} from "../src/modules/integrations/application/manage-integrations.ts";
import type {
  IntegrationDeps,
  SaveIntegrationInput,
} from "../src/modules/integrations/application/ports.ts";
import {
  comparePlates,
  friendlyTrackerError,
  normalizePlate,
  validateIntegrationDraft,
  type IntegrationDraft,
  type TenantIntegration,
  type TenantIntegrations,
} from "../src/modules/integrations/domain/integrations.ts";
import { syncResultFrom } from "../src/modules/integrations/infrastructure/agent-integration-repository.ts";
import { toTenantIntegrations } from "../src/modules/integrations/infrastructure/integration-rows.ts";
import { SascarProbe } from "../src/modules/integrations/infrastructure/sascar-probe.ts";

const admin: PlatformActor = { userId: "a", email: "admin@frotak", role: "super_admin" };
const support: PlatformActor = { userId: "s", email: "sup@frotak", role: "support" };
const TENANT = "11111111-1111-4111-8111-111111111111";

function draft(patch: Partial<IntegrationDraft> = {}): IntegrationDraft {
  return {
    provider: "sascar",
    status: "active",
    wsdlUrl: "",
    user: "INTEGRACAOCLIENTE",
    password: "segredo",
    ...patch,
  };
}

function integration(patch: Partial<TenantIntegration> = {}): TenantIntegration {
  return {
    provider: "sascar",
    status: "active",
    wsdlUrl: null,
    user: "INTEGRACAOCLIENTE",
    hasPassword: true,
    credentialsUpdatedAt: null,
    credentialsUpdatedBy: null,
    lastSyncedAt: null,
    lastError: null,
    syncedAt: null,
    sync: null,
    ...patch,
  };
}

function fakeDeps(options: { current?: TenantIntegration | null; probeFails?: string } = {}) {
  const calls: string[] = [];
  const saved: SaveIntegrationInput[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const state: TenantIntegrations = {
    integrations: options.current ? [options.current] : [],
    fleet: { plates: ["OEP1D98", "ABC1234"], linked: 0, withPosition: 0, lastPositionAt: null },
  };
  const deps: IntegrationDeps = {
    repository: {
      load: async () => state,
      save: async (_tenant, input) => {
        saved.push(input);
        return state;
      },
      remove: async () => {
        calls.push("remove");
        return state;
      },
      readCredentials: async () => {
        calls.push("readCredentials");
        return options.current?.hasPassword
          ? { user: "INTEGRACAOCLIENTE", password: "gravada", wsdlUrl: null }
          : null;
      },
      syncNow: async () => {
        calls.push("sync");
        return {
          ok: true,
          message: "ok",
          trackerVehicles: 2,
          linkedVehicles: 1,
          packetsApplied: 1,
          syncedVehicles: 1,
        };
      },
    },
    probes: {
      sascar: {
        probe: async (credentials) => {
          calls.push(`probe:${credentials.user}:${credentials.password}`);
          if (options.probeFails) throw new Error(options.probeFails);
          return {
            vehicles: [
              { id: "1", plate: "OEP1D98" },
              { id: "2", plate: "IAN5585" },
            ],
            sample: null,
          };
        },
      },
    },
    audit: {
      record: async (_actor, _tenant, action, metadata) => {
        audits.push({ action, ...metadata });
      },
    },
  };
  return { deps, calls, saved, audits };
}

test("draft validation asks for what is missing", () => {
  assert.equal(validateIntegrationDraft(draft(), null), null);
  assert.equal(
    validateIntegrationDraft(draft({ user: " " }), null),
    "Informe o usuário integrador.",
  );
  assert.equal(validateIntegrationDraft(draft({ password: "" }), null), "Informe a senha.");
  assert.equal(validateIntegrationDraft(draft({ password: "" }), integration()), null);
  assert.match(
    validateIntegrationDraft(draft({ password: "", user: "OUTRO" }), integration()) ?? "",
    /trocar o usuário/,
  );
  assert.match(
    validateIntegrationDraft(draft({ wsdlUrl: "http://sem-tls/ws" }), null) ?? "",
    /https/,
  );
  assert.equal(
    validateIntegrationDraft(
      draft({ wsdlUrl: "https://sasintegra.sascar.com.br/SasIntegra/SasIntegraWSService?wsdl" }),
      null,
    ),
    null,
  );
});

test("plates compare like the TMS: only the first 7 letters and digits", () => {
  assert.equal(normalizePlate("ian5585-1"), "IAN5585");
  const result = comparePlates(["IAN5585-1", "OEP1D98", "NVJ1627"], ["OEP-1D98", "ZZZ9Z99"]);
  assert.deepEqual(result.matched, ["OEP1D98"]);
  assert.deepEqual(result.missingInTms, ["IAN5585", "NVJ1627"]);
  assert.deepEqual(result.notTracked, ["ZZZ9Z99"]);
});

test("activating tests the credentials first and never audits the password", async () => {
  const { deps, calls, saved, audits } = fakeDeps();
  const result = await saveTenantIntegration(deps, admin, TENANT, draft());
  assert.equal(calls[0], "probe:INTEGRACAOCLIENTE:segredo");
  assert.equal(result.test?.vehicles, 2);
  assert.deepEqual(result.test?.plates.matched, ["OEP1D98"]);
  assert.deepEqual(saved[0]?.credentials, { user: "INTEGRACAOCLIENTE", password: "segredo" });
  assert.equal(audits[0]?.password_changed, true);
  assert.equal(JSON.stringify(audits).includes("segredo"), false);
});

test("wrong credentials do not get saved", async () => {
  const { deps, saved, audits } = fakeDeps({
    probeFails: "Warning: user and password don't match",
  });
  await assert.rejects(
    saveTenantIntegration(deps, admin, TENANT, draft()),
    /Usuário ou senha da Sascar não conferem/,
  );
  assert.equal(saved.length, 0);
  assert.equal(audits.length, 0);
});

test("an empty password keeps the stored one, for testing and for saving", async () => {
  const { deps, calls, saved } = fakeDeps({ current: integration() });
  await testTenantIntegration(deps, admin, TENANT, draft({ password: "" }));
  assert.ok(calls.includes("probe:INTEGRACAOCLIENTE:gravada"));
  await saveTenantIntegration(deps, admin, TENANT, draft({ password: "", status: "inactive" }));
  assert.deepEqual(saved[0]?.credentials, { user: "INTEGRACAOCLIENTE" });
});

test("saving as inactive does not call the provider", async () => {
  const { deps, calls } = fakeDeps();
  const result = await saveTenantIntegration(deps, admin, TENANT, draft({ status: "inactive" }));
  assert.equal(result.test, null);
  assert.equal(calls.filter((call) => call.startsWith("probe")).length, 0);
});

test("read-only roles cannot test, save, sync or remove", async () => {
  const { deps } = fakeDeps({ current: integration() });
  await assert.rejects(testTenantIntegration(deps, support, TENANT, draft()), /consulta/);
  await assert.rejects(saveTenantIntegration(deps, support, TENANT, draft()), /consulta/);
  await assert.rejects(syncTenantIntegration(deps, support, TENANT, "sascar"), /consulta/);
  await assert.rejects(removeTenantIntegration(deps, support, TENANT, "sascar"), /consulta/);
});

test("sync needs an active integration", async () => {
  await assert.rejects(
    syncTenantIntegration(fakeDeps().deps, admin, TENANT, "sascar"),
    /ainda não configurada/,
  );
  await assert.rejects(
    syncTenantIntegration(
      fakeDeps({ current: integration({ status: "inactive" }) }).deps,
      admin,
      TENANT,
      "sascar",
    ),
    /Ative a integração/,
  );
  const { deps, calls } = fakeDeps({ current: integration() });
  const { result } = await syncTenantIntegration(deps, admin, TENANT, "sascar");
  assert.equal(result.ok, true);
  assert.ok(calls.includes("sync"));
});

test("agent rows become the screen model; unknown providers are dropped", () => {
  const state = toTenantIntegrations({
    integrations: [
      {
        provider: "sascar",
        status: "active",
        config: { wsdlUrl: "https://x/ws?wsdl" },
        lastSyncedAt: "2026-12-04T14:00:00Z",
        lastError: null,
        user: "U",
        hasPassword: true,
        credentialsUpdatedAt: null,
        credentialsUpdatedBy: "admin@frotak",
        syncedAt: null,
        syncMetadata: { source: "cron", trackerVehicles: 102, linkedVehicles: "3" },
      },
      { provider: "outro", status: "active" } as never,
    ],
    fleet: { plates: ["A"], linked: 1, withPosition: 1, lastPositionAt: null },
  });
  assert.equal(state.integrations.length, 1);
  assert.equal(state.integrations[0]?.wsdlUrl, "https://x/ws?wsdl");
  assert.equal(state.integrations[0]?.sync?.trackerVehicles, 102);
  assert.equal(state.integrations[0]?.sync?.linkedVehicles, 3);
  assert.equal(state.fleet?.linked, 1);
});

test("TMS sync answers become operator messages", () => {
  assert.match(
    syncResultFrom(200, { ok: true, stats: { linkedVehicles: 0, trackerVehicles: 102 } }).message,
    /nenhuma placa da Sascar/,
  );
  const applied = syncResultFrom(200, {
    ok: true,
    stats: { linkedVehicles: 3, syncedVehicles: 2, packetsApplied: 2, currentPositionsApplied: 1 },
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.packetsApplied, 3);
  assert.equal(syncResultFrom(202, null).ok, true);
  assert.equal(syncResultFrom(0, null).ok, false);
  assert.match(
    syncResultFrom(500, { message: "Warning: user and password don't match" }).message,
    /não conferem/,
  );
  assert.match(friendlyTrackerError("Read timed out"), /demorou/);
});

test("Sascar probe reads vehicles and the latest history point without the position queue", async () => {
  const sent: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    sent.push(init.body);
    if (init.body.includes("getVehiclesJSON")) {
      return new Response(
        '<S:Envelope><S:Body><ns0:getVehiclesJSONResponse><return>{"vehicleId":896693,"licensePlate":"OEP1D98"}</return><return>{"vehicleId":896668,"licensePlate":"IAN5585-1"}</return></ns0:getVehiclesJSONResponse></S:Body></S:Envelope>',
      );
    }
    return new Response(
      "<S:Envelope><S:Body><ns0:r><return><dataPosicao>2026-12-04T11:20:00.0</dataPosicao><latitude>-12.7</latitude><longitude>-38.4</longitude><velocidade>10</velocidade><cidade>Candeias</cidade><uf>BA</uf></return><return><dataPosicao>2026-12-04T11:25:44.0</dataPosicao><latitude>-12.718665</latitude><longitude>-38.48168833333333</longitude><velocidade>0</velocidade><cidade>Candeias</cidade><uf>BA</uf></return></ns0:r></S:Body></S:Envelope>",
    );
  }) as typeof fetch;
  try {
    const result = await new SascarProbe().probe({ user: "U", password: "P&<", wsdlUrl: null }, [
      "IAN5585",
    ]);
    assert.equal(result.vehicles.length, 2);
    assert.equal(result.sample?.plate, "IAN5585");
    assert.equal(result.sample?.recordedAt, "2026-12-04T11:25:44-03:00");
    assert.equal(result.sample?.city, "Candeias");
    assert.ok(sent[0]?.includes("<password>P&amp;&lt;</password>"));
    assert.ok(sent[1]?.includes("<idVeiculo>896668</idVeiculo>"));
    assert.equal(
      sent.some((body) => /PositionPacketWithLicensePlate|PacotePosicoes>/.test(body)),
      false,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("Sascar fault text reaches the operator in Portuguese", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      "<S:Envelope><S:Body><ns0:Fault><faultcode>ns0:Server</faultcode><faultstring>Warning: Warning: user and password don't match</faultstring></ns0:Fault></S:Body></S:Envelope>",
      { status: 500 },
    )) as typeof fetch;
  try {
    const { deps } = fakeDeps();
    deps.probes.sascar = new SascarProbe();
    await assert.rejects(
      testTenantIntegration(deps, admin, TENANT, draft()),
      /Usuário ou senha da Sascar não conferem/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
