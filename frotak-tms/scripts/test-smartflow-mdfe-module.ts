import assert from "node:assert/strict";
import test from "node:test";

import {
  CIOT_CODE,
  CTE_KEY,
  manual,
  mdfeContext,
  mdfeReady,
  NOW,
} from "./smartflow-mdfe-fixture.ts";
import { nfeKey } from "../../scripts/smartflow-e2e/nfe-fixture.mjs";
import {
  brasiliaDate,
  currentMdfe,
  mdfeActions,
  mdfeArchiveWarning,
  mdfeCloseDefaultDate,
  mdfeCloseProblem,
  mdfeCloseSummary,
  mdfeDisplayName,
  mdfeSummary,
  previousMdfes,
  type MdfeDocument,
  type MdfeSnapshot,
} from "@/modules/smartflow-docs/domain/mdfe";
import {
  focusWebhookTarget,
  interpretMdfeCancel,
  interpretMdfeClose,
  interpretMdfeConsult,
  interpretMdfeEmit,
  mdfeCloseBody,
  mdfeKeyFrom,
} from "@/modules/smartflow-docs/domain/mdfeFocus";
import {
  buildMdfeConference,
  mdfeCarrierType,
  mdfeChangedFields,
  mdfeCiotCode,
  mdfePayloadFingerprint,
} from "@/modules/smartflow-docs/domain/mdfeMapping";
import { mdfeSnapshotFromRpc } from "@/modules/smartflow-docs/infrastructure/mdfeRows";
import { mdfeHistoryFromJson } from "@/modules/smartflow-docs/infrastructure/nfeRows";

// MDF-e (Onda 6, demandas 30 a 36): mapeamento para a Focus NF, regras da SEFAZ antes do envio,
// leitura das respostas da Focus, acoes da tela e leitura do retrato do banco.

const FOCUS = "https://homologacao.focusnfe.com.br";
const MDFE_KEY = "28261214725836000168580010000000071000000075";

type Road = Record<string, unknown> & {
  ciot?: Array<Record<string, string>>;
  contratantes?: Array<Record<string, string>>;
  pagamentos?: Array<Record<string, unknown>>;
  veiculos_reboque?: Array<Record<string, string>>;
  condutores?: Array<Record<string, string>>;
};

function road(payload: Record<string, unknown>) {
  return payload.modal_rodoviario as Road;
}

function pendencias(ctx = mdfeReady()) {
  return buildMdfeConference(ctx, NOW).pendencias.map((item) => item.id);
}

function reply(status: number | null, body: unknown = null, error?: "timeout" | "network") {
  return { status, body, ...(error ? { error } : {}) };
}

// Mapeamento e conferencia (30, 31) ---------------------------------------------------------------

test("conferencia: frete pronto vira payload com CT-e, CIOT, composicao, carga, seguro e pagamento", () => {
  const conference = buildMdfeConference(mdfeReady(), NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  const payload = conference.payload;
  assert.equal(payload.emitente, "1");
  assert.equal(payload.uf_inicio, "SE");
  assert.equal(payload.uf_fim, "BA");
  assert.equal(payload.data_emissao, "2026-12-30T12:20:05-03:00");
  assert.equal(payload.modal, undefined, "o modal nao e enviado (MDF-e rodoviario da Focus)");
  assert.deepEqual(payload.municipios_carregamento, [{ codigo: "2806701", nome: "São Cristóvão" }]);
  const unload = payload.municipios_descarregamento as Array<Record<string, unknown>>;
  assert.equal(unload.length, 1);
  assert.equal(unload[0].codigo, "2927408");
  assert.deepEqual(unload[0].conhecimentos_transporte, [{ chave_cte: CTE_KEY }]);
  assert.equal(unload[0].notas_fiscais, undefined);
  assert.equal(payload.quantidade_total_cte, "1");
  assert.equal(payload.valor_total_carga, "20000.25");
  assert.equal(payload.peso_bruto, "32000.5000");
  assert.equal(payload.codigo_unidade_medida_peso_bruto, "01");
  // Lotacao (um CT-e): produto predominante com NCM e CEPs de carregamento e descarregamento.
  assert.equal(payload.tipo_carga, "05");
  assert.equal(payload.descricao_produto, "CALCARIO");
  assert.equal(payload.codigo_ncm_produto, "25210000");
  assert.equal(payload.cep_carregamento, "49100000");
  assert.equal(payload.cep_descarregamento, "40000000");
  assert.deepEqual(payload.seguros_carga, [
    {
      responsavel_seguro: "1",
      nome_seguradora: "Seguradora Teste S.A.",
      cnpj_seguradora: "61198164000160",
      numero_apolice: "APOLICE-001",
      numero_averbacao: "AVERB-0001",
    },
  ]);
  const modal = road(payload);
  assert.equal(modal.placa_veiculo, "SFA1A11");
  assert.equal(modal.renavam_veiculo, "00123456789");
  assert.equal(modal.tipo_rodado_veiculo, "03");
  assert.deepEqual(modal.ciot, [{ ciot: CIOT_CODE, cnpj_responsavel: "14725836000168" }]);
  assert.deepEqual(modal.condutores, [{ nome: "João", cpf: "12345678909" }]);
  assert.equal(modal.veiculos_reboque?.length, 1);
  assert.equal(modal.veiculos_reboque?.[0].placa, "SFB2B22");
  assert.deepEqual(modal.contratantes, [{ nome: "Fazenda Boa Vista", cnpj: "11222333000181" }]);
  const pagamento = modal.pagamentos?.[0] as Record<string, unknown>;
  assert.equal(pagamento.valor_total_contrato, "4500.00");
  assert.deepEqual(pagamento.componentes, [{ tipo: "04", valor: "4500.00" }]);
  assert.equal(pagamento.forma_pagamento, "1");
  assert.deepEqual(pagamento.parcelas, [
    { numero: "001", data_vencimento: "2027-01-29", valor: "4500.00" },
  ]);
  assert.equal(pagamento.numero_banco, "001");
  assert.equal(pagamento.numero_agencia, "1234");
  // Sem proprietario (veiculo proprio): nada de tipo_transporte nem campos do proprietario.
  assert.equal(payload.tipo_transporte, undefined);
  assert.equal(modal.cpf_proprietario_veiculo, undefined);
  assert.equal(conference.plate, "SFA1A11");
  assert.equal(conference.ufFim, "BA");
});

test("conferencia: cada dado mostra a origem (cadastro, CT-e, CIOT, digitado) e nada e pedido de novo", () => {
  const conference = buildMdfeConference(mdfeReady(), NOW);
  const byKey = new Map(conference.fields.map((field) => [field.key, field]));
  assert.equal(byKey.get("documentos.cte")?.source, "CT-e autorizado");
  assert.equal(byKey.get("ciot.codigo")?.value, CIOT_CODE);
  assert.equal(byKey.get("ciot.codigo")?.source, "CIOT do frete");
  assert.equal(byKey.get("carga.tipo")?.source, "Rascunho do CIOT");
  assert.equal(byKey.get("pagamento.valor_contrato")?.source, "CT-e nº 15");
  assert.equal(byKey.get("veiculo.placa")?.source, "Cadastro do veículo");
  assert.equal(byKey.get("reboque_1.placa")?.source, "Cadastro da carreta");
  assert.equal(byKey.get("condutor.nome")?.source, "Cadastro do motorista");
  assert.equal(byKey.get("carga.ncm")?.origin, "manual");
  assert.equal(byKey.get("carga.ncm")?.source, "Digitado por Operadora Emissora");
  assert.equal(byKey.get("fixo.componente")?.origin, "fixo");
  // CT-e, CIOT, motorista, cavalo e carreta nao sao digitados no MDF-e (30).
  for (const key of ["documentos.cte", "ciot.codigo", "veiculo.placa", "condutor.cpf"]) {
    assert.equal(byKey.get(key)?.origin, "auto", key);
  }
  for (const key of ["documentos.cte", "ciot.codigo"]) {
    assert.equal(byKey.get(key)?.origin, "auto", key);
    assert.equal(byKey.get(key)?.editable, false, key);
  }
  const changed = mdfeChangedFields(conference).map((field) => field.spec.key);
  assert.ok(changed.includes("carga.ncm"));
  assert.ok(!changed.includes("veiculo.placa"));
});

test("conferencia: impressao ignora a hora da emissao e muda com qualquer dado do MDF-e", () => {
  const first = buildMdfeConference(mdfeReady(), NOW);
  const later = buildMdfeConference(mdfeReady(), new Date(NOW.getTime() + 60_000));
  assert.notEqual(first.payload.data_emissao, later.payload.data_emissao);
  assert.equal(first.fingerprint, later.fingerprint);
  const ctx = mdfeReady();
  ctx.drafts.mdfe!["seguro.apolice"] = manual("APOLICE-002");
  assert.notEqual(buildMdfeConference(ctx, NOW).fingerprint, first.fingerprint);
  assert.notEqual(
    mdfePayloadFingerprint(first.payload, "homologacao"),
    mdfePayloadFingerprint(first.payload, "producao"),
  );
});

test("conferencia: falta de seguro, NCM e averbacao seguram o envio e levam ao campo", () => {
  const conference = buildMdfeConference(mdfeContext(), NOW);
  assert.equal(conference.ready, false);
  const ids = conference.pendencias.map((item) => item.id);
  for (const id of [
    "campo:carga.ncm",
    "campo:seguro.responsavel",
    "campo:seguro.apolice",
    "campo:seguro.averbacao",
    "campo:pagamento.meio",
  ]) {
    assert.ok(ids.includes(id), `${id} em ${ids.join(", ")}`);
  }
  const ncm = conference.pendencias.find((item) => item.id === "campo:carga.ncm");
  assert.equal(ncm?.field, "carga.ncm");
  assert.equal(ncm?.editable, true);
});

test("conferencia: sem CT-e autorizado a prontidao avisa a ordem e a regra nao repete", () => {
  const ctx = mdfeReady();
  ctx.documents = ctx.documents.filter((doc) => doc.docType !== "cte");
  ctx.freight.streams = { ...ctx.freight.streams, cte: "pendente" };
  const ids = pendencias(ctx);
  assert.ok(ids.includes("prontidao:sequencia.cte"), ids.join(", "));
  assert.ok(!ids.includes("regra:documentos"));
});

test("conferencia: CIOT em contingencia (sem 12 digitos) segura o MDF-e com o motivo", () => {
  const ctx = mdfeReady();
  ctx.documents = ctx.documents.map((doc) =>
    doc.docType === "ciot" ? { ...doc, status: "contingencia", ciotCode: null } : doc,
  );
  ctx.freight.streams = { ...ctx.freight.streams, ciot: "contingencia" };
  const conference = buildMdfeConference(ctx, NOW);
  const ciot = conference.pendencias.find((item) => item.id === "regra:ciot");
  assert.ok(ciot, JSON.stringify(conference.pendencias));
  assert.equal(mdfeCiotCode("12345678901"), null);
  assert.equal(mdfeCiotCode(CIOT_CODE), CIOT_CODE);
});

test("conferencia: CIOT registrado a mao leva o CPF ou CNPJ de quem gerou", () => {
  const ctx = mdfeReady();
  ctx.documents = ctx.documents.map((doc) =>
    doc.docType === "ciot" ? { ...doc, provider: "upload", ciotResponsible: "12345678909" } : doc,
  );
  const payload = buildMdfeConference(ctx, NOW).payload;
  assert.deepEqual(road(payload).ciot, [{ ciot: CIOT_CODE, cpf_responsavel: "12345678909" }]);
});

test("conferencia: CIOT dispensado nao entra no payload nem segura o envio", () => {
  const ctx = mdfeReady();
  ctx.freight.requirements = { ...ctx.freight.requirements, ciot: false };
  ctx.documents = ctx.documents.filter((doc) => doc.docType !== "ciot");
  const conference = buildMdfeConference(ctx, NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  assert.equal(road(conference.payload).ciot, undefined);
});

test("conferencia: CT-e dispensado vira MDF-e de carga propria (emitente 2) com as NF-e", () => {
  const ctx = mdfeReady();
  ctx.freight.requirements = { ...ctx.freight.requirements, cte: false };
  ctx.documents = ctx.documents.filter((doc) => doc.docType !== "cte");
  const conference = buildMdfeConference(ctx, NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  const payload = conference.payload;
  assert.equal(payload.emitente, "2");
  const unload = payload.municipios_descarregamento as Array<Record<string, unknown>>;
  assert.equal(unload[0].conhecimentos_transporte, undefined);
  assert.deepEqual(
    (unload[0].notas_fiscais as Array<{ chave_nfe: string }>).map((item) => item.chave_nfe),
    ctx.nfes.map((nfe) => nfe.accessKey),
  );
  assert.equal(payload.quantidade_total_nfe, "2");
  // Duas NF-e: nao e lotacao (sem CEPs); carga propria nao informa pagamento.
  assert.equal(payload.cep_carregamento, undefined);
  assert.equal(payload.cep_descarregamento, undefined);
  assert.equal(road(payload).pagamentos, undefined);
});

test("regras: UF do percurso repetida, mais de 3 carretas e valor zerado seguram o envio", () => {
  const ctx = mdfeReady();
  ctx.drafts.mdfe!.percurso_ufs = manual(["BA"]);
  const unit = ctx.trailers[0];
  ctx.trailers = [0, 1, 2, 3].map((index) => ({
    ...unit,
    id: `t${index}`,
    plate: `SFB2B2${index}`,
  }));
  ctx.drafts.mdfe!["carga.valor"] = manual(0);
  const ids = pendencias(ctx);
  assert.ok(ids.includes("regra:percurso"), ids.join(", "));
  assert.ok(ids.includes("regra:carretas"), ids.join(", "));
  assert.ok(ids.includes("regra:carga_valor") || ids.includes("campo:carga.valor"), ids.join());
});

test("regras: placa com MDF-e aberto em outro frete na mesma UF de fim antecipa a 611", () => {
  const ctx = mdfeReady();
  ctx.mdfeHistory = {
    last: null,
    open: [
      {
        freightId: "outro",
        reference: "MDFEOUTRO",
        number: "7",
        status: "autorizado",
        plate: "SFA-1A11",
        ufFim: "BA",
        authorizedAt: "2026-12-29T10:00:00Z",
      },
    ],
  };
  const conference = buildMdfeConference(ctx, NOW);
  const open = conference.pendencias.find((item) => item.id === "regra:placa_aberta");
  assert.ok(open);
  assert.match(open.message, /nº 7/);
  assert.match(open.message, /611/);
  // Outra UF de fim ou o proprio frete: a SEFAZ aceita.
  ctx.mdfeHistory.open[0].ufFim = "PE";
  assert.ok(!pendencias(ctx).includes("regra:placa_aberta"));
  ctx.mdfeHistory.open[0] = { ...ctx.mdfeHistory.open[0], ufFim: "BA", freightId: "f1" };
  assert.ok(!pendencias(ctx).includes("regra:placa_aberta"));
});

test("regras: veiculo de terceiro leva proprietario, tipo do transportador, IE ISENTO e a emitente como contratante", () => {
  const ctx = mdfeReady();
  ctx.vehicle = {
    ...ctx.vehicle!,
    ownership: "terceiro",
    owner: {
      id: "o1",
      taxId: "123.456.789-09",
      name: "José Autônomo",
      rntrc: "087654321",
      stateRegistration: null,
      uf: "SE",
      ownerKind: "tac_agregado",
    },
  };
  const conference = buildMdfeConference(ctx, NOW);
  assert.equal(conference.ready, true, JSON.stringify(conference.pendencias));
  const payload = conference.payload;
  assert.equal(payload.tipo_transporte, "2");
  assert.equal(mdfeCarrierType("12345678909"), "2");
  assert.equal(mdfeCarrierType("11222333000181"), "1");
  const modal = road(payload);
  assert.equal(modal.cpf_proprietario_veiculo, "12345678909");
  assert.equal(modal.razao_social_proprietario_veiculo, "José Autônomo");
  assert.equal(modal.inscricao_estadual_proprietario_veiculo, "ISENTO");
  assert.equal(modal.uf_proprietario_veiculo, "SE");
  assert.deepEqual(
    modal.contratantes?.map((item) => item.cnpj ?? item.cpf),
    ["11222333000181", "14725836000168"],
  );
  const keys = conference.fields.map((field) => field.key);
  assert.ok(keys.includes("derivado.tipo_transporte"));
  assert.ok(keys.includes("derivado.contratante_emitente"));
  assert.ok(keys.includes("derivado.ie_proprietario"));
  // Proprietario igual a emitente: veiculo proprio nao leva proprietario.
  ctx.vehicle.owner = { ...ctx.vehicle.owner!, taxId: "14725836000168" };
  assert.ok(pendencias(ctx).includes("regra:proprietario"));
});

test("conferencia: seguro e banco vem do ultimo MDF-e autorizado; a averbacao nunca", () => {
  const ctx = mdfeContext();
  ctx.drafts.mdfe = { "carga.ncm": manual("25210000") };
  ctx.mdfeHistory = mdfeHistoryFromJson({
    last: {
      documentId: "m0",
      number: "6",
      authorizedAt: "2026-12-20T10:00:00Z",
      seguro: {
        responsavel_seguro: "1",
        cnpj_seguradora: "61198164000160",
        nome_seguradora: "Seguradora Teste S.A.",
        numero_apolice: "APOLICE-ANTIGA",
        numero_averbacao: "AVERB-ANTIGA",
      },
      pagamento: { numero_banco: "237", numero_agencia: "4321" },
    },
    open: [],
  });
  const conference = buildMdfeConference(ctx, NOW);
  const byKey = new Map(conference.fields.map((field) => [field.key, field]));
  assert.equal(byKey.get("seguro.apolice")?.value, "APOLICE-ANTIGA");
  assert.equal(byKey.get("seguro.apolice")?.origin, "auto");
  assert.match(byKey.get("seguro.apolice")?.source ?? "", /MDF-e autorizado \(nº 6\)/);
  assert.equal(byKey.get("pagamento.banco")?.value, "237");
  assert.equal(byKey.get("pagamento.agencia")?.value, "4321");
  assert.deepEqual(
    conference.pendencias.map((item) => item.id),
    ["campo:seguro.averbacao"],
  );
});

test("conferencia: o banco vem do ultimo MDF-e com pagamento quando o ultimo e de carga propria (D67)", () => {
  const ctx = mdfeContext();
  ctx.drafts.mdfe = { "carga.ncm": manual("25210000"), "seguro.averbacao": manual("AV1") };
  ctx.mdfeHistory = mdfeHistoryFromJson({
    // Ultimo autorizado: carga propria (emitente 2), com seguro e sem pagamento.
    last: {
      documentId: "m7",
      number: "7",
      seguro: {
        responsavel_seguro: "1",
        cnpj_seguradora: "61198164000160",
        nome_seguradora: "Seguradora Teste S.A.",
        numero_apolice: "APOLICE-7",
      },
    },
    lastPayment: {
      documentId: "m6",
      number: "6",
      pagamento: { numero_banco: "237", numero_agencia: "4321" },
    },
    open: [],
  });
  const conference = buildMdfeConference(ctx, NOW);
  const byKey = new Map(conference.fields.map((field) => [field.key, field]));
  assert.equal(byKey.get("seguro.apolice")?.value, "APOLICE-7");
  assert.match(byKey.get("seguro.apolice")?.source ?? "", /nº 7/);
  assert.equal(byKey.get("pagamento.meio")?.value, "Banco e agência");
  assert.match(byKey.get("pagamento.meio")?.source ?? "", /nº 6/);
  assert.equal(byKey.get("pagamento.banco")?.value, "237");
  assert.match(byKey.get("pagamento.banco")?.source ?? "", /nº 6/);
  assert.deepEqual(conference.pendencias, []);
  // Sem nenhum MDF-e com pagamento, o meio de pagamento fica para o operador.
  ctx.mdfeHistory = mdfeHistoryFromJson({ last: { documentId: "m7", number: "7" }, open: [] });
  assert.ok(
    buildMdfeConference(ctx, NOW)
      .pendencias.map((item) => item.id)
      .includes("campo:pagamento.meio"),
  );
});

// Focus NF (32 a 36) ------------------------------------------------------------------------------

test("focus: emissao aceita, recusada na validacao, sem permissao, conflito e sem resposta", () => {
  assert.equal(interpretMdfeEmit(reply(202, { status: "processando_autorizacao" })).kind, "aceito");
  const refused = interpretMdfeEmit(
    reply(422, { codigo: "requisicao_invalida", mensagem: "Placa do veiculo invalida" }),
  );
  assert.equal(refused.kind, "recusado");
  if (refused.kind === "recusado") {
    assert.equal(refused.result.status, "rejeitado");
    assert.equal(refused.result.errorMessage, "Placa do veiculo invalida");
    assert.equal(refused.result.errorKind, "negocio");
  }
  const denied = interpretMdfeEmit(reply(422, { codigo: "permissao_negada" }));
  assert.equal(denied.kind, "nao_enviado");
  if (denied.kind === "nao_enviado") assert.equal(denied.result.status, "pendente");
  assert.equal(interpretMdfeEmit(reply(409, { codigo: "em_processamento" })).kind, "conflito");
  const timeout = interpretMdfeEmit(reply(null, null, "timeout"));
  assert.equal(timeout.kind, "incerto");
  if (timeout.kind === "incerto") assert.equal(timeout.code, "focus_timeout");
  assert.equal(interpretMdfeEmit(reply(503)).kind, "incerto");
});

test("focus: consulta autorizada traz chave, numero, protocolo e arquivos; rejeicao traz codigo e mensagem", () => {
  const ok = interpretMdfeConsult(
    reply(200, {
      status: "autorizado",
      status_sefaz: "100",
      mensagem_sefaz: "Autorizado o uso do MDF-e",
      chave: `MDFe${MDFE_KEY}`,
      numero: "7",
      serie: "1",
      protocolo: "928260000000007",
      caminho_xml: "/arquivos/mdfe.xml",
      caminho_damdfe: "/arquivos/damdfe.pdf",
    }),
    FOCUS,
  );
  assert.equal(ok.kind, "situacao");
  if (ok.kind === "situacao") {
    assert.equal(ok.outcome, "sucesso");
    assert.equal(ok.result.status, "autorizado");
    assert.equal(ok.result.accessKey, MDFE_KEY);
    assert.equal(ok.result.number, "7");
    assert.equal(ok.result.protocol, "928260000000007");
    assert.equal(ok.result.files?.xml, `${FOCUS}/arquivos/mdfe.xml`);
    assert.equal(ok.result.files?.damdfe, `${FOCUS}/arquivos/damdfe.pdf`);
  }
  const rejected = interpretMdfeConsult(
    reply(200, {
      status: "erro_autorizacao",
      status_sefaz: "611",
      mensagem_sefaz: "Rejeicao: Existe MDF-e nao encerrado para esta placa",
    }),
    FOCUS,
  );
  assert.equal(rejected.kind, "situacao");
  if (rejected.kind === "situacao") {
    assert.equal(rejected.outcome, "erro_negocio");
    assert.equal(rejected.result.status, "rejeitado");
    assert.equal(rejected.result.errorCode, "611");
    assert.match(rejected.result.errorMessage ?? "", /nao encerrado/);
  }
  const processing = interpretMdfeConsult(reply(200, { status: "processando_autorizacao" }), FOCUS);
  assert.equal(processing.kind === "situacao" && processing.result.status, "processando");
  const missing = interpretMdfeConsult(reply(404, { codigo: "nao_encontrado" }), FOCUS);
  assert.equal(missing.kind === "situacao" && missing.result.status, "pendente");
  assert.equal(interpretMdfeConsult(reply(500), FOCUS).kind, "indisponivel");
  assert.equal(
    interpretMdfeConsult(reply(200, { status: "desconhecido" }), FOCUS).kind,
    "indisponivel",
  );
  const closed = interpretMdfeConsult(
    reply(200, {
      status: "encerrado",
      chave: `MDFe${MDFE_KEY}`,
      caminho_xml_encerramento: "/e.xml",
    }),
    FOCUS,
  );
  assert.equal(closed.kind === "situacao" && closed.result.status, "encerrado");
  assert.equal(closed.kind === "situacao" && closed.result.files?.closeXml, `${FOCUS}/e.xml`);
  // Evento recusado: o MDF-e segue autorizado.
  const closeError = interpretMdfeConsult(reply(200, { status: "erro_encerramento" }), FOCUS);
  assert.equal(closeError.kind === "situacao" && closeError.result.status, "autorizado");
});

test("focus: cancelamento homologado, recusado, ja encerrado e sem resposta", () => {
  const ok = interpretMdfeCancel(
    reply(200, { status: "cancelado", status_sefaz: "135", caminho_xml_cancelamento: "/c.xml" }),
    FOCUS,
  );
  assert.equal(ok.kind, "cancelado");
  assert.equal(ok.kind === "cancelado" && ok.files?.cancelXml, `${FOCUS}/c.xml`);
  const refused = interpretMdfeCancel(
    reply(200, {
      status: "erro_cancelamento",
      status_sefaz: "218",
      mensagem_sefaz: "Prazo vencido",
    }),
    FOCUS,
  );
  assert.equal(refused.kind, "recusado");
  assert.equal(refused.kind === "recusado" && refused.sefazStatus, "218");
  const closed = interpretMdfeCancel(reply(422, { codigo: "mdfe_ja_encerrado" }), FOCUS);
  assert.equal(closed.kind, "recusado");
  assert.match(closed.kind === "recusado" ? closed.message : "", /já está encerrado/);
  assert.equal(interpretMdfeCancel(reply(null, null, "network"), FOCUS).kind, "erro");
});

test("focus: encerramento com data, UF e nome do municipio; 135, ja encerrado, recusa e erro", () => {
  assert.deepEqual(mdfeCloseBody({ codigo: "2927408", nome: "Salvador", uf: "BA" }, "2026-12-30"), {
    data: "2026-12-30",
    sigla_uf: "BA",
    nome_municipio: "Salvador",
  });
  const ok = interpretMdfeClose(
    reply(200, { status: "encerrado", status_sefaz: "135", caminho_xml_encerramento: "/e.xml" }),
    FOCUS,
  );
  assert.equal(ok.kind, "encerrado");
  assert.equal(ok.kind === "encerrado" && ok.files?.closeXml, `${FOCUS}/e.xml`);
  assert.equal(interpretMdfeClose(reply(200, { status_sefaz: "609" }), FOCUS).kind, "encerrado");
  assert.equal(
    interpretMdfeClose(reply(422, { codigo: "mdfe_ja_encerrado" }), FOCUS).kind,
    "encerrado",
  );
  const refused = interpretMdfeClose(
    reply(200, {
      status: "erro_encerramento",
      status_sefaz: "615",
      mensagem_sefaz: "Municipio diverge",
    }),
    FOCUS,
  );
  assert.equal(refused.kind, "recusado");
  assert.equal(refused.kind === "recusado" && refused.sefazStatus, "615");
  assert.equal(interpretMdfeClose(reply(502), FOCUS).kind, "erro");
  assert.equal(interpretMdfeClose(reply(422, { codigo: "permissao_negada" }), FOCUS).kind, "erro");
});

test("focus: o aviso vai para o MDF-e pela referencia ou pelo modelo 58 da chave", () => {
  assert.equal(focusWebhookTarget({ ref: "MDFEABC" }), "mdfe");
  assert.equal(focusWebhookTarget({ ref: "mdfeabc" }), "mdfe");
  assert.equal(focusWebhookTarget({ ref: "CTEABC" }), "cte");
  assert.equal(focusWebhookTarget({ chave: `MDFe${MDFE_KEY}` }), "mdfe");
  assert.equal(focusWebhookTarget({ chave: `CTe${CTE_KEY}` }), "cte");
  assert.equal(focusWebhookTarget({}), "cte");
  assert.equal(focusWebhookTarget(null), "cte");
  assert.equal(mdfeKeyFrom(`MDFe${MDFE_KEY}`), MDFE_KEY);
  assert.equal(mdfeKeyFrom("123"), undefined);
});

// Acoes da tela ------------------------------------------------------------------------------------

function doc(partial: Partial<MdfeDocument> = {}): MdfeDocument {
  return {
    id: "m1",
    status: "autorizado",
    environment: "homologacao",
    reference: "MDFEM1",
    accessKey: MDFE_KEY,
    number: "7",
    series: "1",
    protocol: "928260000000007",
    issuerCnpj: "14725836000168",
    issuedAt: "2026-12-30T15:00:00Z",
    authorizedAt: "2026-12-30T15:00:10Z",
    cancelledAt: null,
    cancelReason: null,
    closedAt: null,
    cancelDeadline: "2026-12-31T15:00:10Z",
    unloadPlace: { codigo: "2927408", nome: "Salvador", uf: "BA" },
    xmlPath: "t/f1/mdfe/m1/mdfe-MDFEM1.xml",
    pdfPath: "t/f1/mdfe/m1/damdfe-MDFEM1.pdf",
    cancelXmlPath: null,
    closeXmlPath: null,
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
    sefazStatus: "100",
    sefazMessage: null,
    cancel: null,
    close: null,
    fingerprint: null,
    filesError: null,
    plate: "SFA1A11",
    ufFim: "BA",
    createdAt: "2026-12-30T15:00:00Z",
    updatedAt: "2026-12-30T15:00:10Z",
    ...partial,
  };
}

function snapshot(
  partial: Partial<MdfeSnapshot> = {},
  docs: MdfeDocument[] = [doc()],
): MdfeSnapshot {
  return {
    freightId: "f1",
    currentId: docs.at(-1)?.id ?? null,
    canAudit: true,
    active: true,
    required: true,
    nfeReady: true,
    cteReady: true,
    ciotReady: true,
    canClose: false,
    today: "2026-12-30",
    documents: docs,
    attempts: [],
    ...partial,
  };
}

const ALL = { issue: true, cancel: true, close: true, audit: true };
const NOW_MS = Date.parse("2026-12-30T16:00:00Z");

test("acoes: sem MDF-e, emite so com NF-e, CT-e e CIOT prontos e mostra o motivo", () => {
  const empty = snapshot({}, []);
  assert.equal(mdfeActions(empty, ALL, { now: NOW_MS }).emit, true);
  const noCte = mdfeActions({ ...empty, cteReady: false }, ALL, { now: NOW_MS });
  assert.equal(noCte.emit, false);
  assert.equal(noCte.blockedReason, "O MDF-e sai depois do CT-e autorizado.");
  const noCiot = mdfeActions({ ...empty, ciotReady: false }, ALL, { now: NOW_MS });
  assert.match(noCiot.blockedReason ?? "", /CIOT/);
  const viewer = mdfeActions(empty, { ...ALL, issue: false }, { now: NOW_MS });
  assert.equal(viewer.emit, false);
  assert.equal(viewer.blockedReason, "Seu perfil acompanha o MDF-e, mas não emite.");
  assert.equal(
    mdfeActions({ ...empty, required: false }, ALL).blockedReason,
    "Este frete não exige MDF-e.",
  );
  assert.equal(
    mdfeActions({ ...empty, active: false }, ALL, { now: NOW_MS }).blockedReason,
    "Frete encerrado.",
  );
});

test("acoes: rejeitado reenvia; autorizado cancela nas 24 horas e encerra so com a viagem concluida", () => {
  const rejected = mdfeActions(snapshot({}, [doc({ status: "rejeitado" })]), ALL, { now: NOW_MS });
  assert.equal(rejected.retry, true);
  assert.equal(rejected.emit, false);
  const authorized = mdfeActions(snapshot(), ALL, { now: NOW_MS });
  assert.equal(authorized.cancel, true);
  assert.equal(authorized.close, false, "viagem ainda em andamento");
  assert.equal(authorized.consult, true);
  const finished = mdfeActions(snapshot({ canClose: true }), ALL, { now: NOW_MS });
  assert.equal(finished.close, true);
  const late = mdfeActions(snapshot({ canClose: true }), ALL, {
    now: Date.parse("2026-12-31T15:00:11Z"),
  });
  assert.equal(late.cancel, false);
  assert.match(late.cancelBlockedReason ?? "", /24 horas/);
  assert.equal(late.close, true);
  const noClose = mdfeActions(
    snapshot({ canClose: true }),
    { ...ALL, close: false },
    { now: NOW_MS },
  );
  assert.equal(noClose.close, false);
  const noCancel = mdfeActions(snapshot(), { ...ALL, cancel: false }, { now: NOW_MS });
  assert.equal(noCancel.cancel, false);
});

test("acoes: pedido de cancelamento ou encerramento em andamento segura os dois botoes por 2 minutos", () => {
  const cancelling = doc({ cancel: { situacao: "enviando", em: "2026-12-30T15:59:00Z" } });
  const busy = mdfeActions(snapshot({ canClose: true }, [cancelling]), ALL, { now: NOW_MS });
  assert.equal(busy.cancel, false);
  assert.equal(busy.close, false);
  const stale = mdfeActions(snapshot({ canClose: true }, [cancelling]), ALL, {
    now: Date.parse("2026-12-30T16:01:30Z"),
  });
  assert.equal(stale.cancel, true);
  const closing = doc({ close: { situacao: "enviando", em: "2026-12-30T15:59:30Z" } });
  assert.equal(
    mdfeActions(snapshot({ canClose: true }, [closing]), ALL, { now: NOW_MS }).close,
    false,
  );
});

test("acoes: consultar agora espera 15 segundos depois da consulta pedida na tela", () => {
  const recent = doc({
    status: "processando",
    lastSyncSource: "operador",
    lastSyncedAt: "2026-12-30T15:59:50Z",
  });
  assert.equal(mdfeActions(snapshot({}, [recent]), ALL, { now: NOW_MS }).consult, false);
  assert.equal(
    mdfeActions(snapshot({}, [recent]), ALL, { now: Date.parse("2026-12-30T16:00:06Z") }).consult,
    true,
  );
});

test("acoes: cancelado permite um novo MDF-e; encerrado nao", () => {
  const cancelled = doc({ status: "cancelado", cancelledAt: "2026-12-30T15:30:00Z" });
  assert.equal(mdfeActions(snapshot({}, [cancelled]), ALL, { now: NOW_MS }).emit, true);
  const closed = doc({ status: "encerrado", closedAt: "2026-12-30T15:30:00Z" });
  const after = mdfeActions(snapshot({ canClose: true }, [closed]), ALL, { now: NOW_MS });
  assert.equal(after.emit, false);
  assert.equal(after.close, false);
  assert.equal(after.cancel, false);
});

test("encerramento: municipio do IBGE, data entre a autorizacao e hoje, padrao hoje", () => {
  const current = doc();
  const place = { codigo: "2927408", nome: "Salvador", uf: "BA" };
  assert.equal(mdfeCloseProblem(current, { place, date: "2026-12-30" }, "2026-12-30"), null);
  assert.equal(
    mdfeCloseProblem(current, { place: null, date: "2026-12-30" }, "2026-12-30"),
    "local",
  );
  assert.equal(
    mdfeCloseProblem(
      current,
      { place: { ...place, codigo: "29" }, date: "2026-12-30" },
      "2026-12-30",
    ),
    "local",
  );
  assert.equal(
    mdfeCloseProblem(current, { place, date: "2026-12-31" }, "2026-12-30"),
    "data_futura",
  );
  assert.equal(
    mdfeCloseProblem(current, { place, date: "2026-12-29" }, "2026-12-30"),
    "data_anterior",
  );
  assert.equal(mdfeCloseDefaultDate(current, "2026-12-30"), "2026-12-30");
  assert.equal(brasiliaDate("2026-12-31T02:00:00Z"), "2026-12-30");
});

test("textos: resumo do encerramento, cartao, nome e aviso ao arquivar o frete", () => {
  const place = { codigo: "2927408", nome: "Salvador", uf: "BA" };
  assert.equal(
    mdfeCloseSummary({ situacao: "agendado", local: place }),
    "Frete concluído: o FrotaK encerra o MDF-e em Salvador/BA em alguns minutos.",
  );
  assert.match(mdfeCloseSummary({ situacao: "aguardando", local: place }) ?? "", /confirme/);
  assert.match(
    mdfeCloseSummary({ situacao: "recusado", mensagem: "Municipio diverge" }) ?? "",
    /Municipio diverge/,
  );
  assert.match(mdfeCloseSummary({ situacao: "erro", proximaEm: "x" }) ?? "", /tenta de novo/);
  assert.match(mdfeCloseSummary({ situacao: "erro", proximaEm: null }) ?? "", /Encerre de novo/);
  assert.equal(
    mdfeSummary(doc({ status: "encerrado", close: { situacao: "encerrado", local: place } })),
    "Encerrado em Salvador/BA.",
  );
  assert.match(mdfeSummary(doc({ status: "rejeitado" })), /rejeitou/);
  assert.equal(mdfeDisplayName(doc()), "MDF-e nº 7/1");
  assert.equal(mdfeDisplayName(null), "MDF-e");
  assert.match(
    mdfeArchiveWarning("autorizado", "finalizado_pela_expedicao") ?? "",
    /encerra o MDF-e/,
  );
  assert.match(mdfeArchiveWarning("autorizado", "cancelado_pela_expedicao") ?? "", /24 horas/);
  assert.equal(mdfeArchiveWarning("encerrado", "finalizado_pela_expedicao"), null);
  assert.equal(mdfeArchiveWarning(null, "finalizado_pela_expedicao"), null);
});

// Retrato do banco -------------------------------------------------------------------------------

test("retrato: le documentos, encerramento, prazo e tentativas de get_smartflow_mdfe", () => {
  const snap = mdfeSnapshotFromRpc(
    {
      freightId: "f1",
      currentId: "m2",
      canAudit: false,
      active: true,
      required: true,
      nfeReady: true,
      cteReady: true,
      ciotReady: true,
      canClose: true,
      today: "2026-12-30",
      documents: [
        {
          id: "m1",
          status: "cancelado",
          reference: "MDFEM1",
          cancelReason: "viagem cancelada antes",
        },
        {
          id: "m2",
          status: "autorizado",
          reference: "MDFEM2",
          accessKey: MDFE_KEY,
          number: "8",
          cancelDeadline: "2026-12-31T15:00:00Z",
          unloadPlace: { codigo: "2927408", nome: "Salvador", uf: "ba" },
          closeXmlPath: null,
          sentPayload: { uf_fim: "BA", modal_rodoviario: { placa_veiculo: "SFA1A11" } },
          metadata: {
            encerramento: {
              situacao: "erro",
              local: { codigo: "2927408", nome: "Salvador", uf: "BA" },
              data: "2026-12-30",
              tentativas: 2,
              proximaEm: "2026-12-30T16:10:00Z",
              mensagem: "A Focus NF não respondeu a tempo.",
            },
            erros: [{ codigo: "611", mensagem: "Rejeicao anterior" }],
          },
        },
        { id: "x", status: "invalido" },
      ],
      attempts: [
        {
          id: "a1",
          documentId: "m2",
          operation: "encerramento",
          outcome: "erro_tecnico",
          status: null,
        },
        { id: "a2", outcome: "?" },
      ],
    },
    "f1",
  );
  assert.equal(snap.documents.length, 2);
  assert.equal(snap.canClose, true);
  const current = currentMdfe(snap);
  assert.equal(current?.id, "m2");
  assert.equal(current?.plate, "SFA1A11");
  assert.equal(current?.ufFim, "BA");
  assert.equal(current?.unloadPlace?.uf, "BA");
  assert.equal(current?.close?.situacao, "erro");
  assert.equal(current?.close?.tentativas, 2);
  assert.equal(current?.errors[0].codigo, "611");
  assert.deepEqual(
    previousMdfes(snap).map((item) => item.id),
    ["m1"],
  );
  assert.equal(snap.attempts.length, 1);
  assert.equal(snap.attempts[0].operation, "encerramento");
});

test("historico: le ultimo MDF-e e os abertos; ignora o que nao tem referencia", () => {
  const history = mdfeHistoryFromJson({
    last: { documentId: "m0", number: "6", seguro: { numero_apolice: "A" }, pagamento: null },
    open: [
      { freightId: "f9", reference: "MDFEF9", status: "autorizado", plate: "SFA1A11", ufFim: "BA" },
      { freightId: "f8" },
    ],
  });
  assert.equal(history.last?.number, "6");
  assert.equal(history.open.length, 1);
  assert.equal(history.open[0].plate, "SFA1A11");
  assert.deepEqual(mdfeHistoryFromJson(null), { lastPayment: null, last: null, open: [] });
});

test("fixture: chave de NF-e de teste continua valida para o MDF-e de carga propria", () => {
  assert.match(nfeKey({ uf: "28", taxId: "11222333000181", number: 9 }), /^\d{44}$/);
});
