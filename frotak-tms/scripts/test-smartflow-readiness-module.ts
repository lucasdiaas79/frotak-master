import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  formatTaxId,
  isValidCnpj,
  isValidCpf,
  isValidPlate,
  isValidPostalCode,
  isValidRenavam,
  isValidRntrc,
  isValidStateRegistration,
  isValidTaxId,
  nameKey,
  normalizePlate,
  normalizeStateRegistration,
  normalizeTaxId,
  rntrcForAntt,
  rntrcForCte,
  taxIdKind,
} from "@/modules/smartflow-docs/domain/fiscal";
import {
  ReadinessBlockedError,
  assertCanIssue,
  cadastroIssues,
  ciotRouteOf,
  evaluateReadiness,
  readinessBlockMessage,
  type ReadinessItem,
  type ReadinessReport,
  type ReadinessSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";

import type {
  CadastroCorrection,
  SmartflowFiscalRepository,
} from "@/modules/smartflow-docs/application/ports";
import {
  linkUnitOwner,
  loadReadiness,
  saveCadastroCorrection,
} from "@/modules/smartflow-docs/application/readiness";
import {
  CADASTRO_FIELDS,
  buildPatch,
  cadastroField,
  partyValues,
  unitValues,
  validateField,
  validateValues,
} from "@/modules/smartflow-docs/domain/cadastroFields";
import { fiscalInvalidField, smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent } from "@/modules/smartflow-docs/domain/events";
import { readinessFromRpc } from "@/modules/smartflow-docs/infrastructure/readinessRows";

const here = dirname(fileURLToPath(import.meta.url));

// Frete completo e valido, com NF-e aprovada; cada teste estraga uma parte.
function snapshot(): ReadinessSnapshot {
  return {
    freight: {
      id: "f1",
      fleetType: "propria",
      lifecycleStatus: "ACTIVE",
      paymentType: "CIF",
      freightValue: 4500,
      productName: "Milho em grãos",
      requirements: { nfe: true, cte: true, ciot: true, mdfe: true, motorista: true },
      streams: { nfe: "aprovada", cte: "pendente", ciot: "pendente", mdfe: "pendente" },
    },
    emitter: {
      cnpj: "14725836000168",
      legalName: "Transportes Teste Ltda",
      stateRegistration: "123456789",
      taxRegime: "3",
      rntrc: "12345678",
      street: "Rua A",
      number: "10",
      district: "Centro",
      postalCode: "49000000",
      municipality: { code: "2800308", name: "Aracaju", uf: "SE", by: "code" },
    },
    integrations: {
      focus: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        test: { ok: true, at: "2026-12-29T10:00:00Z" },
        ready: true,
      },
      antt: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        certificate: { notAfter: "2027-12-01T00:00:00Z" },
        test: { ok: true, eligible: true, reasons: [] },
        ready: true,
      },
    },
    sender: {
      kind: "sender",
      id: "s1",
      name: "Fazenda Boa Vista",
      taxId: "11222333000181",
      stateRegistration: "271234567",
      street: "Rodovia SE-100",
      number: "S/N",
      complement: null,
      district: "Zona Rural",
      postalCode: "49100000",
      city: "São Cristóvão",
      state: "SE",
      phone: null,
      municipality: { code: "2806701", name: "São Cristóvão", uf: "SE", by: "name" },
    },
    recipient: {
      kind: "recipient",
      id: "r1",
      name: "Armazém Central",
      taxId: "12ABC34501DE35",
      stateRegistration: "ISENTO",
      street: "Av. Brasil",
      number: "200",
      complement: "Galpão 3",
      district: "Industrial",
      postalCode: "40000000",
      city: "Salvador",
      state: "BA",
      phone: "7133334444",
      municipality: { code: "2927408", name: "Salvador", uf: "BA", by: "code" },
    },
    billingPartner: null,
    driver: {
      id: "d1",
      name: "João Motorista",
      cpf: "12345678909",
      cnh: "123",
      ownership: "propria",
    },
    vehicle: {
      id: "v1",
      plate: "FIS2B34",
      renavam: "01234567897",
      tareKg: 8500,
      capacityKg: null,
      capacityM3: null,
      wheelType: "03",
      bodyType: "00",
      licenseUf: "SE",
      axles: 3,
      ownership: "propria",
      owner: null,
    },
    trailers: [
      {
        id: "t1",
        plate: "FIS3C45",
        renavam: null,
        tareKg: 7000,
        capacityKg: 32000,
        capacityM3: 90,
        bodyType: "03",
        licenseUf: "SE",
        axles: 3,
        ownership: "propria",
        owner: null,
      },
    ],
  };
}

function item(report: ReadinessReport, id: string): ReadinessItem {
  const found = report.items.find((candidate) => candidate.id === id);
  assert.ok(found, `item ${id} ausente: ${report.items.map((i) => i.id).join(", ")}`);
  return found;
}

function blockerIds(report: ReadinessReport, doc: "cte" | "ciot" | "mdfe") {
  return report.docs[doc].blockers.map((blocker) => blocker.id).sort();
}

test("CNPJ numerico e alfanumerico, CPF e documento por tamanho", () => {
  assert.equal(isValidCnpj("14.725.836/0001-68"), true);
  assert.equal(isValidCnpj("14725836000169"), false);
  assert.equal(isValidCnpj("11111111111111"), false);
  // Exemplo oficial da Receita (IN RFB 2.229/2024), tambem em minusculas e com mascara.
  assert.equal(isValidCnpj("12ABC34501DE35"), true);
  assert.equal(isValidCnpj("12.abc.345/01de-35"), true);
  assert.equal(isValidCnpj("12ABC34501DE36"), false);
  assert.equal(isValidCnpj("12ABC34501DEX5"), false, "os dois ultimos sao sempre digitos");
  assert.equal(normalizeTaxId("12.abc.345/01de-35"), "12ABC34501DE35");
  assert.equal(isValidCpf("123.456.789-09"), true);
  assert.equal(isValidCpf("12345678900"), false);
  assert.equal(isValidCpf("00000000000"), false);
  assert.equal(taxIdKind("123.456.789-09"), "cpf");
  assert.equal(taxIdKind("12ABC34501DE35"), "cnpj");
  assert.equal(taxIdKind("1234"), null);
  assert.equal(isValidTaxId("11144477735"), true);
  assert.equal(isValidTaxId("14725836000168"), true);
  assert.equal(isValidTaxId("123"), false);
  assert.equal(formatTaxId("14725836000168"), "14.725.836/0001-68");
  assert.equal(formatTaxId("12345678909"), "123.456.789-09");
  assert.equal(formatTaxId("12abc34501de35"), "12.ABC.345/01DE-35");
});

test("placa, RENAVAM, RNTRC, CEP e inscricao estadual", () => {
  assert.equal(isValidPlate("abc-1234"), true);
  assert.equal(isValidPlate("ABC1D23"), true);
  assert.equal(isValidPlate("AB1234"), false);
  assert.equal(isValidPlate("ABCD123"), false);
  assert.equal(normalizePlate("abc-1d23"), "ABC1D23");
  assert.equal(isValidRenavam("01234567897"), true);
  assert.equal(isValidRenavam("1234567897"), true, "zeros a esquerda");
  assert.equal(isValidRenavam("01234567890"), false);
  assert.equal(isValidRenavam("00000000000"), false);
  assert.equal(isValidRntrc("12345678"), true);
  assert.equal(isValidRntrc("012345678"), true);
  assert.equal(isValidRntrc("1234567"), false, "DCS PEF: 7 digitos e invalido");
  assert.equal(rntrcForAntt("12345678"), "012345678", "regra B60");
  assert.equal(rntrcForCte("012345678"), "12345678");
  assert.equal(isValidPostalCode("49100-000"), true);
  assert.equal(isValidPostalCode("4910000"), false);
  assert.equal(normalizeStateRegistration(" isento "), "ISENTO");
  assert.equal(normalizeStateRegistration("27.123.456-7"), "271234567");
  assert.equal(isValidStateRegistration("ISENTO"), true);
  assert.equal(isValidStateRegistration("1"), false);
});

test("nameKey do TMS e o name_key gravado para os 5571 municipios do IBGE", () => {
  const sql = readFileSync(
    resolve(here, "../../supabase/migrations/202612290001_ibge_municipalities.sql"),
    "utf8",
  );
  const rows = [...sql.matchAll(/\('(\d{7})', '((?:[^']|'')*)', '([A-Z]{2})', '([^']*)'\)/g)];
  assert.equal(rows.length, 5571);
  for (const [, code, name, , key] of rows) {
    assert.equal(nameKey(name.replace(/''/g, "'")), key, `municipio ${code}`);
  }
  assert.equal(nameKey("  São  Cristóvão "), "sao cristovao");
});

test("frete completo: tudo valido e o CT-e liberado depois da NF-e aprovada", () => {
  const report = evaluateReadiness(snapshot());
  assert.equal(report.counts.missing, 0);
  assert.equal(report.counts.invalid, 0);
  assert.deepEqual(cadastroIssues(report), []);
  assert.equal(report.docs.cte.canIssue, true);
  assert.equal(report.ciotRoute.mode, "direct");
  assert.equal(report.docs.ciot.canIssue, true);
  // MDF-e espera CT-e autorizado e CIOT gerado; nada de cadastro.
  assert.equal(report.docs.mdfe.canIssue, false);
  assert.deepEqual(blockerIds(report, "mdfe"), ["sequencia.cte", "sequencia.ciot"].sort());
  assert.equal(item(report, "sequencia.cte").status, "pending");
  // Dados completos aparecem como validos, com o valor conferido.
  assert.equal(item(report, "remetente.taxId").status, "ok");
  assert.equal(item(report, "remetente.taxId").message, "11.222.333/0001-81");
  assert.equal(item(report, "destinatario.taxId").message, "12.ABC.345/01DE-35");
  assert.match(item(report, "remetente.city").message, /São Cristóvão\/SE · código 2806701/);
  assert.equal(item(report, "vehicle:v1.wheelType").message, "Cavalo mecânico");
  assert.equal(item(report, "trailer:t1.bodyType").message, "Graneleira");
  const ids = report.items.map((candidate) => candidate.id);
  assert.equal(new Set(ids).size, ids.length, "ids unicos");

  const after = snapshot();
  after.freight.streams = { nfe: "aprovada", cte: "autorizado", ciot: "gerado", mdfe: "pendente" };
  const ready = evaluateReadiness(after);
  assert.equal(ready.docs.mdfe.canIssue, true);
  assert.doesNotThrow(() => assertCanIssue(ready, "mdfe"));
});

test("NF-e pendente ou reprovada segura CT-e e MDF-e", () => {
  const pending = snapshot();
  pending.freight.streams.nfe = "em_conferencia";
  const report = evaluateReadiness(pending);
  assert.equal(item(report, "sequencia.nfe").status, "pending");
  assert.deepEqual(blockerIds(report, "cte"), ["sequencia.nfe"]);
  const rejected = snapshot();
  rejected.freight.streams.nfe = "reprovada";
  assert.equal(item(evaluateReadiness(rejected), "sequencia.nfe").status, "invalid");
});

test("dado ausente e diferente de dado invalido, e aponta o campo e o cadastro", () => {
  const missing = snapshot();
  missing.sender!.taxId = null;
  const absent = item(evaluateReadiness(missing), "remetente.taxId");
  assert.equal(absent.status, "missing");
  assert.equal(absent.message, "Informe o CNPJ ou o CPF.");
  assert.deepEqual(absent.target, { kind: "sender", id: "s1" });
  assert.equal(absent.field, "taxId");
  assert.deepEqual(absent.docs, ["cte"]);
  assert.equal(absent.blocking, true);

  const wrong = snapshot();
  wrong.sender!.taxId = "11222333000182";
  const invalid = item(evaluateReadiness(wrong), "remetente.taxId");
  assert.equal(invalid.status, "invalid");
  assert.match(invalid.message, /dígito verificador/);
});

test("municipio: sem cidade falta, nome fora do IBGE e UF trocada sao invalidos", () => {
  const noCity = snapshot();
  noCity.recipient!.city = null;
  noCity.recipient!.municipality = null;
  assert.equal(item(evaluateReadiness(noCity), "destinatario.city").status, "missing");

  const unknown = snapshot();
  unknown.recipient!.city = "Salvadorr";
  unknown.recipient!.municipality = null;
  const notFound = item(evaluateReadiness(unknown), "destinatario.city");
  assert.equal(notFound.status, "invalid");
  assert.match(notFound.message, /"Salvadorr\/BA" não foi encontrado/);
  assert.deepEqual(notFound.docs, ["cte", "mdfe", "ciot"]);

  const mismatch = snapshot();
  mismatch.recipient!.state = "SE";
  assert.match(
    item(evaluateReadiness(mismatch), "destinatario.city").message,
    /UF do cadastro \(SE\) não é a do município Salvador\/BA/,
  );
});

test("motorista, veiculo e carreta seguram o MDF-e; o CPF do motorista nao vai no CIOT", () => {
  const data = snapshot();
  data.driver!.cpf = null;
  data.vehicle!.tareKg = null;
  data.vehicle!.wheelType = "09";
  data.trailers[0].capacityKg = 0;
  data.trailers[0].licenseUf = null;
  const report = evaluateReadiness(data);
  assert.equal(report.docs.cte.canIssue, true, "o CT-e nao depende destes dados");
  assert.equal(item(report, "motorista.cpf").status, "missing");
  assert.equal(item(report, "vehicle:v1.tareKg").status, "missing");
  assert.equal(item(report, "vehicle:v1.wheelType").status, "invalid");
  assert.equal(item(report, "trailer:t1.capacityKg").status, "invalid");
  assert.equal(item(report, "trailer:t1.licenseUf").status, "missing");
  assert.equal(item(report, "trailer:t1.licenseUf").subject, "Carreta FIS3C45");
  assert.deepEqual(item(report, "trailer:t1.licenseUf").target, { kind: "trailer", id: "t1" });
  assert.ok(blockerIds(report, "mdfe").includes("motorista.cpf"));
  assert.ok(!blockerIds(report, "ciot").includes("motorista.cpf"));
});

test("veiculo de terceiro exige proprietario completo no MDF-e", () => {
  const data = snapshot();
  data.trailers[0].ownership = "terceiro";
  let report = evaluateReadiness(data);
  const owner = item(report, "trailer:t1.owner");
  assert.equal(owner.status, "missing");
  assert.deepEqual(owner.target, {
    kind: "owner",
    unitKind: "trailer",
    unitId: "t1",
    ownerId: null,
  });

  data.trailers[0].owner = {
    id: "o1",
    taxId: "98765432100",
    name: "José Agregado",
    rntrc: "123456789",
    stateRegistration: null,
    uf: "XX",
    ownerKind: "tac_agregado",
  };
  report = evaluateReadiness(data);
  assert.equal(item(report, "trailer:t1.owner.taxId").status, "ok");
  assert.equal(item(report, "trailer:t1.owner.rntrc").status, "invalid", "9 digitos sem o zero");
  assert.equal(item(report, "trailer:t1.owner.uf").status, "invalid");
  assert.equal(item(report, "trailer:t1.owner.ownerKind").status, "ok");
  assert.deepEqual(item(report, "trailer:t1.owner.uf").target, {
    kind: "owner",
    unitKind: "trailer",
    unitId: "t1",
    ownerId: "o1",
  });
});

test("rota do CIOT: terceiro pela IPEF, sem ANTT ou sem elegibilidade a mao", () => {
  const third = snapshot();
  third.freight.fleetType = "terceiro";
  const thirdRoute = ciotRouteOf(third);
  assert.equal(thirdRoute.mode, "manual");
  assert.equal(thirdRoute.mode === "manual" && thirdRoute.ipef, true);
  const thirdReport = evaluateReadiness(third);
  assert.equal(thirdReport.docs.ciot.blockers.length, 0);
  assert.equal(
    thirdReport.items.some((candidate) => candidate.id.endsWith(".axles")),
    false,
    "eixos so na rota direta",
  );
  assert.throws(() => assertCanIssue(thirdReport, "ciot"), /instituição de pagamento/);

  const noAntt = snapshot();
  noAntt.integrations.antt = null;
  assert.match((ciotRouteOf(noAntt) as { reason: string }).reason, /ANTT não está configurada/);

  const expired = snapshot();
  expired.integrations.antt!.ready = false;
  expired.integrations.antt!.test = null;
  assert.match(
    (ciotRouteOf(expired) as { reason: string }).reason,
    /falta um teste de conexão aprovado em homologação/,
  );

  const notEligible = snapshot();
  notEligible.integrations.antt!.test = {
    ok: true,
    eligible: false,
    reasons: ["tem 3 veículos no RNTRC (precisa de mais de 3)"],
  };
  assert.match(
    (ciotRouteOf(notEligible) as { reason: string }).reason,
    /não pode gerar CIOT direto: tem 3 veículos/,
  );

  const off = snapshot();
  off.freight.requirements.ciot = false;
  const offReport = evaluateReadiness(off);
  assert.equal(offReport.ciotRoute.mode, "not_required");
  assert.equal(offReport.docs.ciot.required, false);
  assert.equal(offReport.docs.ciot.canIssue, false);
  assert.equal(
    offReport.items.some((candidate) => candidate.id === "sequencia.ciot"),
    false,
  );
});

test("CIOT direto exige eixos na faixa da ANTT e CEP de origem e destino", () => {
  const data = snapshot();
  data.vehicle!.axles = 5;
  data.trailers[0].axles = null;
  data.sender!.postalCode = null;
  const report = evaluateReadiness(data);
  assert.equal(item(report, "vehicle:v1.axles").status, "invalid");
  assert.match(item(report, "vehicle:v1.axles").message, /2 a 4 eixos/);
  assert.equal(item(report, "trailer:t1.axles").status, "missing");
  assert.equal(item(report, "remetente.postalCode").status, "missing");
  assert.deepEqual(item(report, "remetente.postalCode").docs, ["ciot"]);
  assert.equal(report.docs.cte.canIssue, true, "sem CEP o CT-e sai");
  assert.deepEqual(blockerIds(report, "ciot"), [
    "remetente.postalCode",
    "trailer:t1.axles",
    "vehicle:v1.axles",
  ]);

  // Fora da rota direta, o CEP vira recomendacao.
  data.integrations.antt = null;
  const manual = evaluateReadiness(data);
  assert.equal(item(manual, "remetente.postalCode").status, "warning");
  assert.equal(item(manual, "remetente.postalCode").blocking, false);
});

test("integracao Focus: falta, teste falho, sem teste, inativa e ativa", () => {
  const cases: Array<
    [Partial<NonNullable<ReadinessSnapshot["integrations"]["focus"]>> | null, string, RegExp]
  > = [
    [null, "missing", /Focus NF não configurada/],
    [{ credentialSet: false, ready: false }, "missing", /falta a credencial de homologação/],
    [
      { ready: false, test: { ok: false, message: "token recusado (401)" } },
      "invalid",
      /teste de conexão em homologação falhou \(token recusado \(401\)\)/,
    ],
    [{ ready: false, test: null }, "pending", /falta um teste de conexão aprovado/],
    [{ status: "inactive" }, "pending", /testada, mas ainda não foi ativada/],
    [{ environment: "producao" }, "ok", /Focus NF ativa em produção/],
  ];
  for (const [patch, status, message] of cases) {
    const data = snapshot();
    data.integrations.focus = patch === null ? null : { ...data.integrations.focus!, ...patch };
    const report = evaluateReadiness(data);
    const focus = item(report, "integracoes.focus");
    assert.equal(focus.status, status, JSON.stringify(patch));
    assert.match(focus.message, message);
    assert.deepEqual(focus.target, { kind: "central", area: "focus" });
    if (status !== "ok") {
      assert.match(focus.message, /administrador da FrotaK/);
      assert.equal(report.docs.cte.canIssue, false);
      assert.ok(blockerIds(report, "mdfe").includes("integracoes.focus"));
    }
  }
});

test("sem emitente nada sai, e a mensagem de bloqueio diz o que falta", () => {
  const data = snapshot();
  data.emitter = null;
  data.freight.paymentType = null;
  const report = evaluateReadiness(data);
  assert.equal(item(report, "emitente.dados").status, "missing");
  assert.equal(report.docs.cte.canIssue, false);
  assert.equal(report.docs.ciot.canIssue, false);
  assert.throws(
    () => assertCanIssue(report, "cte"),
    (error: unknown) =>
      error instanceof ReadinessBlockedError &&
      error.doc === "cte" &&
      error.blockers.length === 2 &&
      error.message ===
        "Não dá para emitir o CT-e: Dados fiscais da empresa (Empresa emitente), Tipo de frete (tomador) (Operação). Corrija no checklist de documentação.",
  );
  const many = Array.from({ length: 5 }, (_, index) => ({
    ...report.docs.cte.blockers[0],
    label: `Campo ${index + 1}`,
  }));
  assert.match(readinessBlockMessage("mdfe", many), /Campo 3 \(Empresa emitente\) e mais 2\./);
});

test("avisos nao bloqueiam: IE ausente, RENAVAM errado e pagador diferente do tomador", () => {
  const data = snapshot();
  data.sender!.stateRegistration = null;
  data.vehicle!.renavam = "01234567890";
  data.billingPartner = { id: "b1", name: "Cooperativa X", taxId: "99887766000105" };
  const report = evaluateReadiness(data);
  for (const id of ["remetente.stateRegistration", "vehicle:v1.renavam", "operacao.tomador"]) {
    assert.equal(item(report, id).status, "warning", id);
    assert.equal(item(report, id).blocking, false, id);
  }
  assert.match(item(report, "operacao.tomador").message, /não é o remetente/);
  assert.equal(report.docs.cte.canIssue, true);
  assert.equal(report.counts.warning, 3);

  data.billingPartner.taxId = "11.222.333/0001-81";
  assert.equal(item(evaluateReadiness(data), "operacao.tomador").status, "ok");
});

test("documento nao exigido some do checklist e cadastro sem parte aponta o frete", () => {
  const data = snapshot();
  data.freight.requirements = { ...data.freight.requirements, mdfe: false, ciot: false };
  data.driver = null;
  data.recipient = null;
  const report = evaluateReadiness(data);
  assert.equal(
    report.items.some((candidate) => candidate.group === "motorista"),
    false,
  );
  assert.equal(
    report.items.some((candidate) => candidate.id.startsWith("vehicle:")),
    false,
  );
  const recipient = item(report, "destinatario.cadastro");
  assert.equal(recipient.status, "missing");
  assert.deepEqual(recipient.target, { kind: "freight" });
  assert.deepEqual(recipient.docs, ["cte"]);
  assert.equal(report.docs.mdfe.required, false);
  assert.throws(() => assertCanIssue(report, "mdfe"), /Este frete não exige MDF-e\./);
});

test("catalogo de campos: as mesmas chaves que smartflow_correct_cadastro aceita", () => {
  const sql = readFileSync(
    resolve(here, "../../supabase/migrations/202612290002_smartflow_fiscal_readiness.sql"),
    "utf8",
  );
  const body = sql.slice(
    sql.indexOf("create or replace function public.smartflow_correct_cadastro"),
  );
  const list = (name: string) => {
    const match = new RegExp(`${name} text\\[\\] := array\\[([^\\]]+)\\]`).exec(body);
    assert.ok(match, name);
    return [...match[1].matchAll(/'([A-Za-z0-9]+)'/g)].map((item) => item[1]);
  };
  const party = list("v_party_keys");
  const unit = list("v_unit_keys");
  const owner = [
    ...(/when 'owner' then array\[([^\]]+)\]/.exec(body)?.[1] ?? "").matchAll(/'([A-Za-z0-9]+)'/g),
  ].map((item) => item[1]);
  const keys = (kind: keyof typeof CADASTRO_FIELDS) =>
    CADASTRO_FIELDS[kind].map((field) => field.key).sort();
  assert.deepEqual(keys("sender"), [...party].sort());
  assert.deepEqual(keys("recipient"), [...party].sort());
  assert.deepEqual(keys("trailer"), [...unit].sort());
  assert.deepEqual(keys("vehicle"), [...unit, "wheelType"].sort());
  assert.deepEqual(keys("owner"), [...owner].sort());
  assert.deepEqual(keys("driver"), ["cpf"]);
});

test("validacao de campo: vazio so falha se obrigatorio, digito e faixa conferidos", () => {
  const taxId = cadastroField("sender", "taxId")!;
  assert.equal(validateField(taxId, ""), "Obrigatório.");
  assert.match(validateField(taxId, "11.222.333/0001-82")!, /dígito verificador/);
  assert.equal(validateField(taxId, "12.abc.345/01de-35"), null);
  assert.equal(validateField(cadastroField("sender", "postalCode")!, ""), null);
  assert.match(validateField(cadastroField("sender", "postalCode")!, "4910")!, /8 dígitos/);
  assert.match(validateField(cadastroField("sender", "ibgeCityCode")!, "Aracaju")!, /lista/);
  assert.equal(validateField(cadastroField("sender", "stateRegistration")!, "isento"), null);
  assert.equal(validateField(cadastroField("vehicle", "axles")!, "21"), "Máximo 20.");
  assert.equal(validateField(cadastroField("vehicle", "tareKg")!, "0"), "Mínimo 1.");
  assert.equal(validateField(cadastroField("vehicle", "capacityM3")!, "85,5"), null);
  assert.match(validateField(cadastroField("vehicle", "capacityM3")!, "85,555")!, /2 casas/);
  assert.equal(validateField(cadastroField("vehicle", "wheelType")!, "07"), "Escolha uma opção.");
  assert.match(validateField(cadastroField("driver", "cpf")!, "123.456.789-00")!, /dígito/);
  assert.match(validateField(cadastroField("owner", "rntrc")!, "1234567")!, /8 dígitos/);
  assert.deepEqual(Object.keys(validateValues("owner", {})).sort(), ["name", "ownerKind", "taxId"]);
});

test("patch so leva o que mudou de verdade: mascara e virgula nao contam", () => {
  // O remetente do retrato tem o municipio achado pelo nome (by: "name").
  const { stored, form } = partyValues(snapshot().sender!);
  assert.equal(stored.ibgeCityCode, "", "achado pelo nome ainda nao esta gravado");
  assert.equal(form.ibgeCityCode, "2806701");
  assert.equal(stored.taxId, "11.222.333/0001-81");
  // Sem mexer em nada, salvar grava o municipio que a tela achou pelo nome.
  assert.deepEqual(buildPatch("sender", stored, form), { ibgeCityCode: "2806701" });
  const edited = { ...form, taxId: "11222333000181", postalCode: "49100-000", district: " " };
  assert.deepEqual(buildPatch("sender", stored, edited), {
    district: null,
    ibgeCityCode: "2806701",
  });
  const unit = unitValues(snapshot().trailers[0]);
  assert.deepEqual(
    buildPatch("trailer", unit, { ...unit, capacityM3: "90,00", tareKg: "7100", axles: "" }),
    { tareKg: "7100", axles: null },
  );
});

test("retrato do banco vira o tipo da regra, sem confundir numero com texto", () => {
  const data = readinessFromRpc({
    freight: {
      id: "f1",
      fleetType: "terceiro",
      paymentType: "FOB",
      freightValue: 3500,
      productName: "Calcario",
      requirements: { nfe: true, cte: true, ciot: false, mdfe: true, motorista: "x" },
      streams: { nfe: "aprovada", cte: "pendente", ciot: "pendente", mdfe: "pendente" },
    },
    emitter: null,
    integrations: {
      focus: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        test: { ok: true },
        ready: true,
      },
      antt: null,
    },
    sender: {
      kind: "sender",
      id: "s1",
      name: "R",
      taxId: "44555666000181",
      municipality: { code: "2806701", name: "São Cristóvão", uf: "SE", by: "name" },
    },
    recipient: null,
    billingPartner: null,
    driver: { id: "d1", name: "M", cpf: "12345678909", cnh: null, ownership: "terceiro" },
    vehicle: {
      id: "v1",
      plate: "FIS1A23",
      tareKg: 8500,
      capacityM3: "85.50",
      wheelType: "03",
      axles: 3,
      ownership: "terceiro",
      owner: {
        id: "o1",
        taxId: "11144477735",
        name: "Joao",
        rntrc: "12345678",
        uf: "SE",
        ownerKind: "tac_independente",
      },
    },
    trailers: [{ id: "t1", plate: "FIS2B34", tareKg: null }, { plate: "sem id" }],
  });
  assert.equal(data.freight.fleetType, "terceiro");
  assert.deepEqual(data.freight.requirements, { nfe: true, cte: true, ciot: false, mdfe: true });
  assert.equal(data.sender?.municipality?.by, "name");
  assert.equal(data.vehicle?.capacityM3, 85.5);
  assert.equal(data.vehicle?.owner?.name, "Joao");
  assert.equal(data.trailers.length, 1, "carreta sem id e descartada");
  assert.equal("wheelType" in data.trailers[0], false, "carreta nao tem rodado");
  assert.equal(data.integrations.focus?.ready, true);
  const report = evaluateReadiness(data);
  assert.equal(report.ciotRoute.mode, "not_required");
  assert.equal(item(report, "emitente.dados").status, "missing");
});

class FakeFiscal implements SmartflowFiscalRepository {
  calls: CadastroCorrection[] = [];
  failWith: string | null = null;
  snapshotValue = snapshot();

  async getReadiness() {
    return this.snapshotValue;
  }
  async loadFiscalRecord() {
    return null;
  }
  async correctCadastro(input: CadastroCorrection) {
    this.calls.push(input);
    if (this.failWith) throw new Error(this.failWith);
    return {
      id: input.id ?? "novo",
      created: input.id === null,
      changed: Object.keys(input.patch),
    };
  }
  async searchMunicipalities() {
    return [];
  }
  async findMunicipality() {
    return null;
  }
  async listOwners() {
    return [];
  }
}

test("correcao: confere antes, manda so o patch, e traduz a recusa do banco", async () => {
  const repo = new FakeFiscal();
  const { stored, form } = partyValues(snapshot().sender!);
  // Campo antigo invalido que o usuario nao mexeu nao trava a correcao de outro.
  const oldInvalid = { ...stored, phone: "123" };
  let outcome = await saveCadastroCorrection(repo, {
    kind: "sender",
    id: "s1",
    stored: oldInvalid,
    values: { ...oldInvalid, district: "Centro" },
    freightId: "f1",
  });
  assert.equal(outcome.ok, true);
  assert.deepEqual(repo.calls[0], {
    kind: "sender",
    id: "s1",
    patch: { district: "Centro" },
    freightId: "f1",
    tenantId: null,
  });

  outcome = await saveCadastroCorrection(repo, {
    kind: "sender",
    id: "s1",
    stored,
    values: { ...form, postalCode: "123" },
  });
  assert.equal(outcome.ok, false);
  assert.equal(!outcome.ok && outcome.problems.postalCode, "O CEP tem 8 dígitos.");
  assert.equal(repo.calls.length, 1, "nao chamou o banco");

  outcome = await saveCadastroCorrection(repo, {
    kind: "driver",
    id: "d1",
    stored: { cpf: "" },
    values: { cpf: "" },
  });
  assert.equal(outcome.ok && outcome.result.changed.length, 0, "sem mudanca nao chama o banco");
  assert.equal(repo.calls.length, 1);

  repo.failWith = "SMARTFLOW_FISCAL_INVALID:taxId";
  outcome = await saveCadastroCorrection(repo, {
    kind: "owner",
    id: null,
    stored: {},
    values: { taxId: "98765432100", name: "Novo", ownerKind: "tac_agregado" },
    tenantId: "t1",
  });
  assert.equal(outcome.ok, false);
  assert.equal(!outcome.ok && outcome.message, "Confira CNPJ ou CPF: o valor não foi aceito.");
  assert.deepEqual(!outcome.ok && Object.keys(outcome.problems), ["taxId"]);

  repo.failWith = "SMARTFLOW_PERMISSION_DENIED:smartflow.documents.prepare";
  const linked = await linkUnitOwner(repo, { unitKind: "trailer", unitId: "t1", ownerId: "o1" });
  assert.equal(
    !linked.ok && linked.message,
    "Seu perfil não tem permissão para esta ação no SmartFlow.",
  );
  assert.deepEqual(repo.calls.at(-1)?.patch, { ownerId: "o1" });

  const loaded = await loadReadiness(repo, "f1");
  assert.equal(loaded.report.docs.cte.canIssue, true);
  assert.equal(fiscalInvalidField("x SMARTFLOW_FISCAL_INVALID:ibgeCityCode y"), "ibgeCityCode");
  assert.equal(
    smartflowErrorMessage("SMARTFLOW_CADASTRO_NOT_FOUND"),
    "Cadastro não encontrado. Atualize a página e tente de novo.",
  );
});

test("timeline: correcao e inclusao de cadastro", () => {
  const base = {
    id: "e1",
    freightId: "f1",
    documentId: null,
    docType: null,
    eventType: "cadastro.corrigido",
    actorKind: "usuario" as const,
    actorLabel: "Operador",
    fromStatus: null,
    toStatus: null,
    integration: null,
    correlationId: null,
    occurredAt: "2026-12-29T10:00:00Z",
    createdAt: "2026-12-29T10:00:00Z",
  };
  const corrected = describeDocEvent({
    ...base,
    message: "Remetente corrigido no cadastro: CEP, bairro.",
    details: { name: "Fazenda" },
  });
  assert.equal(corrected.title, "Cadastro corrigido");
  assert.equal(
    corrected.description,
    "Remetente corrigido no cadastro: CEP, bairro. Registro: Fazenda.",
  );
  assert.equal(corrected.actor, "Operador");
  const created = describeDocEvent({
    ...base,
    message: "Proprietário cadastrado: CPF/CNPJ, nome.",
    details: {},
  });
  assert.equal(created.title, "Cadastro incluído");
});
