import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { context, FOCUS, manual, NOW, override, ready } from "./smartflow-cte-fixture.ts";
import {
  cteActions,
  currentCte,
  previousCtes,
  type CteDocument,
  type CtePermissions,
  type CteSnapshot,
} from "@/modules/smartflow-docs/domain/cte";
import {
  CTE_CORRECTION_FIELDS,
  checkCorrection,
  sentValue,
} from "@/modules/smartflow-docs/domain/cteCorrection";
import {
  cteKeyFrom,
  focusErrors,
  focusFileUrl,
  interpretCancel,
  interpretConsult,
  interpretCorrection,
  interpretEmit,
} from "@/modules/smartflow-docs/domain/cteFocus";
import {
  buildCteConference,
  cteEmissionDate,
  ctePayloadFingerprint,
  stateRegistrationIndicator,
} from "@/modules/smartflow-docs/domain/cteMapping";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { draftGroupLabel } from "@/modules/smartflow-docs/domain/draftCatalog";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  resolve(here, "../../supabase/migrations/202612300001_smartflow_cte.sql"),
  "utf8",
);

// Mapeador e conferencia (11, 12) ----------------------------------------------------------------

test("conferencia: campo que falta vira pendencia com o atalho para o rascunho", () => {
  const conference = buildCteConference(context(), NOW);
  assert.equal(conference.ready, false);
  const missing = conference.pendencias.find((item) => item.field === "destinatario.logradouro");
  assert.ok(missing, "logradouro do destinatario pendente");
  assert.equal(missing.kind, "campo");
  assert.equal(missing.editable, true);
  // O cadastro incompleto aparece como aviso, nao como pendencia (o rascunho cobre).
  assert.ok(conference.avisos.some((item) => item.id.includes("destinatario")));
  assert.equal(conference.environment, "homologacao");
});

test("payload da Focus: CT-e rodoviario com partes, valores, ICMS, carga e NF-e", () => {
  const ctx = ready();
  const conference = buildCteConference(ctx, NOW);
  assert.deepEqual(conference.pendencias, [], JSON.stringify(conference.pendencias));
  assert.equal(conference.ready, true);
  const p = conference.payload;
  assert.equal(p.modal, "01");
  assert.equal(p.tipo_documento, "0");
  assert.equal(p.tipo_servico, "0");
  assert.equal(p.retirar_mercadoria, "1");
  assert.equal(p.data_emissao, "2026-12-30T12:20:05-03:00");
  assert.equal(p.natureza_operacao, "PRESTACAO DE SERVICO DE TRANSPORTE");
  assert.equal(p.cfop, "6353");
  assert.equal(p.codigo_municipio_envio, "2800308");
  assert.equal(p.uf_envio, "SE");
  assert.equal(p.codigo_municipio_inicio, "2806701");
  assert.equal(p.municipio_inicio, "São Cristóvão");
  assert.equal(p.uf_fim, "BA");
  // CIF: o remetente toma o servico, e ele tem IE numerica.
  assert.equal(p.tomador, "0");
  assert.equal(p.indicador_inscricao_estadual_tomador, "1");
  assert.equal(p.cnpj_emitente, "14725836000168");
  assert.equal(p.inscricao_estadual_emitente, "123456789");
  assert.equal(p.cep_emitente, "49000000");
  assert.equal(p.cnpj_remetente, "11222333000181");
  assert.equal(p.telefone_remetente, "7933331111");
  assert.equal(p.cep_remetente, "49100000");
  assert.equal(p.codigo_pais_remetente, "1058");
  // CNPJ alfanumerico e IE isento do destinatario.
  assert.equal(p.cnpj_destinatario, "12ABC34501DE35");
  assert.equal(p.inscricao_estadual_destinatario, "ISENTO");
  assert.equal(p.logradouro_destinatario, "Av. Portuaria");
  assert.equal(p.valor_total, "4500.00");
  assert.equal(p.valor_receber, "4500.00");
  assert.equal(p.icms_situacao_tributaria, "00");
  assert.equal(p.icms_base_calculo, "4500.00");
  assert.equal(p.icms_aliquota, "12.00");
  assert.equal(p.icms_valor, "540.00");
  assert.equal(p.valor_total_carga, "20000.25");
  assert.equal(p.produto_predominante, "CALCARIO");
  assert.deepEqual(p.quantidades, [
    { codigo_unidade_medida: "01", tipo_medida: "PESO BRUTO", quantidade: "32000.5000" },
  ]);
  assert.deepEqual(p.nfes, [
    { chave_nfe: ctx.nfes[0].accessKey },
    { chave_nfe: ctx.nfes[1].accessKey },
  ]);
  // RNTRC de 9 digitos com zero vira 8 no CT-e.
  assert.deepEqual(p.modal_rodoviario, { rntrc: "12345678" });
  assert.equal("observacao" in p, false);
  assert.equal("ibs_cbs_situacao_tributaria" in p, false);
  assert.equal("cnpj_tomador" in p, false);
});

test("origem de cada campo e separacao operacao x fiscal", () => {
  const conference = buildCteConference(ready(), NOW);
  const byKey = new Map(conference.fields.map((field) => [field.key, field]));
  assert.equal(byKey.get("cfop")?.section, "fiscal");
  assert.equal(byKey.get("cfop")?.source, "Início e fim em UFs diferentes");
  assert.equal(byKey.get("remetente.documento")?.section, "operacao");
  assert.equal(byKey.get("remetente.documento")?.source, "Cadastro do remetente");
  assert.equal(byKey.get("destinatario.logradouro")?.origin, "manual");
  assert.equal(byKey.get("destinatario.logradouro")?.source, "Digitado por Operadora Emissora");
  assert.equal(byKey.get("icms.valor")?.source, "Base × alíquota");
  assert.equal(byKey.get("emitente.cnpj")?.editable, false);
  assert.equal(byKey.get("fixo.modal")?.origin, "fixo");
  assert.equal(byKey.get("derivado.ie_tomador")?.value, "Contribuinte do ICMS");
  assert.equal(byKey.get("derivado.envio")?.value, "Aracaju/SE · 2800308");
});

test("impressao: igual com outra hora, muda com outro dado ou outro ambiente", () => {
  const a = buildCteConference(ready(), NOW);
  const b = buildCteConference(ready(), new Date("2026-12-31T08:00:00Z"));
  assert.equal(a.fingerprint, b.fingerprint);
  assert.match(a.fingerprint, /^[0-9a-f]{28}$/);
  const changed = ready();
  changed.drafts.cte!.valor_total = override(4600, 4500);
  assert.notEqual(buildCteConference(changed, NOW).fingerprint, a.fingerprint);
  assert.notEqual(ctePayloadFingerprint(a.payload, "producao"), a.fingerprint);
  // A ordem das chaves nao importa.
  const reversed = Object.fromEntries(Object.entries(a.payload).reverse());
  assert.equal(ctePayloadFingerprint(reversed, "homologacao"), a.fingerprint);
  assert.equal(cteEmissionDate(new Date("2026-01-01T02:00:00Z")), "2025-12-31T23:00:00-03:00");
});

test("pendencias de ordem e integracao seguram a emissao", () => {
  const ctx = ready();
  ctx.freight.streams.nfe = "em_conferencia";
  ctx.integrations.focus = { ...ctx.integrations.focus!, ready: false };
  const conference = buildCteConference(ctx, NOW);
  assert.equal(conference.ready, false);
  const ids = conference.pendencias.map((item) => item.id);
  assert.ok(ids.includes("prontidao:sequencia.nfe"));
  assert.ok(ids.includes("prontidao:integracoes.focus"));
  assert.ok(conference.pendencias.every((item) => item.kind !== "prontidao" || !item.editable));
});

test("regras cruzadas: CFOP pela UF, ICMS = base x aliquota, valores", () => {
  const ctx = ready();
  ctx.drafts.cte = {
    ...ctx.drafts.cte,
    cfop: override("5353", "6353"),
    "icms.valor": override(500, 540),
    valor_receber: override(4800, 4500),
  };
  const conference = buildCteConference(ctx, NOW);
  const rules = new Map(
    conference.pendencias.filter((item) => item.kind === "regra").map((item) => [item.id, item]),
  );
  assert.match(rules.get("regra:cfop_uf")?.message ?? "", /SE para BA.*6/);
  assert.equal(rules.get("regra:cfop_uf")?.field, "cfop");
  assert.match(rules.get("regra:icms_valor")?.message ?? "", /540,00/);
  assert.ok(rules.has("regra:valor_receber"));

  // Mesmo estado: CFOP 6 e erro.
  const same = ready();
  same.recipient!.municipality = { code: "2806701", name: "São Cristóvão", uf: "SE", by: "code" };
  const sameConference = buildCteConference(same, NOW);
  assert.equal(sameConference.payload.cfop, "5353");
  assert.equal(
    sameConference.pendencias.some((item) => item.id === "regra:cfop_uf"),
    false,
  );
  same.drafts.cte!.cfop = override("6353", "5353");
  assert.match(
    buildCteConference(same, NOW).pendencias.find((item) => item.id === "regra:cfop_uf")?.message ??
      "",
    /começa com 5/,
  );
});

test("ICMS por situacao: reducao, ST, Simples Nacional e isenta", () => {
  const reduced = ready();
  reduced.drafts.cte = {
    ...reduced.drafts.cte,
    "icms.situacao": override("20", "00"),
    "icms.reducao": manual(20),
  };
  let p = buildCteConference(reduced, NOW).payload;
  assert.equal(p.icms_situacao_tributaria, "20");
  assert.equal(p.icms_reducao_base_calculo, "20.00");
  assert.equal(p.icms_base_calculo, "3600.00");
  assert.equal(p.icms_valor, "432.00");

  const missingReduction = ready();
  missingReduction.drafts.cte = {
    ...missingReduction.drafts.cte,
    "icms.situacao": override("20", "00"),
  };
  assert.ok(
    buildCteConference(missingReduction, NOW).pendencias.some(
      (item) => item.field === "icms.reducao",
    ),
  );

  const st = ready();
  st.drafts.cte = { ...st.drafts.cte, "icms.situacao": override("60", "00") };
  p = buildCteConference(st, NOW).payload;
  assert.equal(p.icms_base_calculo_retido_st, "4500.00");
  assert.equal(p.icms_aliquota_retido_st, "12.00");
  assert.equal(p.icms_valor_retido_st, "540.00");
  assert.equal("icms_base_calculo" in p, false);

  const simples = ready();
  simples.emitter!.taxRegime = "1";
  p = buildCteConference(simples, NOW).payload;
  assert.equal(p.icms_situacao_tributaria, "90_simples_nacional");
  assert.equal(p.icms_indicador_simples_nacional, "1");
  assert.equal("icms_valor" in p, false);

  const exempt = ready();
  exempt.drafts.cte = { ...exempt.drafts.cte, "icms.situacao": override("40", "00") };
  const exemptConference = buildCteConference(exempt, NOW);
  assert.equal(exemptConference.ready, true);
  assert.equal("icms_aliquota" in exemptConference.payload, false);
});

test("tomador outros: endereco obrigatorio, campos _tomador e indicador da IE", () => {
  const ctx = ready();
  ctx.drafts.cte = { ...ctx.drafts.cte, tomador: override("outros", "remetente") };
  let conference = buildCteConference(ctx, NOW);
  const missing = conference.pendencias.filter((item) => item.field?.startsWith("tomador."));
  assert.deepEqual(missing.map((item) => item.field).sort(), [
    "tomador.bairro",
    "tomador.cep",
    "tomador.logradouro",
    "tomador.municipio",
    "tomador.numero",
  ]);
  ctx.drafts.cte = {
    ...ctx.drafts.cte,
    "tomador.logradouro": manual("Rua do Pagador"),
    "tomador.numero": manual("5"),
    "tomador.bairro": manual("Centro"),
    "tomador.cep": manual("49010000"),
    "tomador.municipio": manual({ code: "2800308", name: "Aracaju", uf: "SE" }),
  };
  conference = buildCteConference(ctx, NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  const p = conference.payload;
  assert.equal(p.tomador, "4");
  assert.equal(p.cnpj_tomador, "11444777000161");
  assert.equal(p.nome_tomador, "Cooperativa Pagadora");
  assert.equal(p.codigo_municipio_tomador, "2800308");
  assert.equal(p.indicador_inscricao_estadual_tomador, "9");
  assert.equal(stateRegistrationIndicator("ISENTO"), "2");
  assert.equal(stateRegistrationIndicator("12.345-6"), "1");
  assert.equal(stateRegistrationIndicator(null), "9");
});

test("IBS e CBS: so com a situacao informada, com base, aliquotas e valores", () => {
  const ctx = ready();
  ctx.drafts.cte = {
    ...ctx.drafts.cte,
    "ibs_cbs.situacao": manual("000"),
  };
  let conference = buildCteConference(ctx, NOW);
  assert.ok(conference.pendencias.some((item) => item.field === "ibs_cbs.classificacao"));
  ctx.drafts.cte["ibs_cbs.classificacao"] = manual("000001");
  conference = buildCteConference(ctx, NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  const p = conference.payload;
  assert.equal(p.ibs_cbs_situacao_tributaria, "000");
  assert.equal(p.ibs_cbs_classificacao_tributaria, "000001");
  assert.equal(p.ibs_cbs_base_calculo, "4500.00");
  assert.equal(p.ibs_uf_aliquota, "0.10");
  assert.equal(p.ibs_uf_valor, "4.50");
  assert.equal(p.ibs_mun_valor, "0.00");
  assert.equal(p.ibs_valor_total, "4.50");
  assert.equal(p.cbs_aliquota, "0.90");
  assert.equal(p.cbs_valor, "40.50");
  const bad = ready();
  bad.drafts.cte = { ...bad.drafts.cte, "ibs_cbs.situacao": manual("12") };
  assert.match(
    buildCteConference(bad, NOW).pendencias.find((item) => item.field === "ibs_cbs.situacao")
      ?.message ?? "",
    /3 números/,
  );
});

test("observacao entra no payload sem quebra de linha", () => {
  const ctx = ready();
  ctx.drafts.cte = { ...ctx.drafts.cte, observacao: manual("Entregar no\nportão 2") };
  assert.equal(buildCteConference(ctx, NOW).payload.observacao, "Entregar no portão 2");
});

// Respostas da Focus (13 a 19) -------------------------------------------------------------------

test("emissao: aceito, recusado na validacao, nao enviado, incerto e conflito", () => {
  assert.equal(
    interpretEmit({ status: 202, body: { status: "processando_autorizacao" } }).kind,
    "aceito",
  );
  const refused = interpretEmit({
    status: 400,
    body: {
      codigo: "requisicao_invalida",
      mensagem: "Parâmetros inválidos",
      erros: [{ codigo: "campo", mensagem: "cfop inválido" }],
    },
  });
  assert.equal(refused.kind, "recusado");
  if (refused.kind === "recusado") {
    assert.equal(refused.result.status, "rejeitado");
    assert.equal(refused.result.errorKind, "negocio");
    assert.equal(refused.result.errorCode, "focus_requisicao_invalida");
    assert.equal(refused.result.errorMessage, "Parâmetros inválidos");
    assert.deepEqual(refused.result.errors, [{ codigo: "campo", mensagem: "cfop inválido" }]);
  }
  for (const status of [401, 403, 422, 429]) {
    const result = interpretEmit({ status, body: { codigo: "permissao_negada" } });
    assert.equal(result.kind, "nao_enviado", `HTTP ${status}`);
    if (result.kind === "nao_enviado") {
      assert.equal(result.result.status, "pendente");
      assert.equal(result.result.errorKind, "tecnico");
    }
  }
  assert.match(
    (
      interpretEmit({ status: 401, body: "HTTP Basic: Access denied" }) as {
        result: { errorMessage: string };
      }
    ).result.errorMessage,
    /token/,
  );
  for (const reply of [
    { status: null, body: null, error: "timeout" as const },
    { status: null, body: null, error: "network" as const },
    { status: 500, body: null },
    { status: 502, body: "<html>" },
  ]) {
    assert.equal(interpretEmit(reply).kind, "incerto");
  }
  const conflict = interpretEmit({ status: 409, body: { codigo: "cte_ja_autorizado" } });
  assert.deepEqual(conflict, { kind: "conflito", outcome: "pendente", code: "cte_ja_autorizado" });
});

const CTE_KEY = "28261214725836000168570010000000151000000156";

test("consulta e aviso: autorizado, rejeitado, denegado, cancelado e cancelamento recusado", () => {
  const authorized = interpretConsult(
    {
      status: 200,
      body: {
        status: "autorizado",
        status_sefaz: "100",
        mensagem_sefaz: "Autorizado o uso do CT-e",
        chave: `CTe${CTE_KEY}`,
        numero: "15",
        serie: "1",
        modelo: "57",
        caminho_xml: "https://focusnfe.s3.sa-east-1.amazonaws.com/arquivos/cte.xml",
        caminho_dacte: "/arquivos/dacte.pdf",
        protocolo: { numero_protocolo: "328260000000015" },
      },
    },
    FOCUS,
  );
  assert.equal(authorized.kind, "situacao");
  if (authorized.kind === "situacao") {
    assert.equal(authorized.outcome, "sucesso");
    assert.equal(authorized.result.status, "autorizado");
    assert.equal(authorized.result.accessKey, CTE_KEY);
    assert.equal(authorized.result.protocol, "328260000000015");
    assert.deepEqual(authorized.result.files, {
      xml: "https://focusnfe.s3.sa-east-1.amazonaws.com/arquivos/cte.xml",
      dacte: `${FOCUS}/arquivos/dacte.pdf`,
    });
  }
  const rejected = interpretConsult(
    {
      status: 200,
      body: {
        status: "erro_autorizacao",
        status_sefaz: "704",
        mensagem_sefaz: "Rejeicao: CFOP invalido",
        erros: [{ codigo: "704", mensagem: "CFOP invalido" }],
      },
    },
    FOCUS,
  );
  assert.equal(rejected.kind === "situacao" && rejected.result.status, "rejeitado");
  assert.equal(rejected.kind === "situacao" && rejected.outcome, "erro_negocio");
  assert.equal(rejected.kind === "situacao" && rejected.result.errorCode, "704");
  const denied = interpretConsult(
    {
      status: 200,
      body: { status: "erro_autorizacao", status_sefaz: "301", mensagem_sefaz: "Uso Denegado" },
    },
    FOCUS,
  );
  assert.equal(denied.kind === "situacao" && denied.result.status, "denegado");
  const cancelled = interpretConsult(
    {
      status: 200,
      body: {
        status: "cancelado",
        chave: `CTe${CTE_KEY}`,
        caminho_xml_cancelamento: "https://focusnfe.s3.sa-east-1.amazonaws.com/c.xml",
      },
    },
    FOCUS,
  );
  assert.equal(
    cancelled.kind === "situacao" && cancelled.result.files?.cancelXml,
    "https://focusnfe.s3.sa-east-1.amazonaws.com/c.xml",
  );
  const refusedCancel = interpretConsult(
    {
      status: 200,
      body: { status: "erro_cancelamento", status_sefaz: "220", mensagem_sefaz: "Rejeicao: prazo" },
    },
    FOCUS,
  );
  assert.equal(refusedCancel.kind === "situacao" && refusedCancel.result.status, "autorizado");
  assert.deepEqual(refusedCancel.kind === "situacao" && refusedCancel.result.cancelRefused, {
    sefazStatus: "220",
    sefazMessage: "Rejeicao: prazo",
  });
  assert.equal(
    interpretConsult({ status: 200, body: { status: "processando_autorizacao" } }, FOCUS).kind ===
      "situacao",
    true,
  );
  const notFound = interpretConsult({ status: 404, body: { codigo: "nao_encontrado" } }, FOCUS);
  assert.equal(notFound.kind === "situacao" && notFound.result.status, "pendente");
  assert.equal(interpretConsult({ status: 503, body: null }, FOCUS).kind, "indisponivel");
  assert.equal(
    interpretConsult({ status: 200, body: { status: "estranho" } }, FOCUS).kind,
    "indisponivel",
  );
  assert.equal(cteKeyFrom("CTe123"), undefined);
});

test("cancelamento: cancelado, recusado pela SEFAZ (200), recusado pela Focus e falha tecnica", () => {
  const ok = interpretCancel(
    {
      status: 200,
      body: {
        status: "cancelado",
        status_sefaz: "135",
        mensagem_sefaz: "Evento registrado",
        caminho_xml: "/arquivos/canc.xml",
      },
    },
    FOCUS,
  );
  assert.equal(ok.kind, "cancelado");
  assert.equal(ok.kind === "cancelado" && ok.files?.cancelXml, `${FOCUS}/arquivos/canc.xml`);
  const refused = interpretCancel(
    {
      status: 200,
      body: {
        status: "erro_cancelamento",
        status_sefaz: "220",
        mensagem_sefaz: "Rejeicao: CT-e autorizada ha mais de 7 dias",
      },
    },
    FOCUS,
  );
  assert.equal(refused.kind, "recusado");
  assert.equal(
    refused.kind === "recusado" && refused.message,
    "Rejeicao: CT-e autorizada ha mais de 7 dias",
  );
  assert.match(
    (
      interpretCancel({ status: 400, body: { codigo: "nao_autorizado" } }, FOCUS) as {
        message: string;
      }
    ).message,
    /não está autorizado/,
  );
  const failed = interpretCancel({ status: null, body: null, error: "timeout" }, FOCUS);
  assert.equal(failed.kind, "erro");
  assert.match(failed.kind === "erro" ? failed.message : "", /consultar a situação/);
});

test("carta de correcao: autorizada com o numero, recusada com os erros e falha tecnica", () => {
  const ok = interpretCorrection(
    {
      status: 200,
      body: {
        status: "autorizado",
        status_sefaz: "135",
        mensagem_sefaz: "Evento registrado",
        caminho_xml: "/arquivos/cce.xml",
        numero_carta_correcao: 2,
      },
    },
    FOCUS,
  );
  assert.deepEqual(ok, {
    kind: "autorizada",
    outcome: "sucesso",
    sequence: 2,
    sefazStatus: "135",
    message: "Evento registrado",
    xmlUrl: `${FOCUS}/arquivos/cce.xml`,
  });
  const refused = interpretCorrection(
    {
      status: 400,
      body: {
        codigo: "requisicao_invalida",
        erros: [
          { numero_correcao: 1, erros: ["Campo não pode ser corrigido", "Valor muito longo"] },
        ],
      },
    },
    FOCUS,
  );
  assert.equal(refused.kind, "rejeitada");
  assert.equal(
    refused.kind === "rejeitada" && refused.message,
    "Campo não pode ser corrigido Valor muito longo",
  );
  assert.equal(focusErrors({ erros: [{ numero_correcao: 1, erros: ["a"] }] })[0].codigo, "1");
  const technical = interpretCorrection({ status: 500, body: null }, FOCUS);
  assert.equal(technical.kind === "rejeitada" && technical.outcome, "erro_tecnico");
});

// Carta de correcao: mesma lista do banco ---------------------------------------------------------

test("carta de correcao: campos e tamanhos iguais aos do banco, valores conferidos", () => {
  const block = migration.slice(
    migration.indexOf("function private.smartflow_cte_correction_field"),
    migration.indexOf("function private.smartflow_current_cte"),
  );
  const db = [
    ...block.matchAll(/when '([a-z_]+)' then '\{"label": "([^"]+)", "max": (\d+)\}'/g),
  ].map((match) => ({ field: match[1], label: match[2], max: Number(match[3]) }));
  assert.equal(db.length, CTE_CORRECTION_FIELDS.length);
  for (const item of db) {
    const spec = CTE_CORRECTION_FIELDS.find((field) => field.field === item.field);
    assert.ok(spec, `campo ${item.field} fora da tela`);
    assert.equal(spec.max, item.max, item.field);
    assert.equal(spec.label, item.label, item.field);
  }
  assert.deepEqual(checkCorrection("observacao", "  Entrega   pelo portão 2 "), {
    ok: true,
    field: CTE_CORRECTION_FIELDS[0],
    value: "Entrega pelo portão 2",
  });
  assert.equal(checkCorrection("valor_total", "100").ok, false);
  assert.equal(checkCorrection("cnpj_destinatario", "11222333000181").ok, false);
  assert.equal(checkCorrection("cep_destinatario", "80000-000").ok, true);
  assert.equal(checkCorrection("cep_destinatario", "8000-000").ok, false);
  assert.equal(checkCorrection("telefone_remetente", "(79) 3333-1111").ok, true);
  assert.equal(checkCorrection("produto_predominante", "x".repeat(61)).ok, false);
  assert.equal(checkCorrection("observacao", "   ").ok, false);
  assert.equal(sentValue({ observacao: "antes" }, "observacao"), "antes");
  assert.equal(sentValue(null, "observacao"), null);
});

// Acoes por situacao e perfil ----------------------------------------------------------------------

function doc(overrides: Partial<CteDocument> = {}): CteDocument {
  return {
    id: "c1",
    status: "autorizado",
    environment: "homologacao",
    reference: "CTE1",
    accessKey: CTE_KEY,
    number: "15",
    series: "1",
    protocol: "1",
    issuerCnpj: "14725836000168",
    issuedAt: null,
    authorizedAt: null,
    cancelledAt: null,
    cancelReason: null,
    xmlPath: null,
    pdfPath: null,
    cancelXmlPath: null,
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
    sefazStatus: null,
    sefazMessage: null,
    cancel: null,
    fingerprint: null,
    filesError: null,
    createdAt: "2026-12-30T12:00:00Z",
    updatedAt: "2026-12-30T12:00:00Z",
    ...overrides,
  };
}

const MANAGER: CtePermissions = { issue: true, cancel: true, correct: true, audit: true };
const DISPATCHER: CtePermissions = { issue: true, cancel: false, correct: false, audit: true };
const VIEWER: CtePermissions = { issue: false, cancel: false, correct: false, audit: true };
const OPEN = { nfeApproved: true, active: true };

test("acoes: emitir, reenviar, consultar, cancelar e corrigir por situacao e perfil", () => {
  assert.deepEqual(pick(cteActions(null, DISPATCHER, OPEN)), {
    emit: true,
    retry: false,
    consult: false,
    cancel: false,
    correct: false,
  });
  assert.equal(cteActions(null, DISPATCHER, { ...OPEN, nfeApproved: false }).emit, false);
  assert.match(
    cteActions(null, DISPATCHER, { ...OPEN, nfeApproved: false }).blockedReason ?? "",
    /NF-e aprovada/,
  );
  assert.deepEqual(pick(cteActions(doc({ status: "processando" }), DISPATCHER, OPEN)), {
    emit: false,
    retry: false,
    consult: true,
    cancel: false,
    correct: false,
  });
  assert.deepEqual(pick(cteActions(doc({ status: "rejeitado" }), DISPATCHER, OPEN)), {
    emit: false,
    retry: true,
    consult: false,
    cancel: false,
    correct: false,
  });
  assert.equal(cteActions(doc({ status: "pendente" }), DISPATCHER, OPEN).retry, true);
  // Operador emite mas nao cancela nem corrige; gestor faz tudo.
  assert.deepEqual(pick(cteActions(doc(), DISPATCHER, OPEN)), {
    emit: false,
    retry: false,
    consult: true,
    cancel: false,
    correct: false,
  });
  assert.deepEqual(pick(cteActions(doc(), MANAGER, OPEN)), {
    emit: false,
    retry: false,
    consult: true,
    cancel: true,
    correct: true,
  });
  // Leitura so acompanha.
  assert.deepEqual(pick(cteActions(doc({ status: "rejeitado" }), VIEWER, OPEN)), {
    emit: false,
    retry: false,
    consult: false,
    cancel: false,
    correct: false,
  });
  assert.match(cteActions(doc(), VIEWER, OPEN).blockedReason ?? "", /não emite/);
  // Cancelamento em andamento trava cancelar e corrigir.
  const cancelling = doc({ cancel: { situacao: "enviando", motivo: "x" } });
  assert.equal(cteActions(cancelling, MANAGER, OPEN).cancel, false);
  assert.equal(cteActions(cancelling, MANAGER, OPEN).correct, false);
  // Depois de cancelado ou denegado, um CT-e novo.
  assert.equal(cteActions(doc({ status: "cancelado" }), DISPATCHER, OPEN).emit, true);
  assert.equal(cteActions(doc({ status: "denegado" }), DISPATCHER, OPEN).emit, true);
  // "Consultar agora" espera 15 s depois de uma consulta pedida na tela.
  const now = Date.parse("2026-12-30T12:00:10Z");
  const recent = doc({
    status: "processando",
    lastSyncedAt: "2026-12-30T12:00:00Z",
    lastSyncSource: "operador",
  });
  assert.equal(cteActions(recent, DISPATCHER, { ...OPEN, now }).consult, false);
  assert.equal(cteActions(recent, DISPATCHER, { ...OPEN, now: now + 6000 }).consult, true);
  assert.equal(cteActions(doc(), MANAGER, { ...OPEN, active: false }).cancel, false);
});

function pick(actions: ReturnType<typeof cteActions>) {
  const { blockedReason: _reason, ...rest } = actions;
  return rest;
}

test("versao atual e anteriores", () => {
  const snapshot: CteSnapshot = {
    freightId: "f1",
    currentId: "c3",
    canAudit: true,
    active: true,
    required: true,
    nfeReady: true,
    documents: [
      doc({ id: "c1", status: "cancelado" }),
      doc({ id: "c2", status: "denegado", replacesDocumentId: "c1" }),
      doc({ id: "c3", status: "processando", replacesDocumentId: "c2" }),
    ],
    attempts: [],
    corrections: [],
  };
  assert.equal(currentCte(snapshot)?.id, "c3");
  assert.deepEqual(
    previousCtes(snapshot).map((item) => item.id),
    ["c2", "c1"],
  );
  assert.equal(currentCte(null), null);
});

// Mensagens ----------------------------------------------------------------------------------------

test("mensagens: todo codigo da migration da Onda 4 tem texto", () => {
  const codes = new Set(
    [...migration.matchAll(/'(SMARTFLOW_(?:CTE|CCE)_[A-Z_]+)/g)].map((match) => match[1]),
  );
  assert.ok(codes.size >= 15, `codigos encontrados: ${codes.size}`);
  for (const code of [
    ...codes,
    "SMARTFLOW_CTE_CHANGED",
    "SMARTFLOW_CTE_NOT_READY",
    "SMARTFLOW_FOCUS_UNAVAILABLE",
  ]) {
    const message = smartflowErrorMessage(code);
    assert.notEqual(message, code, `sem mensagem: ${code}`);
    assert.doesNotMatch(message, /SMARTFLOW_/);
  }
  // Codigo parecido nao pega a mensagem do outro.
  assert.match(smartflowErrorMessage("SMARTFLOW_CTE_CANCEL_IN_PROGRESS"), /andamento/);
  assert.match(smartflowErrorMessage("SMARTFLOW_CTE_CANCEL_REASON"), /15 a 255/);
  assert.match(smartflowErrorMessage("SMARTFLOW_CTE_FOCUS_NOT_READY"), /Central/);
});

test("arquivo da Focus: caminho relativo parte da raiz do servidor, mesmo com base com caminho", () => {
  assert.equal(
    focusFileUrl("/arquivos_development/1/cte.xml", "https://homologacao.focusnfe.com.br"),
    "https://homologacao.focusnfe.com.br/arquivos_development/1/cte.xml",
  );
  assert.equal(
    focusFileUrl("/hml/arquivos/FK1.xml", "http://127.0.0.1:57591/hml"),
    "http://127.0.0.1:57591/hml/arquivos/FK1.xml",
  );
  assert.equal(
    focusFileUrl("https://focus.s3.amazonaws.com/a.pdf", FOCUS),
    "https://focus.s3.amazonaws.com/a.pdf",
  );
  assert.equal(focusFileUrl("//outro.host/a.xml", FOCUS), undefined);
  assert.equal(focusFileUrl("arquivo.xml", FOCUS), undefined);
  assert.equal(focusFileUrl(null, FOCUS), undefined);
});

test("conferencia: secoes do rascunho com o nome, nao o identificador", () => {
  assert.equal(draftGroupLabel("cte", "operacao"), "Operação");
  assert.equal(draftGroupLabel("cte", "emitente").length > 3, true);
  assert.equal(draftGroupLabel("cte", "desconhecido"), "desconhecido");
});
