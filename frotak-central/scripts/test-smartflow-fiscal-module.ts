// Configuracao fiscal do SmartFlow no Central (demandas 05 e 06), sem banco: validacao da empresa
// emitente, leitura das respostas da Focus e da ANTT, elegibilidade do CIOT direto, cifra dos
// segredos, leitura do A1, casos de uso com permissao e auditoria sem segredo, e os adaptadores de
// rede contra servidores locais (HTTP e TLS mutuo).
// npm run test:smartflow-fiscal
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { PlatformActor } from "../src/core/domain/platform-actor.ts";
import {
  FOCUS_PROBE_REF,
  saveFiscalEmitter,
  saveFocusToken,
  setAnttBaseUrl,
  setFiscalEnvironment,
  setFiscalStatus,
  testAntt,
  testFocus,
  uploadAnttCertificate,
} from "../src/modules/smartflow-fiscal/application/manage-fiscal.ts";
import type {
  AnttProbe,
  CertificateInfo,
  ClientCertificate,
  FiscalAuditAction,
  FiscalDeps,
  HttpReply,
  IntegrationPatch,
  SealedSecret,
} from "../src/modules/smartflow-fiscal/application/ports.ts";
import {
  ANTT_DEFAULT_BASE_URLS,
  anttFleetOf,
  anttRejectionMessage,
  anttTransportMessage,
  anttTransporterOf,
  evaluateAnttEligibility,
  fiscalErrorMessage,
  focusProbeOutcome,
  integrationGaps,
  retestAfterEmitterChange,
  isValidCnpj,
  isValidRntrc,
  nameKey,
  normalizeAnttBaseUrl,
  parseAnttResponse,
  rntrcForAntt,
  validateEmitter,
  type EmitterDraft,
  type FiscalIntegration,
  type FiscalOverview,
} from "../src/modules/smartflow-fiscal/domain/fiscal.ts";
import {
  fiscalDomainError,
  toFiscalOverview,
} from "../src/modules/smartflow-fiscal/infrastructure/fiscal-rows.ts";
import {
  HttpFocusProbe,
  HttpsAnttProbe,
  classifyTlsError,
} from "../src/modules/smartflow-fiscal/infrastructure/fiscal-probes.ts";
import { ForgeCertificateReader } from "../src/modules/smartflow-fiscal/infrastructure/forge-certificate-reader.ts";
import {
  NodeSecretBox,
  keyIdOf,
} from "../src/modules/smartflow-fiscal/infrastructure/node-secret-box.ts";
import { createTestCa, issueCertificate, pem, toPfx } from "./smartflow-certs.ts";

const admin: PlatformActor = { userId: "a", email: "admin@frotak", role: "super_admin" };
const support: PlatformActor = { userId: "s", email: "sup@frotak", role: "support" };
const TENANT = "11111111-1111-4111-8111-111111111111";
const CNPJ = "11222333000181";
const OTHER_CNPJ = "11444777000161";
const migration = readFileSync(
  new URL("../../supabase/migrations/202612290002_smartflow_fiscal_readiness.sql", import.meta.url),
  "utf8",
);

function emitterDraft(patch: Partial<EmitterDraft> = {}): EmitterDraft {
  return {
    cnpj: "11.222.333/0001-81",
    legalName: "Transportes Teste Ltda",
    tradeName: "Teste",
    stateRegistration: "123.456.789.110",
    taxRegime: "3",
    rntrc: "12345678",
    addressStreet: "Rua A",
    addressNumber: "10",
    addressComplement: "",
    addressDistrict: "Centro",
    postalCode: "01001-000",
    ibgeCityCode: "3550308",
    phone: "(11) 3333-4444",
    email: "fiscal@teste.com",
    ...patch,
  };
}

function overview(patch: Partial<FiscalOverview> = {}): FiscalOverview {
  return {
    tenant: { legalName: "Transportes Teste Ltda", tradeName: "Teste", cnpj: CNPJ },
    workspaceId: "w1",
    moduleEnabled: true,
    emitter: {
      ...emitterDraft({ cnpj: CNPJ }),
      cityName: "São Paulo",
      uf: "SP",
      updatedBy: null,
      updatedAt: null,
    },
    integrations: [],
    ownPlates: ["ABC1D23", "XYZ9876"],
    ...patch,
  };
}

function integration(patch: Partial<FiscalIntegration>): FiscalIntegration {
  return {
    provider: "focus_nfe",
    status: "inactive",
    environment: "homologacao",
    tests: {},
    baseUrls: {},
    certificate: null,
    lastError: null,
    updatedAt: null,
    secretKeys: [],
    credentialsUpdatedAt: null,
    credentialsUpdatedBy: null,
    ready: false,
    ...patch,
  };
}

// Fakes ------------------------------------------------------------------------------------------

type Fake = {
  deps: FiscalDeps;
  calls: string[];
  patches: Array<{ provider: string; patch: IntegrationPatch }>;
  audits: Array<{ action: FiscalAuditAction; metadata: Record<string, unknown> }>;
  focusPaths: string[];
  anttCalls: Array<{ service: string; body: Record<string, unknown>; baseUrl: string }>;
  setOverview(next: FiscalOverview): void;
  stored: Record<string, Record<string, SealedSecret>>;
};

const box = new NodeSecretBox(randomBytes(32));

function fake(
  initial: FiscalOverview,
  options: {
    focus?: (path: string) => HttpReply;
    antt?: (service: string, body: Record<string, unknown>) => HttpReply;
    certificate?: CertificateInfo | { problem: "password" | "format" };
    now?: Date;
  } = {},
): Fake {
  let state = initial;
  const result: Fake = {
    calls: [],
    patches: [],
    audits: [],
    focusPaths: [],
    anttCalls: [],
    stored: {},
    setOverview(next) {
      state = next;
    },
    deps: undefined as unknown as FiscalDeps,
  };
  const antt: AnttProbe = {
    async call(baseUrl, service, body, _certificate: ClientCertificate) {
      result.anttCalls.push({ service, body, baseUrl });
      return options.antt ? options.antt(service, body) : { status: 500, body: null };
    },
  };
  result.deps = {
    repository: {
      async load() {
        result.calls.push("load");
        return state;
      },
      async saveEmitter(_tenant, emitter) {
        result.calls.push(`saveEmitter:${emitter.cnpj}`);
        return state;
      },
      async saveIntegration(_tenant, provider, patch) {
        result.calls.push(`saveIntegration:${provider}`);
        result.patches.push({ provider, patch });
        if (patch.secrets) {
          result.stored[provider] = { ...(result.stored[provider] ?? {}) };
          for (const [key, value] of Object.entries(patch.secrets)) {
            if (value) result.stored[provider][key] = value;
          }
        }
        return state;
      },
      async secrets(_tenant, provider) {
        return result.stored[provider] ?? {};
      },
      async remove() {
        return state;
      },
    },
    municipalities: { search: async () => [] },
    secrets: box,
    focus: {
      async get(_environment, _token, path) {
        result.focusPaths.push(path);
        return options.focus
          ? options.focus(path)
          : { status: 404, body: { codigo: "nao_encontrado" } };
      },
    },
    antt,
    certificates: {
      read: () => options.certificate ?? { problem: "format" },
    },
    audit: {
      async record(_actor, _tenant, action, metadata) {
        result.calls.push(`audit:${action}`);
        result.audits.push({ action, metadata });
      },
    },
    now: () => options.now ?? new Date("2026-12-29T12:00:00Z"),
  };
  return result;
}

async function rejects(work: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(work, (error: Error) => {
    assert.match(error.message, pattern);
    return true;
  });
}

// Dominio ----------------------------------------------------------------------------------------

test("CNPJ numerico e alfanumerico, RNTRC e chave de nome iguais ao banco", () => {
  assert.equal(isValidCnpj("11.222.333/0001-81"), true);
  assert.equal(isValidCnpj("12ABC34501DE35"), true);
  assert.equal(isValidCnpj("12.ABC.345/01DE-35"), true);
  assert.equal(isValidCnpj("12ABC34501DE36"), false);
  assert.equal(isValidCnpj("11111111111111"), false);
  assert.equal(isValidCnpj("AAAAAAAAAAAA00"), false);
  assert.equal(isValidRntrc("12345678"), true);
  assert.equal(isValidRntrc("012345678"), true);
  assert.equal(isValidRntrc("112345678"), false);
  assert.equal(isValidRntrc("1234567"), false);
  assert.equal(rntrcForAntt("12345678"), "012345678");
  assert.equal(rntrcForAntt("012345678"), "012345678");
  assert.equal(nameKey("  São João d'Aliança "), "sao joao d alianca");
  assert.match(migration, /private\.smartflow_valid_cnpj/);
});

test("empresa emitente: as mesmas regras de smartflow_admin_save_emitter", () => {
  assert.deepEqual(validateEmitter(emitterDraft(), CNPJ), {});
  // Filial (mesma raiz) passa; outra empresa nao.
  assert.deepEqual(validateEmitter(emitterDraft({ cnpj: "11222333000262" }), CNPJ), {});
  assert.match(validateEmitter(emitterDraft({ cnpj: OTHER_CNPJ }), CNPJ).cnpj ?? "", /filial/);
  const problems = validateEmitter(
    emitterDraft({
      cnpj: "11222333000182",
      legalName: " ",
      stateRegistration: "1",
      taxRegime: "9",
      rntrc: "1234567",
      postalCode: "0100100",
      ibgeCityCode: "",
      phone: "123",
      email: "x@",
      addressNumber: "",
      addressDistrict: "x".repeat(61),
    }),
    CNPJ,
  );
  assert.deepEqual(Object.keys(problems).sort(), [
    "addressDistrict",
    "addressNumber",
    "cnpj",
    "email",
    "ibgeCityCode",
    "legalName",
    "phone",
    "postalCode",
    "rntrc",
    "stateRegistration",
    "taxRegime",
  ]);
  // Telefone e e-mail sao opcionais.
  assert.deepEqual(validateEmitter(emitterDraft({ phone: "", email: "" }), CNPJ), {});
  // As chaves que a tela manda sao as que o banco le.
  for (const key of Object.keys(emitterDraft())) {
    assert.ok(migration.includes(`'${key}'`), `migracao sem a chave ${key}`);
  }
});

test("Focus: so 404 nao_encontrado (ou 200) prova o token", () => {
  assert.equal(focusProbeOutcome(404, { codigo: "nao_encontrado" }), "ok");
  assert.equal(focusProbeOutcome(200, {}), "ok");
  assert.equal(focusProbeOutcome(404, null), "unexpected");
  assert.equal(focusProbeOutcome(401, null), "token_refused");
  // Resposta real da homologacao da Focus a um token falso, vista da VPS em 2026-12-29: 401 em
  // JSON com o mesmo codigo do 422. Vale o status.
  assert.equal(
    focusProbeOutcome(401, {
      codigo: "permissao_negada",
      mensagem: "Access token inválido (host: homologacao.focusnfe.com.br)",
    }),
    "token_refused",
  );
  assert.equal(focusProbeOutcome(422, { codigo: "permissao_negada" }), "cnpj_not_enabled");
  assert.equal(focusProbeOutcome(422, { codigo: "outra" }), "unexpected");
  assert.equal(focusProbeOutcome(429, null), "rate_limited");
  assert.equal(focusProbeOutcome(502, null), "unavailable");
  assert.equal(focusProbeOutcome(0, null), "unavailable");
  assert.equal(FOCUS_PROBE_REF.match(/^[a-z0-9]+$/)?.[0], FOCUS_PROBE_REF);
});

test("ANTT: resposta sem diferenciar maiusculas, Codigo e Mensagem em lista ou texto", () => {
  const situation = parseAnttResponse({
    cpfcnpjtransportador: CNPJ,
    RNTRCTransportador: "012345678",
    NomeRazaoSocialTransportador: "TRANSPORTES TESTE",
    rntrcAtivo: true,
    TipoTransportador: "etc",
    EquiparadoTAC: "false",
    Protocolo: "P1",
    Codigo: ["111"],
    Mensagem: ["Consulta realizada com sucesso!"],
  });
  assert.equal(situation.success, true);
  assert.equal(situation.protocol, "P1");
  assert.deepEqual(anttTransporterOf(situation), {
    taxId: CNPJ,
    rntrc: "012345678",
    name: "TRANSPORTES TESTE",
    rntrcActive: true,
    kind: "ETC",
    equiparadoTac: false,
  });
  assert.equal(parseAnttResponse({ Codigo: "110" }).success, true);
  const rejected = parseAnttResponse({
    Codigo: ["216", "C1"],
    Mensagem: ["RNTRC inativo", "Certificado"],
  });
  assert.equal(rejected.success, false);
  assert.equal(
    anttRejectionMessage(rejected),
    "A ANTT recusou a consulta (216: RNTRC inativo; C1: Certificado).",
  );
  assert.equal(parseAnttResponse({ Codigo: ["111", "216"] }).success, false);
  assert.equal(parseAnttResponse(null).success, false);

  const fleet = anttFleetOf(
    parseAnttResponse({
      Codigo: "111",
      Frota: [
        { PlacaVeiculo: "ABC1D23", SituacaoVeiculoFrotaTransportador: "true" },
        { placaveiculo: "abc-1234", situacaoveiculofrotatransportador: false },
      ],
    }),
    ["abc1d23", "ABC1234", "XYZ9876"],
  );
  assert.deepEqual(fleet, {
    checked: 3,
    belonging: ["ABC1D23"],
    // Placa que nao voltou na resposta tambem nao conta como da frota.
    notBelonging: ["ABC1234", "XYZ9876"],
  });
});

test("CIOT direto so para ETC com RNTRC ativo que a ANTT nao equipara ao TAC", () => {
  const base = {
    taxId: CNPJ,
    rntrc: "012345678",
    name: "X",
    rntrcActive: true,
    kind: "ETC",
    equiparadoTac: false,
  };
  const fleet = { checked: 4, belonging: ["A", "B", "C", "D"], notBelonging: [] };
  assert.deepEqual(evaluateAnttEligibility(base, fleet), {
    eligible: true,
    reasons: [],
    warnings: [],
  });
  assert.equal(evaluateAnttEligibility({ ...base, kind: "TAC" }, fleet).eligible, false);
  assert.match(evaluateAnttEligibility({ ...base, kind: "CTC" }, fleet).reasons[0], /CTC.*IPEF/);
  assert.match(
    evaluateAnttEligibility({ ...base, equiparadoTac: true }, fleet).reasons[0],
    /equipara.*TAC/,
  );
  assert.match(
    evaluateAnttEligibility({ ...base, rntrcActive: false }, fleet).reasons[0],
    /não está ativo/,
  );
  // Placa fora do RNTRC e aviso, nao impedimento.
  const partial = evaluateAnttEligibility(base, {
    checked: 2,
    belonging: ["A"],
    notBelonging: ["B"],
  });
  assert.equal(partial.eligible, true);
  assert.match(partial.warnings[0], /1 placa\(s\).*B/);
  assert.match(
    evaluateAnttEligibility(base, { checked: 0, belonging: [], notBelonging: [] }).warnings[0],
    /Nenhuma placa/,
  );
});

test("o que falta para ativar, igual a smartflow_integration_ready", () => {
  const now = Date.parse("2026-12-29T12:00:00Z");
  assert.deepEqual(integrationGaps(overview({ emitter: null }), "focus_nfe", now), [
    "Cadastre a empresa emitente.",
    "Grave o token da Focus.",
  ]);
  const focus = integration({ secretKeys: ["token_homologacao"] });
  assert.deepEqual(integrationGaps(overview({ integrations: [focus] }), "focus_nfe", now), [
    "Teste a conexão em homologação.",
  ]);
  const failed = integration({
    secretKeys: ["token_homologacao"],
    tests: { homologacao: { ok: false, message: "Token recusado." } },
  });
  assert.match(
    integrationGaps(overview({ integrations: [failed] }), "focus_nfe", now)[0],
    /recusado/,
  );
  const production = integration({
    environment: "producao",
    secretKeys: ["token_homologacao"],
    tests: { homologacao: { ok: true, message: "ok" } },
  });
  assert.deepEqual(integrationGaps(overview({ integrations: [production] }), "focus_nfe", now), [
    "Grave o token de produção.",
    "Teste a conexão em produção.",
  ]);
  const ready = integration({
    secretKeys: ["token_homologacao"],
    tests: { homologacao: { ok: true, message: "ok" } },
  });
  assert.deepEqual(integrationGaps(overview({ integrations: [ready] }), "focus_nfe", now), []);

  const certificate = {
    notAfter: "2026-12-01T00:00:00Z",
    notBefore: "2025-12-01T00:00:00Z",
    sha256: "a".repeat(64),
    cnpj: CNPJ,
    subject: "",
    issuer: "",
  };
  const expired = integration({ provider: "antt_ciot", secretKeys: ["certificate"], certificate });
  assert.equal(
    integrationGaps(overview({ integrations: [expired] }), "antt_ciot", now)[0],
    "O certificado venceu: envie o renovado.",
  );
  const notEligible = integration({
    provider: "antt_ciot",
    secretKeys: ["certificate"],
    certificate: { ...certificate, notAfter: "2027-12-01T00:00:00Z" },
    tests: { homologacao: { ok: true, message: "ok", eligible: false, reasons: ["Empresa TAC."] } },
  });
  assert.match(
    integrationGaps(overview({ integrations: [notEligible] }), "antt_ciot", now)[0],
    /não libera CIOT direto.*Empresa TAC/,
  );
});

test("emitente salvo: avisa quais testes o banco apagou com o CNPJ ou o RNTRC novo", () => {
  const tested = { homologacao: { ok: true, message: "ok" } };
  const before = overview({
    integrations: [
      integration({ tests: tested }),
      integration({ provider: "antt_ciot", tests: tested }),
    ],
  });
  assert.deepEqual(retestAfterEmitterChange(before, before), []);
  const anttCleared = overview({
    integrations: [integration({ tests: tested }), integration({ provider: "antt_ciot" })],
  });
  assert.deepEqual(retestAfterEmitterChange(before, anttCleared), ["antt_ciot"]);
  const bothCleared = overview({
    integrations: [integration({}), integration({ provider: "antt_ciot" })],
  });
  assert.deepEqual(retestAfterEmitterChange(before, bothCleared), ["focus_nfe", "antt_ciot"]);
  // Sem teste antes, nada a avisar.
  assert.deepEqual(retestAfterEmitterChange(bothCleared, bothCleared), []);
});

test("endereco da ANTT: https completo; vazio volta ao do DCS", () => {
  assert.deepEqual(normalizeAnttBaseUrl(""), { url: null });
  assert.deepEqual(normalizeAnttBaseUrl(" https://host.gov.br:8443/pef/ "), {
    url: "https://host.gov.br:8443/pef",
  });
  assert.ok("problem" in normalizeAnttBaseUrl("http://host.gov.br/pef"));
  assert.ok("problem" in normalizeAnttBaseUrl("https://host/pef?x=1"));
  assert.ok("problem" in normalizeAnttBaseUrl("https://host/pef path"));
  // A mesma regra da migracao.
  assert.ok(migration.includes("^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9._~/-]*)?$"));
});

test("erros do banco viram mensagem do operador", () => {
  assert.deepEqual(fiscalErrorMessage("SMARTFLOW_FISCAL_INVALID:cnpjRoot"), {
    message: "O emitente precisa ser o cliente ou uma filial dele.",
    field: "cnpj",
  });
  assert.deepEqual(fiscalErrorMessage("ERROR: SMARTFLOW_FISCAL_INVALID:postalCode"), {
    message: "Confira CEP: o valor não foi aceito.",
    field: "postalCode",
  });
  assert.match(fiscalErrorMessage("SMARTFLOW_INTEGRATION_NOT_READY")?.message ?? "", /teste/);
  assert.match(fiscalErrorMessage("SMARTFLOW_PRODUCTION_CONFIRM")?.message ?? "", /produção/);
  assert.equal(fiscalErrorMessage("duplicate key"), null);
  assert.equal(fiscalDomainError("SMARTFLOW_TENANT_NOT_FOUND")?.code, "NOT_FOUND");
  assert.equal(fiscalDomainError("SMARTFLOW_FISCAL_INVALID:rntrc")?.code, "INVALID_INPUT");
  // Todo codigo que a migracao levanta tem traducao propria.
  const codes = new Set([...migration.matchAll(/'SMARTFLOW_([A-Z_]+)/g)].map((match) => match[1]));
  for (const code of [
    "FISCAL_INVALID",
    "PRODUCTION_CONFIRM",
    "INTEGRATION_NOT_READY",
    "TENANT_NOT_FOUND",
    "PROVIDER_UNKNOWN",
  ]) {
    assert.ok(codes.has(code), `migracao sem ${code}`);
    assert.notEqual(
      fiscalErrorMessage(`SMARTFLOW_${code}`)?.message,
      "O banco do cliente recusou a configuração.",
    );
  }
});

test("retrato do banco (smartflow_admin_fiscal) para a tela", () => {
  const mapped = toFiscalOverview({
    tenant: { legalName: "T", tradeName: null, cnpj: CNPJ },
    workspaceId: "w1",
    moduleEnabled: false,
    emitter: null,
    integrations: [
      {
        provider: "antt_ciot",
        status: "active",
        config: {
          environment: "producao",
          tests: { producao: { ok: true, message: "ok", eligible: true }, lixo: { ok: true } },
          baseUrls: { homologacao: "https://h/pef", producao: null },
          certificate: { notAfter: "2027-01-01T00:00:00Z", sha256: "b".repeat(64), cnpj: CNPJ },
        },
        lastError: null,
        updatedAt: "2026-12-29T10:00:00Z",
        secretKeys: ["certificate"],
        credentialsUpdatedAt: null,
        credentialsUpdatedBy: null,
        ready: true,
      },
      { provider: "sascar", status: "active", config: {} },
    ],
    ownPlates: ["ABC1D23"],
  });
  assert.equal(mapped.integrations.length, 1);
  const antt = mapped.integrations[0];
  assert.equal(antt.environment, "producao");
  assert.deepEqual(Object.keys(antt.tests), ["producao"]);
  assert.equal(antt.tests.producao?.eligible, true);
  assert.deepEqual(antt.baseUrls, { homologacao: "https://h/pef", producao: null });
  assert.equal(antt.certificate?.cnpj, CNPJ);
  assert.equal(antt.ready, true);
  assert.equal(mapped.moduleEnabled, false);
});

// Cifra ------------------------------------------------------------------------------------------

test("segredo cifrado no formato que o banco aceita e preso ao cliente e a chave", () => {
  const sealed = box.seal("token-secreto-123", `${TENANT}:focus_nfe:token_homologacao`);
  assert.deepEqual(Object.keys(sealed).sort(), ["alg", "data", "iv", "kid", "tag", "v"]);
  assert.equal(sealed.v, 1);
  assert.equal(sealed.alg, "A256GCM");
  assert.match(sealed.kid, /^[0-9a-f]{16}$/);
  assert.match(sealed.iv, /^[A-Za-z0-9_-]{16}$/);
  assert.match(sealed.tag, /^[A-Za-z0-9_-]{22}$/);
  assert.match(sealed.data, /^[A-Za-z0-9_-]{4,90000}$/);
  assert.ok(!JSON.stringify(sealed).includes("token-secreto"));
  assert.equal(box.open(sealed, `${TENANT}:focus_nfe:token_homologacao`), "token-secreto-123");
  // Outro cliente ou outra chave do envelope nao abre.
  assert.throws(() => box.open(sealed, `${TENANT}:focus_nfe:token_producao`), /Não deu para abrir/);
  const tampered = { ...sealed, tag: (sealed.tag[0] === "A" ? "B" : "A") + sealed.tag.slice(1) };
  assert.throws(() => box.open(tampered, `${TENANT}:focus_nfe:token_homologacao`), /Não deu/);
  const other = new NodeSecretBox(randomBytes(32));
  assert.throws(() => other.open(sealed, `${TENANT}:focus_nfe:token_homologacao`), /outra chave/);
  assert.match(keyIdOf(Buffer.alloc(32)), /^[0-9a-f]{16}$/);
  assert.throws(() => new NodeSecretBox(randomBytes(16)));
  // O banco confere o mesmo formato (private.smartflow_valid_envelope).
  assert.ok(
    migration.includes("'^[A-Za-z0-9_-]{16}$'") && migration.includes("'^[A-Za-z0-9_-]{22}$'"),
  );
});

// Certificado ------------------------------------------------------------------------------------

const icpCa = createTestCa("AC FrotaK Teste v1", true);
const plainCa = createTestCa("AC Comum", false);
const reader = new ForgeCertificateReader();

test("A1: le validade, ICP-Brasil, autenticacao de cliente e o CNPJ do otherName", () => {
  const holder = issueCertificate(icpCa, { commonName: "TRANSPORTES TESTE LTDA", cnpj: CNPJ });
  for (const algorithm of ["aes256", "3des"] as const) {
    const info = reader.read(toPfx(holder, [icpCa.cert], "senha-1", algorithm), "senha-1");
    assert.ok(!("problem" in info), algorithm);
    if ("problem" in info) return;
    assert.equal(info.cnpj, CNPJ);
    assert.equal(info.icpBrasil, true);
    assert.equal(info.clientAuth, true);
    assert.match(info.sha256, /^[0-9a-f]{64}$/);
    assert.match(info.certificate.cert, /BEGIN CERTIFICATE/);
    assert.match(info.certificate.key, /PRIVATE KEY/);
    assert.equal(info.certificate.chain.length, 1);
    assert.match(info.issuer, /O=ICP-Brasil/);
  }
  assert.deepEqual(reader.read(toPfx(holder, [], "certa"), "errada"), { problem: "password" });
  assert.deepEqual(reader.read(new Uint8Array([1, 2, 3, 4]), "x"), { problem: "format" });

  // Sem otherName, o CNPJ sai do final do CN; sem EKU, nao autentica cliente; AC comum nao e ICP.
  const byCn = issueCertificate(plainCa, {
    commonName: `TRANSPORTES TESTE:${CNPJ}`,
    organization: "Qualquer",
    clientAuth: false,
  });
  const info = reader.read(toPfx(byCn, [plainCa.cert], ""), "");
  assert.ok(!("problem" in info));
  if ("problem" in info) return;
  assert.equal(info.cnpj, CNPJ);
  assert.equal(info.clientAuth, false);
  assert.equal(info.icpBrasil, false);
});

function certificateInfo(patch: Partial<CertificateInfo> = {}): CertificateInfo {
  return {
    certificate: {
      cert: "-----BEGIN CERTIFICATE-----x",
      key: "-----BEGIN RSA PRIVATE KEY-----y",
      chain: [],
    },
    notBefore: "2026-01-01T00:00:00.000Z",
    notAfter: "2027-06-01T00:00:00.000Z",
    sha256: "c".repeat(64),
    cnpj: CNPJ,
    subject: "CN=TRANSPORTES TESTE",
    issuer: "CN=AC, O=ICP-Brasil",
    icpBrasil: true,
    clientAuth: true,
    ...patch,
  };
}

// Casos de uso -----------------------------------------------------------------------------------

test("empresa emitente: papel de consulta nao grava; invalida nao audita; valida audita antes", async () => {
  const consult = fake(overview());
  await rejects(
    saveFiscalEmitter(consult.deps, support, TENANT, emitterDraft()),
    /apenas consulta/,
  );
  assert.deepEqual(consult.calls, []);

  const wrong = fake(overview());
  await rejects(
    saveFiscalEmitter(wrong.deps, admin, TENANT, emitterDraft({ cnpj: OTHER_CNPJ })),
    /CNPJ: O emitente precisa ser o cliente/,
  );
  assert.deepEqual(wrong.calls, ["load"]);

  const ok = fake(overview({ emitter: null }));
  await saveFiscalEmitter(ok.deps, admin, TENANT, emitterDraft());
  assert.deepEqual(ok.calls, ["load", "audit:emitter_saved", `saveEmitter:${CNPJ}`]);
  assert.equal(ok.audits[0].metadata.cnpj, CNPJ);
});

test("token da Focus: gravado cifrado, sem aparecer na auditoria; teste sem emitir", async () => {
  const run = fake(overview());
  await rejects(saveFocusToken(run.deps, admin, TENANT, "homologacao", "curto"), /token/);
  await saveFocusToken(run.deps, admin, TENANT, "homologacao", "  token-de-homologacao-1  ");
  const sealed = run.patches[0].patch.secrets?.token_homologacao;
  assert.ok(sealed);
  assert.equal(box.open(sealed, `${TENANT}:focus_nfe:token_homologacao`), "token-de-homologacao-1");
  assert.ok(!JSON.stringify(run.audits).includes("token-de-homologacao"));
  assert.ok(!JSON.stringify(run.patches).includes("token-de-homologacao"));

  await rejects(testFocus(run.deps, admin, TENANT, "producao"), /Grave o token de produção/);
  const ok = await testFocus(run.deps, admin, TENANT, "homologacao");
  assert.equal(ok.test.ok, true);
  assert.deepEqual(run.focusPaths, [`/v2/cte/${FOCUS_PROBE_REF}`, `/v2/mdfe/${FOCUS_PROBE_REF}`]);
  assert.deepEqual(ok.test.checks, [
    { document: "CT-e", outcome: "ok" },
    { document: "MDF-e", outcome: "ok" },
  ]);
  const saved = run.patches.at(-1)?.patch.test;
  assert.equal(saved?.environment, "homologacao");
  assert.equal(saved?.result.ok, true);
  assert.equal(run.audits.at(-1)?.action, "integration_tested");
});

test("teste da Focus: token recusado para na primeira rota; CNPJ sem MDF-e diz qual", async () => {
  const refused = fake(overview(), { focus: () => ({ status: 401, body: null }) });
  await saveFocusToken(refused.deps, admin, TENANT, "homologacao", "token-errado-123");
  const result = await testFocus(refused.deps, admin, TENANT, "homologacao");
  assert.equal(result.test.ok, false);
  assert.match(result.test.message, /recusou o token/);
  assert.equal(refused.focusPaths.length, 1);

  const noMdfe = fake(overview(), {
    focus: (path) =>
      path.includes("/mdfe/")
        ? { status: 422, body: { codigo: "permissao_negada" } }
        : { status: 404, body: { codigo: "nao_encontrado" } },
  });
  await saveFocusToken(noMdfe.deps, admin, TENANT, "homologacao", "token-sem-mdfe-1");
  const partial = await testFocus(noMdfe.deps, admin, TENANT, "homologacao");
  assert.equal(partial.test.ok, false);
  assert.match(partial.test.message, /^MDF-e: A Focus não liberou este CNPJ/);
});

test("ambiente: producao exige confirmacao; ativar exige o que falta", async () => {
  const run = fake(
    overview({ integrations: [integration({ secretKeys: ["token_homologacao"] })] }),
  );
  await rejects(
    setFiscalEnvironment(run.deps, admin, TENANT, "focus_nfe", "producao", false),
    /Confirme a troca para produção/,
  );
  await setFiscalEnvironment(run.deps, admin, TENANT, "focus_nfe", "producao", true);
  assert.deepEqual(run.patches[0].patch, { environment: "producao", confirmProduction: true });
  assert.deepEqual(run.audits[0].metadata, {
    provider: "focus_nfe",
    change: "environment",
    from: "homologacao",
    environment: "producao",
  });
  // Mesmo ambiente: nada muda.
  await setFiscalEnvironment(run.deps, admin, TENANT, "focus_nfe", "homologacao", false);
  assert.equal(run.patches.length, 1);

  await rejects(setFiscalStatus(run.deps, admin, TENANT, "focus_nfe", "active"), /Teste a conexão/);
  await rejects(
    setFiscalStatus(run.deps, admin, TENANT, "antt_ciot", "active"),
    /ainda não configurada/,
  );
  run.setOverview(
    overview({
      integrations: [
        integration({
          secretKeys: ["token_homologacao"],
          tests: { homologacao: { ok: true, message: "ok" } },
        }),
      ],
    }),
  );
  await setFiscalStatus(run.deps, admin, TENANT, "focus_nfe", "active");
  assert.deepEqual(run.patches.at(-1)?.patch, { status: "active" });
});

test("certificado A1: emitente antes, conferencias e nenhum segredo na auditoria", async () => {
  const noEmitter = fake(overview({ emitter: null }), { certificate: certificateInfo() });
  await rejects(
    uploadAnttCertificate(noEmitter.deps, admin, TENANT, new Uint8Array(4), "x"),
    /empresa emitente/,
  );

  const cases: Array<[Partial<CertificateInfo>, RegExp]> = [
    [{ notAfter: "2026-12-01T00:00:00Z" }, /vencido/],
    [{ notBefore: "2027-01-01T00:00:00Z" }, /ainda não começou/],
    [{ icpBrasil: false }, /ICP-Brasil/],
    [{ clientAuth: false }, /autenticação de cliente/],
    [{ cnpj: null }, /e-CNPJ/],
    [{ cnpj: OTHER_CNPJ }, /outro CNPJ.*11\.444\.777\/0001-61/],
  ];
  for (const [patch, pattern] of cases) {
    const run = fake(overview(), { certificate: certificateInfo(patch) });
    await rejects(uploadAnttCertificate(run.deps, admin, TENANT, new Uint8Array(4), "x"), pattern);
    assert.equal(run.patches.length, 0);
  }
  const wrongPassword = fake(overview(), { certificate: { problem: "password" } });
  await rejects(
    uploadAnttCertificate(wrongPassword.deps, admin, TENANT, new Uint8Array(4), "x"),
    /Senha do certificado/,
  );

  // Filial com o e-CNPJ da matriz: a raiz bate.
  const run = fake(overview(), { certificate: certificateInfo({ cnpj: "11222333000262" }) });
  await uploadAnttCertificate(run.deps, admin, TENANT, new Uint8Array(4), "senha-do-pfx");
  const patch = run.patches[0].patch;
  assert.deepEqual(Object.keys(patch).sort(), ["certificate", "secrets"]);
  assert.equal(patch.certificate?.cnpj, "11222333000262");
  const sealed = patch.secrets?.certificate;
  assert.ok(sealed);
  assert.deepEqual(
    JSON.parse(box.open(sealed, `${TENANT}:antt_ciot:certificate`)).key,
    "-----BEGIN RSA PRIVATE KEY-----y",
  );
  const audit = JSON.stringify(run.audits);
  assert.ok(
    !audit.includes("PRIVATE KEY") &&
      !audit.includes("senha-do-pfx") &&
      !audit.includes("BEGIN CERTIFICATE"),
  );
  assert.ok(!JSON.stringify(patch.certificate).includes("PRIVATE"));
});

function anttReady(patch: Partial<FiscalIntegration> = {}) {
  return integration({
    provider: "antt_ciot",
    secretKeys: ["certificate"],
    certificate: {
      notAfter: "2027-06-01T00:00:00Z",
      notBefore: "2026-01-01T00:00:00Z",
      sha256: "c".repeat(64),
      cnpj: CNPJ,
      subject: "",
      issuer: "",
    },
    ...patch,
  });
}

async function withCertificate(run: Fake) {
  run.stored.antt_ciot = {
    certificate: box.seal(
      JSON.stringify({ cert: "c", key: "k", chain: [] }),
      `${TENANT}:antt_ciot:certificate`,
    ),
  };
}

test("teste da ANTT: situacao e frota, elegibilidade gravada, nada declarado", async () => {
  const run = fake(overview({ integrations: [anttReady()] }), {
    antt: (service, body) =>
      service === "ConsultarSituacaoTransportador"
        ? {
            status: 200,
            body: {
              CPFCNPJTransportador: CNPJ,
              RNTRCTransportador: "012345678",
              NomeRazaoSocialTransportador: "TRANSPORTES TESTE",
              RNTRCAtivo: true,
              TipoTransportador: "ETC",
              EquiparadoTAC: false,
              Protocolo: "PROT1",
              Codigo: ["111"],
              Mensagem: ["Consulta realizada com sucesso!"],
            },
          }
        : {
            status: 200,
            body: {
              Codigo: ["111"],
              Frota: (body.Placas as string[]).map((plate) => ({
                PlacaVeiculo: plate,
                SituacaoVeiculoFrotaTransportador: plate !== "XYZ9876",
              })),
            },
          },
  });
  await withCertificate(run);
  const result = await testAntt(run.deps, admin, TENANT);
  assert.deepEqual(
    run.anttCalls.map((call) => call.service),
    ["ConsultarSituacaoTransportador", "ConsultarFrotaTransportador"],
  );
  assert.equal(run.anttCalls[0].baseUrl, ANTT_DEFAULT_BASE_URLS.homologacao);
  assert.deepEqual(run.anttCalls[0].body, {
    CpfCnpjInteressado: CNPJ,
    CpfCnpjTransportador: CNPJ,
    RNTRCTransportador: "012345678",
  });
  assert.deepEqual(run.anttCalls[1].body.Placas, ["ABC1D23", "XYZ9876"]);
  assert.equal(result.test.ok, true);
  assert.equal(result.test.eligible, true);
  assert.equal(result.test.protocol, "PROT1");
  assert.deepEqual(result.test.fleet, {
    checked: 2,
    belonging: ["ABC1D23"],
    notBelonging: ["XYZ9876"],
  });
  assert.match(result.test.warnings?.[0] ?? "", /XYZ9876/);
  assert.equal(run.patches.at(-1)?.patch.test?.result.eligible, true);
  assert.ok(run.anttCalls.every((call) => !/Declaracao/.test(call.service)));
});

test("teste da ANTT: TAC vai para IPEF; certificado recusado, vencido e rejeicao com codigo", async () => {
  const tac = fake(
    overview({ integrations: [anttReady({ baseUrls: { homologacao: "https://hml.local/pef" } })] }),
    {
      antt: (service) =>
        service === "ConsultarSituacaoTransportador"
          ? {
              status: 200,
              body: {
                Codigo: "111",
                RNTRCAtivo: true,
                TipoTransportador: "TAC",
                EquiparadoTAC: false,
              },
            }
          : { status: 200, body: { Codigo: "111", Frota: [] } },
    },
  );
  await withCertificate(tac);
  const tacResult = await testAntt(tac.deps, admin, TENANT);
  assert.equal(tac.anttCalls[0].baseUrl, "https://hml.local/pef");
  assert.equal(tacResult.test.ok, true);
  assert.equal(tacResult.test.eligible, false);
  assert.match(tacResult.test.message, /não gera CIOT direto.*TAC/);

  const tls = fake(overview({ integrations: [anttReady()] }), {
    antt: () => ({ status: 0, body: null, error: "tls_rejected" }),
  });
  await withCertificate(tls);
  const tlsResult = await testAntt(tls.deps, admin, TENANT);
  assert.equal(tlsResult.test.ok, false);
  assert.match(tlsResult.test.message, /recusou o certificado.*C1/);
  assert.equal(tls.patches.at(-1)?.patch.test?.result.ok, false);

  const rejected = fake(overview({ integrations: [anttReady()] }), {
    antt: () => ({ status: 400, body: { Codigo: ["216"], Mensagem: ["RNTRC não ativo."] } }),
  });
  await withCertificate(rejected);
  assert.match((await testAntt(rejected.deps, admin, TENANT)).test.message, /216: RNTRC não ativo/);

  const expired = fake(
    overview({
      integrations: [
        anttReady({
          certificate: {
            notAfter: "2026-12-01T00:00:00Z",
            notBefore: "",
            sha256: "c".repeat(64),
            cnpj: CNPJ,
            subject: "",
            issuer: "",
          },
        }),
      ],
    }),
  );
  await withCertificate(expired);
  const expiredResult = await testAntt(expired.deps, admin, TENANT);
  assert.equal(expiredResult.test.ok, false);
  assert.match(expiredResult.test.message, /vencido/);
  assert.equal(expired.anttCalls.length, 0);

  const fleetDown = fake(overview({ integrations: [anttReady()] }), {
    antt: (service) =>
      service === "ConsultarSituacaoTransportador"
        ? {
            status: 200,
            body: {
              Codigo: "111",
              RNTRCAtivo: true,
              TipoTransportador: "ETC",
              EquiparadoTAC: false,
            },
          }
        : { status: 503, body: null, error: "invalid_json" },
  });
  await withCertificate(fleetDown);
  const fleetResult = await testAntt(fleetDown.deps, admin, TENANT);
  assert.equal(fleetResult.test.ok, true);
  assert.equal(fleetResult.test.eligible, true);
  assert.equal(fleetResult.test.fleet, null);
  assert.match(fleetResult.test.warnings?.[0] ?? "", /Não deu para conferir as placas/);

  const noCertificate = fake(overview({ integrations: [] }));
  await rejects(testAntt(noCertificate.deps, admin, TENANT), /Envie o certificado A1/);
});

test("endereco da ANTT pela tela: invalido recusa; o do DCS grava vazio", async () => {
  const run = fake(overview());
  await rejects(setAnttBaseUrl(run.deps, admin, TENANT, "homologacao", "ftp://x"), /https/);
  await setAnttBaseUrl(
    run.deps,
    admin,
    TENANT,
    "homologacao",
    `${ANTT_DEFAULT_BASE_URLS.homologacao}/`,
  );
  assert.deepEqual(run.patches[0].patch, { baseUrls: { homologacao: null } });
  await setAnttBaseUrl(run.deps, admin, TENANT, "producao", "https://pef.antt.gov.br/ctx");
  assert.deepEqual(run.patches[1].patch, { baseUrls: { producao: "https://pef.antt.gov.br/ctx" } });
});

// Adaptadores de rede contra servidores locais ---------------------------------------------------

const network: { focusUrl: string; anttUrl: string; closers: Array<() => void> } = {
  focusUrl: "",
  anttUrl: "",
  closers: [],
};
const serverCa = createTestCa("AC Servidor Teste", false);
const clientCa = createTestCa("AC Cliente Teste", true);
const strangerCa = createTestCa("AC Estranha", true);
const serverPair = issueCertificate(serverCa, {
  commonName: "localhost",
  clientAuth: false,
  serverAuth: true,
  dnsNames: ["localhost"],
});
const clientPair = issueCertificate(clientCa, { commonName: "TRANSPORTES TESTE", cnpj: CNPJ });
const strangerPair = issueCertificate(strangerCa, { commonName: "OUTRA", cnpj: CNPJ });

before(async () => {
  const focus = createHttpServer((request, response) => {
    const auth = request.headers.authorization ?? "";
    const token = Buffer.from(auth.replace(/^Basic /, ""), "base64").toString();
    if (token !== "token-certo:") {
      response.writeHead(401, { "Content-Type": "text/html" }).end("<html>401</html>");
      return;
    }
    response
      .writeHead(404, { "Content-Type": "application/json" })
      .end(JSON.stringify({ codigo: "nao_encontrado" }));
  });
  await new Promise<void>((resolve) => focus.listen(0, "127.0.0.1", resolve));
  network.focusUrl = `http://127.0.0.1:${(focus.address() as AddressInfo).port}`;
  network.closers.push(() => focus.close());

  const server = pem(serverPair);
  const antt = createHttpsServer(
    {
      cert: server.cert,
      key: server.key,
      ca: [pem(clientCa).cert],
      requestCert: true,
      rejectUnauthorized: true,
    },
    (request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += chunk));
      request.on("end", () => {
        const body = JSON.parse(raw || "{}") as Record<string, unknown>;
        response.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            Codigo: ["111"],
            Servico: request.url,
            Recebido: body.CpfCnpjTransportador,
          }),
        );
      });
    },
  );
  await new Promise<void>((resolve) => antt.listen(0, "127.0.0.1", resolve));
  network.anttUrl = `https://localhost:${(antt.address() as AddressInfo).port}/pefServices`;
  network.closers.push(() => antt.close());

  const dir = mkdtempSync(join(tmpdir(), "frotak-antt-ca-"));
  const caFile = join(dir, "ca.pem");
  writeFileSync(caFile, pem(serverCa).cert);
  process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE = caFile;
  process.env.SMARTFLOW_FOCUS_URL_HOMOLOGACAO = network.focusUrl;
});

after(() => {
  for (const close of network.closers) close();
  delete process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE;
  delete process.env.SMARTFLOW_FOCUS_URL_HOMOLOGACAO;
});

test("HttpFocusProbe: Basic com o token; 401 em HTML vira status sem corpo", async () => {
  const probe = new HttpFocusProbe();
  const ok = await probe.get("homologacao", "token-certo", "/v2/cte/x");
  assert.equal(focusProbeOutcome(ok.status, ok.body), "ok");
  const refused = await probe.get("homologacao", "token-errado", "/v2/cte/x");
  assert.deepEqual(refused, { status: 401, body: null });
  process.env.SMARTFLOW_FOCUS_URL_PRODUCAO = "http://127.0.0.1:1";
  const down = await probe.get("producao", "t", "/v2/cte/x");
  delete process.env.SMARTFLOW_FOCUS_URL_PRODUCAO;
  assert.equal(down.status, 0);
  assert.equal(down.error, "network");
});

test("HttpsAnttProbe: TLS mutuo aceito, certificado de AC desconhecida recusado", async () => {
  const probe = new HttpsAnttProbe();
  const client = { ...pem(clientPair), chain: [] };
  const ok = await probe.call(
    network.anttUrl,
    "ConsultarSituacaoTransportador",
    { CpfCnpjTransportador: CNPJ },
    client,
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, {
    Codigo: ["111"],
    Servico: "/pefServices/ConsultarSituacaoTransportador",
    Recebido: CNPJ,
  });

  const stranger = await probe.call(
    network.anttUrl,
    "ConsultarSituacaoTransportador",
    {},
    { ...pem(strangerPair), chain: [] },
  );
  assert.equal(stranger.status, 0);
  assert.equal(stranger.error, "tls_reset");
  assert.match(
    anttTransportMessage(0, "tls_reset", network.anttUrl) ?? "",
    /certificado ainda não cadastrado/,
  );

  // Sem a AC extra, o servidor de teste nao e confiavel.
  const saved = process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE;
  delete process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE;
  const untrusted = await probe.call(network.anttUrl, "X", {}, client);
  process.env.SMARTFLOW_ANTT_EXTRA_CA_FILE = saved;
  assert.equal(untrusted.error, "server_untrusted");

  // Endereco que nao abre TCP (a homologacao da ANTT sem liberacao do servidor, 2026-12-29).
  const closed = await probe.call("https://127.0.0.1:1/pefServices", "X", {}, client);
  assert.equal(closed.error, "unreachable");
  assert.match(
    anttTransportMessage(0, "unreachable", "https://127.0.0.1:1/pefServices") ?? "",
    /não abriu a conexão.*pef@antt\.gov\.br.*liberação do servidor do FrotaK/,
  );

  assert.equal(classifyTlsError({ code: "ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE" }), "tls_rejected");
  assert.equal(classifyTlsError(new Error("timeout")), "unreachable");
  assert.equal(classifyTlsError(new Error("timeout"), true), "timeout");
  assert.equal(classifyTlsError({ code: "ETIMEDOUT" }), "unreachable");
  assert.equal(classifyTlsError({ code: "ECONNREFUSED" }), "unreachable");
  assert.equal(classifyTlsError({ code: "ENOTFOUND" }), "network");
  assert.equal(classifyTlsError({ code: "ECONNRESET" }, true), "tls_reset");
  assert.equal(classifyTlsError({ code: "ECONNRESET" }, false), "network");
});
