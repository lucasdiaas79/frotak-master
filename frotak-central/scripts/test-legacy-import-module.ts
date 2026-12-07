// Migracao do servidor antigo no Central sem banco nem rede: arquivo aceito, sugestao da empresa,
// relatorio, permissoes, auditoria sem conteudo e o caminho ate o agente.
// npm run test:legacy-import
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlatformActor } from "../src/core/domain/platform-actor.ts";
import {
  applyLegacyImport,
  discardLegacyImport,
  getLegacyImport,
  startLegacyImport,
  uploadLegacyChunk,
} from "../src/modules/legacy-import/application/manage-legacy-import.ts";
import type {
  LegacyImportDeps,
  LegacyImportGateway,
} from "../src/modules/legacy-import/application/ports.ts";
import {
  LEGACY_CHUNK_BYTES,
  formatBytes,
  suggestLegacyTenant,
  summarizeResult,
  uploadPercent,
  validateDumpFile,
  type LegacyImportJob,
  type LegacyTenant,
} from "../src/modules/legacy-import/domain/legacy-import.ts";
import { AgentLegacyImportGateway } from "../src/modules/legacy-import/infrastructure/agent-legacy-import-gateway.ts";
import { toLegacyImportJob } from "../src/modules/legacy-import/infrastructure/legacy-import-rows.ts";

const admin: PlatformActor = { userId: "a", email: "admin@frotak", role: "super_admin" };
const operator: PlatformActor = { userId: "o", email: "ops@frotak", role: "operations" };
const TENANT = "11111111-1111-4111-8111-111111111111";
const IMPORT = "0123456789abcdef0123456789abcdef";

function legacy(partial: Partial<LegacyTenant>): LegacyTenant {
  return {
    id: "x",
    slug: null,
    name: "X",
    cnpj: null,
    status: "active",
    counts: {},
    users: 0,
    ...partial,
  };
}

const tenants = [
  legacy({
    id: "t1",
    slug: "central-trans",
    name: "Central Transportes",
    cnpj: "12.345.678/0001-90",
  }),
  legacy({ id: "t2", slug: "jo", name: "JO Transportes Ltda", cnpj: null }),
  legacy({ id: "t3", slug: "outra", name: "São João Logística", cnpj: "98765432000100" }),
];

function job(partial: Partial<LegacyImportJob> = {}): LegacyImportJob {
  return {
    id: IMPORT,
    status: "analyzed",
    stage: null,
    fileName: "antigo.sql.gz",
    size: 10,
    received: 10,
    createdAt: null,
    updatedAt: null,
    actor: null,
    error: null,
    analysis: {
      format: "gzip",
      tenants,
      tables: 3,
      rows: 9,
      usersInFile: 2,
      warnings: [],
      seconds: 1,
    },
    result: null,
    legacyTenantId: null,
    legacyTenantName: null,
    ...partial,
  };
}

function fakeDeps(current: LegacyImportJob | null = job()) {
  const calls: string[] = [];
  const audits: Array<{ action: string; metadata: Record<string, unknown> }> = [];
  const gateway: LegacyImportGateway = {
    current: async () => current,
    start: async (_tenant, input) => {
      calls.push(`start ${input.fileName} ${input.size} ${input.actor}`);
      return job({ status: "uploading", received: 0, analysis: null });
    },
    upload: async (_tenant, _id, offset, bytes) => {
      calls.push(`upload ${offset} ${bytes.length}`);
      return { received: offset + bytes.length };
    },
    analyze: async () => {
      calls.push("analyze");
      return job({ status: "analyzing" });
    },
    apply: async (_tenant, _id, legacyTenantId, actor) => {
      calls.push(`apply ${legacyTenantId} ${actor}`);
      return job({ status: "applying" });
    },
    discard: async () => {
      calls.push("discard");
    },
  };
  const deps: LegacyImportDeps = {
    gateway,
    audit: {
      record: async (_actor, _tenant, action, metadata) => {
        calls.push(`audit ${action}`);
        audits.push({ action, metadata });
      },
    },
  };
  return { deps, calls, audits };
}

test("arquivo aceito: sql, sql.gz e dump; vazio, outro formato e grande demais nao", () => {
  assert.equal(validateDumpFile("antigo.sql", 10), null);
  assert.equal(validateDumpFile("ANTIGO.SQL.GZ", 10), null);
  assert.equal(validateDumpFile("producao.dump", 10), null);
  assert.equal(validateDumpFile("cadastros.json", 10), null);
  assert.match(validateDumpFile("planilha.xlsx", 10) ?? "", /\.sql/);
  assert.match(validateDumpFile("antigo.sql", 0) ?? "", /vazio/);
  assert.match(validateDumpFile("antigo.sql", 21 * 1024 ** 3) ?? "", /20 GB/);
  assert.match(validateDumpFile("", 10) ?? "", /Escolha/);
});

test("sugere a empresa por CNPJ, depois identificador, depois nome; ambiguo nao sugere", () => {
  assert.equal(suggestLegacyTenant(tenants, { cnpj: "12345678000190" }), "t1");
  assert.equal(suggestLegacyTenant(tenants, { slug: "JO", cnpj: "00.000.000/0000-00" }), "t2");
  assert.equal(suggestLegacyTenant(tenants, { names: ["sao joao logistica"] }), "t3");
  assert.equal(suggestLegacyTenant(tenants, { names: ["Nova Empresa"] }), null);
  const twins = [legacy({ id: "a", name: "Igual" }), legacy({ id: "b", name: "Igual" })];
  assert.equal(suggestLegacyTenant(twins, { names: ["Igual"] }), null);
});

test("relatorio: linhas em ordem, logins, mesclados e orfaos", () => {
  const summary = summarizeResult({
    legacyTenantId: "t1",
    imported: { vehicles: 30, freights: 120, "auth.users": 4, audit_logs: 0 },
    merged: { chart_of_accounts: 14 },
    orphans: { "vehicles(last_transition_by)": 2 },
    skippedTables: [],
    finishedAt: null,
    seconds: 3,
  });
  assert.deepEqual(
    summary.imported.map((line) => [line.label, line.rows]),
    [
      ["Fretes", 120],
      ["Veículos", 30],
      ["Logins", 4],
    ],
  );
  assert.equal(summary.totalRows, 154);
  assert.equal(summary.logins, 4);
  assert.equal(summary.merged[0].label, "Plano de contas");
  assert.equal(summary.orphanRows, 2);
  assert.equal(formatBytes(5 * 1024 * 1024), "5 MB");
  assert.equal(uploadPercent(50, 200), 25);
});

test("resposta do agente vira tipos seguros", () => {
  assert.equal(toLegacyImportJob({}), null);
  const parsed = toLegacyImportJob({
    id: IMPORT,
    status: "estranho",
    size: "12",
    analysis: {
      tenants: [{ id: "t1", counts: { vehicles: "3" } }, { semId: true }],
      warnings: [1, "a"],
    },
    result: { legacyTenantId: "t1", imported: { vehicles: 3 }, merged: null },
  });
  assert.equal(parsed?.status, "failed");
  assert.equal(parsed?.size, 12);
  assert.equal(parsed?.analysis?.tenants.length, 1);
  assert.equal(parsed?.analysis?.tenants[0].counts.vehicles, 3);
  assert.deepEqual(parsed?.analysis?.warnings, ["a"]);
  assert.deepEqual(parsed?.result?.merged, {});
});

test("so o administrador do Master ve e importa", async () => {
  const { deps } = fakeDeps();
  await assert.rejects(getLegacyImport(deps, operator, TENANT), /administrador/);
  await assert.rejects(
    startLegacyImport(deps, operator, TENANT, { fileName: "a.sql", size: 1 }),
    /administrador/,
  );
  await assert.rejects(applyLegacyImport(deps, operator, TENANT, IMPORT, "t1"), /administrador/);
});

test("banco unico: sem migracao", async () => {
  const { deps } = fakeDeps();
  const single = { ...deps, gateway: null };
  assert.deepEqual(await getLegacyImport(single, admin, TENANT), { supported: false, job: null });
  await assert.rejects(
    startLegacyImport(single, admin, TENANT, { fileName: "a.sql", size: 1 }),
    /banco por cliente/,
  );
});

test("envio: valida o arquivo, audita sem conteudo e recusa parte invalida", async () => {
  const { deps, calls, audits } = fakeDeps();
  await assert.rejects(
    startLegacyImport(deps, admin, TENANT, { fileName: "a.txt", size: 5 }),
    /\.sql/,
  );
  await startLegacyImport(deps, admin, TENANT, { fileName: "antigo.sql.gz", size: 5 });
  assert.deepEqual(calls, ["start antigo.sql.gz 5 admin@frotak", "audit started"]);
  assert.deepEqual(audits[0].metadata, { import_id: IMPORT, file_name: "antigo.sql.gz", size: 5 });

  assert.deepEqual(await uploadLegacyChunk(deps, admin, TENANT, IMPORT, 0, new Uint8Array(3)), {
    received: 3,
  });
  await assert.rejects(
    uploadLegacyChunk(deps, admin, TENANT, IMPORT, -1, new Uint8Array(3)),
    /Posição/,
  );
  await assert.rejects(
    uploadLegacyChunk(deps, admin, TENANT, IMPORT, 0, new Uint8Array(LEGACY_CHUNK_BYTES + 1)),
    /grande demais/,
  );
  await assert.rejects(
    uploadLegacyChunk(deps, admin, TENANT, IMPORT, 0, new Uint8Array(0)),
    /vazia/,
  );
});

test("importar: so empresa do arquivo, auditoria antes da copia", async () => {
  const { deps, calls, audits } = fakeDeps();
  await assert.rejects(applyLegacyImport(deps, admin, TENANT, IMPORT, "nao-existe"), /Escolha/);
  await assert.rejects(
    applyLegacyImport(deps, admin, TENANT, "f".repeat(32), "t1"),
    /não encontrada/,
  );
  assert.deepEqual(calls, []);
  await applyLegacyImport(deps, admin, TENANT, IMPORT, "t2");
  assert.deepEqual(calls, ["audit applied", "apply t2 admin@frotak"]);
  assert.equal(audits[0].metadata.legacy_tenant_name, "JO Transportes Ltda");

  await discardLegacyImport(deps, admin, TENANT, IMPORT);
  assert.deepEqual(calls.slice(-2), ["discard", "audit discarded"]);
});

test("gateway: caminho do cliente, parte em bytes crus e token", async () => {
  const requests: Array<{ url: string; method: string; type: string; size: number; auth: string }> =
    [];
  const sent: unknown[] = [];
  const originalFetch = globalThis.fetch;
  process.env.FROTAK_AGENT_URL = "http://agente:9100";
  process.env.FROTAK_AGENT_TOKEN = "segredo";
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const body = init.body;
    requests.push({
      url,
      method: init.method ?? "GET",
      type: headers["Content-Type"],
      size: body instanceof ArrayBuffer ? body.byteLength : 0,
      auth: headers.Authorization,
    });
    if (typeof body === "string") sent.push(JSON.parse(body));
    const payload = url.includes("/chunk")
      ? { received: 7 }
      : { id: IMPORT, status: "uploading", fileName: "a.sql", size: 7 };
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;
  const supabase = {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { slug: "centraltrans" }, error: null }) }),
      }),
    }),
  };
  try {
    const gateway = new AgentLegacyImportGateway(supabase as never);
    const started = await gateway.start(TENANT, {
      fileName: "a.sql",
      size: 7,
      actor: "admin@frotak",
    });
    assert.equal(started.status, "uploading");
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]).subarray(1, 8);
    assert.deepEqual(await gateway.upload(TENANT, IMPORT, 0, bytes), { received: 7 });
    await gateway.discard(TENANT, IMPORT);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(
    requests.map((r) => [r.method, r.url, r.type, r.size, r.auth]),
    [
      [
        "POST",
        "http://agente:9100/clients/centraltrans/imports",
        "application/json",
        0,
        "Bearer segredo",
      ],
      [
        "POST",
        `http://agente:9100/clients/centraltrans/imports/${IMPORT}/chunk?offset=0`,
        "application/octet-stream",
        7,
        "Bearer segredo",
      ],
      [
        "DELETE",
        `http://agente:9100/clients/centraltrans/imports/${IMPORT}`,
        "application/json",
        0,
        "Bearer segredo",
      ],
    ],
  );
  assert.deepEqual(sent, [{ fileName: "a.sql", size: 7, actor: "admin@frotak" }]);
});
