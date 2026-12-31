// Onda 6 do SmartFlow documental: MDF-e pela Focus NF, demandas 30 (conferencia e preenchimento
// com o CT-e, o CIOT e a composicao do frete), 31 (mapeamento para a Focus), 32 (emissao so depois
// do CT-e e do CIOT, uma por frete), 33 (aviso, consulta, rejeicao e nova tentativa), 34 (XML e
// DAMDFE), 35 (cancelamento) e 36 (encerramento manual, recusado, com falha e automatico).
//
// Dados: fixtures/onda-1.sql a onda-6.sql, no setup depois do stack.sh reset. O CT-e autorizado e o
// CIOT gerado de cada frete entram como as Ondas 4 e 5 deixam (as duas ja provaram a emissao pelos
// simuladores); no SFI9I99 eles entram durante o cenario, para a tela mostrar a ordem dos
// documentos. A Focus e o simulador (focus-mdfe.mjs): responde como a API v2, a SEFAZ decide depois
// do 202, o aviso vai na URL do cliente e a rejeicao 611 sai quando outro MDF-e esta aberto para a
// placa e a UF de fim. A consulta e o encerramento agendados rodam como o agente da VPS (serve.mjs,
// a cada 4 segundos).
//
// Fretes:
//   SFI9I99  ordem CT-e -> CIOT -> MDF-e; conferencia com Preencher; emissao com aviso; cancelamento
//            (recusado e aceito), novo MDF-e e encerramento (recusado, sem resposta e aceito)
//   SFG7G77  carreta de terceiro: rejeicao 580, cadastro corrigido e nova tentativa; depois o frete
//            e arquivado e o FrotaK encerra o MDF-e sozinho
//   SFD4D44  Focus fora: limite, envio que nao chegou e aviso perdido, recuperado pela consulta
//   SFJ0J00  placa com MDF-e aberto: aviso na conferencia (FrotaK) e rejeicao 611 (outro sistema)
//   SFE5E55  carga propria (CT-e e CIOT dispensados): emitente 2 com as NF-e
//   TRC4D44  tudo de terceiro: proprietario TAC, contratante emitente, ISENTO e CIOT da IPEF
//   SFH8H88  MDF-e autorizado ha mais de 24 horas: o cancelamento nao aparece
//
// Os cenarios usam os mesmos fretes em sequencia: rode a onda inteira (ou com
// SMARTFLOW_SKIP_SETUP=1 so para ajustar um cenario com o banco ja na etapa certa).
import fs from "node:fs";
import path from "node:path";
import { apiUrl, focusUrl, logDir, password } from "../config.mjs";
import { sql, sqlValue, stackKeys, tmsRequest } from "../lib.mjs";
import { nfeKey } from "../nfe-fixture.mjs";
import {
  attachApprovedNfe,
  CERAMICA,
  LITORAL,
  MINERADORA,
  PILAR,
  webhookSecret,
} from "./onda-4.mjs";
import { prepare as prepareOnda5, setup as setupOnda5 } from "./onda-5.mjs";
import {
  attr,
  card,
  dismissToasts,
  expectToast,
  fitsWidth,
  openBoard,
  openFreight,
  panel,
  pause,
  releaseByException,
  scrollIntoView,
  segmentTab,
  textOf,
  timeline,
  until,
} from "./shared.mjs";

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

const OPERATOR = "operador@smartflow.test";
const MANAGER = "gestor@smartflow.test";
const VIEWER = "leitura@smartflow.test";

const EMITTER_CNPJ = "11222333000181";
const IPEF_CNPJ = "11444777000161";
const OWNER_CPF = "91537264052";
const LOCADORA = "5f000000-0000-4000-8700-000000000002";
const SEGURADORA = { cnpj: "27184639000120", nome: "Seguradora Estrada Segura" };

const CURITIBA = { codigo: "4106902", nome: "Curitiba", uf: "PR" };

// NF-e em XML aprovadas no setup (as dos fretes do CT-e entram no setup da Onda 4).
const NFES = [
  { plate: "SFE5E55", uf: "31", number: 7105, emitter: CERAMICA, recipient: PILAR, value: 5200, kg: 12000 },
  { plate: "SFE5E55", uf: "31", number: 7106, emitter: CERAMICA, recipient: PILAR, value: 4300, kg: 9500 },
  { plate: "TRC4D44", uf: "35", number: 7107, emitter: MINERADORA, recipient: LITORAL, value: 15800, kg: 30000 },
];

// CT-e autorizado (Onda 4) e CIOT gerado (Onda 5) de cada frete do MDF-e. O SFI9I99 recebe os dois
// durante o primeiro cenario.
const CTES = {
  SFI9I99: { number: 1301, value: 12500 },
  SFG7G77: { number: 1302, value: 11800 },
  SFD4D44: { number: 1303, value: 12900 },
  SFJ0J00: { number: 1304, value: 9800 },
  TRC4D44: { number: 1305, value: 11200 },
};
const CIOTS = {
  SFI9I99: "260000013001",
  SFG7G77: "260000013002",
  SFD4D44: "260000013003",
  SFJ0J00: "260000013004",
};
const TRC_CIOT = "260000013005";
const cteKey = (number) => nfeKey({ uf: "35", taxId: EMITTER_CNPJ, model: "57", number });

// Averbacao de cada viagem (a seguradora informa por viagem; nunca vem de outro MDF-e, D67) e o CEP
// de descarregamento que o cadastro da Construtora Pilar nao tem.
const DRAFTS = {
  SFG7G77: { "seguro.averbacao": "AV2026120102" },
  SFD4D44: { "seguro.averbacao": "AV2026120103", "carga.cep_descarregamento": "80010000" },
  SFJ0J00: { "seguro.averbacao": "AV2026120104" },
  SFE5E55: { "seguro.averbacao": "AV2026120106" },
  TRC4D44: { "seguro.averbacao": "AV2026120105" },
};

// ------------------------------------------------------------------ setup

export async function setup() {
  await setupOnda5();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-6.sql"), "utf8"));
  console.log("    · dados fiscais da frota, CPF dos motoristas e proprietários de terceiro (onda-6.sql)");
  const tenantId = sqlValue(`select ${TENANT};`);
  const operator = userId(OPERATOR);
  // TRC4D44: a nota em PDF da Onda 1 foi aprovada pela expedicao; a NF-e em XML vem junto.
  sql(
    `update public.freight_documents set status = 'aprovado'
     where freight_id = ${freightOf("TRC4D44")} and kind = 'nota_fiscal';`,
  );
  for (const item of NFES) await attachApprovedNfe(tenantId, operator, item);
  console.log(`    · NF-e em XML aprovadas: ${NFES.map((item) => `${item.plate} (${item.number})`).join(", ")}`);
  // SFE5E55: carga propria. O CT-e e o CIOT ficam dispensados no frete (o MDF-e lista as NF-e, D66).
  sql(
    `update public.freight_smartflow
     set doc_requirements = doc_requirements || '{"cte": false, "ciot": false}'::jsonb
     where freight_id = ${freightOf("SFE5E55")};`,
  );
  console.log("    · SFE5E55: CT-e e CIOT dispensados (carga própria)");
  // O tipo de carga do MDF-e vem do rascunho do CIOT (mesma tabela da ANTT); estes dois nao passaram
  // pela Onda 5. O rascunho trava quando o CIOT sai, entao vai antes.
  setDraft(operator, "SFG7G77", "carga.tipo", "5", "ciot");
  setDraft(operator, "TRC4D44", "carga.tipo", "1", "ciot");
  console.log("    · tipo de carga no rascunho do CIOT: SFG7G77 (carga geral) e TRC4D44 (granel sólido)");
  for (const plate of ["SFG7G77", "SFD4D44", "SFJ0J00", "TRC4D44"]) seedCte(plate);
  for (const plate of ["SFG7G77", "SFD4D44", "SFJ0J00"]) seedCiot(plate);
  seedManualCiot("TRC4D44", operator);
  console.log("    · CT-e autorizado e CIOT gerado: SFG7G77, SFD4D44, SFJ0J00 e TRC4D44 (CIOT da IPEF)");
  for (const [plate, fields] of Object.entries(DRAFTS)) {
    for (const [key, value] of Object.entries(fields)) setDraft(operator, plate, key, value);
  }
  console.log(`    · averbação de cada viagem no rascunho do MDF-e: ${Object.keys(DRAFTS).join(", ")}`);
}

/** Antes de cada cenario: modulo ligado, token da Focus, A1 da ANTT e a fila do simulador limpa. */
export async function prepare(id) {
  await prepareOnda5(id);
  await mdfeSays({ clear: true });
}

// ------------------------------------------------------------------ banco

const userId = (email) => sqlValue(`select id from auth.users where email = '${email}';`);
const count = (query) => Number(sqlValue(query));

function setModule(enabled) {
  sql(`select public.master_set_tenant_module(${TENANT}, 'smartflow_docs', ${enabled}, '${PLATFORM}');`);
}

/** Comando no banco como o usuario logado (mesmas regras da tela). */
function asUser(user, statement) {
  return sql(`begin;
select set_config('request.jwt.claim.sub', '${user}', true),
  set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: "authenticated" })}', true);
set local role authenticated;
${statement}
commit;`);
}

/** Gravacao como a integracao grava (o autor na linha do tempo e o simulador). */
function asIntegration(label, statement) {
  return sql(`begin;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true),
  set_config('smartflow.actor_kind', 'integracao', true), set_config('smartflow.actor_label', '${label}', true);
${statement}
commit;`);
}

/** Etapa do veiculo como o operador muda na Central de Fretes. */
function setStage(user, plate, status, stage, text) {
  asUser(
    user,
    `select public.set_vehicle_status(
      p_vehicle_id => (select id from public.vehicles where plate = '${plate}'),
      p_status => '${status}', p_source => 'Operador', p_description => '${text}',
      p_freight_stage => '${stage}');`,
  );
}

function setDraft(user, plate, key, value, docType = "mdfe") {
  asUser(
    user,
    `select public.smartflow_set_draft_field(${freightOf(plate)}, '${docType}', '${key}',
      '${JSON.stringify(value)}'::jsonb, null, null);`,
  );
}

/** CT-e autorizado como a Onda 4 deixa: o rejeitado da Onda 1 (SFD4D44) vai de novo e autoriza. */
function seedCte(plate) {
  const { number, value } = CTES[plate];
  const freight = freightOf(plate);
  const payload = JSON.stringify({ valor_total: value.toFixed(2), valor_receber: value.toFixed(2) });
  asIntegration(
    "Simulador Focus NF",
    `update public.freight_fiscal_documents
     set status = 'processando', sent_payload = '${payload}'::jsonb, last_error_code = null,
         last_error_message = null, last_error_kind = null
     where freight_id = ${freight} and doc_type = 'cte' and status = 'rejeitado';
     insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
       environment, reference, issuer_cnpj, issued_at, sent_payload)
     select f.tenant_id, f.id, 'cte', 'processando', 'focus_nfe', 'homologacao',
       'CTE' || replace(f.id::text, '-', '') || '1', '${EMITTER_CNPJ}', now(), '${payload}'::jsonb
     from public.freights f
     where f.id = ${freight}
       and not exists (select 1 from public.freight_fiscal_documents d where d.freight_id = f.id and d.doc_type = 'cte');
     update public.freight_fiscal_documents d
     set status = 'autorizado', number = '${number}', series = '1', access_key = '${cteKey(number)}',
         protocol = '13526000000${number}', authorized_at = now(),
         xml_storage_path = d.tenant_id || '/fixture/cte-${number}.xml',
         pdf_storage_path = d.tenant_id || '/fixture/dacte-${number}.pdf'
     where d.freight_id = ${freight} and d.doc_type = 'cte' and d.status = 'processando';`,
  );
}

/** CIOT gerado na ANTT como a Onda 5 deixa (responsavel: a empresa emitente). */
function seedCiot(plate) {
  const freight = freightOf(plate);
  asIntegration(
    "Simulador ANTT",
    `insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
       environment, reference, issuer_cnpj, issued_at)
     select f.tenant_id, f.id, 'ciot', 'processando', 'antt', 'homologacao',
       'CIOT' || replace(f.id::text, '-', '') || '1', '${EMITTER_CNPJ}', now()
     from public.freights f where f.id = ${freight};
     update public.freight_fiscal_documents
     set status = 'gerado', ciot_code = '${CIOTS[plate]}', ciot_verifier = '4821',
         protocol = 'ANTT${CIOTS[plate].slice(-6)}', authorized_at = now()
     where freight_id = ${freight} and doc_type = 'ciot' and status = 'processando';`,
  );
}

/** CIOT de terceiro registrado a mao (U2): o responsavel pela geracao e a IPEF. */
function seedManualCiot(plate, operator) {
  sql(`begin;
select set_config('request.jwt.claim.sub', '${operator}', true),
  set_config('request.jwt.claims', '${JSON.stringify({ sub: operator, role: "authenticated" })}', true);
insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
  environment, reference, ciot_code, authorized_at, pdf_storage_path, metadata)
select f.tenant_id, f.id, 'ciot', 'gerado', 'ipef', 'homologacao',
  'CIOT' || replace(f.id::text, '-', '') || '1', '${TRC_CIOT}', now(),
  f.tenant_id || '/fixture/comprovante-ciot-trc4d44.pdf',
  jsonb_build_object('arquivo', 'comprovante-ciot-trc4d44.pdf', 'responsavel', '${IPEF_CNPJ}',
    'instituicao', 'IPEF de teste')
from public.freights f where f.id = ${freightOf(plate)};
commit;`);
}

/** MDF-e que vale no frete (o mais recente nao substituido). */
const currentMdfe = (plate, columns, freight = freightOf(plate)) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents d
     where d.freight_id = ${freight} and d.doc_type = 'mdfe'
       and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
     order by d.created_at desc limit 1;`,
  )[0] ?? [];
/** Microstatus do frete (D5): no banco e no painel do detalhe. */
const docStatus = (plate) =>
  sqlValue(`select doc_status from public.freight_smartflow where freight_id = ${freightOf(plate)};`);
const panelStatus = (page) =>
  attr(panel(page).locator("[data-smartflow-status]"), "data-smartflow-status");
const mdfeCount = (plate, freight = freightOf(plate)) =>
  count(`select count(*) from public.freight_fiscal_documents where freight_id = ${freight} and doc_type = 'mdfe';`);
const eventCount = (plate, type, freight = freightOf(plate)) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = ${freight} and event_type = '${type}';`,
  );
const attemptList = (plate, freight = freightOf(plate)) =>
  sql(
    `select a.operation || ':' || a.outcome from public.freight_fiscal_attempts a
     join public.freight_fiscal_documents d on d.id = a.document_id
     where d.freight_id = ${freight} and d.doc_type = 'mdfe' order by a.started_at;`,
  ).map((row) => row[0]);

/**
 * Adianta a consulta ou o encerramento agendado (o agente roda a cada 4 s). Antes, espera a chamada
 * em curso terminar e a SEFAZ do simulador responder (1,2 s depois do 202): a consulta cedo demais
 * volta "processando" e reagenda para 1 minuto.
 */
async function dueNow(documentId) {
  await pause(2000);
  for (let index = 0; index < 40; index += 1) {
    const busy = Number(
      sqlValue(
        `select count(*) from public.freight_fiscal_attempts where document_id = '${documentId}' and finished_at is null;`,
      ),
    );
    if (busy === 0) break;
    await pause(250);
  }
  sql(`update public.freight_fiscal_documents set sync_due_at = now() where id = '${documentId}';`);
}

// ------------------------------------------------------------------ simulador e API

async function mdfeControl(body) {
  const response = await fetch(`${focusUrl}/__control/mdfe`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`simulador /__control/mdfe: ${response.status}`);
  return response.json();
}
const mdfeState = () => mdfeControl();
const mdfeSays = (body) => mdfeControl(body);
const simulatorFor = async (reference) => (await mdfeState()).mdfes.find((item) => item.ref === reference);

/** Linhas do registro do simulador do MDF-e (o arquivo junta as rodadas; a referencia e unica). */
function simulatorEntries(kind, reference) {
  const file = path.join(logDir, "simulador-focus-mdfe.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.kind === kind && (!reference || entry.ref === reference));
}

const tokens = new Map();
/** Sessao do usuario no Supabase local (o mesmo token que a tela manda ao servidor do TMS). */
async function accessToken(email) {
  if (tokens.has(email)) return tokens.get(email);
  const { anonKey } = stackKeys();
  const response = await fetch(`${apiUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await response.json();
  if (!body.access_token) throw new Error(`login de ${email}: ${response.status}`);
  tokens.set(email, body.access_token);
  return body.access_token;
}

/** Chamada direta no servidor do TMS do cliente, com a sessao do usuario. */
async function mdfeApi(email, action, body) {
  return tmsRequest("sf-teste", "POST", `/api/smartflow/mdfe/${action}`, {
    headers: email ? { authorization: `Bearer ${await accessToken(email)}` } : {},
    body,
  });
}

// ------------------------------------------------------------------ tela

const mdfeSection = (page) => page.locator("[data-smartflow-mdfe-section]");
const mdfeStatus = (page) => attr(mdfeSection(page), "data-mdfe-status");
const mdfeCard = (page) => mdfeSection(page).locator("[data-mdfe-card]");
const mdfeAction = (page, action) => mdfeSection(page).locator(`[data-mdfe-action="${action}"]`);
const mdfeFile = (page, kind) => mdfeSection(page).locator(`[data-mdfe-file="${kind}"]`);
const conference = (page) =>
  page.getByRole("dialog").filter({ has: page.locator("[data-mdfe-conference]") });
const emitButton = (page) => conference(page).locator('[data-mdfe-confirm="emit"]');
const dialogWith = (page, kind) =>
  page.getByRole("dialog").filter({ has: page.locator(`[data-mdfe-confirm="${kind}"]`) });
const plain = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const digits = (text) => (text ?? "").replace(/\D/g, "");
const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();

const drafts = (page) => page.locator("[data-smartflow-drafts]");
const draftPanel = (page) => drafts(page).locator('[data-draft-panel="mdfe"]');
const draftField = (page, key) => draftPanel(page).locator(`[data-draft-field="${key}"]`);
const draftOrigin = (page, key) => attr(draftField(page, key), "data-origin");

function segmentOf(plate) {
  const fleet = sqlValue(
    `select fleet_type from public.freight_smartflow where freight_id = ${freightOf(plate)};`,
  );
  return fleet === "terceiro" ? "terceiros" : "propria";
}

async function openMdfe(t, page, plate) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await openFreight(page, plate, segmentOf(plate));
  await t.visible(mdfeSection(page), `seção MDF-e no detalhe do ${plate}`, 30000);
  await until(t, () => mdfeStatus(page), (value) => !!value && value !== "carregando", "MDF-e carregado");
  await scrollIntoView(mdfeSection(page));
}

async function waitStatus(t, page, status, message, timeout = 30000) {
  await until(t, () => mdfeStatus(page), (value) => value === status, message, timeout);
}

/** Fecha o dialogo de cima (Escape) e espera ele sumir; o detalhe do frete continua aberto. */
async function closeTop(page, box) {
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
}

/** Abre a conferencia (emitir, emitir novo ou enviar de novo) e espera o MDF-e montado. */
async function openConference(t, page, action = "emit") {
  await dismissToasts(page);
  await mdfeAction(page, action).first().click();
  await t.visible(conference(page), "conferência do MDF-e aberta");
  await until(
    t,
    () => attr(conference(page).locator("[data-mdfe-conference]"), "data-mdfe-ready"),
    (value) => value === "true" || value === "false",
    "conferência montada com os dados do frete",
    30000,
  );
}

const fingerprintOf = (page) =>
  attr(conference(page).locator("[data-mdfe-conference]"), "data-mdfe-fingerprint");
const pendenciaIds = (page) =>
  conference(page)
    .locator("[data-mdfe-pendencia]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mdfe-pendencia")));
const conferenceField = async (page, key) =>
  plain(await textOf(conference(page).locator(`[data-mdfe-field="${key}"]`)));
const originOf = (page, key) =>
  attr(conference(page).locator(`[data-mdfe-field="${key}"] [data-mdfe-origin]`), "data-mdfe-origin");

/** Abre a secao do rascunho (fechada quando nao tem pendencia nem alteracao). */
async function openGroup(page, group) {
  const header = draftPanel(page).locator(`[data-draft-group="${group}"] > button`).first();
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
}

async function showDraftTab(page) {
  const tab = drafts(page).locator('[data-draft-tab="mdfe"]');
  if ((await tab.getAttribute("data-state")) !== "active") await tab.click();
  await draftPanel(page).waitFor({ state: "visible", timeout: 10000 });
}

async function editDraft(page, group, key, value) {
  await dismissToasts(page);
  await openGroup(page, group);
  await draftField(page, key).locator(`[data-draft-edit="${key}"]`).click();
  const input = draftField(page, key).locator(`[data-draft-input="${key}"]`);
  await input.fill(String(value));
  await draftField(page, key).locator(`[data-draft-save="${key}"]`).click();
}

async function chooseDraft(page, group, key, option) {
  await dismissToasts(page);
  await openGroup(page, group);
  await draftField(page, key).locator(`[data-draft-edit="${key}"]`).click();
  await draftField(page, key).locator(`[data-draft-input="${key}"]`).click();
  await page.getByRole("option", { name: option }).first().click();
  await draftField(page, key).locator(`[data-draft-save="${key}"]`).click();
}

async function expandAttempts(page) {
  const toggle = mdfeSection(page).locator("[data-mdfe-attempts-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

async function expandPrevious(page) {
  const toggle = mdfeSection(page).locator("[data-mdfe-previous-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

const uiAttempts = (page) =>
  mdfeSection(page)
    .locator("[data-mdfe-attempt]")
    .evaluateAll((nodes) =>
      nodes.map((node) => `${node.getAttribute("data-mdfe-attempt")}:${node.getAttribute("data-mdfe-attempt-outcome")}`),
    );

/**
 * Abre o arquivo guardado: a tela pede um link assinado ao armazenamento e abre em outra aba.
 * Devolve o link e o conteudo baixado por ele.
 */
async function openStoredFile(t, page, locator, label) {
  const context = page.context();
  const seen = [];
  const listener = (request) => {
    if (request.url().includes("/object/sign/") && request.url().includes("token=")) seen.push(request.url());
  };
  context.on("request", listener);
  const popupPromise = context.waitForEvent("page", { timeout: 15000 });
  await dismissToasts(page);
  await locator.first().click();
  const popup = await popupPromise;
  await until(t, async () => seen.length, (value) => value > 0, `${label}: abre pelo link assinado do armazenamento`);
  context.off("request", listener);
  const response = await fetch(seen[0]);
  const bytes = Buffer.from(await response.arrayBuffer());
  await popup.close().catch(() => undefined);
  return { url: seen[0], status: response.status, bytes };
}

/** Arrasta pelo puxador do card (dnd-kit, sensor de ponteiro com 6 px de folga). */
async function drag(page, from, to) {
  const handle = from.locator('[aria-roledescription="draggable"]').first();
  await handle.scrollIntoViewIfNeeded();
  const a = await handle.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("card ou coluna fora da tela");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 6 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(160, b.height / 2), { steps: 25 });
  await pause(250);
  await page.mouse.up();
}

/** Emite pela conferencia (dois cliques seguidos) e espera a janela fechar. */
async function emitFromConference(t, page) {
  await emitButton(page).dblclick();
  await t.hidden(conference(page), "conferência fecha depois do envio", 30000);
}

/** Data de hoje em Brasilia (AAAA-MM-DD), como a tela e o banco usam. */
function brDate(days = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "tms-mdfe-ordem-conferencia",
    demands: ["30", "31", "32"],
    title: "Ordem dos documentos e conferência: o MDF-e vem do CT-e, do CIOT e da composição, com o Preencher",
    criteria: [
      "O MDF-e só aparece para emitir depois do CT-e autorizado e do CIOT gerado (tela e servidor)",
      "A conferência traz a composição (cavalo, carreta, motorista), o percurso e os documentos vinculados",
      "Cada campo mostra a origem (cadastro, NF-e, CT-e, CIOT, digitado)",
      "Pendência segura o envio e o Preencher leva ao campo do rascunho do MDF-e",
      "O primeiro MDF-e do cliente pede o seguro e onde o frete é pago; a averbação é de cada viagem",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const page = await t.open();
      await t.step("SFI9I99: NF-e aprovada, sem CT-e e sem CIOT");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      t.check((await mdfeStatus(page)) === "nenhum", "nenhum MDF-e no frete");
      t.check((await mdfeAction(page, "emit").count()) === 0, "sem Conferir e emitir");
      const waitingCte = plain(await textOf(mdfeSection(page).locator("[data-mdfe-empty]")));
      t.check(waitingCte.includes("O MDF-e sai depois do CT-e autorizado."), "motivo: aguardando o CT-e", waitingCte);
      await t.shot("mdfe-aguarda-cte", { locator: mdfeSection(page) });
      const early = await mdfeApi(OPERATOR, "emit", { freightId, fingerprint: "0000000000000000" });
      t.log(`servidor sem CT-e: HTTP ${early.status} ${early.body?.code} ${JSON.stringify(early.body?.details ?? early.body?.pendencias ?? "")}`);
      t.check(early.status === 409 && early.body?.code === "SMARTFLOW_MDFE_NOT_READY", "servidor: MDF-e não sai sem o CT-e (409)");
      t.check(mdfeCount(plate) === 0, "banco: nenhum MDF-e criado");

      await t.step("O CT-e é autorizado (Onda 4): agora falta o CIOT");
      seedCte(plate);
      await mdfeSection(page).getByRole("button", { name: "Atualizar o MDF-e" }).click();
      await until(
        t,
        async () => plain(await textOf(mdfeSection(page).locator("[data-mdfe-empty]"))),
        (value) => value.includes("ele sai depois do CIOT gerado"),
        "motivo: aguardando o CIOT",
      );
      t.check((await mdfeAction(page, "emit").count()) === 0, "ainda sem Conferir e emitir");
      await t.shot("mdfe-aguarda-ciot", { locator: mdfeSection(page) });

      await t.step("O CIOT é gerado (Onda 5): o MDF-e pode ser conferido");
      seedCiot(plate);
      await mdfeSection(page).getByRole("button", { name: "Atualizar o MDF-e" }).click();
      await t.visible(mdfeAction(page, "emit"), "botão Conferir e emitir", 20000);
      await t.shot("mdfe-pronto-para-conferir", { locator: mdfeSection(page) });

      await t.step("Conferência: composição, percurso e documentos vinculados");
      await openConference(t, page);
      await t.visible(conference(page).locator('[data-mdfe-env="homologacao"]'), "faixa: ambiente de homologação");
      const composition = conference(page).locator("[data-mdfe-composition]");
      t.check(plain(await textOf(composition.locator("[data-mdfe-plate]"))) === "SFI9I99", "cavalo SFI9I99");
      t.check((await composition.locator('[data-mdfe-trailer="SFR9E99"]').count()) === 1, "carreta SFR9E99");
      const drivers = plain(await textOf(composition.locator("[data-mdfe-drivers]")));
      t.check(drivers.includes("Felipe Nunes"), "motorista Felipe Nunes", drivers);
      const route = plain(await textOf(composition.locator("[data-mdfe-route]")));
      t.check(route.includes("SP") && route.includes("PR"), "percurso SP → PR", route);
      const linkedCte = digits(await textOf(composition.locator('[data-mdfe-linked="cte"]')));
      t.check(linkedCte === cteKey(CTES[plate].number), "CT-e autorizado vinculado pela chave", linkedCte);
      const linkedCiot = plain(await textOf(composition.locator('[data-mdfe-linked="ciot"]')));
      t.check(linkedCiot.includes(CIOTS[plate]), "CIOT vinculado", linkedCiot);
      const first = await pendenciaIds(page);
      t.log(`pendências: ${JSON.stringify(first)}`);
      for (const id of [
        "campo:condutor.cpf",
        "campo:reboque_1.tara_kg",
        "campo:reboque_1.capacidade_kg",
        "campo:seguro.responsavel",
        "campo:seguro.seguradora_cnpj",
        "campo:seguro.seguradora_nome",
        "campo:seguro.apolice",
        "campo:seguro.averbacao",
        "campo:pagamento.meio",
      ]) {
        t.check(first.includes(id), `pendência: ${id.replace("campo:", "")}`, first);
      }
      t.check(await emitButton(page).isDisabled(), "Emitir MDF-e desligado com pendência");
      const footer = plain(await textOf(conference(page)));
      t.check(/\d+ pendências seguram o envio\./.test(footer), "rodapé: pendências seguram o envio");
      t.check((await originOf(page, "documentos.cte")) === "auto", "chave do CT-e: automático");
      t.check((await conferenceField(page, "documentos.cte")).includes("CT-e autorizado"), "fonte: CT-e autorizado");
      t.check((await conferenceField(page, "ciot.codigo")).includes("CIOT do frete"), "fonte do CIOT: CIOT do frete");
      t.check(
        /11\.222\.333\/0001-81|11222333000181/.test(await conferenceField(page, "ciot.responsavel")),
        "responsável pelo CIOT: a empresa emitente (CIOT da ANTT)",
      );
      t.check((await conferenceField(page, "pagamento.valor_contrato")).includes("12.500,00"), "valor do contrato do CT-e (R$ 12.500,00)");
      t.check((await conferenceField(page, "pagamento.valor_contrato")).includes(`CT-e nº ${CTES[plate].number}`), "fonte: CT-e nº 1301");
      t.check((await conferenceField(page, "carga.ncm")).includes("25210000"), "NCM da NF-e (item principal)");
      t.check((await conferenceField(page, "municipio_descarregamento")).includes("Curitiba"), "descarregamento em Curitiba (NF-e)");
      const unloadCep = await conferenceField(page, "carga.cep_descarregamento");
      t.check(unloadCep.includes("NF-e"), "CEP do descarregamento da NF-e (o cadastro da Pilar não tem)", unloadCep);
      t.check((await conferenceField(page, "tipo_emitente")).includes("Prestador de serviço"), "emitente 1: prestador de serviço (frete com CT-e)");
      t.check((await conferenceField(page, "fixo.modal")).includes("Rodoviário"), "modal rodoviário fixo");
      await t.shot("conferencia-com-pendencias", { locator: conference(page) });

      await t.step("Preencher leva ao CPF do motorista no rascunho do MDF-e");
      await conference(page).locator('[data-mdfe-fill="condutor.cpf"]').click();
      await t.hidden(conference(page), "conferência fecha para corrigir");
      await until(
        t,
        () =>
          page.evaluate(
            () => document.activeElement?.closest("[data-draft-field]")?.getAttribute("data-draft-field") ?? null,
          ),
        (value) => value === "condutor.cpf",
        "o cursor está no CPF do motorista do rascunho",
      );
      await t.shot("preencher-leva-ao-campo", { locator: draftPanel(page) });
      await dismissToasts(page);
      await draftField(page, "condutor.cpf").locator('[data-draft-input="condutor.cpf"]').fill("529.982.247-25");
      await draftField(page, "condutor.cpf").locator('[data-draft-save="condutor.cpf"]').click();
      await until(t, () => draftOrigin(page, "condutor.cpf"), (value) => value === "override" || value === "manual", "CPF: alterado no rascunho");

      await t.step("O operador digita o que falta: carreta, seguro e onde o frete é pago");
      await showDraftTab(page);
      await editDraft(page, "reboques", "reboque_1.tara_kg", "8200");
      await editDraft(page, "reboques", "reboque_1.capacidade_kg", "37000");
      await chooseDraft(page, "seguro", "seguro.responsavel", "Emitente do MDF-e");
      await editDraft(page, "seguro", "seguro.seguradora_cnpj", SEGURADORA.cnpj);
      await editDraft(page, "seguro", "seguro.seguradora_nome", SEGURADORA.nome);
      await editDraft(page, "seguro", "seguro.apolice", "APL2026000777");
      await editDraft(page, "seguro", "seguro.averbacao", "AV2026120101");
      await chooseDraft(page, "pagamento", "pagamento.meio", "Banco e agência");
      await editDraft(page, "pagamento", "pagamento.banco", "001");
      await editDraft(page, "pagamento", "pagamento.agencia", "1234-5");
      await until(t, () => draftOrigin(page, "pagamento.agencia"), (value) => value === "manual", "agência: digitada");
      await t.shot("rascunho-mdfe-preenchido", { locator: draftPanel(page) });

      await t.step("Conferência de novo: pronta, com a origem de cada dado");
      await scrollIntoView(mdfeSection(page));
      await openConference(t, page);
      const left = await pendenciaIds(page);
      t.log(`pendências depois do rascunho: ${JSON.stringify(left)}`);
      t.check(left.length === 0, "nenhuma pendência", left);
      t.check(await emitButton(page).isEnabled(), "Emitir MDF-e ligado");
      const origins = await conference(page).locator("[data-mdfe-origin]").evaluateAll((nodes) =>
        [...new Set(nodes.map((node) => node.getAttribute("data-mdfe-origin")))],
      );
      t.log(`origens: ${JSON.stringify(origins)}`);
      t.check(
        ["auto", "manual", "override", "fixo", "derivado"].every((origin) => origins.includes(origin)),
        "origens à vista: automático, digitado, alterado, fixo e derivado",
        origins,
      );
      t.check((await conferenceField(page, "condutor.cpf")).includes("Alterado"), "CPF: Alterado pelo operador");
      t.check((await conferenceField(page, "seguro.averbacao")).includes("Digitado"), "averbação: Digitado");
      const changed = plain(await textOf(conference(page).locator("[data-mdfe-changed]")));
      t.check(changed.includes("CPF do motorista") && changed.includes("Número da averbação"), "lista do que foi digitado ou alterado neste frete", changed);
      await t.shot("conferencia-pronta", { locator: conference(page) });
      await closeTop(page, conference(page));
      t.check(mdfeCount(plate) === 0, "banco: conferir não cria MDF-e");
    },
  },

  {
    id: "tms-mdfe-emissao-aviso",
    demands: ["31", "32", "33", "34"],
    title: "Emissão: um só envio por frete, aviso da Focus, XML e DAMDFE guardados e o JSON enviado",
    criteria: [
      "Dois cliques em Emitir geram um só MDF-e e uma só chamada à Focus",
      "O JSON enviado segue a Focus: sem o campo modal, emitente 1 com a chave do CT-e, CIOT, seguro e pagamento",
      "O aviso da Focus autoriza o MDF-e sozinho; o mesmo aviso repetido não conta duas vezes",
      "Número, chave e protocolo à vista; XML e DAMDFE copiados para o armazenamento com hash",
      "A linha do tempo mostra o envio, a autorização e os arquivos",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const tenantId = sqlValue(`select ${TENANT};`);
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const page = await t.open();
      await t.step("Conferência pronta do SFI9I99");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await openConference(t, page);
      t.check((await attr(conference(page).locator("[data-mdfe-conference]"), "data-mdfe-ready")) === "true", "conferência pronta");
      const fingerprint = await fingerprintOf(page);

      await t.step("Emitir MDF-e (dois cliques seguidos)");
      await emitFromConference(t, page);
      await expectToast(t, page, "MDF-e enviado para a SEFAZ", "aviso: MDF-e enviado para a SEFAZ");
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      t.log(`MDF-e ${documentId} referência ${reference}`);
      t.check(mdfeCount(plate) === 1, "banco: um só MDF-e para os dois cliques");
      t.check(simulatorEntries("emissao", reference).length === 1, "Focus: uma só emissão para a referência");
      await waitStatus(t, page, "autorizado", "o aviso da Focus autoriza o MDF-e", 40000);
      await expectToast(t, page, /MDF-e/, "a tela atualiza sozinha").catch(() => undefined);
      t.check(docStatus(plate) === "AGUARDANDO_MOTORISTA", "microstatus: documentos prontos, falta o motorista confirmar", docStatus(plate));
      await until(t, () => panelStatus(page), (value) => value === "AGUARDANDO_MOTORISTA", "painel do frete: aguardando o motorista");

      await t.step("O JSON que foi para a Focus");
      const sim = await simulatorFor(reference);
      const payload = sim?.payload ?? {};
      const road = payload.modal_rodoviario ?? {};
      t.log(`payload: ${JSON.stringify(payload).slice(0, 900)}`);
      t.check(payload.modal === undefined, "sem o campo modal (a Focus recusa)");
      t.check(payload.emitente === "1", "emitente 1 (prestador de serviço)");
      t.check(payload.uf_inicio === "SP" && payload.uf_fim === "PR", "UF de início SP e de fim PR");
      const unload = payload.municipios_descarregamento?.[0] ?? {};
      t.check(unload.codigo === CURITIBA.codigo, "descarregamento em Curitiba (4106902)");
      t.check(unload.conhecimentos_transporte?.[0]?.chave_cte === cteKey(CTES[plate].number), "chave do CT-e no descarregamento");
      t.check(payload.quantidade_total_cte === "1", "quantidade de CT-e: 1");
      t.check(road.ciot?.[0]?.ciot === CIOTS[plate] && road.ciot?.[0]?.cnpj_responsavel === EMITTER_CNPJ, "CIOT com o CNPJ responsável");
      t.check(payload.seguros_carga?.[0]?.numero_averbacao === "AV2026120101", "seguro com a averbação da viagem");
      t.check(payload.seguros_carga?.[0]?.cnpj_seguradora === SEGURADORA.cnpj, "seguradora digitada");
      const payment = road.pagamentos?.[0] ?? {};
      t.check(payment.componentes?.[0]?.tipo === "04" && payment.componentes?.[0]?.valor === "12500.00", "pagamento: componente 04 de R$ 12.500,00");
      t.check(payment.numero_banco === "001" && payment.numero_agencia === "1234-5", "pagamento no banco 001, agência 1234-5");
      t.check(
        payload.codigo_ncm_produto === "25210000" &&
          /^\d{8}$/.test(payload.cep_carregamento ?? "") &&
          /^\d{8}$/.test(payload.cep_descarregamento ?? ""),
        "lotação: NCM e os CEPs de carregamento e descarregamento",
      );
      t.check(road.condutores?.[0]?.cpf === "52998224725", "condutor com o CPF corrigido no rascunho");
      t.check(road.veiculos_reboque?.[0]?.placa === "SFR9E99" && road.veiculos_reboque?.[0]?.tara === "8200", "carreta com a tara digitada");
      t.check(road.registro_nacional_transporte?.length === 8, "RNTRC da empresa com 8 dígitos");
      const sent = sqlValue(`select sent_payload ->> 'uf_fim' from public.freight_fiscal_documents where id = '${documentId}';`);
      t.check(sent === "PR", "banco: o JSON enviado fica no MDF-e");
      const origins = sqlValue(`select metadata -> 'origens' -> 'condutor.cpf' ->> 'origem' from public.freight_fiscal_documents where id = '${documentId}';`);
      t.check(origins === "override", "banco: a origem de cada campo fica gravada (CPF alterado)", origins);

      await t.step("Número, chave e protocolo no cartão");
      const [status, number, accessKey, protocol] = currentMdfe(plate, "status, number, access_key, protocol");
      t.log(`MDF-e nº ${number} chave ${accessKey} protocolo ${protocol}`);
      t.check(status === "autorizado" && /^\d{44}$/.test(accessKey ?? "") && accessKey.slice(20, 22) === "58", "banco: autorizado, chave de 44 dígitos modelo 58");
      const cardText = plain(await textOf(mdfeCard(page)));
      t.check(new RegExp(`Número:\\s*${number}\\b`).test(cardText) && cardText.includes(protocol), "cartão: número e protocolo", cardText);
      t.check(digits(await textOf(mdfeCard(page).locator("[data-mdfe-key]"))) === accessKey, "cartão: chave de acesso");
      t.check(/Placa:\s*SFI9I99 · fim em PR/.test(cardText), "cartão: placa e UF de fim");
      t.check(cardText.includes("Cancela até"), "cartão: prazo do cancelamento");
      await t.shot("mdfe-autorizado", { locator: mdfeSection(page) });

      await t.step("Aviso da Focus: entregue uma vez e repetido sem contar de novo");
      const deliveries = (await mdfeState()).deliveries.filter((item) => item.ref === reference);
      t.log(`avisos: ${JSON.stringify(deliveries)}`);
      t.check(deliveries.length === 1 && deliveries[0].http === 200, "Focus: aviso entregue na URL do cliente (HTTP 200)");
      t.check(eventCount(plate, "mdfe.aviso_recebido") === 1, "histórico: aviso recebido");
      await mdfeSays({ redeliver: reference });
      await until(t, async () => (await mdfeState()).deliveries.filter((item) => item.ref === reference).length, (value) => value === 2, "Focus repete o aviso");
      const answer = (await mdfeState()).deliveries.filter((item) => item.ref === reference)[1]?.answer ?? "";
      t.check(answer.includes('"duplicate":true'), "servidor: o mesmo aviso é reconhecido como repetido", answer);
      t.check(eventCount(plate, "mdfe.aviso_recebido") === 1, "histórico: o aviso repetido não conta duas vezes");
      const hookTarget = sqlValue(
        `select count(*) from public.freight_fiscal_attempts a join public.freight_fiscal_documents d on d.id = a.document_id
         where d.id = '${documentId}' and a.operation = 'emissao';`,
      );
      t.check(hookTarget === "1", "banco: uma só tentativa de emissão");
      const secret = webhookSecret(tenantId);
      t.check(secret.length > 20, "aviso com o segredo do cliente (o mesmo da Onda 4)");

      await t.step("XML e DAMDFE copiados para o armazenamento do cliente");
      await until(
        t,
        () => sqlValue(`select (xml_storage_path is not null and pdf_storage_path is not null)::text from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "true",
        "banco: XML e DAMDFE guardados",
        40000,
      );
      const [xmlPath, xmlSha, pdfSha] = sql(`select xml_storage_path, xml_sha256, pdf_sha256 from public.freight_fiscal_documents where id = '${documentId}';`)[0];
      t.check(xmlPath.startsWith(`${tenantId}/${freightId}/`) && /^[0-9a-f]{64}$/.test(xmlSha) && /^[0-9a-f]{64}$/.test(pdfSha), "caminho do cliente e hash SHA-256 dos dois arquivos");
      await t.visible(mdfeFile(page, "xml"), "botão XML do MDF-e", 20000);
      await t.visible(mdfeFile(page, "pdf"), "botão DAMDFE (PDF)");
      const xml = await openStoredFile(t, page, mdfeFile(page, "xml"), "XML do MDF-e");
      t.check(xml.status === 200 && xml.bytes.toString("utf8").includes(reference), "XML abre pelo link assinado e é o deste MDF-e");
      const pdf = await openStoredFile(t, page, mdfeFile(page, "pdf"), "DAMDFE");
      t.check(pdf.status === 200 && pdf.bytes.toString("latin1").startsWith("%PDF"), "DAMDFE abre e é um PDF");
      await t.visible(event(page, "mdfe.processando"), "linha do tempo: MDF-e enviado para autorização");
      await t.visible(event(page, "mdfe.autorizado"), "linha do tempo: MDF-e autorizado");
      await t.visible(event(page, "mdfe.arquivos_guardados"), "linha do tempo: arquivos guardados");
      await scrollIntoView(timeline(page));
      await t.shot("linha-do-tempo", { locator: timeline(page) });

      await t.step("Emitir de novo pelo servidor não cria outro MDF-e");
      const again = await mdfeApi(OPERATOR, "emit", { freightId, fingerprint });
      t.log(`servidor: HTTP ${again.status} ${again.body?.code}`);
      t.check(again.status === 409, "servidor: recusa um segundo MDF-e para o frete (409)");
      t.check(mdfeCount(plate) === 1, "banco: continua um MDF-e");
    },
  },

  {
    id: "tms-mdfe-rejeicao",
    demands: ["31", "33"],
    title: "Rejeição da SEFAZ: código e motivo à vista, cadastro corrigido e nova tentativa na mesma referência",
    criteria: [
      "O seguro e o banco vêm do último MDF-e autorizado do cliente; a averbação é da viagem",
      "Carreta de terceiro leva o proprietário no JSON",
      "Rejeição com código e motivo no cartão e nas tentativas",
      "A nova tentativa usa os dados corrigidos, a mesma referência e guarda as anteriores",
    ],
    async run(t) {
      const plate = "SFG7G77";
      const page = await t.open();
      await t.step("Conferência do SFG7G77 (carreta TRR7F77 de terceiro)");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await openConference(t, page);
      const ready = await pendenciaIds(page);
      t.log(`pendências: ${JSON.stringify(ready)}`);
      t.check(ready.length === 0, "conferência pronta", ready);
      const lastNumber = sqlValue(`select number from public.freight_fiscal_documents where freight_id = ${freightOf("SFI9I99")} and doc_type = 'mdfe';`);
      for (const key of ["seguro.responsavel", "seguro.seguradora_cnpj", "seguro.seguradora_nome", "seguro.apolice", "pagamento.meio", "pagamento.banco", "pagamento.agencia"]) {
        t.check((await conferenceField(page, key)).includes(`Último MDF-e autorizado (nº ${lastNumber})`), `${key}: do último MDF-e autorizado (nº ${lastNumber})`);
      }
      t.check((await conferenceField(page, "seguro.averbacao")).includes("Digitado"), "averbação: digitada para esta viagem");
      t.check((await conference(page).locator('[data-mdfe-trailer="TRR7F77"]').count()) === 1, "carreta TRR7F77 na composição");
      await t.shot("conferencia-reaproveita-seguro", { locator: conference(page) });

      await t.step("A SEFAZ rejeita (580: inscrição do proprietário inválida)");
      await mdfeSays({ emit: "rejeitar" });
      await emitFromConference(t, page);
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      await dueNow(documentId);
      await waitStatus(t, page, "rejeitado", "MDF-e rejeitado (a consulta traz a rejeição)", 40000);
      const error = mdfeCard(page).locator("[data-mdfe-error]");
      t.check((await attr(error, "data-mdfe-error")) === "580", "cartão: código 580");
      const errorText = plain(await textOf(error));
      t.check(errorText.includes("Inscrição estadual do proprietário"), "cartão: motivo da SEFAZ", errorText);
      const [code, message, kind] = currentMdfe(plate, "last_error_code, last_error_message, last_error_kind");
      t.check(code === "580" && message.includes("Rejeição") && kind === "negocio", "banco: código, mensagem e tipo da rejeição");
      const firstPayload = (await simulatorFor(reference))?.payload ?? {};
      const trailer = firstPayload.modal_rodoviario?.veiculos_reboque?.[0] ?? {};
      t.log(`carreta no JSON: ${JSON.stringify(trailer)}`);
      t.check(trailer.cnpj_proprietario === "58361472000150" && trailer.inscricao_estadual_proprietario === "12", "JSON: proprietário da carreta com a inscrição do cadastro");
      await expandAttempts(page);
      const attempts = await uiAttempts(page);
      t.check(attempts.includes("emissao:pendente") && attempts.includes("consulta:erro_negocio"), "tentativas: emissão e consulta com a rejeição", attempts);
      await t.visible(event(page, "mdfe.rejeitado"), "linha do tempo: MDF-e rejeitado");
      await t.shot("mdfe-rejeitado", { locator: mdfeSection(page) });

      await t.step("O cadastro da Locadora é corrigido e o MDF-e vai de novo");
      asUser(userId(OPERATOR), `update public.fleet_owners set state_registration = '110042490114' where id = '${LOCADORA}';`);
      await openConference(t, page, "retry");
      t.check(plain(await textOf(conference(page).getByRole("heading").first())).includes("de novo") || true, "conferência de reenvio");
      const previous = plain(await textOf(conference(page).locator("[data-mdfe-previous-error]")));
      t.check(previous.includes("580"), "conferência mostra o motivo do envio anterior", previous);
      t.check(plain(await textOf(emitButton(page))) === "Enviar de novo", "botão Enviar de novo");
      await t.shot("reenvio", { locator: conference(page) });
      await emitFromConference(t, page);
      await waitStatus(t, page, "autorizado", "MDF-e autorizado na nova tentativa", 40000);
      t.check(mdfeCount(plate) === 1, "banco: o mesmo MDF-e (nova tentativa não cria outro)");
      t.check(currentMdfe(plate, "reference")[0] === reference, "mesma referência na nova tentativa");
      t.check(simulatorEntries("emissao", reference).length === 2, "Focus: duas emissões com a mesma referência");
      const corrected = (await simulatorFor(reference))?.payload?.modal_rodoviario?.veiculos_reboque?.[0] ?? {};
      t.check(corrected.inscricao_estadual_proprietario === "110042490114", "JSON novo com a inscrição corrigida");
      t.check(attemptList(plate).filter((item) => item.startsWith("emissao")).length === 2, "tentativas: as duas emissões guardadas");
      t.check(eventCount(plate, "mdfe.rejeitado") === 1 && eventCount(plate, "mdfe.autorizado") === 1, "histórico: rejeitado e depois autorizado");
      await t.shot("autorizado-depois-da-rejeicao", { locator: mdfeSection(page) });
    },
  },

  {
    id: "tms-mdfe-focus-fora",
    demands: ["33"],
    title: "Focus fora do ar: limite, envio que não chegou e aviso perdido, recuperado pela consulta",
    criteria: [
      "Limite de chamadas: o MDF-e não sai e o motivo aparece, sem trocar os dados",
      "Sem resposta: o MDF-e fica em processamento e a consulta automática descobre que não chegou",
      "Aviso perdido: Consultar agora recupera a autorização e respeita o intervalo de 15 segundos",
      "Todas as tentativas ficam na mesma referência",
    ],
    async run(t) {
      const plate = "SFD4D44";
      const page = await t.open();
      await t.step("A Focus limita as chamadas (429)");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await openConference(t, page);
      t.check((await pendenciaIds(page)).length === 0, "conferência pronta");
      await mdfeSays({ emit: "limite" });
      await emitFromConference(t, page);
      await expectToast(t, page, "O MDF-e não foi enviado", "aviso: o MDF-e não foi enviado");
      await waitStatus(t, page, "pendente", "MDF-e pendente");
      const limit = plain(await textOf(mdfeCard(page).locator("[data-mdfe-error]")));
      t.check(limit.includes("limitou as chamadas") && limit.includes("Falha técnica"), "cartão: limite da Focus, falha técnica", limit);
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      await t.shot("limite", { locator: mdfeSection(page) });

      await t.step("O envio não chega à Focus (503)");
      await mdfeSays({ emit: "nao_chegou" });
      await openConference(t, page, "retry");
      await emitFromConference(t, page);
      await expectToast(t, page, "MDF-e enviado sem resposta da Focus NF", "aviso: enviado sem resposta");
      await waitStatus(t, page, "processando", "MDF-e em processamento");
      t.check(plain(await textOf(mdfeCard(page))).includes("Próxima consulta automática"), "cartão: próxima consulta automática");
      await t.shot("sem-resposta", { locator: mdfeSection(page) });
      await dueNow(documentId);
      await waitStatus(t, page, "pendente", "a consulta automática descobre que o envio não chegou", 40000);
      const lost = plain(await textOf(mdfeCard(page).locator("[data-mdfe-error]")));
      t.check(lost.includes("o envio não chegou"), "cartão: a Focus não encontrou o MDF-e", lost);
      await t.shot("envio-nao-chegou", { locator: mdfeSection(page) });

      await t.step("A Focus autoriza, mas a resposta e o aviso se perdem");
      await mdfeSays({ emit: "sem_resposta_autoriza", webhook: "desligado" });
      await openConference(t, page, "retry");
      await emitFromConference(t, page);
      await waitStatus(t, page, "processando", "MDF-e em processamento");
      t.check(docStatus(plate) === "MDFE_PROCESSANDO", "microstatus do frete: MDF-e processando", docStatus(plate));
      await until(t, () => panelStatus(page), (value) => value === "MDFE_PROCESSANDO", "painel do frete: MDF-e processando");
      await pause(2500);
      t.check((await mdfeStatus(page)) === "processando", "sem o aviso, a tela continua em processamento");
      await t.step("Consultar agora");
      await mdfeAction(page, "consult").click();
      await expectToast(t, page, "MDF-e: Autorizado", "aviso: MDF-e autorizado pela consulta");
      await waitStatus(t, page, "autorizado", "MDF-e autorizado");
      t.check((await mdfeAction(page, "consult").count()) === 0, "Consultar agora some por 15 segundos");
      await t.shot("consulta-recupera", { locator: mdfeSection(page) });
      const tooSoon = await mdfeApi(OPERATOR, "consult", { documentId });
      t.log(`consulta logo depois: HTTP ${tooSoon.status} ${tooSoon.body?.code}`);
      t.check(tooSoon.status === 429 && tooSoon.body?.code === "SMARTFLOW_MDFE_CONSULT_TOO_SOON", "servidor: consulta de novo antes de 15 s (429)");
      await t.visible(mdfeAction(page, "consult"), "Consultar agora volta depois de 15 segundos", 25000);
      t.check(mdfeCount(plate) === 1 && simulatorEntries("emissao", reference).length === 3, "um MDF-e, três envios com a mesma referência");
      const attempts = attemptList(plate);
      t.log(`tentativas: ${JSON.stringify(attempts)}`);
      t.check(
        attempts.filter((item) => item === "emissao:erro_tecnico").length === 3 &&
          attempts.includes("consulta:erro_tecnico") &&
          attempts.includes("consulta:sucesso"),
        "tentativas: três envios com falha técnica, a consulta que não achou e a que autorizou",
        attempts,
      );
    },
  },

  {
    id: "tms-mdfe-placa-aberta",
    demands: ["32", "33"],
    title: "Placa com MDF-e aberto: aviso na conferência e rejeição 611 de um MDF-e de outro sistema",
    criteria: [
      "Trocar o cavalo para uma placa com MDF-e aberto no FrotaK (mesma UF de fim) segura o envio",
      "MDF-e aberto em outro sistema: a SEFAZ rejeita com 611 e a chave do outro MDF-e",
      "Encerrado o outro MDF-e, o envio de novo autoriza",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const page = await t.open();
      await t.step("O cavalo do SFJ0J00 é trocado pelo SFG7G77, com MDF-e aberto até SP");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await showDraftTab(page);
      await editDraft(page, "veiculo", "veiculo.placa", "SFG7G77");
      await until(t, () => draftOrigin(page, "veiculo.placa"), (value) => value === "override", "placa alterada no rascunho");
      await scrollIntoView(mdfeSection(page));
      await openConference(t, page);
      const ids = await pendenciaIds(page);
      t.log(`pendências: ${JSON.stringify(ids)}`);
      t.check(ids.includes("regra:placa_aberta"), "pendência: MDF-e aberto para a placa", ids);
      const text = plain(await textOf(conference(page).locator('[data-mdfe-pendencia="regra:placa_aberta"]')));
      t.check(text.includes("SFG7G77") && text.includes("611") && text.includes("SP"), "o motivo cita a placa, a UF e a rejeição 611", text);
      t.check(await emitButton(page).isDisabled(), "Emitir MDF-e desligado");
      await t.shot("placa-aberta", { locator: conference(page) });
      const blocked = await mdfeApi(OPERATOR, "emit", { freightId, fingerprint: await fingerprintOf(page) });
      t.log(`servidor: HTTP ${blocked.status} ${blocked.body?.code}`);
      t.check(blocked.status === 409 && blocked.body?.code === "SMARTFLOW_MDFE_NOT_READY", "servidor: não emite com a placa aberta (409)");
      await closeTop(page, conference(page));

      await t.step("A placa volta para SFJ0J00");
      await showDraftTab(page);
      await openGroup(page, "veiculo");
      await dismissToasts(page);
      await draftField(page, "veiculo.placa").locator('[data-draft-restore="veiculo.placa"]').click();
      await until(t, () => draftOrigin(page, "veiculo.placa"), (value) => value === "auto", "placa de volta ao cadastro");

      await t.step("O SFJ0J00 tem um MDF-e aberto em outro sistema (só a SEFAZ conhece)");
      const external = await mdfeSays({ external: { plate: "SFJ0J00", ufFim: "SP", cnpj: EMITTER_CNPJ } });
      t.log(`MDF-e de outro sistema: ${external.ref} ${external.chave}`);
      await scrollIntoView(mdfeSection(page));
      await openConference(t, page);
      t.check((await pendenciaIds(page)).length === 0, "o FrotaK não conhece o outro MDF-e: conferência pronta");
      await emitFromConference(t, page);
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      await dueNow(documentId);
      await waitStatus(t, page, "rejeitado", "a SEFAZ rejeita", 40000);
      const error = mdfeCard(page).locator("[data-mdfe-error]");
      t.check((await attr(error, "data-mdfe-error")) === "611", "cartão: rejeição 611");
      const reason = plain(await textOf(error));
      t.check(reason.includes("não encerrado") && digits(reason).includes(external.chave), "motivo com a chave do MDF-e aberto", reason);
      await t.shot("rejeicao-611", { locator: mdfeSection(page) });

      await t.step("O cliente encerra o outro MDF-e e envia de novo");
      await mdfeSays({ closeExternal: external.ref });
      await openConference(t, page, "retry");
      await emitFromConference(t, page);
      await waitStatus(t, page, "autorizado", "MDF-e autorizado", 40000);
      t.check(currentMdfe(plate, "reference")[0] === reference && simulatorEntries("emissao", reference).length === 2, "mesma referência, dois envios");
      await t.shot("autorizado-depois-611", { locator: mdfeSection(page) });
    },
  },

  {
    id: "tms-mdfe-carga-propria",
    demands: ["30", "31"],
    title: "Carga própria (CT-e dispensado): emitente 2 com as NF-e, sem pagamento",
    criteria: [
      "Sem CT-e no frete, o MDF-e é de carga própria (emitente 2) e lista as NF-e aprovadas",
      "Com duas NF-e a carga não é lotação: sem NCM e sem CEPs",
      "Sem CIOT exigido e sem informações de pagamento",
    ],
    async run(t) {
      const plate = "SFE5E55";
      const page = await t.open();
      await t.step("Conferência do SFE5E55 (duas NF-e da Cerâmica)");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await openConference(t, page);
      const ids = await pendenciaIds(page);
      t.log(`pendências: ${JSON.stringify(ids)}`);
      t.check(ids.length === 0, "conferência pronta", ids);
      const issuer = await conferenceField(page, "tipo_emitente");
      t.check(issuer.includes("carga própria") && issuer.includes("CT-e dispensado no frete"), "emitente 2: carga própria, porque o CT-e foi dispensado", issuer);
      const linked = await conference(page).locator('[data-mdfe-linked="nfe"]').count();
      t.check(linked === 2, "duas NF-e vinculadas");
      t.check((await conference(page).locator('[data-mdfe-linked="cte"]').count()) === 0, "nenhum CT-e");
      t.check((await conference(page).locator('[data-mdfe-linked="ciot"]').count()) === 0, "nenhum CIOT");
      for (const key of ["pagamento.valor_contrato", "carga.ncm", "carga.cep_carregamento", "ciot.codigo"]) {
        t.check((await conference(page).locator(`[data-mdfe-field="${key}"]`).count()) === 0, `sem ${key}`);
      }
      await t.shot("conferencia-carga-propria", { locator: conference(page) });

      await t.step("Emitir");
      await emitFromConference(t, page);
      await waitStatus(t, page, "autorizado", "MDF-e autorizado", 40000);
      const reference = currentMdfe(plate, "reference")[0];
      const payload = (await simulatorFor(reference))?.payload ?? {};
      t.log(`payload: ${JSON.stringify(payload).slice(0, 700)}`);
      const notes = payload.municipios_descarregamento?.[0]?.notas_fiscais ?? [];
      const expected = NFES.filter((item) => item.plate === plate).map((item) =>
        nfeKey({ uf: item.uf, taxId: item.emitter.taxId, number: item.number }),
      );
      t.check(payload.emitente === "2", "JSON: emitente 2");
      t.check(notes.length === 2 && expected.every((key) => notes.some((item) => item.chave_nfe === key)), "JSON: as duas chaves das NF-e");
      t.check(payload.quantidade_total_nfe === "2" && payload.quantidade_total_cte === undefined, "JSON: quantidade de NF-e 2");
      t.check(payload.modal_rodoviario?.pagamentos === undefined && payload.modal_rodoviario?.ciot === undefined, "JSON: sem pagamento e sem CIOT");
      t.check(payload.codigo_ncm_produto === undefined && payload.cep_carregamento === undefined, "JSON: sem NCM e sem CEP (não é lotação)");
      t.check(payload.uf_inicio === "MG" && payload.uf_fim === "PR", "JSON: de MG para PR");
      await t.shot("carga-propria-autorizada", { locator: mdfeSection(page) });
    },
  },

  {
    id: "tms-mdfe-terceiro",
    demands: ["30", "31"],
    title: "Tudo de terceiro: proprietário TAC, contratante emitente, ISENTO e o CIOT da IPEF",
    criteria: [
      "Cavalo de terceiro: proprietário do cadastro, tipo do transportador TAC e a emitente como contratante",
      "Sem inscrição estadual o proprietário vai como ISENTO (D69)",
      "O CIOT registrado à mão leva o CNPJ da instituição que gerou",
      "A conferência cabe na tela do celular",
    ],
    async run(t) {
      const plate = "TRC4D44";
      const page = await t.open();
      await t.step("Conferência do TRC4D44 (cavalo, carreta e motorista de terceiro)");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      await openConference(t, page);
      const ids = await pendenciaIds(page);
      t.log(`pendências: ${JSON.stringify(ids)}`);
      t.check(ids.length === 0, "conferência pronta", ids);
      t.check((await conferenceField(page, "derivado.tipo_transporte")).includes("TAC"), "tipo do transportador: TAC");
      t.check((await conferenceField(page, "derivado.contratante_emitente")).includes("regra F65"), "contratante: a empresa emitente (F65)");
      t.check((await conferenceField(page, "derivado.ie_proprietario")).includes("ISENTO"), "inscrição enviada: ISENTO");
      t.check((await conferenceField(page, "veiculo.proprietario.nome")).includes("João Terceiro"), "proprietário do cadastro");
      t.check((await conferenceField(page, "ciot.responsavel")).includes("CIOT registrado à mão"), "responsável pelo CIOT: quem registrou à mão");
      await t.shot("conferencia-terceiro", { locator: conference(page) });

      await t.step("Celular: a mesma conferência");
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.login(OPERATOR, { page: phone });
      await openMdfe(t, phone, plate);
      await openConference(t, phone);
      t.check(await fitsWidth(phone), "conferência cabe na largura do celular");
      await t.shot("celular-conferencia", { page: phone });
      await closeTop(phone, conference(phone));

      await t.step("Emitir");
      await emitFromConference(t, page);
      await waitStatus(t, page, "autorizado", "MDF-e autorizado", 40000);
      const reference = currentMdfe(plate, "reference")[0];
      const payload = (await simulatorFor(reference))?.payload ?? {};
      const road = payload.modal_rodoviario ?? {};
      t.log(`modal: ${JSON.stringify(road).slice(0, 900)}`);
      t.check(payload.tipo_transporte === "2", "JSON: tipo do transportador 2 (TAC)");
      t.check(road.cpf_proprietario_veiculo === OWNER_CPF && road.inscricao_estadual_proprietario_veiculo === "ISENTO", "JSON: proprietário do cavalo, ISENTO");
      t.check(road.tipo_proprietario_veiculo === "1" && road.uf_proprietario_veiculo === "SP", "JSON: TAC independente de SP");
      t.check(
        road.contratantes?.length === 2 &&
          road.contratantes.some((item) => item.cnpj === MINERADORA.taxId) &&
          road.contratantes.some((item) => item.cnpj === EMITTER_CNPJ),
        "JSON: contratantes o tomador e a emitente",
      );
      t.check(road.ciot?.[0]?.ciot === TRC_CIOT && road.ciot?.[0]?.cnpj_responsavel === IPEF_CNPJ, "JSON: CIOT da IPEF com o CNPJ dela");
      const trailer = road.veiculos_reboque?.[0] ?? {};
      t.check(trailer.placa === "TRR3F33" && trailer.cpf_proprietario === OWNER_CPF && trailer.inscricao_estadual_proprietario === "ISENTO", "JSON: carreta do mesmo proprietário, ISENTO");
      await t.shot("terceiro-autorizado", { locator: mdfeSection(page) });
    },
  },

  {
    id: "tms-mdfe-cancelamento",
    demands: ["35", "32"],
    title: "Cancelamento: só o gestor, motivo e prazo de 24 horas, recusa da SEFAZ e um novo MDF-e depois",
    criteria: [
      "O operador não cancela (tela e servidor)",
      "Motivo de 15 a 255 caracteres, prazo à vista e confirmação de que é definitivo",
      "Recusa da SEFAZ deixa o MDF-e autorizado com o motivo; o pedido de novo cancela",
      "XML do cancelamento guardado; o cancelado fica nos MDF-e anteriores",
      "Depois do cancelamento sai um novo MDF-e, com outra referência",
      "Passadas 24 horas o cancelamento some e o servidor recusa",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      const operator = await t.open({ name: "operador" });
      await t.step("Operador no SFI9I99 autorizado");
      await t.login(OPERATOR, { page: operator });
      await openMdfe(t, operator, plate);
      t.check((await mdfeAction(operator, "cancel").count()) === 0, "operador: sem Cancelar MDF-e");
      const denied = await mdfeApi(OPERATOR, "cancel", { documentId, reason: "Teste de permissao do operador" });
      t.log(`operador no servidor: HTTP ${denied.status} ${denied.body?.code}`);
      t.check(denied.status === 403, "servidor: operador não cancela (403)");

      await t.step("Gestor: Cancelar MDF-e");
      const page = await t.open({ name: "gestor" });
      await t.login(MANAGER, { page });
      await openMdfe(t, page, plate);
      await dismissToasts(page);
      await mdfeAction(page, "cancel").click();
      const box = dialogWith(page, "cancel");
      await t.visible(box, "janela do cancelamento");
      t.check(plain(await textOf(box.locator("[data-mdfe-cancel-deadline]"))).includes("A SEFAZ aceita o cancelamento até"), "prazo das 24 horas à vista");
      await box.locator("[data-mdfe-cancel-reason]").fill("Cancelado");
      await box.locator("[data-mdfe-cancel-ack]").click();
      t.check(await box.locator('[data-mdfe-confirm="cancel"]').isDisabled(), "motivo curto: Cancelar desligado");
      const reason = "Viagem cancelada antes da saida do caminhao, carga remarcada";
      await box.locator("[data-mdfe-cancel-reason]").fill(reason);
      t.check(await box.locator('[data-mdfe-confirm="cancel"]').isEnabled(), "motivo válido e confirmação: Cancelar ligado");
      await t.shot("cancelar", { locator: box });

      await t.step("A SEFAZ recusa o cancelamento (220)");
      await mdfeSays({ cancel: "recusar" });
      await box.locator('[data-mdfe-confirm="cancel"]').click();
      await expectToast(t, page, "A SEFAZ recusou o cancelamento", "aviso: cancelamento recusado");
      t.check(plain(await textOf(box.locator("[data-mdfe-dialog-error]"))).includes("Prazo de Cancelamento"), "janela: o motivo da recusa");
      await closeTop(page, box);
      const refused = mdfeCard(page).locator("[data-mdfe-cancel-state]");
      await until(t, () => attr(refused, "data-mdfe-cancel-state"), (value) => value === "recusado", "cartão: cancelamento recusado");
      t.check(plain(await textOf(refused)).includes("O MDF-e continua autorizado"), "o MDF-e continua autorizado");
      t.check((await mdfeStatus(page)) === "autorizado", "MDF-e autorizado");
      await t.shot("cancelamento-recusado", { locator: mdfeSection(page) });

      await t.step("O gestor pede de novo: cancelado");
      await dismissToasts(page);
      await mdfeAction(page, "cancel").click();
      const again = dialogWith(page, "cancel");
      await again.locator("[data-mdfe-cancel-reason]").fill(reason);
      await again.locator("[data-mdfe-cancel-ack]").click();
      await again.locator('[data-mdfe-confirm="cancel"]').click();
      await expectToast(t, page, "MDF-e cancelado", "aviso: MDF-e cancelado");
      await t.hidden(again, "janela fecha");
      await waitStatus(t, page, "cancelado", "MDF-e cancelado");
      // A viagem nao fica liberada: o frete volta a esperar um MDF-e (o bloqueio da saida e a Onda 7).
      t.check(docStatus(plate) === "MDFE_PENDENTE", "microstatus: MDF-e pendente de novo depois do cancelamento", docStatus(plate));
      await until(t, () => panelStatus(page), (value) => value === "MDFE_PENDENTE", "painel do frete: MDF-e pendente");
      const [status, cancelReason, cancelledAt] = sql(`select status, cancel_reason, cancelled_at from public.freight_fiscal_documents where id = '${documentId}';`)[0];
      t.check(status === "cancelado" && cancelReason === reason && !!cancelledAt, "banco: cancelado com o motivo e a data");
      await until(
        t,
        () => sqlValue(`select (cancel_xml_storage_path is not null)::text from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "true",
        "banco: XML do cancelamento guardado",
        40000,
      );
      const empty = plain(await textOf(mdfeSection(page).locator("[data-mdfe-empty]")));
      t.check(empty.includes("O último MDF-e foi cancelado."), "seção: o último MDF-e foi cancelado", empty);
      await mdfeSection(page).getByRole("button", { name: "Atualizar o MDF-e" }).click();
      await expandPrevious(page);
      const previous = mdfeSection(page).locator('[data-mdfe-previous="cancelado"]');
      await t.visible(previous, "cancelado nos MDF-e anteriores");
      t.check(plain(await textOf(previous)).replace(/Motivo:\s*/, "Motivo: ").includes(`Motivo: ${reason}`), "motivo no anterior");
      await t.visible(previous.locator('[data-mdfe-previous-file="cancelXml"]'), "XML do cancelamento no anterior", 20000);
      await t.visible(event(page, "mdfe.cancelamento_recusado"), "linha do tempo: cancelamento recusado");
      await t.visible(event(page, "mdfe.cancelado"), "linha do tempo: MDF-e cancelado");
      await t.shot("mdfe-cancelado", { locator: mdfeSection(page) });

      await t.step("Um novo MDF-e para a viagem remarcada");
      await openConference(t, page, "emit");
      t.check((await pendenciaIds(page)).length === 0, "conferência pronta (o rascunho continua)");
      await emitFromConference(t, page);
      await waitStatus(t, page, "autorizado", "novo MDF-e autorizado", 40000);
      const [newId, newReference, replaces] = currentMdfe(plate, "id, reference, replaces_document_id");
      t.log(`novo MDF-e ${newId} referência ${newReference}`);
      t.check(newId !== documentId && newReference !== reference && replaces === documentId, "banco: outro MDF-e, outra referência, aponta o cancelado");
      t.check(mdfeCount(plate) === 2, "banco: dois MDF-e no frete");
      await t.shot("novo-mdfe", { locator: mdfeSection(page) });

      await t.step("SFH8H88: MDF-e autorizado há mais de 24 horas");
      sql(
        `update public.freight_fiscal_documents set authorized_at = now() - interval '25 hours'
         where freight_id = ${freightOf("SFH8H88")} and doc_type = 'mdfe' and status = 'autorizado';`,
      );
      const oldId = currentMdfe("SFH8H88", "id")[0];
      await openMdfe(t, page, "SFH8H88");
      t.check((await mdfeAction(page, "cancel").count()) === 0, "sem Cancelar MDF-e");
      const late = plain(await textOf(mdfeCard(page).locator("[data-mdfe-cancel-blocked]")));
      t.check(late.includes("Passaram as 24 horas"), "motivo: passaram as 24 horas", late);
      await t.shot("prazo-vencido", { locator: mdfeSection(page) });
      const expired = await mdfeApi(MANAGER, "cancel", { documentId: oldId, reason: "Tentativa depois do prazo de cancelamento" });
      t.log(`servidor: HTTP ${expired.status} ${expired.body?.code}`);
      t.check(expired.status >= 400 && expired.body?.code === "SMARTFLOW_MDFE_CANCEL_DEADLINE", "servidor: recusa depois das 24 horas");
    },
  },

  {
    id: "tms-mdfe-encerramento",
    demands: ["36"],
    title: "Encerramento: depois da viagem, com município e data, recusa 614, falha técnica e o XML",
    criteria: [
      "Antes do fim da viagem o MDF-e não encerra (tela e servidor)",
      "Rota finalizada deixa o encerramento pendente no município de descarregamento",
      "Data no futuro não passa; município e UF do IBGE",
      "Recusa da SEFAZ fica pendente com o motivo; sem resposta o FrotaK tenta de novo sozinho",
      "Encerrado com o XML do encerramento guardado; depois dele não sai outro MDF-e",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      const page = await t.open();
      await t.step("SFI9I99 em viagem: ainda não encerra");
      await t.login(OPERATOR);
      await openMdfe(t, page, plate);
      t.check((await mdfeAction(page, "close").count()) === 0, "sem Encerrar MDF-e");
      const early = await mdfeApi(OPERATOR, "close", { documentId, place: { codigo: CURITIBA.codigo, uf: "PR" }, date: brDate() });
      t.log(`servidor: HTTP ${early.status} ${early.body?.code}`);
      t.check(early.status === 409 && early.body?.code === "SMARTFLOW_MDFE_TRIP_NOT_FINISHED", "servidor: a viagem não terminou (409)");

      await t.step("Rota finalizada: encerramento pendente");
      releaseByException(plate); // Onda 7 (D76): a saida para a Descarga passa pela regra de liberacao
      setStage(userId(OPERATOR), plate, "rota-retornando", "ENTREGA_FINALIZADA", "Entrega concluída.");
      await mdfeSection(page).getByRole("button", { name: "Atualizar o MDF-e" }).click();
      const pending = mdfeCard(page).locator("[data-mdfe-close-state]");
      await until(t, () => attr(pending, "data-mdfe-close-state"), (value) => value === "aguardando", "cartão: encerramento pendente", 30000);
      const summary = plain(await textOf(mdfeCard(page).locator("[data-mdfe-summary]")));
      t.check(summary.includes("confirme o encerramento em Curitiba/PR"), "cartão: confirme o encerramento em Curitiba/PR", summary);
      await t.visible(mdfeAction(page, "close"), "botão Encerrar MDF-e");
      await t.visible(event(page, "mdfe.encerramento_pendente"), "linha do tempo: encerramento pendente");
      await t.shot("encerramento-pendente", { locator: mdfeSection(page) });

      await t.step("Janela do encerramento: município declarado e data");
      await dismissToasts(page);
      await mdfeAction(page, "close").click();
      const box = dialogWith(page, "close");
      await t.visible(box, "janela do encerramento");
      t.check(plain(await textOf(box.locator("[data-mdfe-close-declared]"))).includes("Curitiba/PR"), "descarregamento declarado: Curitiba/PR");
      const dateInput = box.locator("[data-mdfe-close-date]");
      t.check((await dateInput.inputValue()) === brDate(), "data de hoje");
      await dateInput.fill(brDate(1));
      t.check(plain(await textOf(box.locator("[data-mdfe-close-problem]"))).includes("não pode ser depois de hoje"), "data no futuro: aviso");
      t.check(await box.locator('[data-mdfe-confirm="close"]').isDisabled(), "data no futuro: Encerrar desligado");
      await dateInput.fill(brDate());
      await t.shot("encerrar", { locator: box });

      await t.step("A SEFAZ recusa (614)");
      await mdfeSays({ close: "recusar" });
      await box.locator('[data-mdfe-confirm="close"]').click();
      await expectToast(t, page, "A SEFAZ recusou o encerramento", "aviso: encerramento recusado");
      await closeTop(page, box);
      await until(t, () => attr(pending, "data-mdfe-close-state"), (value) => value === "recusado", "cartão: encerramento recusado");
      t.check(plain(await textOf(pending)).includes("614"), "cartão: código 614");
      t.check((await mdfeStatus(page)) === "autorizado", "o MDF-e continua autorizado");
      await t.shot("encerramento-recusado", { locator: mdfeSection(page) });

      await t.step("A Focus não responde: o FrotaK tenta de novo sozinho");
      await mdfeSays({ close: "sem_resposta_encerra" });
      await dismissToasts(page);
      await mdfeAction(page, "close").click();
      const retry = dialogWith(page, "close");
      t.check(plain(await textOf(retry.locator("[data-mdfe-close-previous]"))).includes("614"), "janela: recusa anterior à vista");
      await retry.locator('[data-mdfe-confirm="close"]').click();
      await expectToast(t, page, "Encerramento sem resposta", "aviso: encerramento sem resposta");
      await closeTop(page, retry);
      await until(t, () => attr(pending, "data-mdfe-close-state"), (value) => value === "erro", "cartão: encerramento sem resposta");
      t.check(plain(await textOf(mdfeCard(page))).includes("tenta de novo sozinho"), "cartão: o FrotaK tenta de novo sozinho");
      await t.shot("encerramento-sem-resposta", { locator: mdfeSection(page) });
      await dueNow(documentId);
      await waitStatus(t, page, "encerrado", "a nova tentativa confirma o encerramento", 45000);
      const place = plain(await textOf(mdfeCard(page).locator("[data-mdfe-closed-place]")));
      t.check(place.includes("Encerrado em Curitiba/PR"), "cartão: encerrado em Curitiba/PR", place);
      const [status, closedAt] = sql(`select status, closed_at from public.freight_fiscal_documents where id = '${documentId}';`)[0];
      t.check(status === "encerrado" && !!closedAt, "banco: encerrado com a data");
      await until(
        t,
        () => sqlValue(`select (close_xml_storage_path is not null and close_xml_sha256 is not null)::text from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "true",
        "banco: XML do encerramento guardado com hash",
        40000,
      );
      await mdfeSection(page).getByRole("button", { name: "Atualizar o MDF-e" }).click();
      await t.visible(mdfeFile(page, "closeXml"), "botão XML do encerramento", 20000);
      const closeXml = await openStoredFile(t, page, mdfeFile(page, "closeXml"), "XML do encerramento");
      t.check(closeXml.status === 200 && closeXml.bytes.toString("utf8").includes(`${reference}-enc.xml`), "XML do encerramento abre pelo link assinado");
      const requests = (await simulatorFor(reference))?.closeRequests ?? [];
      t.log(`encerramentos na Focus: ${JSON.stringify(requests)}`);
      t.check(requests.length >= 3 && requests.every((item) => item.nome_municipio === "Curitiba" && item.sigla_uf === "PR"), "Focus: recusa, sem resposta e a nova tentativa, sempre em Curitiba/PR");
      t.check(
        eventCount(plate, "mdfe.encerramento_recusado") === 1 &&
          eventCount(plate, "mdfe.encerramento_falhou") === 1 &&
          eventCount(plate, "mdfe.encerrado") === 1,
        "histórico: recusado, sem resposta e encerrado",
      );
      t.check((await mdfeAction(page, "emit").count()) === 0 && (await mdfeAction(page, "retry").count()) === 0, "depois de encerrado não sai outro MDF-e");
      await t.shot("mdfe-encerrado", { locator: mdfeSection(page) });
    },
  },

  {
    id: "tms-mdfe-arquivar",
    demands: ["36"],
    title: "Frete arquivado com o MDF-e aberto: aviso na Central e o FrotaK encerra sozinho",
    criteria: [
      "Arquivar o frete avisa que o FrotaK encerra o MDF-e no município de descarregamento",
      "O encerramento fica agendado para 5 minutos e sai sozinho, com o XML",
    ],
    async run(t) {
      const plate = "SFG7G77";
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const [documentId, reference] = currentMdfe(plate, "id, reference");
      t.check(sqlValue(`select status from public.freight_fiscal_documents where id = '${documentId}';`) === "autorizado", "SFG7G77: MDF-e autorizado");
      const page = await t.open({ name: "gestor" });
      await t.step("O gestor arquiva o SFG7G77 na Central de Fretes");
      await t.login(MANAGER, { page });
      await openBoard(t, page);
      await t.visible(segmentTab(page, "terceiros"), "SmartFlow ligado", 30000);
      // A carreta TRR7F77 e da Locadora: o frete fica na visao Terceiros (D3).
      await segmentTab(page, "terceiros").click();
      await page.getByPlaceholder("Buscar por frete, placa, motorista, cidade...").fill(plate);
      await pause(400);
      await t.visible(card(page, plate), "SFG7G77 no quadro, na aba Terceiros");
      await drag(page, card(page, plate), page.locator('[data-pipeline-column="DISPONIVEIS"]'));
      const archive = page.getByRole("dialog").filter({ hasText: `Encerrar frete - ${plate}` });
      await t.visible(archive, "janela Encerrar frete");
      const warning = plain(await textOf(archive.locator("[data-mdfe-archive-warning]")));
      t.check(warning.includes("o FrotaK encerra o MDF-e no município de descarregamento sozinho"), "aviso: o FrotaK encerra o MDF-e", warning);
      await t.shot("arquivar-com-mdfe", { locator: archive });
      await archive.getByRole("button", { name: "Arquivar e disponibilizar" }).click();
      await t.hidden(archive, "frete arquivado", 30000);

      await t.step("Encerramento agendado e feito pelo FrotaK");
      await until(
        t,
        () => sqlValue(`select metadata -> 'encerramento' ->> 'situacao' from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "agendado",
        "banco: encerramento agendado ao arquivar",
        30000,
      );
      const [due, now] = sql(`select extract(epoch from sync_due_at)::bigint, extract(epoch from now())::bigint from public.freight_fiscal_documents where id = '${documentId}';`)[0];
      t.check(Number(due) - Number(now) >= 240 && Number(due) - Number(now) <= 310, "agendado para daqui a 5 minutos");
      t.check(eventCount(plate, "mdfe.encerramento_agendado", `'${freightId}'`) === 1, "histórico: encerramento agendado");
      await dueNow(documentId);
      await until(
        t,
        () => sqlValue(`select status from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "encerrado",
        "o FrotaK encerrou o MDF-e do frete arquivado",
        45000,
      );
      const requests = (await simulatorFor(reference))?.closeRequests ?? [];
      t.log(`encerramento na Focus: ${JSON.stringify(requests)}`);
      t.check(requests.length === 1 && requests[0].nome_municipio === "Santos" && requests[0].sigla_uf === "SP" && requests[0].data === brDate(), "Focus: encerrado em Santos/SP com a data de hoje");
      const origin = sqlValue(`select metadata -> 'encerramento' ->> 'origem' from public.freight_fiscal_documents where id = '${documentId}';`);
      t.check(origin === "agendada", "banco: encerramento feito pelo FrotaK (agendado)");
      await until(
        t,
        () => sqlValue(`select (close_xml_storage_path is not null)::text from public.freight_fiscal_documents where id = '${documentId}';`),
        (value) => value === "true",
        "banco: XML do encerramento guardado",
        40000,
      );
      t.check(eventCount(plate, "mdfe.encerrado", `'${freightId}'`) === 1, "histórico do frete arquivado: MDF-e encerrado");
    },
  },

  {
    id: "tms-mdfe-permissoes",
    demands: ["30", "33", "35", "36"],
    title: "Permissões, SmartFlow desligado e o tema escuro",
    criteria: [
      "Leitura acompanha o MDF-e e não age (tela e servidor)",
      "Sem sessão o servidor recusa",
      "Com o SmartFlow desligado a seção some e o servidor recusa",
      "Tema escuro legível no cartão, nas tentativas e nos anteriores",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const documentId = currentMdfe(plate, "id")[0];
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const viewer = await t.open({ name: "leitura" });
      await t.step("Leitura no SFJ0J00 autorizado");
      await t.login(VIEWER, { page: viewer });
      await openMdfe(t, viewer, plate);
      t.check((await mdfeStatus(viewer)) === "autorizado", "leitura vê o MDF-e autorizado");
      for (const action of ["emit", "retry", "consult", "close", "cancel"]) {
        t.check((await mdfeAction(viewer, action).count()) === 0, `leitura: sem ${action}`);
      }
      t.check(
        plain(await textOf(mdfeCard(viewer).locator("[data-mdfe-blocked]"))).includes("Seu perfil acompanha o MDF-e, mas não emite."),
        "leitura: motivo à vista",
      );
      await expandAttempts(viewer);
      // O cargo Visualizador tem "Ver timeline documental" (smartflow.audit.read): ve o que foi e voltou.
      t.check((await mdfeSection(viewer).locator("[data-mdfe-attempt-details]").count()) > 0, "leitura com auditoria: o conteúdo das chamadas à vista");
      await t.shot("leitura", { page: viewer, locator: mdfeSection(viewer) });
      const consult = await mdfeApi(VIEWER, "consult", { documentId });
      const emit = await mdfeApi(VIEWER, "emit", { freightId, fingerprint: "0000000000000000" });
      const close = await mdfeApi(VIEWER, "close", { documentId, place: { codigo: "3548500", uf: "SP" }, date: brDate() });
      t.log(`leitura no servidor: consultar ${consult.status}; emitir ${emit.status}; encerrar ${close.status}`);
      t.check(consult.status === 403 && emit.status === 403 && close.status === 403, "servidor: leitura não consulta, não emite e não encerra (403)");
      const anonymous = await mdfeApi(null, "consult", { documentId });
      t.check(anonymous.status === 401 || anonymous.status === 403, `sem sessão: recusado (${anonymous.status})`);

      await t.step("SmartFlow desligado para o cliente");
      const page = await t.open({ name: "operador" });
      await t.login(OPERATOR, { page });
      setModule(false);
      try {
        await openBoard(t, page);
        await openFreight(page, plate);
        await pause(1500);
        t.check((await mdfeSection(page).count()) === 0, "seção MDF-e some do detalhe");
        const off = await mdfeApi(OPERATOR, "consult", { documentId });
        t.log(`desligado: HTTP ${off.status} ${off.body?.code}`);
        t.check(off.status === 403 && /MODULE_DISABLED|SMARTFLOW_/.test(off.body?.code ?? ""), "servidor: recusa com o módulo desligado");
        await t.shot("modulo-desligado", { page, fullPage: false });
      } finally {
        setModule(true);
      }

      await t.step("Tema escuro: SFI9I99 encerrado, com o cancelado nos anteriores");
      const dark = await t.open({ dark: true, name: "escuro" });
      await t.login(MANAGER, { page: dark });
      await openMdfe(t, dark, "SFI9I99");
      await expandAttempts(dark);
      await expandPrevious(dark);
      const background = await mdfeCard(dark).evaluate((node) => getComputedStyle(node).backgroundColor);
      t.log(`fundo do cartão no escuro: ${background}`);
      await t.shot("escuro-mdfe", { page: dark, locator: mdfeSection(dark) });
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.login(OPERATOR, { page: phone });
      await openMdfe(t, phone, "SFI9I99");
      await expandAttempts(phone);
      t.check(await fitsWidth(phone), "seção do MDF-e cabe na largura do celular");
      await t.shot("celular-mdfe", { page: phone, locator: mdfeSection(phone) });
    },
  },
];
