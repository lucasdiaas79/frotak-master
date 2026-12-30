import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  cancelCiot,
  cancelManualCiot,
  ciotCancelReasonProblem,
  classifyCiotProof,
  closeManualCiot,
  declareCiot,
  declareCiotContingency,
  parseCiotCode,
  rectifyCiot,
  rectifyValueOf,
  rectifyValueProblem,
  registerCiot,
  registerCiotProblems,
} from "@/modules/smartflow-docs/application/ciot";
import {
  createCiotServer,
  type AnttAccess,
  type AnttEnvironment,
  type AnttGateway,
  type CiotAttemptRecord,
  type CiotDueJob,
  type CiotServerStore,
  type ClientCertificate,
  type FinishResult,
} from "@/modules/smartflow-docs/application/ciotServer";
import {
  CteServerError,
  type CteUserGate,
  type SealedSecret,
} from "@/modules/smartflow-docs/application/cteServer";
import type { SmartflowCiotRepository } from "@/modules/smartflow-docs/application/ports";
import {
  ciotActions,
  ciotArchiveWarning,
  ciotSummary,
  formatCiotCode,
  validValidation,
  type CiotDocument,
  type CiotPermissions,
  type CiotSnapshot,
  type CiotValidation,
} from "@/modules/smartflow-docs/domain/ciot";
import {
  anttDate,
  cancelBody,
  closeBody,
  consultBody,
  interpretCancel,
  interpretClose,
  interpretConsult,
  interpretDeclaration,
  interpretFleet,
  interpretRectification,
  interpretTransporter,
  isOfficialAnttUrl,
  parseAnttReply,
  rectificationBody,
  simulatedOperationId,
  validationVerdict,
  type AnttCall,
} from "@/modules/smartflow-docs/domain/ciotAntt";
import {
  buildCiotConference,
  ciotPayloadFingerprint,
  ciotRuleChecks,
  finalizeCiotPayload,
} from "@/modules/smartflow-docs/domain/ciotMapping";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent } from "@/modules/smartflow-docs/domain/events";
import {
  currentPisoVersion,
  evaluatePiso,
  pisoNeedsConfirmation,
  pisoRecord,
  type PisoContext,
  type PisoInput,
  type PisoVersion,
} from "@/modules/smartflow-docs/domain/piso";
import type { DocEvent } from "@/modules/smartflow-docs/domain/types";
import { EnvCiotIdGenerator } from "@/modules/smartflow-docs/infrastructure/anttIdGenerator";
import {
  ciotSnapshotFromRpc,
  pisoContextFromJson,
} from "@/modules/smartflow-docs/infrastructure/ciotRows";
import { SupabaseSmartflowCiotRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowCiot";
import { WebCryptoCte } from "@/modules/smartflow-docs/infrastructure/webCryptoCte";
import { override } from "./smartflow-cte-fixture.ts";
import { ANTT_HML, ciotContext, ciotReady, NOW, piso } from "./smartflow-ciot-fixture.ts";

// CIOT (Onda 5, demandas 20 a 29, D54 a D65): piso minimo, declaracao no formato do DCS, respostas
// da ANTT, acoes da tela, o servidor com loja, portao e ANTT em memoria (a cifra do certificado e a
// de verdade), o retrato do banco, os casos de uso do navegador e a rota.

const KEY = Buffer.alloc(32, 0x6a);
process.env.SMARTFLOW_SECRETS_KEY = KEY.toString("base64");
process.env.SMARTFLOW_ANTT_ID_GENERATOR = "simulador";
const TENANT = "22222222-2222-4222-8222-222222222222";
const OFFICIAL_HML = "https://appservices-hml.antt.gov.br/pefServices";
const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const ahead = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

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

const CERTIFICATE = JSON.stringify({ cert: "CERT", key: "KEY", chain: [] });

function rejectsWith(expected: string, status?: number) {
  return (error: unknown) => {
    assert.ok(error instanceof CteServerError, String(error));
    assert.equal(error.code, expected);
    if (status !== undefined) assert.equal(error.status, status);
    return true;
  };
}

function ciotDoc(partial: Partial<CiotDocument> & { id: string }): CiotDocument {
  return {
    status: "pendente",
    provider: "antt",
    environment: "homologacao",
    reference: `FK${partial.id}`,
    code: null,
    verifier: null,
    protocol: null,
    notice: null,
    operationId: null,
    operationYear: null,
    operationType: "1",
    tripStart: "2026-12-30",
    tripEnd: "2027-01-02",
    cancelDeadline: null,
    currentValues: null,
    issuedAt: null,
    generatedAt: null,
    cancelledAt: null,
    closedAt: null,
    cancelReason: null,
    filePath: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastErrorKind: null,
    lastSyncedAt: null,
    lastSyncSource: null,
    syncDueAt: null,
    syncAttempts: 0,
    replacesDocumentId: null,
    sentPayload: null,
    errors: [],
    contingency: null,
    closing: null,
    cancel: null,
    manual: null,
    piso: null,
    noticeLost: false,
    previousOperations: [],
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...partial,
  };
}

function snapshotOf(partial: Partial<CiotSnapshot> = {}): CiotSnapshot {
  return {
    freightId: "f1",
    currentId: null,
    canAudit: true,
    active: true,
    lifecycleStatus: "in_progress",
    required: true,
    fleetType: "propria",
    tripFinished: false,
    stage: null,
    mdfeOpen: false,
    contingencySince: null,
    antt: { status: "active", environment: "homologacao", ready: true, eligible: true },
    documents: [],
    attempts: [],
    validations: [],
    rectifications: [],
    ...partial,
  };
}

function validation(partial: Partial<CiotValidation> = {}): CiotValidation {
  return {
    id: "val-old",
    environment: "homologacao",
    outcome: "liberado",
    plates: ["SFA1A11", "SFB2B22"],
    reasons: [],
    warnings: [],
    protocol: null,
    message: null,
    checkedBy: "Operadora Emissora",
    checkedAt: ago(HOUR),
    ...partial,
  };
}

/** CIOT gerado na ANTT pelo FrotaK (12 + 4 do verificador). */
function generated(partial: Partial<CiotDocument> = {}) {
  return ciotDoc({
    id: "doc-g",
    status: "gerado",
    code: "123456789012",
    verifier: "1234",
    operationId: "S26000000005",
    operationYear: 2026,
    cancelDeadline: ahead(HOUR),
    ...partial,
  });
}

function call(body: unknown, extra: Partial<AnttCall> = {}): AnttCall {
  return {
    status: 200,
    body,
    method: "POST",
    endpoint: `${ANTT_HML}/Servico`,
    startedAt: NOW.toISOString(),
    finishedAt: NOW.toISOString(),
    latencyMs: 10,
    ...extra,
  };
}

// Piso minimo (D57) -------------------------------------------------------------------------------

const PISO_INPUT: PisoInput = {
  operationType: "1",
  cargoType: 5,
  axles: 5,
  distanceKm: 330,
  highPerformance: false,
  emptyReturn: false,
  freightValue: 4500,
  environment: "homologacao",
};

function version(partial: Partial<PisoVersion> & { id: string }): PisoVersion {
  return { ...piso().versions[0], ...partial };
}

test("piso: a versao que vale hoje, e producao so com tabela oficial", () => {
  assert.equal(currentPisoVersion(piso(), "homologacao")?.id, "TESTE-E2E");
  assert.equal(currentPisoVersion(piso(), "producao"), null);
  assert.equal(currentPisoVersion(null, "homologacao"), null);
  const many: PisoContext = {
    today: "2026-12-30",
    versions: [
      version({ id: "V1", vigenciaInicio: "2026-01-01" }),
      version({ id: "V2", vigenciaInicio: "2026-06-01" }),
      version({ id: "FUTURA", vigenciaInicio: "2027-01-01" }),
      version({ id: "VENCIDA", vigenciaInicio: "2026-07-01", vigenciaFim: "2026-12-01" }),
      version({ id: "OFICIAL", situacao: "oficial", vigenciaInicio: "2025-01-01" }),
    ],
  };
  assert.equal(currentPisoVersion(many, "homologacao")?.id, "V2");
  assert.equal(currentPisoVersion(many, "producao")?.id, "OFICIAL");
});

test("piso: tabelas A e C, retorno vazio com o fator da versao e frete abaixo do piso", () => {
  const a = evaluatePiso(piso(), PISO_INPUT);
  // 330 km x 6,00 + 600 = 2.580,00
  assert.equal(a.situacao, "conforme");
  assert.equal(a.tabela, "A");
  assert.equal(a.piso, 2580);
  assert.equal(a.diferenca, 1920);
  assert.equal(a.versaoTeste, true);
  assert.match(a.mensagem, /Piso mínimo de R\$\s2\.580,00 \(tabela A, versão TESTE-E2E\)/);
  assert.equal(pisoNeedsConfirmation(a), false);

  const c = evaluatePiso(piso(), { ...PISO_INPUT, highPerformance: true });
  // 330 x 4,50 + 450 = 1.935,00
  assert.equal(c.tabela, "C");
  assert.equal(c.piso, 1935);

  const back = evaluatePiso(piso(), { ...PISO_INPUT, emptyReturn: true });
  // 2.580,00 + 0,92 x 6,00 x 330 = 4.401,60
  assert.equal(back.piso, 4401.6);
  assert.equal(back.fatorRetorno, 0.92);
  assert.equal(back.situacao, "conforme");

  const below = evaluatePiso(piso(), { ...PISO_INPUT, freightValue: 2000 });
  assert.equal(below.situacao, "abaixo");
  assert.equal(below.diferenca, -580);
  assert.match(below.mensagem, /R\$\s580,00 abaixo do piso mínimo de R\$\s2\.580,00/);
  assert.equal(evaluatePiso(piso(), { ...PISO_INPUT, freightValue: 2580 }).situacao, "conforme");
});

test("piso: sem tabela, sem regra e carga fracionada; a confirmacao fica gravada", () => {
  const noRule: PisoContext = {
    today: "2026-12-30",
    versions: [version({ id: "SEM-FATOR", parametros: {} })],
  };
  const rule = evaluatePiso(noRule, { ...PISO_INPUT, emptyReturn: true });
  assert.equal(rule.situacao, "sem_regra");
  assert.equal(pisoNeedsConfirmation(rule), true);
  // Sem retorno vazio a mesma versao calcula normalmente.
  assert.equal(evaluatePiso(noRule, PISO_INPUT).situacao, "conforme");

  const noCoefficient = evaluatePiso(piso(), { ...PISO_INPUT, axles: 3 });
  assert.equal(noCoefficient.situacao, "sem_tabela");
  assert.match(noCoefficient.mensagem, /não tem coeficiente para o tipo de carga 5 com 3 eixos/);
  const noDistance = evaluatePiso(piso(), { ...PISO_INPUT, distanceKm: null });
  assert.match(noDistance.mensagem, /Informe a distância/);
  const production = evaluatePiso(piso(), { ...PISO_INPUT, environment: "producao" });
  assert.equal(production.situacao, "sem_tabela");
  assert.match(production.mensagem, /tabela oficial/);
  assert.equal(pisoNeedsConfirmation(production), true);

  const fractional = evaluatePiso(piso(), { ...PISO_INPUT, operationType: "2" });
  assert.equal(fractional.situacao, "nao_aplica");
  assert.equal(pisoNeedsConfirmation(fractional), false);

  const record = pisoRecord(production, { by: "u1", label: "Operadora", at: NOW.toISOString() });
  assert.equal(record.situacao, "sem_tabela");
  assert.deepEqual(record.confirmacao, {
    confirmado: true,
    por: "u1",
    porNome: "Operadora",
    em: NOW.toISOString(),
  });
  assert.equal("confirmacao" in pisoRecord(evaluatePiso(piso(), PISO_INPUT)), false);
});

// Declaracao (22, 23, D54, D58) -------------------------------------------------------------------

const EXPECTED_PAYLOAD = {
  TipoOperacao: 1,
  CpfCnpjContratado: "14725836000168",
  RNTRCContratado: "012345678",
  CpfCnpjContratante: "11222333000181",
  CpfCnpjDestinatario: "12ABC34501DE35",
  ValorFrete: "4500.00",
  DataInicioViagem: "2026-12-30",
  DataFimViagem: "2027-01-02",
  Veiculos: [
    { Placa: "SFA1A11", NumeroEixos: "3" },
    { Placa: "SFB2B22", NumeroEixos: "2" },
  ],
  OrigemDestino: [
    {
      Origem: { CodigoMunicipioOrigem: "2806701", CepOrigem: "49100000" },
      Destino: { CodigoMunicipioDestino: "2927408", CepDestino: "40000000" },
      DistanciaPercorrida: 330,
    },
  ],
  DadosCarga: { CodigoNaturezaCarga: "2521", PesoCarga: "32000.50", CodigoTipoCarga: "5" },
  InfPagamento: [
    {
      TipoPagamento: 2,
      CodigoInstituicaoFinanceira: "001",
      NumeroAgencia: "1234",
      NumeroConta: "56789-0",
      CpfCnpjCreditado: "14725836000168",
      IndPagamento: "1",
      NumeroParcela: "1",
      DataVencimento: "2027-01-29",
      ValorParcela: "4500.00",
    },
  ],
  InfIndicadoresOperacionais: {
    IndAltoDesempenho: "false",
    IndRetornoVazio: "false",
    ComposicaoVeicular: "true",
  },
};

test("conferencia: a declaracao no formato do DCS, com placas, origem dos dados e piso", () => {
  const conference = buildCiotConference(ciotReady(), NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  assert.equal(conference.route.mode, "direct");
  assert.equal(conference.environment, "homologacao");
  assert.deepEqual(conference.plates, ["SFA1A11", "SFB2B22"]);
  assert.deepEqual(conference.payload, EXPECTED_PAYLOAD);
  assert.equal(conference.piso.situacao, "conforme");
  assert.equal(conference.pisoConfirmation, false);
  const field = (key: string) => conference.fields.find((item) => item.key === key);
  assert.equal(field("data_fim")?.origin, "manual");
  assert.equal(field("data_fim")?.source, "Digitado por Operadora Emissora");
  assert.equal(field("contratado.documento")?.origin, "auto");
  assert.equal(field("derivado.identificador")?.group, "envio");
  assert.equal(field("derivado.composicao")?.value, "Sim · cavalo e 1 carreta(s)");
  assert.equal(field("pagamento.conta")?.section, "fiscal");

  // Sem os dados digitados, cada campo que falta vira pendencia editavel.
  const missing = buildCiotConference(ciotContext(), NOW);
  assert.equal(missing.ready, false);
  const ids = missing.pendencias.map((item) => item.id);
  for (const key of ["data_fim", "distancia_km", "carga.natureza", "pagamento.tipo"]) {
    assert.ok(ids.includes(`campo:${key}`), `${key} em ${ids.join(", ")}`);
  }
});

test("conferencia: identificador, data e contingencia entram so no envio, na ordem do DCS", () => {
  const conference = buildCiotConference(ciotReady(), NOW);
  const sent = finalizeCiotPayload(conference.payload, {
    operationId: "S26000000001",
    declaredAt: NOW,
  });
  assert.deepEqual(Object.keys(sent).slice(0, 3), [
    "IdOperacaoTransporte",
    "TipoOperacao",
    "CpfCnpjContratado",
  ]);
  assert.equal(sent.IdOperacaoTransporte, "S26000000001");
  // 15:20:05 UTC = 12:20:05 em Brasilia (regra B4).
  assert.equal(sent.DataDeclaracao, "2026-12-30T12:20:05");
  assert.equal(sent.IndContingencia, "false");
  assert.equal("JustificativaContingencia" in sent, false);

  const contingency = finalizeCiotPayload(conference.payload, {
    operationId: "S26000000001",
    declaredAt: NOW,
    contingency: "ANTT fora do ar desde as 11h",
  });
  assert.equal(contingency.IndContingencia, "true");
  assert.equal(contingency.JustificativaContingencia, "ANTT fora do ar desde as 11h");
  const keys = Object.keys(contingency);
  assert.ok(keys.indexOf("DataDeclaracao") < keys.indexOf("IndContingencia"));
  assert.ok(keys.indexOf("JustificativaContingencia") < keys.indexOf("DataInicioViagem"));

  // A impressao conferida nao muda com o que so entra no envio, mas muda com o ambiente (D58).
  assert.equal(ciotPayloadFingerprint(sent, "homologacao"), conference.fingerprint);
  assert.equal(ciotPayloadFingerprint(contingency, "homologacao"), conference.fingerprint);
  assert.notEqual(ciotPayloadFingerprint(conference.payload, "producao"), conference.fingerprint);
  const other = { ...conference.payload, ValorFrete: "4600.00" };
  assert.notEqual(ciotPayloadFingerprint(other, "homologacao"), conference.fingerprint);
});

test("regras do DCS: datas, valores, eixos, placas e carga fracionada", () => {
  const base = buildCiotConference(ciotReady(), NOW).draft.values;
  const ids = (values: Record<string, unknown>) =>
    ciotRuleChecks({ ...base, ...values } as typeof base, NOW).map((item) => item.id);
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ data_inicio: "2026-12-29" }), ["regra:data_inicio_passada"]);
  // Hoje + 30 dias = 2027-01-29 (regra B22).
  assert.deepEqual(ids({ data_inicio: "2027-01-29", data_fim: "2027-01-30" }), []);
  assert.deepEqual(ids({ data_inicio: "2027-01-30", data_fim: "2027-01-31" }), [
    "regra:data_inicio_30",
  ]);
  assert.deepEqual(ids({ data_fim: "2026-12-29" }), ["regra:data_fim"]);
  assert.deepEqual(ids({ data_fim: "2027-03-30" }), []);
  assert.deepEqual(ids({ data_fim: "2027-03-31" }), ["regra:data_fim_90"]);
  assert.deepEqual(ids({ valor_frete: 0 }), ["regra:valor_frete"]);
  assert.deepEqual(ids({ "carga.peso_kg": 0 }), ["regra:peso"]);
  assert.deepEqual(ids({ "carga.peso_kg": 10_000_000 }), ["regra:peso"]);
  assert.deepEqual(ids({ distancia_km: 0 }), ["regra:distancia"]);
  assert.deepEqual(ids({ "carga.natureza": "25A1" }), ["regra:natureza"]);
  assert.deepEqual(ids({ "veiculo.eixos": 5 }), ["regra:eixos_cavalo"]);
  assert.deepEqual(ids({ "veiculo.eixos": 1 }), ["regra:eixos_cavalo"]);
  assert.deepEqual(ids({ "reboque_1.eixos": 5 }), ["regra:eixos_carreta_1"]);
  assert.deepEqual(ids({ "reboque_2.placa": "SFA1A11" }), ["regra:placa_repetida"]);
  assert.deepEqual(ids({ "pagamento.valor_parcela": 0 }), ["regra:valor_parcela"]);
  assert.deepEqual(ids({ tipo_operacao: "2", "carga.contratantes_frac": ["11.222.333/0001-81"] }), [
    "regra:contratantes_frac",
  ]);
  assert.deepEqual(ids({ tipo_operacao: "2", "carga.contratantes_frac": ["14725836000168"] }), []);
});

test("conferencia: rota manual, piso abaixo e piso que pede confirmacao", () => {
  const third = ciotReady();
  third.freight.fleetType = "terceiro";
  const thirdConference = buildCiotConference(third, NOW);
  assert.equal(thirdConference.ready, false);
  assert.equal(thirdConference.route.mode, "manual");
  const route = thirdConference.pendencias.find((item) => item.id === "regra:rota");
  assert.match(route?.message ?? "", /instituição de pagamento \(IPEF\)/);

  const noAntt = ciotReady();
  noAntt.integrations.antt = undefined;
  const noAnttRoute = buildCiotConference(noAntt, NOW).route;
  assert.equal(noAnttRoute.mode, "manual");
  assert.equal(noAnttRoute.mode === "manual" && noAnttRoute.ipef, false);

  const ineligible = ciotReady();
  ineligible.integrations.antt = {
    ...ineligible.integrations.antt!,
    test: { ok: true, eligible: false, reasons: ["RNTRC equiparado a TAC"] },
  };
  const ineligibleRoute = buildCiotConference(ineligible, NOW).route;
  assert.equal(ineligibleRoute.mode, "manual");
  assert.match(ineligibleRoute.mode === "manual" ? ineligibleRoute.reason : "", /equiparado/);

  const low = ciotReady();
  low.drafts.ciot = { ...low.drafts.ciot, valor_frete: override(2000, 4500) };
  const lowConference = buildCiotConference(low, NOW);
  assert.equal(lowConference.ready, false);
  assert.equal(lowConference.piso.situacao, "abaixo");
  const pisoIssue = lowConference.pendencias.find((item) => item.id === "regra:piso");
  assert.equal(pisoIssue?.field, "valor_frete");
  assert.equal(lowConference.fields.find((item) => item.key === "valor_frete")?.origin, "override");

  const noTable = ciotReady();
  noTable.piso = undefined;
  const noTableConference = buildCiotConference(noTable, NOW);
  assert.equal(noTableConference.ready, true);
  assert.equal(noTableConference.piso.situacao, "sem_tabela");
  assert.equal(noTableConference.pisoConfirmation, true);
  // O piso nao entra na impressao: a mesma declaracao conferida.
  assert.equal(noTableConference.fingerprint, buildCiotConference(ciotReady(), NOW).fingerprint);

  const production = ciotReady();
  production.integrations.antt = { ...production.integrations.antt!, environment: "producao" };
  const productionConference = buildCiotConference(production, NOW);
  assert.equal(productionConference.environment, "producao");
  assert.equal(productionConference.pisoConfirmation, true);
});

// Respostas da ANTT (D54, D55, D59 a D63) ---------------------------------------------------------

test("ANTT: leitura sem diferenciar maiusculas, codigo em texto ou lista", () => {
  const reply = parseAnttReply({ codigo: ["110", "111"], MENSAGEM: "ok", protocolo: " P1 " });
  assert.deepEqual(reply.codes, ["110", "111"]);
  assert.deepEqual(reply.messages, ["ok"]);
  assert.equal(reply.success, true);
  assert.equal(reply.protocol, "P1");
  assert.equal(parseAnttReply({ Codigo: ["110", "208"] }).success, false);
  assert.equal(parseAnttReply({ Codigo: [] }).success, false);
  assert.equal(parseAnttReply("texto").success, false);
  assert.equal(parseAnttReply([{ Codigo: "110" }]).success, false);
});

test("ANTT: declaracao gerada, ja existente, rejeitada e falha tecnica", () => {
  const joined = interpretDeclaration(
    call({
      Codigo: "110",
      CodigoIdentificacaoOperacao: "1234.5678.9012-3456",
      Protocolo: "P-D",
      AvisoTransportador: "  Pagamento até o quinto dia.  ",
    }),
    ANTT_HML,
  );
  assert.equal(joined.kind, "gerado");
  if (joined.kind === "gerado") {
    assert.equal(joined.outcome, "sucesso");
    assert.equal(joined.result.code, "123456789012");
    assert.equal(joined.result.verifier, "3456");
    assert.equal(joined.result.protocol, "P-D");
    assert.equal(joined.result.notice, "Pagamento até o quinto dia.");
  }
  const separate = interpretDeclaration(
    call({ Codigo: "110", CIOT: "123456789012", CodigoVerificador: "3456" }),
    ANTT_HML,
  );
  assert.equal(separate.kind === "gerado" && separate.result.verifier, "3456");

  const existing = interpretDeclaration(
    call({ Codigo: "219", Mensagem: "Identificador já utilizado" }),
    ANTT_HML,
  );
  assert.deepEqual(existing, {
    kind: "existente",
    outcome: "pendente",
    message: "219: Identificador já utilizado",
  });

  const rejected = interpretDeclaration(
    call({ Codigo: ["291", "210"], Mensagem: ["Abaixo do piso", "Eixos"], Protocolo: "P-R" }),
    ANTT_HML,
  );
  assert.equal(rejected.kind, "rejeitado");
  if (rejected.kind === "rejeitado") {
    assert.equal(rejected.outcome, "erro_negocio");
    assert.deepEqual(rejected.result.errors, [
      { codigo: "291", mensagem: "Abaixo do piso" },
      { codigo: "210", mensagem: "Eixos" },
    ]);
    assert.equal(rejected.result.errorCode, "291");
    assert.equal(rejected.result.errorMessage, "291: Abaixo do piso; 210: Eixos");
    assert.equal(rejected.result.errorKind, "negocio");
    assert.equal(rejected.result.protocol, "P-R");
  }

  const down = interpretDeclaration(call(null, { status: 503 }), ANTT_HML);
  assert.equal(down.kind, "indisponivel");
  assert.equal(down.kind === "indisponivel" && down.code, "antt_http_503");
  assert.equal(down.outcome, "erro_tecnico");
  const reset = interpretDeclaration(call(null, { status: 0, error: "tls_reset" }), ANTT_HML);
  assert.equal(reset.kind === "indisponivel" && reset.code, "antt_tls_reset");
  assert.match(reset.kind === "indisponivel" ? reset.message : "", /conexão segura/);
  const unreachable = interpretDeclaration(
    call(null, { status: 0, error: "unreachable" }),
    ANTT_HML,
  );
  assert.ok(unreachable.kind === "indisponivel" && unreachable.message.includes(ANTT_HML));
  const noCode = interpretDeclaration(call({ qualquer: 1 }), ANTT_HML);
  assert.equal(
    noCode.kind === "indisponivel" && noCode.message,
    "A ANTT respondeu sem código de retorno.",
  );
});

test("ANTT: consulta, cancelamento, encerramento e retificacao", () => {
  const found = interpretConsult(
    call({ Codigo: "110", CodigoIdentificacaoOperacao: "1234567890123456" }),
    ANTT_HML,
  );
  assert.deepEqual(found, {
    kind: "encontrado",
    outcome: "sucesso",
    code: "123456789012",
    verifier: "3456",
  });
  assert.equal(interpretConsult(call({ Codigo: "220" }), ANTT_HML).kind, "nao_encontrado");
  assert.equal(interpretConsult(call({ Codigo: "110" }), ANTT_HML).kind, "nao_encontrado");
  const refused = interpretConsult(call({ Codigo: "299", Mensagem: "Erro" }), ANTT_HML);
  assert.equal(refused.kind, "indisponivel");
  assert.equal(refused.outcome, "erro_negocio");
  assert.equal(
    refused.kind === "indisponivel" && refused.message,
    "A ANTT recusou a consulta (299: Erro).",
  );

  const cancelled = interpretCancel(
    call({ Codigo: "110", Protocolo: "P-C", DataCancelamento: "2026-12-30T12:30:00" }),
    ANTT_HML,
  );
  assert.equal(cancelled.kind, "cancelado");
  assert.equal(cancelled.kind === "cancelado" && cancelled.message, null);
  assert.equal(
    cancelled.kind === "cancelado" && anttDate(cancelled.at),
    "2026-12-30T15:30:00.000Z",
  );
  const already = interpretCancel(call({ Codigo: "222", Mensagem: "Já cancelada" }), ANTT_HML);
  assert.equal(already.kind, "cancelado");
  assert.equal(already.kind === "cancelado" && already.message, "222: Já cancelada");
  const late = interpretCancel(call({ Codigo: "221", Mensagem: "Prazo" }), ANTT_HML);
  assert.equal(late.kind, "recusado");
  assert.deepEqual(late.kind === "recusado" && late.codes, ["221"]);
  assert.equal(interpretCancel(call(null, { status: 500 }), ANTT_HML).kind, "erro");

  assert.equal(interpretClose(call({ Codigo: "251" }), ANTT_HML).kind, "encerrado");
  assert.equal(interpretClose(call({ Codigo: "253", Mensagem: "x" }), ANTT_HML).kind, "recusado");
  assert.equal(interpretRectification(call({ Codigo: "110" }), ANTT_HML).kind, "retificada");
  const lotacao = interpretRectification(call({ Codigo: "320", Mensagem: "Lotação" }), ANTT_HML);
  assert.equal(lotacao.kind, "recusada");

  assert.equal(anttDate("2026-12-30T12:30:00Z"), "2026-12-30T12:30:00.000Z");
  assert.equal(anttDate("2026-12-30T12:30:00-03:00"), "2026-12-30T15:30:00.000Z");
  assert.equal(anttDate("ontem"), null);
  assert.equal(anttDate(null), null);
});

test("ANTT: corpos de consulta, cancelamento, encerramento e retificacao", () => {
  assert.deepEqual(consultBody("S26000000001", 2026), {
    CodigoIdentificacaoOperacao: "S26000000001",
    AnoDeclaracao: 2026,
  });
  assert.deepEqual(cancelBody("123456789012", "3456", "Viagem não aconteceu"), {
    CodigoIdentificacaoOperacao: "1234567890123456",
    MotivoCancelamento: "Viagem não aconteceu",
  });
  // Lotacao leva o peso total; fracionada nao.
  assert.deepEqual(closeBody("123456789012", "3456", "1", "32000.50"), {
    CodigoIdentificacaoOperacao: "1234567890123456",
    DadosCarga: { PesoTotalCarga: "32000.50" },
  });
  assert.deepEqual(closeBody("123456789012", "3456", "2", "32000.50"), {
    CodigoIdentificacaoOperacao: "1234567890123456",
  });
  assert.deepEqual(
    rectificationBody("123456789012", "3456", {
      valorFrete: "5000.00",
      pesoCarga: null,
      naturezaCarga: "2522",
    }),
    {
      CodigoIdentificacaoOperacao: "1234567890123456",
      ValorFrete: "5000.00",
      DadosCarga: { CodigoNaturezaCarga: "2522" },
    },
  );
});

test("ANTT: transportador, frota e o veredito da validacao (B14, B15)", () => {
  const transporter = interpretTransporter(
    call({
      codigo: "110",
      cpfcnpjtransportador: "14725836000168",
      RNTRCTransportador: "012345678",
      NomeRazaoSocialTransportador: "Transportes SF",
      RNTRCAtivo: "S",
      TipoTransportador: "etc",
      EquiparadoTAC: 0,
    }),
    ANTT_HML,
  );
  assert.equal(transporter.kind, "ok");
  if (transporter.kind !== "ok") return;
  assert.deepEqual(transporter.value, {
    taxId: "14725836000168",
    rntrc: "012345678",
    name: "Transportes SF",
    rntrcActive: true,
    kind: "ETC",
    equiparadoTac: false,
  });
  assert.equal(
    interpretTransporter(call({ Codigo: "216", Mensagem: "CNPJ e RNTRC" }), ANTT_HML).kind,
    "recusado",
  );

  const fleet = interpretFleet(
    call({
      Codigo: "110",
      Frota: [
        { PlacaVeiculo: "sfa-1a11", SituacaoVeiculoFrotaTransportador: "true" },
        { PlacaVeiculo: "SFB2B22", SituacaoVeiculoFrotaTransportador: false },
        "lixo",
      ],
    }),
    ANTT_HML,
    ["SFA1A11", "SFB2B22", "SFA1A11"],
  );
  assert.equal(fleet.kind, "ok");
  if (fleet.kind !== "ok") return;
  assert.deepEqual(fleet.value, { checked: 2, belonging: ["SFA1A11"], notBelonging: ["SFB2B22"] });

  const all = { checked: 2, belonging: ["SFA1A11", "SFB2B22"], notBelonging: [] };
  assert.deepEqual(validationVerdict(transporter.value, all), { outcome: "liberado", reasons: [] });
  const blocked = validationVerdict(transporter.value, fleet.value);
  assert.equal(blocked.outcome, "bloqueado");
  assert.match(blocked.reasons[0], /SFB2B22 \(regra B15\)/);
  const tac = validationVerdict({ ...transporter.value, kind: "TAC" }, all);
  assert.match(tac.reasons[0], /como TAC: o CIOT sai por uma instituição de pagamento/);
  const equated = validationVerdict({ ...transporter.value, equiparadoTac: true }, all);
  assert.match(equated.reasons[0], /equipara a empresa ao TAC/);
  const inactive = validationVerdict({ ...transporter.value, rntrcActive: false }, all);
  assert.match(inactive.reasons[0], /RNTRC da empresa não está ativo/);
});

test("ANTT: endereco oficial e o identificador simulado (D55)", async () => {
  assert.equal(isOfficialAnttUrl(OFFICIAL_HML), true);
  assert.equal(isOfficialAnttUrl("https://antt.gov.br/x"), true);
  assert.equal(isOfficialAnttUrl("https://xantt.gov.br/x"), false);
  assert.equal(isOfficialAnttUrl("https://antt.gov.br.exemplo.com/x"), false);
  assert.equal(isOfficialAnttUrl(ANTT_HML), false);
  assert.equal(isOfficialAnttUrl("https://localhost:57592/pefServices"), false);
  // Sem endereco, ou endereco ilegivel, conta como oficial: nunca simula por engano.
  assert.equal(isOfficialAnttUrl(null), true);
  assert.equal(isOfficialAnttUrl("nao e endereco"), true);
  assert.equal(simulatedOperationId(2026, 1), "S26000000001");
  assert.equal(simulatedOperationId(2027, 123456789), "S27123456789");

  const ids = new EnvCiotIdGenerator();
  const input = { cnpj: "14725836000168", year: 2026, sequence: 3, baseUrl: ANTT_HML };
  assert.equal(await ids.generate(input), "S26000000003");
  await assert.rejects(
    ids.generate({ ...input, baseUrl: OFFICIAL_HML }),
    rejectsWith("SMARTFLOW_CIOT_ID_GENERATOR_MISSING", 503),
  );
  delete process.env.SMARTFLOW_ANTT_ID_GENERATOR;
  try {
    await assert.rejects(ids.generate(input), rejectsWith("SMARTFLOW_CIOT_ID_GENERATOR_MISSING"));
  } finally {
    process.env.SMARTFLOW_ANTT_ID_GENERATOR = "simulador";
  }
});

// Tela: acoes, validacao, resumo e aviso do arquivamento ------------------------------------------

const ALL: CiotPermissions = { issue: true, cancel: true, correct: true, close: true, audit: true };
const VIEWER: CiotPermissions = {
  issue: false,
  cancel: false,
  correct: false,
  close: false,
  audit: true,
};
const at = NOW.getTime();

test("acoes: rota direta sem CIOT, contingencia de 30 minutos e perfis", () => {
  const empty = ciotActions(snapshotOf(), ALL, { direct: true, now: at });
  assert.equal(empty.validate, true);
  assert.equal(empty.declare, true);
  assert.equal(empty.registerManual, true);
  assert.equal(empty.contingency, false);
  assert.equal(empty.consult, false);
  assert.equal(empty.blockedReason, null);

  const recentFailure = snapshotOf({ contingencySince: ago(10 * 60 * 1000) });
  assert.equal(ciotActions(recentFailure, ALL, { direct: true, now: at }).contingency, true);
  const oldFailure = snapshotOf({ contingencySince: ago(31 * 60 * 1000) });
  assert.equal(ciotActions(oldFailure, ALL, { direct: true, now: at }).contingency, false);

  const viewer = ciotActions(snapshotOf(), VIEWER, { direct: true, now: at });
  assert.equal(viewer.declare || viewer.validate || viewer.registerManual, false);
  assert.equal(viewer.blockedReason, "Seu perfil acompanha o CIOT, mas não declara nem registra.");
  const archived = ciotActions(snapshotOf({ active: false }), ALL, { direct: true, now: at });
  assert.equal(archived.declare, false);
  assert.equal(archived.blockedReason, "Frete encerrado.");
  const notRequired = ciotActions(snapshotOf({ required: false }), ALL, { direct: true });
  assert.equal(notRequired.blockedReason, "Este frete não exige CIOT.");
  assert.equal(ciotActions(null, ALL, { direct: true }).declare, false);

  // Rota manual: so o registro a mao.
  const manualRoute = ciotActions(snapshotOf(), ALL, { direct: false, now: at });
  assert.equal(manualRoute.declare || manualRoute.validate, false);
  assert.equal(manualRoute.registerManual, true);
});

test("acoes: CIOT gerado, prazo de cancelamento, viagem concluida e retificacao", () => {
  const withDoc = (doc: CiotDocument, extra: Partial<CiotSnapshot> = {}) =>
    ciotActions(snapshotOf({ currentId: doc.id, documents: [doc], ...extra }), ALL, {
      direct: true,
      now: at,
    });
  const live = withDoc(generated());
  assert.equal(live.consult, true);
  assert.equal(live.cancel, true);
  assert.equal(live.close, false);
  assert.equal(live.rectify, false);
  assert.equal(live.declare, false);
  assert.equal(live.registerManual, false);
  assert.equal(withDoc(generated({ operationType: "2" })).rectify, true);
  assert.equal(withDoc(generated({ cancelDeadline: ago(1000) })).cancel, false);
  assert.equal(withDoc(generated(), { mdfeOpen: true }).cancel, false);
  assert.equal(withDoc(generated(), { tripFinished: true }).close, true);
  const busy = withDoc(
    generated({
      operationType: "2",
      cancel: { situacao: "enviando", motivo: null, mensagem: null, porNome: null },
    }),
    { tripFinished: true },
  );
  assert.equal(busy.cancel || busy.close || busy.rectify, false);
  const consulted = withDoc(generated({ lastSyncedAt: ago(5000), lastSyncSource: "operador" }));
  assert.equal(consulted.consult, false);
  const scheduled = withDoc(generated({ lastSyncedAt: ago(5000), lastSyncSource: "agendada" }));
  assert.equal(scheduled.consult, true);

  const waiting = withDoc(ciotDoc({ id: "d-p", status: "processando" }));
  assert.equal(waiting.consult, true);
  assert.equal(waiting.declare || waiting.registerManual, false);
  const retry = withDoc(ciotDoc({ id: "d-r", status: "rejeitado" }));
  assert.equal(retry.declare && retry.registerManual, true);
  const cancelled = withDoc(ciotDoc({ id: "d-c", status: "cancelado" }));
  assert.equal(cancelled.declare, true);
});

test("acoes: CIOT registrado a mao troca, cancela e encerra fora da ANTT", () => {
  const doc = ciotDoc({ id: "d-m", status: "gerado", provider: "ipef", code: "123456789012" });
  const snapshot = snapshotOf({ currentId: doc.id, documents: [doc] });
  const actions = ciotActions(snapshot, ALL, { direct: false, now: at });
  assert.equal(actions.replaceManual, true);
  assert.equal(actions.cancelManual, true);
  assert.equal(actions.closeManual, false);
  assert.equal(actions.consult || actions.cancel || actions.close, false);
  assert.equal(
    ciotActions({ ...snapshot, tripFinished: true }, ALL, { direct: false }).closeManual,
    true,
  );
  assert.equal(
    ciotActions({ ...snapshot, mdfeOpen: true }, ALL, { direct: false }).cancelManual,
    false,
  );
  const noCancel = { ...ALL, cancel: false };
  assert.equal(ciotActions(snapshot, noCancel, { direct: false }).replaceManual, false);
});

test("validacao: vale 12 horas, no mesmo ambiente e com as mesmas placas (D56)", () => {
  const plates = ["SFA1A11", "SFB2B22"];
  const input = { environment: "homologacao", plates, now: at };
  const fresh = snapshotOf({ validations: [validation()] });
  assert.equal(validValidation(fresh, input)?.id, "val-old");
  assert.equal(
    validValidation(
      snapshotOf({ validations: [validation({ checkedAt: ago(13 * HOUR) })] }),
      input,
    ),
    null,
  );
  assert.equal(validValidation(fresh, { ...input, plates: ["SFB2B22", "SFA1A11"] }), null);
  assert.equal(validValidation(fresh, { ...input, plates: ["SFA1A11"] }), null);
  assert.equal(validValidation(fresh, { ...input, environment: "producao" }), null);
  assert.equal(validValidation(fresh, { ...input, environment: null }), null);
  // A mais recente do ambiente decide: bloqueada depois de uma liberada nao vale.
  const latestBlocked = snapshotOf({
    validations: [validation({ id: "v2", outcome: "bloqueado" }), validation({ id: "v1" })],
  });
  assert.equal(validValidation(latestBlocked, input), null);
});

test("tela: codigo formatado, resumo da situacao e aviso do arquivamento", () => {
  assert.equal(formatCiotCode("123456789012", "3456"), "1234.5678.9012-3456");
  assert.equal(formatCiotCode("123456789012", null), "1234.5678.9012");
  assert.equal(formatCiotCode(null, "3456"), "—");

  assert.equal(ciotSummary(generated()), "CIOT gerado na ANTT.");
  assert.match(
    ciotSummary(ciotDoc({ id: "p", status: "processando", lastErrorMessage: "timeout" })),
    /A ANTT não respondeu ao envio/,
  );
  assert.match(ciotSummary(ciotDoc({ id: "p", status: "processando" })), /Declaração enviada/);
  assert.match(
    ciotSummary(
      ciotDoc({
        id: "c",
        status: "contingencia",
        contingency: {
          situacao: "prazo_vencido",
          justificativa: null,
          registradaEm: null,
          porNome: null,
        },
      }),
    ),
    /168 horas/,
  );
  assert.match(ciotSummary(ciotDoc({ id: "r", status: "rejeitado" })), /recusou a declaração/);
  assert.match(
    ciotSummary(ciotDoc({ id: "m", status: "gerado", provider: "ipef" })),
    /instituição de pagamento registrado/,
  );
  assert.match(
    ciotSummary(
      generated({
        closing: {
          situacao: "agendado",
          motivo: null,
          previstoPara: null,
          mensagem: null,
          tentativas: 0,
          parado: false,
          manual: false,
          porNome: null,
        },
      }),
    ),
    /encerramento na ANTT está agendado/,
  );

  assert.equal(ciotArchiveWarning("pendente", "entregue"), null);
  assert.equal(ciotArchiveWarning(undefined, "entregue"), null);
  assert.equal(ciotArchiveWarning("encerrado", "entregue"), null);
  assert.match(ciotArchiveWarning("gerado", "entregue") ?? "", /encerra o CIOT na ANTT sozinho/);
  assert.match(ciotArchiveWarning("contingencia", "entregue") ?? "", /CIOT valendo/);
  assert.match(
    ciotArchiveWarning("gerado", "cancelado_pela_expedicao") ?? "",
    /cancele o CIOT no detalhe do frete antes de arquivar/,
  );
});

// Servidor do TMS com loja, portao e ANTT em memoria -----------------------------------------------

type Logged = { name: string; args: Record<string, unknown> };
type BeginInput = Parameters<CiotServerStore["begin"]>[0];
type RectifyInput = Parameters<CiotServerStore["beginRectification"]>[0];

class MemoryCiotStore implements CiotServerStore {
  ctx: DocumentContext = ciotReady();
  snap: CiotSnapshot = snapshotOf();
  access: AnttAccess = {
    tenantId: TENANT,
    moduleEnabled: true,
    configured: true,
    status: "active",
    environment: "homologacao",
    ready: true,
    eligible: true,
    baseUrl: ANTT_HML,
    certificate: seal(CERTIFICATE, `${TENANT}:antt_ciot:certificate`),
    certificateNotAfter: "2027-06-30T00:00:00Z",
    emitter: { cnpj: "14725836000168", rntrc: "012345678", legalName: "Transportes SF" },
  };
  jobs: CiotDueJob[] = [];
  calls: Logged[] = [];
  sequence = 0;

  log(name: string, args: Record<string, unknown>) {
    this.calls.push({ name, args });
  }

  named(name: string) {
    return this.calls.filter((item) => item.name === name).map((item) => item.args);
  }

  attempts() {
    return this.named("attempt").map((args) => args.attempt as CiotAttemptRecord);
  }

  doc(documentId: string) {
    return this.snap.documents.find((item) => item.id === documentId);
  }

  put(doc: CiotDocument) {
    this.snap.documents.push(doc);
    this.snap.currentId = doc.id;
    return doc;
  }

  ticket(documentId: string) {
    const doc = this.doc(documentId);
    if (!doc) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    return {
      documentId,
      tenantId: TENANT,
      freightId: "f1",
      reference: doc.reference,
      environment: doc.environment,
      code: doc.code,
      verifier: doc.verifier,
      operationId: doc.operationId,
      operationYear: doc.operationYear,
    };
  }

  async documentContext() {
    return this.ctx;
  }

  async snapshot() {
    return structuredClone(this.snap);
  }

  async freightOf(documentId: string) {
    return this.doc(documentId) ? "f1" : null;
  }

  async anttAccess() {
    return structuredClone(this.access);
  }

  async reserve(tenantId: string, year: number) {
    this.log("reserve", { tenantId, year });
    this.sequence += 1;
    return this.sequence;
  }

  async saveValidation(
    freightId: string,
    actorId: string,
    correlationId: string,
    result: Parameters<CiotServerStore["saveValidation"]>[3],
  ) {
    this.log("saveValidation", { freightId, actorId, correlationId, result });
    return {
      validationId: `val-${this.named("saveValidation").length}`,
      outcome: result.outcome,
      checkedAt: NOW.toISOString(),
    };
  }

  async begin(input: BeginInput) {
    this.log("begin", input as unknown as Record<string, unknown>);
    const extras = input.extras as { operationId: string; operationYear: number };
    const doc = this.put(
      ciotDoc({
        id: `doc-${this.named("begin").length}`,
        status: "contingency" in input.extras ? "contingencia" : "processando",
        environment: input.environment,
        operationId: extras.operationId,
        operationYear: extras.operationYear,
        sentPayload: input.payload,
      }),
    );
    return {
      documentId: doc.id,
      status: doc.status,
      reference: doc.reference,
      operationId: extras.operationId,
      operationYear: extras.operationYear,
    };
  }

  async attempt(
    freightId: string,
    documentId: string | null,
    actorId: string | null,
    attempt: CiotAttemptRecord,
  ) {
    this.log("attempt", { freightId, documentId, actorId, attempt });
  }

  async apply(
    documentId: string,
    result: Parameters<CiotServerStore["apply"]>[1],
    source: "emissao" | "agendada" | "operador",
    actorId: string | null,
    correlationId?: string | null,
  ) {
    this.log("apply", { documentId, result, source, actorId, correlationId });
    const doc = this.doc(documentId);
    if (doc) {
      doc.status = result.status;
      if (result.code) doc.code = result.code;
      if (result.verifier) doc.verifier = result.verifier;
    }
    return {
      status: result.status,
      applied: true,
      code: doc?.code ?? null,
      verifier: doc?.verifier ?? null,
    };
  }

  async due(limit: number) {
    this.log("due", { limit });
    return this.jobs.slice(0, limit);
  }

  async reschedule(documentId: string, message: string | null) {
    this.log("reschedule", { documentId, message });
  }

  async beginClose(documentId: string, actorId: string | null, correlationId: string) {
    this.log("beginClose", { documentId, actorId, correlationId });
    const doc = this.doc(documentId);
    return {
      ...this.ticket(documentId),
      operationType: doc?.operationType ?? null,
      weight: "32000.50",
      attempts: 0,
    };
  }

  async finishClose(documentId: string, actorId: string | null, result: FinishResult) {
    this.log("finishClose", { documentId, actorId, result });
    const status = result.outcome === "encerrado" ? "encerrado" : "gerado";
    const doc = this.doc(documentId);
    if (doc) doc.status = status;
    return { status };
  }

  async beginCancel(documentId: string, actorId: string, reason: string) {
    this.log("beginCancel", { documentId, actorId, reason });
    return { ...this.ticket(documentId), reason };
  }

  async finishCancel(documentId: string, actorId: string, result: FinishResult) {
    this.log("finishCancel", { documentId, actorId, result });
    return { status: result.outcome === "cancelado" ? "cancelado" : "gerado" };
  }

  async beginRectification(input: RectifyInput) {
    this.log("beginRectification", input as unknown as Record<string, unknown>);
    return {
      ...this.ticket(input.documentId),
      rectificationId: "ret-1",
      after: { ...input.changes } as Record<string, string | null>,
    };
  }

  async finishRectification(rectificationId: string, actorId: string, result: FinishResult) {
    this.log("finishRectification", { rectificationId, actorId, result });
    return { status: result.outcome };
  }
}

type Reply = { status?: number; body?: unknown; error?: string; throws?: boolean };

const FLEET_OK = {
  Codigo: "110",
  Protocolo: "P-F",
  Frota: [
    { PlacaVeiculo: "SFA1A11", SituacaoVeiculoFrotaTransportador: true },
    { PlacaVeiculo: "SFB2B22", SituacaoVeiculoFrotaTransportador: true },
  ],
};

class FakeAntt implements AnttGateway {
  defaults: Record<string, Reply> = {
    ConsultarSituacaoTransportador: {
      body: {
        Codigo: "110",
        Protocolo: "P-T",
        CpfCnpjTransportador: "14725836000168",
        RNTRCTransportador: "012345678",
        NomeRazaoSocialTransportador: "Transportes SF",
        RNTRCAtivo: true,
        TipoTransportador: "ETC",
        EquiparadoTAC: false,
      },
    },
    ConsultarFrotaTransportador: { body: FLEET_OK },
    DeclaracaoOperacaoTransporte: {
      body: {
        Codigo: ["110"],
        Mensagem: ["Operação declarada"],
        CodigoIdentificacaoOperacao: "1234567890121234",
        Protocolo: "P-D",
        AvisoTransportador: "Pagamento até o quinto dia.",
      },
    },
    ConsultarCIOTGerado: {
      body: { Codigo: "110", CodigoIdentificacaoOperacao: "1234567890121234" },
    },
    CancelamentoOperacaoTransporte: {
      body: { Codigo: "110", Protocolo: "P-C", DataCancelamento: "2026-12-30T12:30:00" },
    },
    EncerramentoOperacaoTransporte: {
      body: { Codigo: "110", Protocolo: "P-E", DataEncerramento: "2027-01-02T10:00:00" },
    },
    RetificacaoOperacaoTransporte: { body: { Codigo: "110", Protocolo: "P-R" } },
  };
  queued = new Map<string, Reply[]>();
  calls: Array<{
    baseUrl: string;
    service: string;
    body: Record<string, unknown>;
    certificate: ClientCertificate;
  }> = [];

  queue(service: string, ...replies: Reply[]) {
    this.queued.set(service, [...(this.queued.get(service) ?? []), ...replies]);
  }

  services() {
    return this.calls.map((item) => item.service);
  }

  baseUrl(_environment: AnttEnvironment, configured: string | null) {
    return configured ?? OFFICIAL_HML;
  }

  async call(
    baseUrl: string,
    service: string,
    body: Record<string, unknown>,
    certificate: ClientCertificate,
  ): Promise<AnttCall> {
    this.calls.push({ baseUrl, service, body: structuredClone(body), certificate });
    const reply = this.queued.get(service)?.shift() ?? this.defaults[service] ?? {};
    if (reply.throws) throw new Error("socket hang up");
    return call(reply.body ?? null, {
      status: reply.status ?? 200,
      error: reply.error,
      endpoint: `${baseUrl}/${service}`,
    });
  }
}

function harness(options: { denied?: string[] } = {}) {
  const store = new MemoryCiotStore();
  const antt = new FakeAntt();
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
  let clock = NOW;
  const server = createCiotServer({
    store,
    gate,
    antt,
    ids: new EnvCiotIdGenerator(),
    crypto: new WebCryptoCte(),
    now: () => clock,
    uuid: () => `corr-${(counter += 1)}`,
  });
  return {
    store,
    antt,
    server,
    setNow(value: Date) {
      clock = value;
    },
  };
}

const FINGERPRINT = buildCiotConference(ciotReady(), NOW).fingerprint;
const SESSION = { accessToken: "sessao-ok", freightId: "f1" };
const DECLARE = { ...SESSION, fingerprint: FINGERPRINT, pisoConfirmed: false };

test("servidor: validacao liberada confere transportador e as placas do conjunto (20)", async () => {
  const { server, store, antt } = harness();
  const result = await server.validate(SESSION);
  assert.deepEqual(result, {
    validationId: "val-1",
    outcome: "liberado",
    reasons: [],
    message: "Transportador e 2 placa(s) conferidos na ANTT.",
  });
  assert.deepEqual(antt.services(), [
    "ConsultarSituacaoTransportador",
    "ConsultarFrotaTransportador",
  ]);
  assert.equal(antt.calls[0].baseUrl, ANTT_HML);
  assert.deepEqual(antt.calls[0].certificate, { cert: "CERT", key: "KEY", chain: [] });
  assert.deepEqual(antt.calls[1].body, {
    CpfCnpjInteressado: "14725836000168",
    CpfCnpjTransportador: "14725836000168",
    RNTRCTransportador: "012345678",
    Placas: ["SFA1A11", "SFB2B22"],
  });
  const saved = store.named("saveValidation")[0].result as Record<string, unknown>;
  assert.equal(saved.outcome, "liberado");
  assert.equal(saved.environment, "homologacao");
  assert.equal(saved.protocol, "P-F");
  assert.deepEqual(saved.plates, ["SFA1A11", "SFB2B22"]);
  assert.deepEqual(
    store.attempts().map((item) => [item.operation, item.outcome, item.correlationId]),
    [
      ["validacao_transportador", "sucesso", "corr-1"],
      ["validacao_frota", "sucesso", "corr-1"],
    ],
  );
  assert.equal(store.named("attempt")[0].documentId, null);
});

test("servidor: validacao bloqueada, recusada e sem resposta da ANTT", async () => {
  const plate = harness();
  plate.antt.queue("ConsultarFrotaTransportador", {
    body: { ...FLEET_OK, Frota: [FLEET_OK.Frota[0]] },
  });
  const blocked = await plate.server.validate(SESSION);
  assert.equal(blocked.outcome, "bloqueado");
  assert.match(blocked.reasons[0], /SFB2B22/);

  const refused = harness();
  refused.antt.queue("ConsultarSituacaoTransportador", {
    body: { Codigo: "216", Mensagem: "CNPJ e RNTRC não conferem" },
  });
  const refusedResult = await refused.server.validate(SESSION);
  assert.equal(refusedResult.outcome, "bloqueado");
  assert.equal(
    refusedResult.message,
    "A ANTT recusou a consulta do transportador (216: CNPJ e RNTRC não conferem).",
  );
  assert.deepEqual(refused.antt.services(), ["ConsultarSituacaoTransportador"]);
  assert.equal(refused.store.attempts()[0].outcome, "erro_negocio");

  const down = harness();
  down.antt.queue("ConsultarFrotaTransportador", { status: 502 });
  const downResult = await down.server.validate(SESSION);
  assert.equal(downResult.outcome, "indisponivel");
  assert.equal(downResult.message, "O serviço da ANTT está fora do ar agora.");
  const attempt = down.store.attempts()[1];
  assert.equal(attempt.outcome, "erro_tecnico");
  assert.equal(attempt.errorCode, "antt_http_502");
});

test("servidor: validacao so na rota direta, com ANTT pronta e certificado valido", async () => {
  const third = harness();
  third.store.ctx.freight.fleetType = "terceiro";
  await assert.rejects(third.server.validate(SESSION), rejectsWith("SMARTFLOW_CIOT_MANUAL_ONLY"));

  const denied = harness({ denied: ["smartflow.documents.issue"] });
  await assert.rejects(
    denied.server.validate(SESSION),
    rejectsWith("SMARTFLOW_ACCESS_DENIED", 403),
  );
  await assert.rejects(
    denied.server.validate({ ...SESSION, accessToken: "x" }),
    rejectsWith("SMARTFLOW_SESSION_REQUIRED", 401),
  );

  const notReady = harness();
  notReady.store.access.ready = false;
  await assert.rejects(
    notReady.server.validate(SESSION),
    rejectsWith("SMARTFLOW_CIOT_ANTT_NOT_READY", 409),
  );

  const expired = harness();
  expired.store.access.certificateNotAfter = "2026-12-01T00:00:00Z";
  await assert.rejects(
    expired.server.validate(SESSION),
    rejectsWith("SMARTFLOW_CIOT_CERTIFICATE_EXPIRED"),
  );

  // Envelope selado para outro cliente: nao abre.
  const foreign = harness();
  foreign.store.access.certificate = seal(CERTIFICATE, "outro:antt_ciot:certificate");
  await assert.rejects(
    foreign.server.validate(SESSION),
    rejectsWith("SMARTFLOW_CIOT_ANTT_NOT_READY"),
  );
  assert.equal(foreign.antt.calls.length, 0);
});

test("servidor: declaracao valida, gera o identificador e registra sem dados bancarios", async () => {
  const { server, store, antt } = harness();
  const reply = await server.declare(DECLARE);
  assert.deepEqual(reply, {
    documentId: "doc-1",
    status: "gerado",
    reference: "FKdoc-1",
    operationId: "S26000000001",
    warning: null,
  });
  assert.deepEqual(antt.services(), [
    "ConsultarSituacaoTransportador",
    "ConsultarFrotaTransportador",
    "DeclaracaoOperacaoTransporte",
  ]);
  assert.deepEqual(store.named("reserve"), [{ tenantId: TENANT, year: 2026 }]);

  const sent = antt.calls[2].body;
  assert.equal(sent.IdOperacaoTransporte, "S26000000001");
  assert.equal(sent.DataDeclaracao, "2026-12-30T12:20:05");
  assert.equal(sent.IndContingencia, "false");
  assert.deepEqual(
    {
      ...sent,
      IdOperacaoTransporte: undefined,
      DataDeclaracao: undefined,
      IndContingencia: undefined,
    },
    {
      ...EXPECTED_PAYLOAD,
      IdOperacaoTransporte: undefined,
      DataDeclaracao: undefined,
      IndContingencia: undefined,
    },
  );

  const declared = store.attempts().find((item) => item.operation === "declaracao");
  const payment = (declared?.request as { InfPagamento: Record<string, unknown>[] })
    .InfPagamento[0];
  assert.equal(payment.NumeroAgencia, "***");
  assert.equal(payment.NumeroConta, "***");
  assert.equal(payment.CodigoInstituicaoFinanceira, "001");
  assert.equal(declared?.outcome, "sucesso");

  const begun = store.named("begin")[0] as unknown as BeginInput;
  assert.equal(begun.fingerprint, FINGERPRINT);
  assert.equal(begun.environment, "homologacao");
  const extras = begun.extras as Record<string, unknown> & { piso: Record<string, unknown> };
  assert.equal(extras.operationId, "S26000000001");
  assert.equal(extras.operationYear, 2026);
  assert.equal(extras.validationId, "val-1");
  assert.equal(extras.piso.situacao, "conforme");
  assert.equal("confirmacao" in extras.piso, false);
  assert.deepEqual((begun.origins as Record<string, unknown>).data_fim, {
    origem: "manual",
    fonte: "Digitado por Operadora Emissora",
  });

  const applied = store.named("apply")[0];
  const result = applied.result as Record<string, unknown>;
  assert.equal(result.status, "gerado");
  assert.equal(result.code, "123456789012");
  assert.equal(result.verifier, "1234");
  assert.equal(result.notice, "Pagamento até o quinto dia.");
  assert.equal(result.operation, "declaracao");
  assert.equal(applied.source, "emissao");
});

test("servidor: a declaracao reaproveita a validacao de 12 horas e o identificador (D55, D56)", async () => {
  const fresh = harness();
  fresh.store.snap.validations = [validation()];
  await fresh.server.declare(DECLARE);
  assert.deepEqual(fresh.antt.services(), ["DeclaracaoOperacaoTransporte"]);
  const extras = (fresh.store.named("begin")[0] as unknown as BeginInput).extras;
  assert.equal(extras.validationId, "val-old");

  // Falha tecnica anterior: a ANTT pode ter registrado, entao o identificador se repete.
  const technical = harness();
  technical.store.snap.validations = [validation()];
  technical.store.put(
    ciotDoc({
      id: "doc-old",
      status: "pendente",
      operationId: "S26000000007",
      operationYear: 2026,
      lastErrorKind: "tecnico",
    }),
  );
  const reused = await technical.server.declare(DECLARE);
  assert.equal(reused.operationId, "S26000000007");
  assert.equal(technical.store.named("reserve").length, 0);

  // Rejeicao de negocio: identificador novo.
  const business = harness();
  business.store.snap.validations = [validation()];
  business.store.put(
    ciotDoc({
      id: "doc-old",
      status: "pendente",
      operationId: "S26000000007",
      operationYear: 2026,
      lastErrorKind: "negocio",
    }),
  );
  assert.equal((await business.server.declare(DECLARE)).operationId, "S26000000001");

  const rejected = harness();
  rejected.store.snap.validations = [validation()];
  rejected.store.put(
    ciotDoc({
      id: "doc-old",
      status: "rejeitado",
      operationId: "S26000000007",
      operationYear: 2026,
    }),
  );
  assert.equal((await rejected.server.declare(DECLARE)).operationId, "S26000000001");
});

test("servidor: declaracao recusa conferencia mudada, pendencia, piso sem confirmacao e validacao bloqueada", async () => {
  const changed = harness();
  await assert.rejects(
    changed.server.declare({ ...DECLARE, fingerprint: "0".repeat(28) }),
    rejectsWith("SMARTFLOW_CIOT_CHANGED", 409),
  );
  assert.equal(changed.antt.calls.length, 0);

  const missing = harness();
  missing.store.ctx = ciotContext();
  await assert.rejects(missing.server.declare(DECLARE), (error: unknown) => {
    assert.ok(error instanceof CteServerError);
    assert.equal(error.code, "SMARTFLOW_CIOT_NOT_READY");
    const details = error.details as { pendencias: Array<{ label: string }> };
    assert.ok(details.pendencias.length > 0);
    return true;
  });

  const noTable = harness();
  noTable.store.ctx.piso = undefined;
  noTable.store.snap.validations = [validation()];
  await assert.rejects(
    noTable.server.declare(DECLARE),
    rejectsWith("SMARTFLOW_CIOT_PISO_CONFIRMATION"),
  );
  await noTable.server.declare({ ...DECLARE, pisoConfirmed: true });
  const piso = (noTable.store.named("begin")[0] as unknown as BeginInput).extras.piso as {
    situacao: string;
    confirmacao: { porNome: string; em: string };
  };
  assert.equal(piso.situacao, "sem_tabela");
  assert.equal(piso.confirmacao.porNome, "Operadora Emissora");
  assert.equal(piso.confirmacao.em, NOW.toISOString());

  const otherEnvironment = harness();
  otherEnvironment.store.access.environment = "producao";
  await assert.rejects(
    otherEnvironment.server.declare(DECLARE),
    rejectsWith("SMARTFLOW_CIOT_CHANGED"),
  );

  const blocked = harness();
  blocked.antt.queue("ConsultarFrotaTransportador", {
    body: { ...FLEET_OK, Frota: [FLEET_OK.Frota[0]] },
  });
  await assert.rejects(blocked.server.declare(DECLARE), (error: unknown) => {
    assert.ok(error instanceof CteServerError);
    assert.equal(error.code, "SMARTFLOW_CIOT_VALIDATION_BLOCKED");
    assert.match((error.details as { reasons: string[] }).reasons[0], /SFB2B22/);
    return true;
  });
  assert.equal(blocked.store.named("begin").length, 0);

  const down = harness();
  down.antt.queue("ConsultarSituacaoTransportador", { status: 0, error: "timeout" });
  await assert.rejects(
    down.server.declare(DECLARE),
    rejectsWith("SMARTFLOW_ANTT_UNAVAILABLE", 503),
  );

  const third = harness();
  third.store.ctx.freight.fleetType = "terceiro";
  await assert.rejects(third.server.declare(DECLARE), rejectsWith("SMARTFLOW_CIOT_MANUAL_ONLY"));

  // CIOT gerado, encerrado ou aguardando: recusa antes de validar ou reservar identificador.
  for (const [status, code] of [
    ["gerado", "SMARTFLOW_CIOT_ALREADY_GENERATED"],
    ["encerrado", "SMARTFLOW_CIOT_ALREADY_GENERATED"],
    ["processando", "SMARTFLOW_CIOT_IN_PROGRESS"],
    ["contingencia", "SMARTFLOW_CIOT_IN_PROGRESS"],
  ] as const) {
    const open = harness();
    open.store.put(
      ciotDoc({ id: "doc-open", status, operationId: "S26000000007", operationYear: 2026 }),
    );
    await assert.rejects(open.server.declare(DECLARE), rejectsWith(code, 409));
    assert.equal(open.antt.calls.length, 0, status);
    assert.equal(open.store.named("reserve").length, 0, status);
    assert.equal(open.store.named("begin").length, 0, status);
  }
  const generated = harness();
  generated.store.put(ciotDoc({ id: "doc-open", status: "gerado" }));
  generated.store.snap.contingencySince = NOW.toISOString();
  await assert.rejects(
    generated.server.contingency({ ...DECLARE, justification: "ANTT fora do ar desde as 11h" }),
    rejectsWith("SMARTFLOW_CIOT_ALREADY_GENERATED", 409),
  );

  // Endereco oficial da ANTT sem o gerador oficial: nada e declarado (D55).
  const official = harness();
  official.store.access.baseUrl = null;
  official.store.snap.validations = [validation()];
  await assert.rejects(
    official.server.declare(DECLARE),
    rejectsWith("SMARTFLOW_CIOT_ID_GENERATOR_MISSING", 503),
  );
  assert.equal(official.store.named("begin").length, 0);
  assert.equal(official.antt.calls.length, 0);
});

test("servidor: 219 vira consulta, rejeicao grava o erro e falha tecnica fica aguardando", async () => {
  const existing = harness();
  existing.store.snap.validations = [validation()];
  existing.antt.queue("DeclaracaoOperacaoTransporte", {
    body: { Codigo: "219", Mensagem: "Identificador já utilizado" },
  });
  const recovered = await existing.server.declare(DECLARE);
  assert.equal(recovered.status, "gerado");
  assert.equal(recovered.warning, null);
  assert.deepEqual(existing.antt.services(), [
    "DeclaracaoOperacaoTransporte",
    "ConsultarCIOTGerado",
  ]);
  assert.deepEqual(existing.antt.calls[1].body, {
    CodigoIdentificacaoOperacao: "S26000000001",
    AnoDeclaracao: 2026,
  });
  assert.equal(existing.store.attempts()[0].errorCode, "219");
  assert.equal(
    (existing.store.named("apply")[0].result as { operation: string }).operation,
    "consulta",
  );

  const rejected = harness();
  rejected.store.snap.validations = [validation()];
  rejected.antt.queue("DeclaracaoOperacaoTransporte", {
    body: { Codigo: "291", Mensagem: "Valor abaixo do piso" },
  });
  const refused = await rejected.server.declare(DECLARE);
  assert.equal(refused.status, "rejeitado");
  const result = rejected.store.named("apply")[0].result as Record<string, unknown>;
  assert.equal(result.errorCode, "291");
  assert.equal(result.errorKind, "negocio");
  assert.equal(rejected.store.attempts()[0].errorMessage, "291: Valor abaixo do piso");

  const timeout = harness();
  timeout.store.snap.validations = [validation()];
  timeout.antt.queue("DeclaracaoOperacaoTransporte", { status: 0, error: "timeout" });
  const waiting = await timeout.server.declare(DECLARE);
  assert.equal(waiting.status, "processando");
  assert.equal(waiting.warning, "A ANTT não respondeu a tempo.");
  const pending = timeout.store.named("apply")[0].result as Record<string, unknown>;
  assert.equal(pending.errorKind, "tecnico");
  assert.equal(pending.errorCode, "antt_timeout");
});

test("servidor: contingencia so depois de falha tecnica, com o mesmo identificador (29, D64)", async () => {
  const input = { ...DECLARE, justification: "ANTT fora do ar desde as 11h" };
  const notAllowed = harness();
  await assert.rejects(
    notAllowed.server.contingency(input),
    rejectsWith("SMARTFLOW_CIOT_CONTINGENCY_NOT_ALLOWED", 409),
  );
  await assert.rejects(
    notAllowed.server.contingency({ ...input, justification: "  curta  " }),
    rejectsWith("SMARTFLOW_CIOT_CONTINGENCY_REASON", 400),
  );

  const { server, store, antt } = harness();
  store.snap.contingencySince = ago(5 * 60 * 1000);
  store.put(
    ciotDoc({
      id: "doc-old",
      status: "processando",
      operationId: "S26000000004",
      operationYear: 2026,
      lastErrorKind: "tecnico",
    }),
  );
  const reply = await server.contingency({
    ...input,
    justification: "  ANTT   fora do ar desde as 11h ",
  });
  assert.deepEqual(reply, {
    documentId: "doc-1",
    status: "contingencia",
    reference: "FKdoc-1",
    operationId: "S26000000004",
  });
  assert.equal(antt.calls.length, 0);
  assert.equal(store.named("reserve").length, 0);
  const begun = store.named("begin")[0] as unknown as BeginInput;
  assert.equal(begun.payload.IndContingencia, "true");
  assert.equal(begun.payload.JustificativaContingencia, "ANTT fora do ar desde as 11h");
  assert.deepEqual(begun.extras.contingency, { justificativa: "ANTT fora do ar desde as 11h" });
});

test("servidor: consulta com intervalo de 15 segundos, nao encontrado e ANTT fora (25, D60)", async () => {
  const soon = harness();
  soon.store.put(generated({ lastSyncedAt: ago(5000), lastSyncSource: "operador" }));
  await assert.rejects(
    soon.server.consult({ accessToken: "sessao-ok", documentId: "doc-g" }),
    rejectsWith("SMARTFLOW_CIOT_CONSULT_TOO_SOON", 429),
  );
  soon.setNow(new Date(NOW.getTime() + 15_000));
  const later = await soon.server.consult({ accessToken: "sessao-ok", documentId: "doc-g" });
  assert.deepEqual(later, { documentId: "doc-g", status: "gerado", changed: false });

  const missing = harness();
  await assert.rejects(
    missing.server.consult({ accessToken: "sessao-ok", documentId: "nada" }),
    rejectsWith("SMARTFLOW_DOCUMENT_NOT_FOUND", 404),
  );
  const manualDoc = harness();
  manualDoc.store.put(ciotDoc({ id: "d-m", status: "gerado", provider: "upload" }));
  await assert.rejects(
    manualDoc.server.consult({ accessToken: "sessao-ok", documentId: "d-m" }),
    rejectsWith("SMARTFLOW_CIOT_NOT_DIRECT"),
  );

  const waiting = harness();
  waiting.store.put(
    ciotDoc({ id: "d-p", status: "processando", operationId: "S26000000002", operationYear: 2026 }),
  );
  const found = await waiting.server.consult({ accessToken: "sessao-ok", documentId: "d-p" });
  assert.deepEqual(found, { documentId: "d-p", status: "gerado", changed: true });
  assert.equal(waiting.store.named("apply")[0].source, "operador");

  const notFound = harness();
  notFound.store.put(
    ciotDoc({ id: "d-p", status: "processando", operationId: "S26000000002", operationYear: 2026 }),
  );
  notFound.antt.queue("ConsultarCIOTGerado", { body: { Codigo: "220", Mensagem: "Não existe" } });
  const absent = await notFound.server.consult({ accessToken: "sessao-ok", documentId: "d-p" });
  assert.deepEqual(absent, { documentId: "d-p", status: "pendente", changed: true });
  assert.equal(notFound.store.attempts()[0].errorCode, "220");

  const down = harness();
  down.store.put(
    ciotDoc({ id: "d-p", status: "processando", operationId: "S26000000002", operationYear: 2026 }),
  );
  down.antt.queue("ConsultarCIOTGerado", { status: 503 });
  await assert.rejects(
    down.server.consult({ accessToken: "sessao-ok", documentId: "d-p" }),
    (error: unknown) => {
      assert.ok(error instanceof CteServerError);
      assert.equal(error.code, "SMARTFLOW_ANTT_UNAVAILABLE");
      assert.deepEqual(error.details, { message: "O serviço da ANTT está fora do ar agora." });
      return true;
    },
  );
  // Pelo operador nao reagenda: so o agendador.
  assert.equal(down.store.named("reschedule").length, 0);
});

test("servidor: cancelamento com motivo, recusa mantem o CIOT e 222 vira cancelado (27, D62)", async () => {
  const request = {
    accessToken: "sessao-ok",
    documentId: "doc-g",
    reason: "Viagem   não aconteceu hoje",
  };
  const short = harness();
  short.store.put(generated());
  await assert.rejects(
    short.server.cancel({ ...request, reason: "curto" }),
    rejectsWith("SMARTFLOW_CIOT_CANCEL_REASON", 400),
  );
  const denied = harness({ denied: ["smartflow.documents.cancel"] });
  denied.store.put(generated());
  await assert.rejects(denied.server.cancel(request), rejectsWith("SMARTFLOW_ACCESS_DENIED"));

  const ok = harness();
  ok.store.put(generated());
  assert.deepEqual(await ok.server.cancel(request), {
    documentId: "doc-g",
    status: "cancelado",
    refused: false,
    message: null,
  });
  assert.deepEqual(ok.store.named("beginCancel")[0].reason, "Viagem não aconteceu hoje");
  assert.deepEqual(ok.antt.calls[0].body, {
    CodigoIdentificacaoOperacao: "1234567890121234",
    MotivoCancelamento: "Viagem não aconteceu hoje",
  });
  const finished = ok.store.named("finishCancel")[0].result as FinishResult;
  assert.equal(finished.outcome, "cancelado");
  assert.equal(finished.protocol, "P-C");
  assert.equal(finished.cancelledAt, "2026-12-30T15:30:00.000Z");

  const late = harness();
  late.store.put(generated());
  late.antt.queue("CancelamentoOperacaoTransporte", { body: { Codigo: "221", Mensagem: "Prazo" } });
  assert.deepEqual(await late.server.cancel(request), {
    documentId: "doc-g",
    status: "gerado",
    refused: true,
    message: "221: Prazo",
  });
  assert.deepEqual((late.store.named("finishCancel")[0].result as FinishResult).codes, ["221"]);

  const already = harness();
  already.store.put(generated());
  already.antt.queue("CancelamentoOperacaoTransporte", { body: { Codigo: "222" } });
  assert.equal((await already.server.cancel(request)).status, "cancelado");

  // Sem o verificador (CIOT recuperado), a consulta traz os 16 antes de cancelar.
  const noVerifier = harness();
  noVerifier.store.put(generated({ verifier: null }));
  await noVerifier.server.cancel(request);
  assert.deepEqual(noVerifier.antt.services(), [
    "ConsultarCIOTGerado",
    "CancelamentoOperacaoTransporte",
  ]);

  const down = harness();
  down.store.put(generated());
  down.antt.queue("CancelamentoOperacaoTransporte", { status: 500 });
  const downResult = await down.server.cancel(request);
  assert.equal(downResult.refused, false);
  assert.equal(downResult.status, "gerado");
  assert.equal((down.store.named("finishCancel")[0].result as FinishResult).outcome, "erro");

  const broken = harness();
  broken.store.put(generated());
  broken.antt.queue("CancelamentoOperacaoTransporte", { throws: true });
  await assert.rejects(broken.server.cancel(request), /socket hang up/);
  assert.equal(
    (broken.store.named("finishCancel")[0].result as FinishResult).message,
    "Não foi possível falar com a ANTT.",
  );
});

test("servidor: encerramento com peso da lotacao, 251 e certificado vencido (28, D63)", async () => {
  const request = { accessToken: "sessao-ok", documentId: "doc-g" };
  const ok = harness();
  ok.store.put(generated());
  assert.deepEqual(await ok.server.close(request), {
    documentId: "doc-g",
    status: "encerrado",
    refused: false,
    message: null,
  });
  assert.deepEqual(ok.antt.calls[0].body, {
    CodigoIdentificacaoOperacao: "1234567890121234",
    DadosCarga: { PesoTotalCarga: "32000.50" },
  });
  const finished = ok.store.named("finishClose")[0].result as FinishResult;
  assert.equal(finished.closedAt, "2027-01-02T13:00:00.000Z");
  assert.equal(ok.store.named("beginClose")[0].actorId, "u1");

  const fractional = harness();
  fractional.store.put(generated({ operationType: "2" }));
  fractional.antt.queue("EncerramentoOperacaoTransporte", { body: { Codigo: "251" } });
  assert.equal((await fractional.server.close(request)).status, "encerrado");
  assert.deepEqual(fractional.antt.calls[0].body, {
    CodigoIdentificacaoOperacao: "1234567890121234",
  });

  const refused = harness();
  refused.store.put(generated());
  refused.antt.queue("EncerramentoOperacaoTransporte", {
    body: { Codigo: "253", Mensagem: "Operação com pendência" },
  });
  assert.deepEqual(await refused.server.close(request), {
    documentId: "doc-g",
    status: "gerado",
    refused: true,
    message: "253: Operação com pendência",
  });

  const expired = harness();
  expired.store.put(generated());
  expired.store.access.certificateNotAfter = "2026-12-01T00:00:00Z";
  await assert.rejects(
    expired.server.close(request),
    rejectsWith("SMARTFLOW_CIOT_CERTIFICATE_EXPIRED"),
  );
  assert.deepEqual(expired.store.named("finishClose")[0].result, {
    outcome: "erro",
    message: "SMARTFLOW_CIOT_CERTIFICATE_EXPIRED",
  });
  const denied = harness({ denied: ["smartflow.documents.close"] });
  denied.store.put(generated());
  await assert.rejects(denied.server.close(request), rejectsWith("SMARTFLOW_ACCESS_DENIED"));
});

test("servidor: retificacao envia so o que mudou e 320 recusa carga lotacao (26, D61)", async () => {
  const request = {
    accessToken: "sessao-ok",
    documentId: "doc-g",
    changes: { valorFrete: "5000.00", naturezaCarga: "2522" },
    reason: "  Valor   combinado mudou ",
  };
  const ok = harness();
  ok.store.put(generated({ operationType: "2" }));
  assert.deepEqual(await ok.server.rectify(request), {
    rectificationId: "ret-1",
    status: "retificada",
    message: null,
  });
  assert.equal(ok.store.named("beginRectification")[0].reason, "Valor combinado mudou");
  assert.deepEqual(ok.antt.calls[0].body, {
    CodigoIdentificacaoOperacao: "1234567890121234",
    ValorFrete: "5000.00",
    DadosCarga: { CodigoNaturezaCarga: "2522" },
  });
  assert.equal(ok.store.attempts()[0].operation, "retificacao");

  const lotacao = harness();
  lotacao.store.put(generated());
  lotacao.antt.queue("RetificacaoOperacaoTransporte", {
    body: { Codigo: "320", Mensagem: "Carga lotação não pode ser retificada" },
  });
  assert.deepEqual(await lotacao.server.rectify(request), {
    rectificationId: "ret-1",
    status: "recusada",
    message: "320: Carga lotação não pode ser retificada",
  });
  const denied = harness({ denied: ["smartflow.documents.correct"] });
  denied.store.put(generated());
  await assert.rejects(denied.server.rectify(request), rejectsWith("SMARTFLOW_ACCESS_DENIED"));
});

test("servidor: agendador encerra, transmite a contingencia e consulta; falha reagenda", async () => {
  const { server, store, antt } = harness();
  store.put(generated({ id: "d-close" }));
  const payload = finalizeCiotPayload(EXPECTED_PAYLOAD, {
    operationId: "S26000000009",
    declaredAt: NOW,
    contingency: "ANTT fora do ar desde as 11h",
  });
  store.put(
    ciotDoc({
      id: "d-send",
      status: "contingencia",
      operationId: "S26000000009",
      operationYear: 2026,
    }),
  );
  store.put(
    ciotDoc({
      id: "d-ask",
      status: "processando",
      operationId: "S26000000008",
      operationYear: 2026,
    }),
  );
  const job = (documentId: string, kind: CiotDueJob["job"], extra: Partial<CiotDueJob> = {}) => ({
    documentId,
    tenantId: TENANT,
    freightId: "f1",
    reference: `FK${documentId}`,
    environment: "homologacao" as const,
    status: "gerado",
    job: kind,
    operationId: null,
    operationYear: null,
    attempts: 0,
    payload: null,
    ...extra,
  });
  store.jobs = [
    job("d-close", "encerrar"),
    job("d-send", "transmitir", { status: "contingencia", payload }),
    job("d-ask", "consultar", { status: "processando" }),
  ];
  const stats = await server.syncDue({ limit: 10 });
  assert.deepEqual(stats, { due: 3, consulted: 1, transmitted: 1, closed: 1, failed: 0 });
  assert.deepEqual(antt.services(), [
    "EncerramentoOperacaoTransporte",
    "DeclaracaoOperacaoTransporte",
    "ConsultarCIOTGerado",
  ]);
  assert.equal(antt.calls[1].body.IndContingencia, "true");
  assert.equal(store.named("beginClose")[0].actorId, null);
  const transmitted = store.named("apply").find((item) => item.documentId === "d-send");
  assert.equal((transmitted?.result as { operation: string }).operation, "transmissao");
  assert.equal(transmitted?.source, "agendada");
  assert.deepEqual(store.named("due"), [{ limit: 10 }]);

  // Contingencia que a ANTT ainda nao recebe continua em contingencia.
  const still = harness();
  still.store.put(
    ciotDoc({
      id: "d-send",
      status: "contingencia",
      operationId: "S26000000009",
      operationYear: 2026,
    }),
  );
  still.store.jobs = [job("d-send", "transmitir", { status: "contingencia", payload })];
  still.antt.queue("DeclaracaoOperacaoTransporte", { status: 503 });
  await still.server.syncDue();
  assert.equal((still.store.named("apply")[0].result as { status: string }).status, "contingencia");

  // Consulta agendada sem resposta: reagenda com a mensagem da ANTT.
  const down = harness();
  down.store.put(
    ciotDoc({
      id: "d-ask",
      status: "processando",
      operationId: "S26000000008",
      operationYear: 2026,
    }),
  );
  down.store.jobs = [job("d-ask", "consultar")];
  down.antt.queue("ConsultarCIOTGerado", { status: 503 });
  assert.equal((await down.server.syncDue()).failed, 0);
  assert.deepEqual(down.store.named("reschedule"), [
    { documentId: "d-ask", message: "O serviço da ANTT está fora do ar agora." },
  ]);

  // Erro inesperado: conta como falha e reagenda (menos o encerramento, que tem as tentativas dele).
  const broken = harness();
  broken.store.put(
    ciotDoc({
      id: "d-ask",
      status: "processando",
      operationId: "S26000000008",
      operationYear: 2026,
    }),
  );
  broken.store.put(generated({ id: "d-close" }));
  broken.store.jobs = [job("d-ask", "consultar"), job("d-close", "encerrar")];
  broken.antt.queue("ConsultarCIOTGerado", { throws: true });
  broken.antt.queue("EncerramentoOperacaoTransporte", { throws: true });
  const brokenStats = await broken.server.syncDue();
  assert.equal(brokenStats.failed, 2);
  assert.deepEqual(broken.store.named("reschedule"), [
    { documentId: "d-ask", message: "Falha ao falar com a ANTT." },
  ]);
});

// Retrato do banco ---------------------------------------------------------------------------------

test("retrato: le o que o banco devolve e descarta o que nao conhece", () => {
  const snapshot = ciotSnapshotFromRpc(
    {
      freightId: "f1",
      currentId: "d2",
      canAudit: true,
      active: true,
      lifecycleStatus: "in_progress",
      tripFinished: true,
      mdfeOpen: false,
      contingencySince: "2026-12-30T15:00:00Z",
      antt: { status: "active", environment: "homologacao", ready: true, eligible: true },
      documents: [
        {
          id: "d1",
          status: "cancelado",
          provider: "upload",
          code: "111122223333",
          metadata: {
            arquivo: "comprovante.pdf",
            instituicao: "Banco X",
            registro: { porNome: "Gestora" },
          },
        },
        {
          id: "d2",
          status: "gerado",
          provider: "antt",
          environment: "homologacao",
          code: "123456789012",
          verifier: "1234",
          operationYear: "2026",
          syncAttempts: "3",
          lastErrorKind: "qualquer",
          currentValues: { valorFrete: "4500.00", pesoCarga: 32000.5 },
          metadata: {
            erros: [{ codigo: "291", mensagem: "Piso" }, { lixo: true }],
            contingencia: { situacao: "transmitida", justificativa: "ANTT fora" },
            encerramento: { situacao: "agendado", tentativas: "2", parado: true },
            cancelamento: { situacao: "desconhecida" },
            piso: {
              situacao: "conforme",
              piso: "2580",
              versaoTeste: true,
              confirmacao: { porNome: "Op" },
            },
            avisoNaoRecuperado: true,
            operacoesAnteriores: [{ id: "S26000000001", situacao: "rejeitado" }, { situacao: "x" }],
          },
        },
        { id: "d3", status: "estranho" },
        { status: "gerado" },
      ],
      attempts: [
        {
          id: "a1",
          outcome: "erro_tecnico",
          operation: "declaracao",
          status: "503",
          latencyMs: 12,
        },
        { id: "a2", outcome: "talvez" },
      ],
      validations: [
        {
          id: "v1",
          outcome: "liberado",
          plates: ["SFA1A11", null, 7],
          checkedAt: "2026-12-30T14:00:00Z",
        },
        { id: "v2", outcome: "outro" },
      ],
      rectifications: [
        {
          id: "r1",
          documentId: "d2",
          status: "retificada",
          before: { valorFrete: "4500.00", lixo: "x" },
          after: { valorFrete: "5000.00" },
          codes: ["110"],
        },
      ],
    },
    "f9",
  );
  assert.equal(snapshot.freightId, "f1");
  assert.equal(snapshot.required, true);
  assert.equal(snapshot.tripFinished, true);
  assert.deepEqual(snapshot.antt, {
    status: "active",
    environment: "homologacao",
    ready: true,
    eligible: true,
  });
  assert.deepEqual(
    snapshot.documents.map((item) => item.id),
    ["d1", "d2"],
  );
  const [manualDoc, doc] = snapshot.documents;
  assert.deepEqual(manualDoc.manual, {
    arquivo: "comprovante.pdf",
    instituicao: "Banco X",
    responsavel: null,
    observacao: null,
    porNome: "Gestora",
  });
  assert.equal(doc.manual, null);
  assert.equal(doc.operationYear, 2026);
  assert.equal(doc.syncAttempts, 3);
  assert.equal(doc.lastErrorKind, null);
  assert.deepEqual(doc.currentValues, {
    valorFrete: "4500.00",
    naturezaCarga: null,
    pesoCarga: "32000.5",
    tipoCarga: null,
  });
  assert.deepEqual(doc.errors, [{ codigo: "291", mensagem: "Piso" }]);
  assert.equal(doc.contingency?.situacao, "transmitida");
  assert.equal(doc.closing?.tentativas, 2);
  assert.equal(doc.closing?.parado, true);
  assert.equal(doc.cancel, null);
  assert.equal(doc.piso?.piso, 2580);
  assert.equal(doc.piso?.confirmadoPor, "Op");
  assert.equal(doc.noticeLost, true);
  assert.deepEqual(doc.previousOperations, [
    { id: "S26000000001", situacao: "rejeitado", erro: null },
  ]);
  assert.deepEqual(
    snapshot.attempts.map((item) => [item.id, item.status]),
    [["a1", 503]],
  );
  assert.deepEqual(snapshot.validations[0].plates, ["SFA1A11", "7"]);
  assert.equal(snapshot.validations.length, 1);
  assert.deepEqual(snapshot.rectifications[0].before, { valorFrete: "4500.00" });

  const empty = ciotSnapshotFromRpc(null, "f9");
  assert.equal(empty.freightId, "f9");
  assert.equal(empty.antt, null);
  assert.equal(empty.documents.length, 0);
});

test("retrato: tabela do piso que o banco devolve", () => {
  const context = pisoContextFromJson({
    today: "2026-12-30T03:00:00Z",
    versions: [
      {
        id: "RES-5867",
        situacao: "oficial",
        vigenciaInicio: "2026-01-01T00:00:00Z",
        parametros: { retornoVazioFator: 0.92 },
        coeficientes: [
          { tabela: "A", tipoCarga: "5", eixos: 5, ccd: "6.0", cc: 600 },
          { tabela: "", tipoCarga: 5, eixos: 5, ccd: 1, cc: 1 },
        ],
      },
      { id: "sem-inicio" },
    ],
  });
  assert.equal(context?.today, "2026-12-30");
  assert.equal(context?.versions.length, 1);
  const [only] = context?.versions ?? [];
  assert.equal(only.situacao, "oficial");
  assert.equal(only.vigenciaInicio, "2026-01-01");
  assert.deepEqual(only.coeficientes, [{ tabela: "A", tipoCarga: 5, eixos: 5, ccd: 6, cc: 600 }]);
  assert.equal(pisoContextFromJson({}), undefined);
});

// Casos de uso do navegador -----------------------------------------------------------------------

function repository(calls: string[], options: { failRegister?: string; failUpload?: string } = {}) {
  const repo: SmartflowCiotRepository = {
    async getCiot(freightId) {
      return snapshotOf({ freightId });
    },
    async validate(freightId) {
      calls.push(`validate:${freightId}`);
      return { validationId: "v", outcome: "liberado", reasons: [], message: null };
    },
    async declare(input) {
      calls.push(`declare:${input.fingerprint}:${input.pisoConfirmed}`);
      return { documentId: "d", status: "gerado", reference: "R", operationId: "S", warning: null };
    },
    async contingency(input) {
      calls.push(`contingency:${input.justification}`);
      return {
        documentId: "d",
        status: "contingencia",
        reference: "R",
        operationId: "S",
        warning: null,
      };
    },
    async consult(documentId) {
      calls.push(`consult:${documentId}`);
      throw new Error("SMARTFLOW_CIOT_CONSULT_TOO_SOON");
    },
    async cancel(input) {
      calls.push(`cancel:${input.reason}`);
      return { documentId: input.documentId, status: "cancelado", refused: false, message: null };
    },
    async close(documentId) {
      calls.push(`close:${documentId}`);
      return { documentId, status: "encerrado", refused: false, message: null };
    },
    async rectify(input) {
      calls.push(`rectify:${JSON.stringify(input.changes)}:${input.reason}`);
      return { rectificationId: "r", status: "retificada", message: null };
    },
    async uploadProof(input) {
      calls.push(`upload:${input.name}:${input.contentType}`);
      if (options.failUpload) throw new Error(options.failUpload);
      return { path: `${input.tenantId}/${input.freightId}/ciot/1-${input.name}` };
    },
    async removeProof(path) {
      calls.push(`remove:${path}`);
    },
    async registerManual(input) {
      calls.push(`register:${JSON.stringify(input)}`);
      if (options.failRegister) throw new Error(options.failRegister);
      return { documentId: "d-m", status: "gerado" };
    },
    async cancelManual(input) {
      calls.push(`cancelManual:${input.reason}`);
      return { status: "cancelado" };
    },
    async closeManual(input) {
      calls.push(`closeManual:${input.note}`);
      return { status: "encerrado" };
    },
    async fileUrl(path) {
      return `https://arquivo/${path}`;
    },
  };
  return repo;
}

test("casos de uso: declaracao e contingencia conferem antes de chamar o servidor", async () => {
  const calls: string[] = [];
  const repo = repository(calls);
  const notReady = await declareCiot(repo, {
    freightId: "f1",
    conference: buildCiotConference(ciotContext(), NOW),
    pisoConfirmed: false,
  });
  assert.deepEqual(notReady, {
    ok: false,
    message: smartflowErrorMessage("SMARTFLOW_CIOT_NOT_READY"),
  });
  const noTableContext = ciotReady();
  noTableContext.piso = undefined;
  const noTable = buildCiotConference(noTableContext, NOW);
  const unconfirmed = await declareCiot(repo, {
    freightId: "f1",
    conference: noTable,
    pisoConfirmed: false,
  });
  assert.equal(unconfirmed.ok, false);
  assert.equal(
    !unconfirmed.ok && unconfirmed.message,
    smartflowErrorMessage("SMARTFLOW_CIOT_PISO_CONFIRMATION"),
  );
  assert.equal(
    (await declareCiot(repo, { freightId: "f1", conference: noTable, pisoConfirmed: true })).ok,
    true,
  );
  assert.deepEqual(calls, [`declare:${noTable.fingerprint}:true`]);

  const conference = buildCiotConference(ciotReady(), NOW);
  const short = await declareCiotContingency(repo, {
    freightId: "f1",
    conference,
    justification: "curta",
    pisoConfirmed: false,
  });
  assert.equal(
    !short.ok && short.message,
    smartflowErrorMessage("SMARTFLOW_CIOT_CONTINGENCY_REASON"),
  );
  await declareCiotContingency(repo, {
    freightId: "f1",
    conference,
    justification: "  ANTT   fora do ar desde as 11h ",
    pisoConfirmed: false,
  });
  assert.equal(calls.at(-1), "contingency:ANTT fora do ar desde as 11h");

  // Erro do servidor vira a mensagem do catalogo.
  const { consultCiot } = await import("@/modules/smartflow-docs/application/ciot");
  assert.deepEqual(await consultCiot(repo, "d"), {
    ok: false,
    message: smartflowErrorMessage("SMARTFLOW_CIOT_CONSULT_TOO_SOON"),
  });
});

test("casos de uso: cancelamento, retificacao e encerramento a mao", async () => {
  const calls: string[] = [];
  const repo = repository(calls);
  assert.ok(ciotCancelReasonProblem("curto"));
  assert.equal(ciotCancelReasonProblem(`  ${"a".repeat(15)}  `), null);
  assert.ok(ciotCancelReasonProblem("a".repeat(256)));
  assert.equal((await cancelCiot(repo, { documentId: "d", reason: "curto" })).ok, false);
  await cancelCiot(repo, { documentId: "d", reason: "  Viagem   não aconteceu hoje " });
  assert.equal(calls.at(-1), "cancel:Viagem não aconteceu hoje");

  const current = {
    valorFrete: "4500.00",
    pesoCarga: "32000.5",
    naturezaCarga: "2521",
    tipoCarga: "5",
  };
  const same = await rectifyCiot(repo, {
    documentId: "d",
    current,
    values: { valorFrete: "4.500,00", pesoCarga: "32000.50", tipoCarga: "05" },
    reason: "Valor combinado mudou",
  });
  assert.equal(!same.ok && same.message, smartflowErrorMessage("SMARTFLOW_CIOT_RECTIFY_UNCHANGED"));
  const badNature = await rectifyCiot(repo, {
    documentId: "d",
    current,
    values: { naturezaCarga: "12" },
    reason: "Valor combinado mudou",
  });
  assert.equal(!badNature.ok && badNature.message, "A natureza da carga tem 4 dígitos.");
  const shortReason = await rectifyCiot(repo, {
    documentId: "d",
    current,
    values: { valorFrete: "4.800,50" },
    reason: "curto",
  });
  assert.equal(
    !shortReason.ok && shortReason.message,
    smartflowErrorMessage("SMARTFLOW_CIOT_RECTIFY_REASON"),
  );
  const changed = await rectifyCiot(repo, {
    documentId: "d",
    current,
    values: { valorFrete: "4.800,50", pesoCarga: "32000.50", naturezaCarga: " ", tipoCarga: "5" },
    reason: "  Valor   combinado mudou ",
  });
  assert.equal(changed.ok, true);
  assert.equal(calls.at(-1), 'rectify:{"valorFrete":"4800.50"}:Valor combinado mudou');

  assert.equal(rectifyValueOf("valorFrete", "1234.5"), "1234.50");
  assert.equal(rectifyValueOf("pesoCarga", "1.234,5"), "1234.5");
  assert.equal(rectifyValueOf("tipoCarga", "05"), "5");
  assert.equal(rectifyValueProblem("valorFrete", "0"), "Informe um valor maior que zero.");
  assert.ok(rectifyValueProblem("pesoCarga", "9999999.99"));
  assert.equal(rectifyValueProblem("tipoCarga", "12"), null);
  assert.equal(rectifyValueProblem("tipoCarga", "13"), "O tipo da carga vai de 1 a 12.");

  assert.equal((await cancelManualCiot(repo, { documentId: "d", reason: "curto" })).ok, false);
  await cancelManualCiot(repo, { documentId: "d", reason: "CIOT trocado pela instituição" });
  assert.equal(calls.at(-1), "cancelManual:CIOT trocado pela instituição");
  const longNote = await closeManualCiot(repo, { documentId: "d", note: "a".repeat(501) });
  assert.equal(
    !longNote.ok && longNote.message,
    smartflowErrorMessage("SMARTFLOW_CIOT_NOTE_TOO_LONG"),
  );
  await closeManualCiot(repo, { documentId: "d", note: "   " });
  assert.equal(calls.at(-1), "closeManual:null");
});

test("registro a mao: codigo, comprovante, IPEF, troca e o arquivo que nao fica solto (U2)", async () => {
  assert.deepEqual(parseCiotCode("1234.5678.9012-3456"), {
    code: "123456789012",
    verifier: "3456",
  });
  assert.deepEqual(parseCiotCode("123456789012"), { code: "123456789012", verifier: null });
  assert.equal(parseCiotCode("12345"), null);

  assert.deepEqual(classifyCiotProof({ name: "ciot.PDF", type: "", size: 10 }), {
    ok: true,
    contentType: "application/pdf",
  });
  assert.equal(classifyCiotProof({ name: "foto", type: "image/webp", size: 10 }).ok, true);
  assert.equal(classifyCiotProof({ name: "x.gif", type: "image/gif", size: 10 }).ok, false);
  assert.equal(classifyCiotProof({ name: "x.pdf", type: "", size: 0 }).ok, false);
  assert.equal(
    classifyCiotProof({ name: "x.pdf", type: "", size: 20 * 1024 * 1024 + 1 }).ok,
    false,
  );

  const form = {
    ipef: true,
    code: "1234.5678.9012-3456",
    institution: "",
    responsibleTaxId: "123",
    note: "a".repeat(501),
    file: null,
    replace: { documentId: "d-old", reason: "curto" },
  };
  assert.deepEqual(Object.keys(registerCiotProblems(form)).sort(), [
    "file",
    "institution",
    "note",
    "replace",
    "responsibleTaxId",
  ]);
  assert.deepEqual(
    registerCiotProblems({
      ...form,
      ipef: false,
      institution: "",
      responsibleTaxId: "",
      note: "",
      replace: null,
      file: { name: "ciot.pdf", type: "application/pdf", size: 10 },
    }),
    {},
  );

  const file = new File(["%PDF-1.4 ciot"], "comprovante ciot.pdf", { type: "application/pdf" });
  const input = {
    tenantId: TENANT,
    freightId: "f1",
    ipef: true,
    code: "1234.5678.9012-3456",
    institution: "  Banco   de Pagamento ",
    responsibleTaxId: "14.725.836/0001-68",
    note: "  Gerado no portal ",
    file,
    replace: null,
  };
  const calls: string[] = [];
  const ok = await registerCiot(repository(calls), input);
  assert.deepEqual(ok, { ok: true, value: { documentId: "d-m", status: "gerado" } });
  assert.equal(calls[0], "upload:comprovante-ciot.pdf:application/pdf");
  const registered = JSON.parse(calls[1].slice("register:".length));
  assert.deepEqual(registered, {
    freightId: "f1",
    code: "123456789012",
    verifier: "3456",
    institution: "Banco de Pagamento",
    responsibleTaxId: "14725836000168",
    note: "Gerado no portal",
    file: {
      path: `${TENANT}/f1/ciot/1-comprovante-ciot.pdf`,
      name: "comprovante ciot.pdf",
      mime: "application/pdf",
      size: file.size,
    },
    replace: null,
  });

  const refusedCalls: string[] = [];
  const refused = await registerCiot(
    repository(refusedCalls, { failRegister: "SMARTFLOW_CIOT_ALREADY_ACTIVE" }),
    input,
  );
  assert.equal(refused.ok, false);
  assert.equal(refusedCalls.at(-1), `remove:${TENANT}/f1/ciot/1-comprovante-ciot.pdf`);

  const storage = await registerCiot(
    repository([], { failUpload: "mime type application/x not supported" }),
    input,
  );
  assert.match(!storage.ok ? storage.message : "", /O armazenamento recusou o arquivo/);
  const network = await registerCiot(repository([], { failUpload: "Failed to fetch" }), input);
  assert.match(!network.ok ? network.message : "", /Não foi possível enviar o comprovante/);
  const invalid = await registerCiot(repository([]), { ...input, code: "1" });
  assert.equal(
    !invalid.ok && invalid.message,
    smartflowErrorMessage("SMARTFLOW_CIOT_CODE_INVALID"),
  );
});

// Rota no navegador --------------------------------------------------------------------------------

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

test("rota: Bearer da sessao e os motivos da ANTT, da conferencia e da falha", async () => {
  const repo = new SupabaseSmartflowCiotRepository({} as never, async () => "sessao");
  await withFetch(
    () => Response.json({ ok: true, validationId: "v1", outcome: "liberado", reasons: [] }),
    async (calls) => {
      assert.deepEqual(await repo.validate("f1"), {
        validationId: "v1",
        outcome: "liberado",
        reasons: [],
        message: null,
      });
      assert.equal(calls[0].url, "/api/smartflow/ciot/validate");
      assert.equal(
        (calls[0].init.headers as Record<string, string>).Authorization,
        "Bearer sessao",
      );
      assert.equal(calls[0].init.body, JSON.stringify({ freightId: "f1" }));
    },
  );
  await withFetch(
    () =>
      Response.json({
        ok: true,
        documentId: "d",
        status: "processando",
        reference: "R",
        operationId: "S26000000001",
        warning: "A ANTT não respondeu a tempo.",
      }),
    async (calls) => {
      const reply = await repo.declare({
        freightId: "f1",
        fingerprint: "abc",
        pisoConfirmed: true,
      });
      assert.equal(reply.warning, "A ANTT não respondeu a tempo.");
      assert.equal(calls[0].url, "/api/smartflow/ciot/declare");
    },
  );
  const blocked = smartflowErrorMessage("SMARTFLOW_CIOT_VALIDATION_BLOCKED");
  await withFetch(
    () =>
      Response.json(
        {
          ok: false,
          code: "SMARTFLOW_CIOT_VALIDATION_BLOCKED",
          details: { reasons: ["Placa SFB2B22 fora da frota.", "RNTRC inativo."] },
        },
        { status: 409 },
      ),
    async () => {
      await assert.rejects(
        repo.declare({ freightId: "f1", fingerprint: "abc", pisoConfirmed: false }),
        (error: Error) => {
          assert.equal(error.message, `${blocked} Placa SFB2B22 fora da frota. RNTRC inativo.`);
          return true;
        },
      );
    },
  );
  const unavailable = smartflowErrorMessage("SMARTFLOW_ANTT_UNAVAILABLE");
  await withFetch(
    () =>
      Response.json(
        {
          ok: false,
          code: "SMARTFLOW_ANTT_UNAVAILABLE",
          details: { message: "O serviço da ANTT está fora do ar agora." },
        },
        { status: 503 },
      ),
    async () => {
      await assert.rejects(repo.consult("d"), (error: Error) => {
        assert.equal(error.message, `${unavailable} (O serviço da ANTT está fora do ar agora.)`);
        return true;
      });
    },
  );
  const notReady = smartflowErrorMessage("SMARTFLOW_CIOT_NOT_READY");
  await withFetch(
    () =>
      Response.json(
        {
          ok: false,
          code: "SMARTFLOW_CIOT_NOT_READY",
          details: {
            pendencias: [
              { label: "Fim previsto", message: "Falta preencher." },
              { label: "Distância", message: "Falta preencher." },
              { label: "Natureza", message: "Falta preencher." },
              { label: "Pagamento", message: "Falta preencher." },
            ],
          },
        },
        { status: 409 },
      ),
    async () => {
      await assert.rejects(
        repo.contingency({
          freightId: "f1",
          fingerprint: "a",
          justification: "x",
          pisoConfirmed: false,
        }),
        (error: Error) => {
          assert.equal(
            error.message,
            `${notReady} Fim previsto: Falta preencher.; Distância: Falta preencher.; Natureza: Falta preencher..`,
          );
          return true;
        },
      );
    },
  );
  await withFetch(
    () => new Response("", { status: 401 }),
    async () => {
      await assert.rejects(repo.close("d"), /SMARTFLOW_SESSION_REQUIRED/);
    },
  );
  await withFetch(
    () => {
      throw new TypeError("Failed to fetch");
    },
    async () => {
      await assert.rejects(repo.cancel({ documentId: "d", reason: "x" }), /não respondeu/);
    },
  );
  const anonymous = new SupabaseSmartflowCiotRepository({} as never, async () => null);
  await assert.rejects(anonymous.validate("f1"), /SMARTFLOW_SESSION_REQUIRED/);
});

test("rota: registro a mao, comprovante e link pelo banco do cliente", async () => {
  const rpcs: Array<{ name: string; args: Record<string, unknown> }> = [];
  const storage: string[] = [];
  const supabase = {
    async rpc(name: string, args: Record<string, unknown>) {
      rpcs.push({ name, args });
      if (name === "smartflow_ciot_close_manual") {
        return { data: null, error: { message: "SMARTFLOW_CIOT_NOT_ACTIVE" } };
      }
      return { data: { documentId: "d-m", status: "gerado" }, error: null };
    },
    storage: {
      from(bucket: string) {
        return {
          async upload(path: string, _file: Blob, options: { contentType: string }) {
            storage.push(`upload:${bucket}:${path}:${options.contentType}`);
            return { error: null };
          },
          async remove(paths: string[]) {
            storage.push(`remove:${paths.join(",")}`);
            return { error: null };
          },
          async createSignedUrl(path: string) {
            return path === "nada"
              ? { data: null, error: { message: "Object not found" } }
              : { data: { signedUrl: `https://assinado/${path}` }, error: null };
          },
        };
      },
    },
  };
  const repo = new SupabaseSmartflowCiotRepository(supabase as never, async () => "sessao");
  const { path } = await repo.uploadProof({
    tenantId: TENANT,
    freightId: "f1",
    file: new Blob(["x"]),
    name: "ciot.pdf",
    contentType: "application/pdf",
  });
  assert.match(path, new RegExp(`^${TENANT}/f1/ciot/\\d+-ciot\\.pdf$`));
  assert.match(storage[0], /^upload:freight-documents:.*:application\/pdf$/);

  const manualInput = {
    freightId: "f1",
    code: "123456789012",
    verifier: null,
    institution: "Banco",
    responsibleTaxId: "14725836000168",
    note: null,
    file: { path, name: "ciot.pdf", mime: "application/pdf", size: 1 },
    replace: { documentId: "d-old", reason: "CIOT trocado pela instituição" },
  };
  assert.deepEqual(await repo.registerManual(manualInput), { documentId: "d-m", status: "gerado" });
  assert.equal(rpcs[0].name, "smartflow_ciot_register_manual");
  assert.deepEqual(rpcs[0].args, {
    p_freight_id: "f1",
    p_input: {
      code: "123456789012",
      verifier: null,
      institution: "Banco",
      responsibleTaxId: "14725836000168",
      note: null,
      file: manualInput.file,
      replace: manualInput.replace,
    },
  });
  await repo.cancelManual({ documentId: "d-m", reason: "CIOT trocado pela instituição" });
  assert.deepEqual(rpcs[1].args, {
    p_document_id: "d-m",
    p_reason: "CIOT trocado pela instituição",
  });
  await assert.rejects(repo.closeManual({ documentId: "d-m", note: null }), /NOT_ACTIVE/);
  assert.equal(await repo.fileUrl("a/b.pdf"), "https://assinado/a/b.pdf");
  await assert.rejects(repo.fileUrl("nada"), /Object not found/);
  await repo.removeProof(path);
  assert.equal(storage.at(-1), `remove:${path}`);
});

// Mensagens e linha do tempo -----------------------------------------------------------------------

test("mensagens: todo codigo do CIOT no banco e no servidor tem texto em portugues", () => {
  const sources = [
    "../../supabase/migrations/202612300002_smartflow_ciot.sql",
    "../src/modules/smartflow-docs/application/ciotServer.ts",
    "../src/modules/smartflow-docs/application/ciot.ts",
    "../src/modules/smartflow-docs/infrastructure/anttIdGenerator.ts",
    "../src/modules/smartflow-docs/api/ciotRoutes.ts",
  ];
  // Variaveis de ambiente do servidor tem o mesmo prefixo e nao sao codigos de erro.
  const environment = new Set(["SMARTFLOW_ANTT_ID_GENERATOR", "SMARTFLOW_ANTT_EXTRA_CA_FILE"]);
  const codes = new Set<string>();
  for (const source of sources) {
    const text = readFileSync(new URL(source, import.meta.url), "utf8");
    for (const match of text.matchAll(/SMARTFLOW_(?:CIOT|ANTT)_[A-Z0-9_]*[A-Z0-9]/g)) {
      if (!environment.has(match[0])) codes.add(match[0]);
    }
  }
  assert.ok(codes.size >= 20, `poucos codigos: ${[...codes].join(", ")}`);
  const missing = [...codes].filter((code) => smartflowErrorMessage(code) === code);
  assert.deepEqual(missing, []);
});

function event(partial: Partial<DocEvent> & { eventType: string }): DocEvent {
  return {
    id: "e1",
    freightId: "f1",
    documentId: "d1",
    docType: "ciot",
    actorKind: "usuario",
    actorLabel: "Operadora Emissora",
    fromStatus: null,
    toStatus: null,
    message: null,
    integration: null,
    correlationId: null,
    details: {},
    occurredAt: NOW.toISOString(),
    createdAt: NOW.toISOString(),
    ...partial,
  };
}

test("linha do tempo: validacao, aviso, consulta, encerramento e retificacao do CIOT", () => {
  const blocked = describeDocEvent(
    event({
      eventType: "ciot.validacao_bloqueada",
      details: {
        placas: ["SFA1A11", "SFB2B22"],
        motivos: ["Placa fora da frota"],
        protocolo: "P-F",
      },
    }),
  );
  assert.equal(blocked.title, "Validação na ANTT bloqueada");
  assert.equal(blocked.tone, "danger");
  assert.match(
    blocked.description ?? "",
    /Placa fora da frota\. Placas: SFA1A11, SFB2B22\. Protocolo P-F\./,
  );
  const valid = describeDocEvent(
    event({ eventType: "ciot.validado", details: { placas: ["SFA1A11"] } }),
  );
  assert.equal(valid.tone, "success");
  assert.equal(valid.description, "Placas: SFA1A11.");

  const notice = describeDocEvent(
    event({ eventType: "ciot.aviso_transportador", message: "Pagamento até o quinto dia" }),
  );
  assert.equal(notice.title, "Aviso da ANTT ao transportador");
  assert.equal(notice.tone, "warning");
  assert.match(notice.description ?? "", /Pagamento até o quinto dia/);

  const consulted = describeDocEvent(
    event({ eventType: "ciot.consultado", details: { situacao: "gerado", mudou: true } }),
  );
  assert.match(consulted.description ?? "", /A situação mudou com a consulta\./);

  const refused = describeDocEvent(
    event({
      eventType: "ciot.encerramento_recusado",
      message: "253: pendência",
      details: { ciot: "1234.5678.9012-3456" },
    }),
  );
  assert.equal(refused.tone, "danger");
  assert.match(refused.description ?? "", /O CIOT continua gerado\. CIOT 1234\.5678\.9012-3456\./);

  const rectified = describeDocEvent(
    event({
      eventType: "ciot.retificado",
      details: {
        antes: { valorFrete: "4500.00", pesoCarga: "32000.5", naturezaCarga: "2521" },
        depois: { valorFrete: "5000.00", pesoCarga: "31000", naturezaCarga: "2521" },
        protocolo: "P-R",
      },
    }),
  );
  assert.equal(rectified.title, "CIOT retificado na ANTT");
  assert.match(rectified.description ?? "", /Valor do frete: R\$\s4\.500,00 → R\$\s5\.000,00\./);
  assert.match(rectified.description ?? "", /Peso da carga: 32\.000,5 kg → 31\.000 kg\./);
  assert.doesNotMatch(rectified.description ?? "", /Natureza/);

  const asked = describeDocEvent(
    event({ eventType: "ciot.cancelamento_solicitado", message: "Viagem não aconteceu" }),
  );
  assert.match(asked.description ?? "", /^Motivo: Viagem não aconteceu/);
  const contingency = describeDocEvent(
    event({ eventType: "ciot.contingencia", toStatus: "contingencia" }),
  );
  assert.equal(contingency.title, "CIOT declarado em contingência");
});

test("cartao: inicio e fim da viagem sao dias de Brasilia, sem hora nem fuso", async () => {
  const { formatCiotDate } = await import("@/modules/smartflow-docs/ui/ciotFormat");
  assert.equal(formatCiotDate("2026-12-30"), "30/12/2026");
  assert.equal(formatCiotDate("2027-01-02"), "02/01/2027");
  assert.equal(formatCiotDate(null), null);
  assert.equal(formatCiotDate("sem data"), null);
  assert.match(formatCiotDate("2026-12-30T15:00:00Z") ?? "", /^30\/12\/2026/);
});

test("tentativa: o codigo da ANTT aparece uma vez so", async () => {
  const { formatAttemptError } = await import("@/modules/smartflow-docs/ui/ciotFormat");
  assert.equal(formatAttemptError("324", "324: Rejeição."), "324: Rejeição.");
  assert.equal(formatAttemptError("324", "Rejeição."), "324: Rejeição.");
  assert.equal(formatAttemptError(null, "A ANTT não respondeu."), "A ANTT não respondeu.");
  assert.equal(formatAttemptError("3240", "324: outra"), "3240: 324: outra");
});
