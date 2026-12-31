// Onda 8 do SmartFlow documental: demandas 41 (frete em grupo, cada caminhao isolado), 42 (tiro
// longo, a sequencia dos trechos), 43 (historico com filtro e auditoria), 44 (monitoramento e
// alertas das integracoes), 45 (piloto: depende do dono, fica fora deste roteiro) e 46 (ativacao
// conferida pelo Central, com o fluxo antigo para os fretes em andamento).
//
// Dados: o setup da Onda 7 (fixtures/onda-1.sql a onda-6.sql e o App Motorista) e, por cima,
// fixtures/onda-8.sql: GRP1G11 e GRP2G22 (frete em grupo), LNG1L11 (tiro longo) e o SFA1A11 com o
// que o CIOT e o MDF-e leem do cadastro. Os fretes da onda nascem pela tela.
//
// A Focus NF e a ANTT sao os simuladores (simulators.mjs). A queda da Focus e de verdade para o
// TMS: o simulador responde 503 a tudo (POST /__control/focus {down}). O agendador do TMS roda como
// o agente da VPS (serve.mjs, a cada 4 segundos), com a consulta agendada e a varredura dos alertas.
//
// Ordem (os cenarios usam os mesmos fretes em sequencia):
//   grupo-isolamento       frete em grupo pela tela; NF-e aprovada num caminhao, recusada no outro
//   tiro-longo-sequencia   tiro longo de 3 trechos pela tela; o trecho 1 termina e o 2 comeca
//   ativacao-controlada    desligar e ligar pelo Central; os fretes em andamento ficam no fluxo antigo
//   focus-fora-alerta      frete novo do SFA1A11; a Focus cai na emissao do CT-e; alerta e aviso
//   monitoramento-central  o Central mostra o alerta, as falhas e a busca; a Focus volta
//   ponta-a-ponta          o SFA1A11 segue: CT-e, CIOT, MDF-e, pacote, App Motorista e liberacao
//   historico-auditoria    o historico do SFA1A11 com filtro, correlacao e sem edicao
//   celular-e-tema-escuro  TMS e Central no celular e no tema escuro
import fs from "node:fs";
import path from "node:path";
import { apiUrl, centralUrl, clientUrl, focusUrl, logDir, password, qaRoot } from "../config.mjs";
import { sql, sqlValue, stackKeys } from "../lib.mjs";
import { buildNfeXml, nfeKey } from "../nfe-fixture.mjs";
import { CERAMICA, LITORAL, MINERADORA } from "./onda-4.mjs";
import { prepare as prepareOnda7, setup as setupOnda7 } from "./onda-7.mjs";
import {
  approveNfe,
  attachNfeFile,
  attr,
  card,
  centralLogin,
  closeDialog,
  dialog,
  dismissToasts,
  expectToast,
  fitsWidth,
  nfeWithReason,
  nfeSection,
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
const PLATFORM_EMAIL = "plataforma@smartflow.test";
const SUPPORT_EMAIL = "consulta@smartflow.test";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const FISCAL_URL = `${centralUrl}/clientes/sf-teste?aba=fiscal`;
const MODULES_URL = `${centralUrl}/clientes/sf-teste?aba=modulos`;
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

const OWNER = "dono@smartflow.test";
const OPERATOR = "operador@smartflow.test";
const CLIENT_FACING_ACTOR = "Equipe FrotaK";

const GROUP = ["GRP1G11", "GRP2G22"];
const LONG = "LNG1L11";
const E2E = "SFA1A11";
const CARLOS = { id: "5f000000-0000-4000-8400-000000000001", phone: "11988887701", name: "Carlos Pereira" };
const CARRIER = { taxId: "11222333000181", name: "Transportes Serra Fiscal Ltda" };
const SEGURADORA = { cnpj: "27184639000120", nome: "Seguradora Estrada Segura" };

const q = (text) => String(text).replace(/'/g, "''");
const plain = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const sameList = (a, b) => [...a].sort().join(",") === [...b].sort().join(",");

/** Data de hoje (ou daqui a N dias) em Brasilia, como a ANTT confere a viagem. */
function brDate(days = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

// ------------------------------------------------------------------ setup

export async function setup() {
  await setupOnda7();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-8.sql"), "utf8"));
  console.log("    · GRP1G11, GRP2G22 e LNG1L11 com motorista e carreta; cadastro fiscal do SFA1A11 (onda-8.sql)");
  await ensureDriverLogin(CARLOS);
  console.log("    · login de Carlos Pereira (SFA1A11) no App Motorista");
}

/**
 * Antes de cada cenario: o que a Onda 7 prepara (modulo ligado, token da Focus, A1 da ANTT, filas
 * dos simuladores limpas, App Motorista ligado), a Focus no ar e o modo de frete unico do App
 * Motorista (o tiro longo liga o modo de varios fretes so no proprio cenario).
 */
export async function prepare(id) {
  await prepareOnda7(id);
  await focusDown(false);
  if (id !== "tiro-longo-sequencia") setDriverAppMode("single_freight");
}

// ------------------------------------------------------------------ banco

const userId = (email) => sqlValue(`select id from auth.users where email = '${email}';`);
const count = (query) => Number(sqlValue(query));
const freightIdOf = (plate) => sqlValue(`select ${freightOf(plate)};`);
const stageOf = (plate) => sqlValue(`select freight_stage from public.vehicles where plate = '${plate}';`);
const docStatusOf = (freightId) =>
  sqlValue(`select doc_status from public.freight_smartflow where freight_id = '${freightId}';`);
const legacyOf = (freightId) =>
  sqlValue(`select legacy_flow from public.freight_smartflow where freight_id = '${freightId}';`) === "t";
const moduleOn = () => sqlValue(`select private.smartflow_enabled(${TENANT});`) === "t";
const auditCount = (action) =>
  count(`select count(*) from public.audit_logs where tenant_id = ${TENANT} and action = 'master.${action}';`);
const auditLast = (action) =>
  JSON.parse(
    sqlValue(
      `select metadata::text from public.audit_logs where tenant_id = ${TENANT} and action = 'master.${action}'
       order by created_at desc limit 1;`,
    ) ?? "null",
  );
const eventsOf = (freightId, type) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = '${freightId}' and event_type = '${type}';`,
  );
const eventRow = (freightId, type, columns) =>
  sql(
    `select ${columns} from public.freight_document_events
     where freight_id = '${freightId}' and event_type = '${type}' order by occurred_at desc limit 1;`,
  )[0] ?? [];
const docRows = (freightId, docType, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents
     where freight_id = '${freightId}' and doc_type = '${docType}' order by created_at;`,
  );
const currentDoc = (plate, docType, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents d
     where d.freight_id = ${freightOf(plate)} and d.doc_type = '${docType}'
       and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
     order by d.created_at desc limit 1;`,
  )[0] ?? [];
const openAlerts = (code) =>
  sql(
    `select id, provider, coalesce(freight_id::text, ''), occurrences, notified, message
     from public.smartflow_alerts where tenant_id = ${TENANT} and resolved_at is null
       ${code ? `and code = '${code}'` : ""} order by opened_at;`,
  );
const alertRow = (alertId) =>
  sql(
    `select code, coalesce(resolved_at::text, ''), coalesce(resolution, ''), coalesce(resolved_by, ''), occurrences
     from public.smartflow_alerts where id = '${alertId}';`,
  )[0] ?? [];

function setDriverAppMode(mode) {
  sql(`update public.tenants
set settings = coalesce(settings, '{}'::jsonb)
  || jsonb_build_object('driverApp', coalesce(settings -> 'driverApp', '{}'::jsonb) || '{"mode": "${mode}"}'::jsonb)
where slug = 'sf-teste' and coalesce(settings -> 'driverApp' ->> 'mode', '') <> '${mode}';`);
}

/** Comando no banco como o usuario logado (mesmas regras da tela e do app). */
function asUser(user, statement) {
  return sql(`begin;
select set_config('request.jwt.claim.sub', '${user}', true),
  set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: "authenticated" })}', true);
set local role authenticated;
${statement}
commit;`);
}

/** O comando como o usuario: "passou" ou o texto do erro do banco. */
function tryAs(user, statement) {
  try {
    asUser(user, statement);
    return "passou";
  } catch (error) {
    return String(error.stderr ?? error.message);
  }
}

function tryRaw(statement) {
  try {
    sql(statement);
    return "passou";
  } catch (error) {
    return String(error.stderr ?? error.message);
  }
}

/** Gravacao como a integracao grava (o autor na linha do tempo e o simulador). */
function asIntegration(label, statement) {
  return sql(`begin;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true),
  set_config('smartflow.actor_kind', 'integracao', true), set_config('smartflow.actor_label', '${label}', true);
${statement}
commit;`);
}

/** Campo do rascunho como a tela grava (smartflow_set_draft_field, a mesma funcao do botao Salvar). */
function setDraft(user, plate, key, value, docType) {
  asUser(
    user,
    `select public.smartflow_set_draft_field(${freightOf(plate)}, '${docType}', '${key}',
      '${q(JSON.stringify(value))}'::jsonb, null, null);`,
  );
}

/**
 * Login do motorista no App Motorista: usuario no Auth do banco local (API de admin, como o
 * cadastro de acesso do TMS faz), ligado ao motorista.
 */
async function ensureDriverLogin(driver) {
  const email = `55${driver.phone}@driver.frotak.local`;
  let id = userId(email);
  if (!id) {
    const { serviceRoleKey } = stackKeys();
    const response = await fetch(`${apiUrl}/auth/v1/admin/users`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (!response.ok) throw new Error(`login do motorista: ${response.status} ${await response.text()}`);
    id = (await response.json()).id;
  }
  sql(`update public.drivers set auth_user_id = '${id}' where id = '${driver.id}';`);
  return id;
}

// ------------------------------------------------------------------ simuladores

/** Liga ou desliga a queda da Focus NF no simulador (todas as rotas respondem 503). */
async function focusDown(down) {
  const response = await fetch(`${focusUrl}/__control/focus`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ down }),
  });
  if (!response.ok) throw new Error(`simulador da Focus: ${response.status}`);
  return (await response.json()).down;
}

/** Tamanho do registro agora, para ler so o que veio depois. */
function logMark(name) {
  const file = path.join(logDir, name);
  return fs.existsSync(file) ? fs.statSync(file).size : 0;
}

function logSince(name, mark) {
  const file = path.join(logDir, name);
  if (!fs.existsSync(file)) return [];
  const buffer = fs.readFileSync(file);
  return buffer
    .subarray(mark)
    .toString("utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// ------------------------------------------------------------------ NF-e (XML pela tela)

const nfeKeyOf = (emitter, number) => nfeKey({ uf: "35", taxId: emitter.taxId, number });

function nfeXmlFile(number, { emitter = MINERADORA, recipient = LITORAL, kg = 30000, value = 15600 } = {}) {
  const xml = buildNfeXml({
    uf: "35",
    number,
    emitter,
    recipient,
    carrier: CARRIER,
    items: [
      {
        description: emitter === CERAMICA ? "ARGILA EXPANDIDA" : "CALCARIO DOLOMITICO",
        ncm: "25210000",
        cfop: emitter.uf === recipient.uf ? "5102" : "6102",
        value,
      },
    ],
    volumes: [{ quantity: 1, grossKg: kg, netKg: kg - 200 }],
  });
  return { name: `nfe-${number}.xml`, mimeType: "application/xml", buffer: Buffer.from(xml, "utf8") };
}

const uploadError = (page) => nfeSection(page).locator("[data-nfe-upload-error]");
const nfeCard = (page, number) =>
  nfeSection(page).locator('[data-nfe-id][data-nfe-replaced="false"]').filter({ hasText: `NF-e ${number} ·` });

async function openNfes(t, page, plate) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await openFreight(page, plate, "propria");
  await t.visible(nfeSection(page), `seção Notas fiscais no detalhe do ${plate}`, 30000);
  await until(t, () => nfeSection(page).locator("[data-nfe-summary]").count(), (value) => value === 1, "notas fiscais carregadas");
  await scrollIntoView(nfeSection(page));
}

/** Anexa o XML pela tela e espera o card em conferencia. */
async function attachXml(t, page, number, options) {
  await attachNfeFile(page, nfeXmlFile(number, options));
  await expectToast(t, page, "NF-e anexada", `aviso: NF-e ${number} anexada`);
  await t.visible(nfeCard(page, number), `card da NF-e ${number}`);
  await until(
    t,
    () => attr(nfeCard(page, number), "data-nfe-status"),
    (value) => value === "em_conferencia",
    `NF-e ${number} em conferência`,
  );
}

/** Aprova pela tela; com aviso da conferencia, marca "Conferi e aprovo mesmo assim". */
async function approveXml(t, page, number) {
  const target = nfeCard(page, number);
  const errors = await target.locator('[data-nfe-check][data-level="erro"]').count();
  t.check(errors === 0, `NF-e ${number} sem erro na conferência`);
  const warnings = await target.locator('[data-nfe-check][data-level="aviso"]').count();
  if (warnings) t.log(`NF-e ${number}: ${plain(await textOf(target.locator('[data-nfe-check][data-level="aviso"]')))}`);
  await approveNfe(page, target, { confirmWarnings: warnings > 0 });
  await until(t, () => attr(nfeCard(page, number), "data-nfe-status"), (value) => value === "aprovada", `NF-e ${number} aprovada`);
}

// ------------------------------------------------------------------ TMS (criar frete)

/** Select vazio, achado pelo texto de "Selecione...". */
async function pick(page, scope, placeholder, option) {
  await scope.getByRole("combobox").filter({ hasText: placeholder }).first().click();
  await page.getByRole("option", { name: option }).first().click();
}

async function chooseByLabel(page, scope, label, option) {
  await scope
    .getByText(label, { exact: true })
    .locator("xpath=following-sibling::*[@role='combobox'][1]")
    .click();
  await page.getByRole("option", { name: option }).first().click();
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

/**
 * O motorista liga avisando que carregou: o operador arrasta o card para a coluna documental e a
 * conciliacao manual pede a microetapa, a fonte e o motivo (a documentacao comeca, D27).
 */
async function moveToDocumentation(t, page, plate, reason) {
  await openBoard(t, page);
  await segmentTab(page, "propria").click();
  await page.getByPlaceholder("Buscar por frete, placa, motorista, cidade...").fill(plate);
  await pause(300);
  await t.visible(card(page, plate), `${plate} no quadro`);
  await drag(page, card(page, plate), page.locator('[data-pipeline-column="AGUARDANDO_CTE"]'));
  const move = page.getByRole("dialog").filter({ hasText: "Conciliação manual da etapa" });
  await t.visible(move, "o arraste abre a conciliação manual da etapa");
  await chooseByLabel(page, move, "Microetapa exata", "Nota aprovada, aguardando CT-e");
  await chooseByLabel(page, move, "Fonte da informação", "Ligação do motorista");
  await move.getByPlaceholder("Ex.: motorista informou a etapa por telefone").fill(reason);
  await dismissToasts(page);
  await move.getByRole("button", { name: "Confirmar movimentação" }).click();
  await t.hidden(move, "conciliação confirmada", 20000);
  await until(t, () => stageOf(plate), (value) => value === "NOTA_APROVADA_AG_CTE", "banco: etapa Aguardando CT-e/MDF-e");
}

async function openCreate(t, page) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await page.getByRole("button", { name: "Criar frete", exact: true }).click();
  const form = dialog(page);
  await form.waitFor();
  return form;
}

// ------------------------------------------------------------------ TMS (documentos)

const cteSection = (page) => page.locator("[data-smartflow-cte-section]");
const cteStatus = (page) => attr(cteSection(page), "data-cte-status");
const cteCard = (page) => cteSection(page).locator("[data-cte-card]");
const cteAction = (page, action) => cteSection(page).locator(`[data-cte-action="${action}"]`);
const cteFile = (page, kind) => cteSection(page).locator(`[data-cte-file="${kind}"]`);
const cteConference = (page) => page.getByRole("dialog").filter({ has: page.locator("[data-cte-conference]") });
const ctePendencias = (page) =>
  cteConference(page)
    .locator("[data-cte-pendencia]")
    .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()));

async function openCte(t, page, plate) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await openFreight(page, plate, "propria");
  await t.visible(cteSection(page), `seção CT-e no detalhe do ${plate}`, 30000);
  await until(t, () => cteStatus(page), (value) => !!value && value !== "carregando", "CT-e carregado");
  await scrollIntoView(cteSection(page));
}

/** Abre a conferencia do CT-e e espera montada; devolve as pendencias. */
async function openCteConference(t, page, action = "emit") {
  await dismissToasts(page);
  await cteAction(page, action).first().click();
  await t.visible(cteConference(page), "conferência do CT-e aberta");
  await until(
    t,
    () => cteConference(page).locator("[data-cte-section]").count(),
    (value) => value > 0,
    "conferência montada com os dados do frete",
    30000,
  );
  return ctePendencias(page);
}

async function emitCte(t, page) {
  await cteConference(page).locator('[data-cte-confirm="emit"]').click();
  await t.hidden(cteConference(page), "conferência fecha depois do envio", 30000);
}

const ciotSection = (page) => page.locator("[data-smartflow-ciot-section]");
const ciotStatus = (page) => attr(ciotSection(page), "data-ciot-status");
const ciotAction = (page, action) => ciotSection(page).locator(`[data-ciot-action="${action}"]`);
const ciotConference = (page) => page.getByRole("dialog").filter({ has: page.locator("[data-ciot-conference]") });

const mdfeSection = (page) => page.locator("[data-smartflow-mdfe-section]");
const mdfeStatus = (page) => attr(mdfeSection(page), "data-mdfe-status");
const mdfeAction = (page, action) => mdfeSection(page).locator(`[data-mdfe-action="${action}"]`);
const mdfeConference = (page) => page.getByRole("dialog").filter({ has: page.locator("[data-mdfe-conference]") });
const mdfePendencias = (page) =>
  mdfeConference(page)
    .locator("[data-mdfe-pendencia]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mdfe-pendencia")));

const drafts = (page) => page.locator("[data-smartflow-drafts]");
const mdfeDraft = (page) => drafts(page).locator('[data-draft-panel="mdfe"]');
const mdfeDraftField = (page, key) => mdfeDraft(page).locator(`[data-draft-field="${key}"]`);

async function showMdfeDraft(page) {
  const tab = drafts(page).locator('[data-draft-tab="mdfe"]');
  if ((await tab.getAttribute("data-state")) !== "active") await tab.click();
  await mdfeDraft(page).waitFor({ state: "visible", timeout: 10000 });
}

async function openMdfeGroup(page, group) {
  const header = mdfeDraft(page).locator(`[data-draft-group="${group}"] > button`).first();
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
}

const typed = (value) => value === "manual" || value === "override";

async function editMdfeDraft(t, page, group, key, value) {
  await dismissToasts(page);
  await openMdfeGroup(page, group);
  await mdfeDraftField(page, key).locator(`[data-draft-edit="${key}"]`).click();
  await mdfeDraftField(page, key).locator(`[data-draft-input="${key}"]`).fill(String(value));
  await mdfeDraftField(page, key).locator(`[data-draft-save="${key}"]`).click();
  await until(t, () => attr(mdfeDraftField(page, key), "data-origin"), typed, `rascunho do MDF-e: ${key} digitado`);
}

async function chooseMdfeDraft(t, page, group, key, option) {
  await dismissToasts(page);
  await openMdfeGroup(page, group);
  await mdfeDraftField(page, key).locator(`[data-draft-edit="${key}"]`).click();
  await mdfeDraftField(page, key).locator(`[data-draft-input="${key}"]`).click();
  await page.getByRole("option", { name: option }).first().click();
  await mdfeDraftField(page, key).locator(`[data-draft-save="${key}"]`).click();
  await until(t, () => attr(mdfeDraftField(page, key), "data-origin"), typed, `rascunho do MDF-e: ${key} escolhido`);
}

const release = (page) => page.locator("[data-smartflow-release-section]");
const releaseState = (page) => attr(release(page), "data-release-state");
const packageState = (page) => attr(release(page), "data-package-state");
const releaseAction = (page, action) => release(page).locator(`[data-release-action="${action}"]`);
const packageCard = (page) => release(page).locator("[data-package-card]");
const releaseDialog = (page, kind) =>
  page.getByRole("dialog").filter({ has: page.locator(`[data-release-confirm="${kind}"]`) });
const attrs = (locator, name) =>
  locator.evaluateAll((nodes, attribute) => nodes.map((node) => node.getAttribute(attribute)), name);

const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();

/** Login no App Motorista e a tela da viagem. */
async function driverLogin(t, phone, driver) {
  await phone.goto(`${clientUrl("sf-teste")}/app-motorista/`, { waitUntil: "domcontentloaded" });
  await phone.getByPlaceholder("79999999999").fill(driver.phone);
  await phone.getByPlaceholder("Sua senha").fill(password);
  await phone.getByRole("button", { name: "Entrar no aplicativo" }).click();
  await t.visible(phone.getByText("Continuar viagem").first(), `${driver.name} entrou no App Motorista`, 30000);
  await phone.getByText("Continuar viagem").first().click();
}

// ------------------------------------------------------------------ Central

const sessions = new Map();

/** Central com a sessao guardada por e-mail (o segundo fator so no primeiro acesso da execucao). */
async function openCentral(t, email = PLATFORM_EMAIL, options = {}) {
  const saved = sessions.get(email);
  const page = await t.open({ name: "central", ...options, storageState: saved });
  if (!saved) {
    await t.step(`${email} entra no Central com e-mail, senha e o código do autenticador`);
    await centralLogin(t, page, email);
    const file = path.join(qaRoot, "onda-8", `.sessao-${email.split("@")[0]}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.context().storageState({ path: file });
    sessions.set(email, file);
  }
  return page;
}

async function openFiscal(t, page) {
  await page.goto(FISCAL_URL, { waitUntil: "domcontentloaded" });
  await t.visible(page.locator("[data-fiscal-tab]"), "ficha do cliente, aba Fiscal", 30000);
}

const activation = (page) => page.locator("[data-smartflow-activation]");
const activationState = (page) => attr(activation(page), "data-activation-state");
const monitor = (page) => page.locator("[data-smartflow-monitor]");
const trace = (page) => page.locator("[data-smartflow-trace]");

async function refreshMonitor(page) {
  await page.locator("[data-monitor-refresh]").click();
  await pause(600);
}

async function traceFor(t, page, value, message) {
  await trace(page).locator("[data-trace-input]").fill(value);
  await trace(page).locator("[data-trace-submit]").click();
  await t.visible(trace(page).locator("[data-trace-result]"), message, 20000);
}

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "grupo-isolamento",
    demands: ["41"],
    title: "Frete em grupo: cada caminhão com o próprio frete, documento num, recusa e aprovação no outro",
    criteria: [
      "A criação em grupo pela tela faz um frete para cada caminhão, cada um com o seu SmartFlow",
      "A NF-e aprovada num caminhão não entra no frete do outro (o banco e a tela recusam com a placa)",
      "Reprovar a NF-e de um caminhão não mexe na do outro; cada um aprova a sua",
      "Cada frete tem o seu histórico, sem evento do outro",
      "O banco prende o documento ao frete (não muda depois) e a referência é única no cliente",
    ],
    async run(t) {
      const [first, second] = GROUP;
      const owner = await t.open({ name: "dona" });
      await t.step("A dona cria pela tela um frete em grupo para GRP1G11 e GRP2G22");
      await t.login(OWNER, { page: owner });
      const form = await openCreate(t, owner);
      await form.getByRole("button", { name: "Criar Frete em Grupo", exact: true }).click();
      await pick(owner, form, "Selecione o remetente", /^Mineradora Vale do Sul/);
      await pick(owner, form, "Selecione o destinatário", /^Distribuidora Litoral/);
      await pick(owner, form, "Selecione o produto", "Calcário agrícola");
      await form.getByPlaceholder("Ex.: 12500,00").fill("12800,00");
      await form.getByRole("button", { name: /^CIF/ }).first().click();
      await form.getByPlaceholder("Filtrar por placa").fill("GRP");
      for (const plate of GROUP) await form.getByRole("button").filter({ hasText: new RegExp(`^${plate}`) }).first().click();
      await t.shot("criar-frete-em-grupo", { page: owner });
      await dismissToasts(owner);
      await form.getByRole("button", { name: /^Criar frete em grupo/ }).click();
      await expectToast(t, owner, "Frete em grupo criado", "aviso: frete em grupo criado");
      const created = plain(await textOf(owner.locator("[data-sonner-toast]").filter({ hasText: "Frete em grupo criado" })));
      t.check(created.includes("2 caminhões, cada um com o próprio frete."), "aviso: 2 caminhões, cada um com o próprio frete", created);

      const ids = GROUP.map((plate) => freightIdOf(plate));
      t.log(`fretes: ${GROUP.map((plate, index) => `${plate}=${ids[index]}`).join(", ")}`);
      t.check(ids.every(Boolean) && ids[0] !== ids[1], "banco: um frete para cada caminhão");
      const rows = ids.map(
        (id) =>
          sql(
            `select f.sender_id, f.recipient_id, f.freight_value::text, s.fleet_type, s.legacy_flow
             from public.freights f join public.freight_smartflow s on s.freight_id = f.id where f.id = '${id}';`,
          )[0] ?? [],
      );
      t.log(`dados: ${JSON.stringify(rows)}`);
      t.check(
        rows.every((row) => row[3] === "propria" && row[4] === "f") && rows[0][0] === rows[1][0] && rows[0][1] === rows[1][1],
        "banco: mesmos dados comerciais, cada frete com o seu SmartFlow (frota própria)",
      );

      const page = await t.open({ name: "operador" });
      await t.step(`GRP1G11: NF-e 8101 anexada e aprovada`);
      await t.login(OPERATOR, { page });
      await openNfes(t, page, first);
      await attachXml(t, page, 8101);
      await approveXml(t, page, 8101);
      await t.shot("grp1-nfe-aprovada", { page, locator: nfeSection(page) });
      await closeDialog(page);

      await t.step("GRP2G22: a mesma NF-e 8101 é recusada, com a placa do outro caminhão");
      await openNfes(t, page, second);
      await attachNfeFile(page, nfeXmlFile(8101));
      await until(
        t,
        () => textOf(uploadError(page)),
        (text) => text.includes(`Esta NF-e já está em outro frete em andamento (veículo ${first}).`),
        "tela: NF-e já está no frete do GRP1G11",
      );
      await t.shot("grp2-nfe-repetida", { page, locator: nfeSection(page) });
      t.check(docRows(ids[1], "nfe", "id").length === 0, "banco: nada entrou no frete do GRP2G22");
      const sameKey = count(
        `select count(*) from public.freight_fiscal_documents where tenant_id = ${TENANT} and doc_type = 'nfe'
         and access_key = '${nfeKeyOf(MINERADORA, 8101)}';`,
      );
      t.check(sameKey === 1, "banco: a chave da NF-e 8101 está em um frete só");

      await t.step("GRP2G22: a NF-e 8102 é reprovada; a do GRP1G11 continua aprovada");
      await nfeSection(page).locator("[data-nfe-upload]").getByRole("button", { name: "Cancelar" }).click();
      await t.hidden(nfeSection(page).locator("[data-nfe-upload]"), "envio recusado cancelado");
      await attachXml(t, page, 8102, { kg: 52000, value: 9100 });
      await nfeWithReason(page, nfeCard(page, 8102), "reject", "Peso acima da capacidade da carreta do GRP2G22.");
      await until(t, () => attr(nfeCard(page, 8102), "data-nfe-status"), (value) => value === "reprovada", "NF-e 8102 reprovada");
      t.check(docStatusOf(ids[1]) !== docStatusOf(ids[0]), "banco: cada frete com o seu microstatus", [docStatusOf(ids[0]), docStatusOf(ids[1])]);
      t.check(
        sqlValue(`select status from public.freight_fiscal_documents where freight_id = '${ids[0]}' and doc_type = 'nfe';`) === "aprovada",
        "banco: a NF-e do GRP1G11 continua aprovada",
      );
      await t.shot("grp2-nfe-reprovada", { page, locator: nfeSection(page) });

      await t.step("GRP2G22: a NF-e 8103 entra no lugar e é aprovada");
      await attachNfeFile(page, nfeXmlFile(8103, { value: 15900 }), { from: nfeCard(page, 8102) });
      await expectToast(t, page, "Nova versão enviada para conferência", "aviso: NF-e 8103 enviada no lugar da 8102");
      await approveXml(t, page, 8103);
      await t.shot("grp2-nfe-aprovada", { page, locator: nfeSection(page) });

      await t.step("Cada frete com o seu histórico");
      const keysOf = (id) =>
        sql(
          `select d.access_key from public.freight_document_events e join public.freight_fiscal_documents d on d.id = e.document_id
           where e.freight_id = '${id}' and d.doc_type = 'nfe' group by d.access_key order by 1;`,
        ).map((row) => row[0]);
      const firstKeys = keysOf(ids[0]);
      const secondKeys = keysOf(ids[1]);
      t.log(`histórico GRP1G11: ${firstKeys.join(", ")} · GRP2G22: ${secondKeys.join(", ")}`);
      t.check(sameList(firstKeys, [nfeKeyOf(MINERADORA, 8101)]), "histórico do GRP1G11: só a NF-e 8101");
      t.check(
        sameList(secondKeys, [nfeKeyOf(MINERADORA, 8102), nfeKeyOf(MINERADORA, 8103)]),
        "histórico do GRP2G22: só as NF-e 8102 e 8103",
      );
      const shownSecond = plain(await textOf(timeline(page)));
      t.check(!shownSecond.includes("8101"), "tela: o histórico do GRP2G22 não mostra a NF-e do outro", shownSecond.slice(0, 300));
      await t.shot("grp2-historico", { page, locator: timeline(page) });
      await closeDialog(page);
      await openNfes(t, page, first);
      const shownFirst = plain(await textOf(timeline(page)));
      t.check(!shownFirst.includes("8102") && !shownFirst.includes("8103"), "tela: o histórico do GRP1G11 não mostra as NF-e do outro");
      t.check((await attr(nfeCard(page, 8101), "data-nfe-status")) === "aprovada", "tela: a NF-e do GRP1G11 continua aprovada");

      await t.step("O banco prende cada documento ao seu frete");
      const [nfeId, reference] = docRows(ids[0], "nfe", "id, reference")[0] ?? [];
      const move = tryRaw(`update public.freight_fiscal_documents set freight_id = '${ids[1]}' where id = '${nfeId}';`);
      t.check(move.includes("SMARTFLOW_DOCUMENT_FIELD_IMMUTABLE"), "banco: o frete do documento não muda depois de gravado", move.slice(0, 200));
      // Mesmo tipo e mesma referencia no outro frete; rollback no fim (se passasse, nada fica).
      const duplicate = tryRaw(`begin;
insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment, reference)
select d.tenant_id, '${ids[1]}', 'nfe', 'em_conferencia', d.provider, d.environment, d.reference
from public.freight_fiscal_documents d where d.id = '${nfeId}';
rollback;`);
      t.check(
        duplicate.includes("freight_fiscal_documents_reference_uidx"),
        `banco: a referência ${reference} é única no cliente (o mesmo documento não entra em dois fretes)`,
        duplicate.slice(0, 200),
      );
    },
  },

  {
    id: "tiro-longo-sequencia",
    demands: ["42"],
    title: "Tiro longo: cada trecho é um frete com os seus documentos, e o painel mostra em que trecho a viagem está",
    criteria: [
      "O tiro longo criado pela tela vira um frete por trecho, na ordem, com o primeiro em andamento",
      "O painel mostra o trecho atual, os próximos e os documentos de cada um",
      "A NF-e do trecho 1 fica só no trecho 1",
      "Quando o trecho 1 termina, o trecho 2 começa sem documento nenhum e o painel mostra o avanço",
    ],
    async run(t) {
      setDriverAppMode("long_trip_multi_freight");
      t.log("configuração do cliente: App Motorista no modo de tiro longo com vários fretes");
      const owner = await t.open({ name: "dona" });
      await t.step("A dona cria pela tela um tiro longo de 3 trechos para o LNG1L11");
      await t.login(OWNER, { page: owner });
      const form = await openCreate(t, owner);
      await form.getByRole("button", { name: "Tiro Longo", exact: true }).click();
      await pick(owner, form, "Selecione o trator", /^LNG1L11/);
      if ((await form.getByRole("combobox").filter({ hasText: "Selecione o motorista" }).count()) > 0) {
        await pick(owner, form, "Selecione o motorista", /^Tiago Moura/);
      }
      const legs = [
        { sender: /^Mineradora Vale do Sul/, recipient: /^Distribuidora Litoral/, product: "Calcário agrícola", value: "9800,00" },
        { sender: /^Cerâmica Horizonte/, recipient: /^Distribuidora Litoral/, product: "Argila expandida", value: "8700,00" },
        { sender: /^Mineradora Vale do Sul/, recipient: /^Construtora Pilar/, product: "Calcário agrícola", value: "7600,00" },
      ];
      for (const [index, leg] of legs.entries()) {
        if (index > 0) await form.getByRole("button", { name: "Adicionar frete à rota" }).click();
        await pick(owner, form, "Selecione o remetente", leg.sender);
        await pick(owner, form, "Selecione o destinatário", leg.recipient);
        await pick(owner, form, "Selecione o produto", leg.product);
        if ((await form.getByRole("combobox").filter({ hasText: "Selecione uma caçamba" }).count()) > 0) {
          await pick(owner, form, "Selecione uma caçamba", /^LNR3E33/);
        }
        await form.getByPlaceholder("Ex.: 12500,00").nth(index).fill(leg.value);
        await form.getByRole("button", { name: /^CIF/ }).nth(index).click();
      }
      await t.shot("criar-tiro-longo", { page: owner });
      await dismissToasts(owner);
      await form.getByRole("button", { name: "Criar tiro longo" }).click();
      await expectToast(t, owner, "Tiro longo criado", "aviso: tiro longo criado");

      const segments = sql(
        `select f.id, f.trip_sequence, f.lifecycle_status, f.trip_cycle_id
         from public.freights f
         where f.trip_cycle_id = (select trip_cycle_id from public.freights where id = ${freightOf(LONG)})
         order by f.trip_sequence;`,
      );
      t.log(`trechos: ${JSON.stringify(segments.map((row) => `${row[1]}:${row[2]}`))}`);
      t.check(segments.length === 3, "banco: três fretes no mesmo ciclo de viagem");
      t.check(
        segments.map((row) => row[2]).join(",") === "active,planned,planned",
        "banco: o trecho 1 em andamento, os outros dois na fila",
      );
      t.check(segments[0][0] === freightIdOf(LONG), "banco: o caminhão está no trecho 1");

      const page = await t.open({ name: "operador" });
      await t.step("O painel do LNG1L11 mostra a sequência: trecho 1 de 3");
      await t.login(OPERATOR, { page });
      await openNfes(t, page, LONG);
      const sequence = panel(page).locator("[data-smartflow-trip-sequence]");
      await t.visible(sequence, "seção Tiro longo no painel");
      t.check((await attr(sequence, "data-smartflow-trip-sequence")) === "3", "três trechos");
      t.check(plain(await textOf(sequence.locator("[data-trip-sequence-title]"))) === "Tiro longo · trecho 1 de 3", "título: trecho 1 de 3");
      const seg = (n) => sequence.locator(`[data-trip-segment="${n}"]`);
      t.check((await attr(seg(1), "data-trip-segment-current")) === "sim", "trecho 1: este frete");
      t.check(
        (await attr(seg(2), "data-trip-segment-lifecycle")) === "planned" && (await attr(seg(3), "data-trip-segment-lifecycle")) === "planned",
        "trechos 2 e 3: na fila",
      );
      const routeTwo = plain(await textOf(seg(2)));
      t.check(routeTwo.includes("Uberlândia") || routeTwo.includes("Cerâmica"), "trecho 2: a rota da Cerâmica", routeTwo);
      t.check((await sequence.locator("[data-trip-document]").count()) === 0, "nenhum documento ainda");
      await t.shot("tiro-longo-trecho-1", { page, locator: sequence });

      await t.step("Trecho 1: NF-e 8201 anexada e aprovada; ela fica só no trecho 1");
      await attachXml(t, page, 8201, { value: 14800 });
      await approveXml(t, page, 8201);
      await until(
        t,
        () => seg(1).locator('[data-trip-document="nfe"]').count(),
        (value) => value === 1,
        "trecho 1: a NF-e aparece no trecho, sem recarregar",
      );
      t.check(
        (await seg(2).locator("[data-trip-document]").count()) === 0 && (await seg(3).locator("[data-trip-document]").count()) === 0,
        "trechos 2 e 3: sem documento",
      );
      t.check(
        docRows(segments[1][0], "nfe", "id").length === 0 && docRows(segments[2][0], "nfe", "id").length === 0,
        "banco: a NF-e é só do frete do trecho 1",
      );
      await t.shot("tiro-longo-nfe-no-trecho-1", { page, locator: sequence });
      await closeDialog(page);

      await t.step("O trecho 1 é entregue e finalizado; o trecho 2 começa");
      // A finalizacao do frete deixa o caminhao sem frete atual; o banco conclui o trecho e libera o
      // proximo (fila do tiro longo). A saida para a entrega passa pela liberacao (Onda 7): aqui pela
      // excecao, o caminho oficial com pendencia.
      releaseByException(LONG, "Trecho 1 entregue (o roteiro testa a sequência, não a liberação)");
      sql(`update public.vehicles set current_freight_id = null where plate = '${LONG}';`);
      const after = sql(
        `select id, lifecycle_status from public.freights where trip_cycle_id = '${segments[0][3]}' order by trip_sequence;`,
      );
      t.log(`trechos depois: ${JSON.stringify(after.map((row) => row[1]))}`);
      t.check(after.map((row) => row[1]).join(",") === "completed,active,planned", "banco: trecho 1 concluído, trecho 2 em andamento");
      t.check(freightIdOf(LONG) === segments[1][0], "banco: o caminhão passou para o frete do trecho 2");
      t.check(docRows(segments[1][0], "nfe", "id").length === 0, "banco: o trecho 2 começa sem documento");

      await openNfes(t, page, LONG);
      const next = panel(page).locator("[data-smartflow-trip-sequence]");
      await until(
        t,
        async () => plain(await textOf(next.locator("[data-trip-sequence-title]"))),
        (value) => value === "Tiro longo · trecho 2 de 3",
        "título: trecho 2 de 3",
      );
      const nextSeg = (n) => next.locator(`[data-trip-segment="${n}"]`);
      t.check((await attr(nextSeg(1), "data-trip-segment-lifecycle")) === "completed", "trecho 1: concluído");
      t.check((await nextSeg(1).locator('[data-trip-document="nfe"]').count()) === 1, "trecho 1: a NF-e continua nele");
      t.check((await attr(nextSeg(2), "data-trip-segment-current")) === "sim", "trecho 2: este frete");
      t.check((await nextSeg(2).locator("[data-trip-document]").count()) === 0, "trecho 2: sem documento");
      t.check(plain(await textOf(next)).includes("1 de 3 trechos concluídos"), "dica: 1 de 3 trechos concluídos");
      t.check(
        sqlValue(`select count(*) from public.freight_fiscal_documents where freight_id = '${freightIdOf(LONG)}';`) === "0" &&
          plain(await textOf(nfeSection(page).locator("[data-nfe-summary]"))) === "nenhuma em uso",
        "tela: o trecho 2 sem NF-e",
      );
      await t.shot("tiro-longo-trecho-2", { page, locator: next });
      setDriverAppMode("single_freight");
    },
  },

  {
    id: "ativacao-controlada",
    demands: ["46"],
    title: "Ativação conferida pelo Central: desligar avisa os fretes, ligar confere a configuração e põe os fretes em andamento no fluxo antigo",
    criteria: [
      "O interruptor comum do módulo não liga o SmartFlow: a ativação é na aba Fiscal",
      "Desligar não apaga nada, avisa na timeline dos fretes acompanhados e fica na auditoria",
      "Sem a Focus NF ativa o SmartFlow não liga (tela e banco)",
      "Ligar mostra os fretes que terminam no fluxo antigo e marca só os em andamento sem documento do SmartFlow",
      "O frete no fluxo antigo mostra o selo e o aviso; o próximo trecho do tiro longo já entra no SmartFlow",
      "O banco recusa CT-e pelo SmartFlow num frete do fluxo antigo",
    ],
    async run(t) {
      const groupIds = GROUP.map((plate) => freightIdOf(plate));
      const longIds = sql(
        `select id from public.freights where trip_cycle_id = (select trip_cycle_id from public.freights where id = ${freightOf(LONG)})
         order by trip_sequence;`,
      ).map((row) => row[0]);
      const central = await openCentral(t);
      await t.step("Aba Fiscal: SmartFlow ligado");
      await openFiscal(t, central);
      await until(t, () => activationState(central), (value) => value === "ligado", "ativação: ligado");
      await t.shot("ativacao-ligado", { page: central, locator: activation(central) });

      await t.step("Desligar o SmartFlow pela aba Fiscal");
      const watched = count(
        `select count(*) from public.freight_smartflow s join public.freights f on f.id = s.freight_id
         where s.tenant_id = ${TENANT} and f.lifecycle_status = 'active' and not s.legacy_flow;`,
      );
      const auditOff = auditCount("smartflow_deactivated");
      await dismissToasts(central);
      await activation(central).locator("[data-activation-off]").click();
      const off = central.locator('[data-activation-confirm="deactivate"]');
      await t.visible(off, "diálogo: Desligar o SmartFlow?");
      t.check(plain(await textOf(off)).includes("Nada é apagado"), "o diálogo diz que nada é apagado");
      await t.shot("desligar-confirmacao", { page: central, locator: off });
      await off.locator("[data-activation-confirm-off]").click();
      await expectToast(t, central, "SmartFlow desligado", "aviso: SmartFlow desligado");
      const offToast = plain(await textOf(central.locator("[data-sonner-toast]").filter({ hasText: "SmartFlow desligado" })));
      t.check(offToast.includes(`${watched} fretes em andamento receberam o aviso na timeline`), `aviso: ${watched} fretes avisados`, offToast);
      await until(t, () => activationState(central), (value) => value === "pronto", "ativação: pronto para ligar (configuração conferida)");
      t.check(!moduleOn(), "banco: módulo desligado");
      t.check(auditCount("smartflow_deactivated") === auditOff + 1, "auditoria: master.smartflow_deactivated");
      t.check(
        count(`select count(*) from public.freight_document_events where tenant_id = ${TENANT} and event_type = 'smartflow.desligado'
               and actor_label = '${CLIENT_FACING_ACTOR}' and details ->> 'desligado_por' = '${CLIENT_FACING_ACTOR}';`) >= watched,
        `banco: aviso na timeline de cada frete acompanhado, por ${CLIENT_FACING_ACTOR}`,
      );
      t.check(eventsOf(groupIds[0], "smartflow.desligado") === 1, "banco: o GRP1G11 recebeu o aviso");
      await t.shot("desligado", { page: central, locator: activation(central) });

      await t.step("Na aba Módulos, o interruptor do SmartFlow não liga: manda para a aba Fiscal");
      await central.goto(MODULES_URL, { waitUntil: "domcontentloaded" });
      const hint = central.locator('[data-module-activation-elsewhere="smartflow_docs"]');
      await t.visible(hint, "aviso no módulo SmartFlow documental", 30000);
      t.check(
        plain(await textOf(hint)).includes("Ligue o SmartFlow pela aba Fiscal do cliente, em Ativação"),
        "aviso: ligue pela aba Fiscal, em Ativação",
        plain(await textOf(hint)),
      );
      const moduleSwitch = central.locator("li").filter({ has: hint }).getByRole("switch");
      t.check(await moduleSwitch.isDisabled(), "interruptor do SmartFlow desligado e bloqueado");
      await t.shot("modulos-ativacao-na-aba-fiscal", { page: central, locator: central.locator("li").filter({ has: hint }) });

      await t.step("A Focus NF desativada segura a ativação");
      await openFiscal(t, central);
      await dismissToasts(central);
      await central.locator('[data-fiscal-status-button="inactive"][data-section="focus_nfe"]').click();
      await until(
        t,
        () => central.locator('[data-activation-problem="FOCUS_INATIVA"]').count(),
        (value) => value === 1,
        "falta para ligar: ativar a Focus NF",
      );
      t.check((await activationState(central)) === "bloqueado", "ativação: bloqueado");
      t.check(await activation(central).locator("[data-activation-on]").isDisabled(), "Ligar SmartFlow desabilitado");
      await t.shot("ativacao-bloqueada-focus", { page: central, locator: activation(central) });
      const blocked = tryRaw(`select public.smartflow_admin_activate(${TENANT}, 'Roteiro E2E', '${PLATFORM}');`);
      t.check(blocked.includes("SMARTFLOW_ACTIVATION_BLOCKED:FOCUS_INATIVA"), "banco: ativação recusada sem a Focus ativa", blocked.slice(0, 200));
      t.check(!moduleOn(), "banco: módulo continua desligado");
      await dismissToasts(central);
      await central.locator('[data-fiscal-status-button="active"][data-section="focus_nfe"]').click();
      await until(
        t,
        () => central.locator('[data-activation-problem="FOCUS_INATIVA"]').count(),
        (value) => value === 0,
        "Focus NF ativa de novo: a pendência some",
      );

      await t.step("Antes de ligar: os fretes em andamento que terminam no fluxo antigo");
      await until(t, () => activationState(central), (value) => value === "pronto", "ativação: pronto");
      const pendingBox = activation(central).locator("[data-activation-pending]");
      const pending = Number(await attr(pendingBox, "data-activation-pending"));
      const expected = sql(
        `select f.id from public.freights f
         where f.tenant_id = ${TENANT} and f.lifecycle_status = 'active'
           and not coalesce((select legacy_flow from public.freight_smartflow s where s.freight_id = f.id), false)
           and not exists (select 1 from public.freight_fiscal_documents d where d.freight_id = f.id and d.doc_type in ('cte', 'ciot', 'mdfe'));`,
      ).map((row) => row[0]);
      t.log(`fretes que ficam no fluxo antigo: ${expected.length}`);
      t.check(pending === expected.length, `${pending} fretes em andamento terminam no fluxo antigo`);
      t.check(
        [...groupIds, longIds[1]].every((id) => expected.includes(id)) && !expected.includes(longIds[2]),
        "a lista tem os dois caminhões do grupo e o trecho 2 do tiro longo, não o trecho 3 (ainda na fila)",
      );
      const pendingText = plain(await textOf(pendingBox));
      t.check(pendingText.includes("GRP1G11") || pendingText.includes("e mais"), "a lista mostra as placas", pendingText.slice(0, 200));
      t.check(
        (await activation(central).locator('[data-activation-warning="HOMOLOGACAO"]').count()) === 1,
        "aviso (não impede): a Focus está em homologação",
      );
      t.check(Number(await attr(activation(central).locator("[data-activation-recipients]"), "data-activation-recipients")) >= 1, "os alertas vão para o dono do cliente");
      await t.shot("ativacao-pronta", { page: central, locator: activation(central) });

      await t.step("Ligar o SmartFlow");
      const auditOn = auditCount("smartflow_activated");
      await dismissToasts(central);
      await activation(central).locator("[data-activation-on]").click();
      const on = central.locator('[data-activation-confirm="activate"]');
      await t.visible(on, "diálogo: Ligar o SmartFlow para este cliente?");
      t.check(plain(await textOf(on)).includes(`${pending} fretes em andamento terminam no fluxo antigo`), "o diálogo avisa quantos ficam no fluxo antigo");
      await t.shot("ligar-confirmacao", { page: central, locator: on });
      await on.locator("[data-activation-confirm-on]").click();
      await expectToast(t, central, "SmartFlow ligado", "aviso: SmartFlow ligado");
      await until(t, () => activationState(central), (value) => value === "ligado", "ativação: ligado");
      t.check(moduleOn(), "banco: módulo ligado");
      t.check(auditCount("smartflow_activated") === auditOn + 1, "auditoria: master.smartflow_activated");
      const auditMeta = auditLast("smartflow_activated");
      t.check(auditMeta?.legacy_pending === pending && auditMeta?.actor_email === PLATFORM_EMAIL, "auditoria: quantos ficaram no fluxo antigo e quem ligou", auditMeta);
      const legacyText = plain(await textOf(activation(central).locator("[data-activation-legacy]")));
      t.check(legacyText.includes("seguem no fluxo antigo desde a ativação"), "a aba Fiscal mostra quantos seguem no fluxo antigo", legacyText);
      await t.shot("ligado-com-fluxo-antigo", { page: central, locator: activation(central) });

      await t.step("Banco: só os fretes em andamento sem documento ficaram no fluxo antigo");
      t.check(groupIds.every((id) => legacyOf(id)), "GRP1G11 e GRP2G22: fluxo antigo");
      t.check(legacyOf(longIds[1]) && !legacyOf(longIds[2]), "tiro longo: trecho 2 no fluxo antigo, trecho 3 (na fila) não");
      t.check(!legacyOf(freightIdOf("SFD4D44")), "SFD4D44 (com CT-e e CIOT) continua no SmartFlow");
      t.check(eventsOf(groupIds[0], "smartflow.fluxo_antigo") === 1, "timeline do GRP1G11: frete no fluxo antigo");
      const [legacyActor, legacyBy] = eventRow(groupIds[0], "smartflow.fluxo_antigo", "actor_label, details ->> 'ativado_por'");
      t.check(legacyActor === CLIENT_FACING_ACTOR && legacyBy === CLIENT_FACING_ACTOR, `quem ligou, para o cliente: ${CLIENT_FACING_ACTOR}`, [legacyActor, legacyBy]);
      const refused = tryRaw(`begin;
select set_config('smartflow.actor_kind', 'integracao', true), set_config('smartflow.actor_label', 'Simulador Focus NF', true);
insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment, reference)
select tenant_id, id, 'cte', 'processando', 'focus_nfe', 'homologacao', 'CTE' || replace(id::text, '-', '') || '9'
from public.freights where id = '${groupIds[0]}';
commit;`);
      t.check(refused.includes("SMARTFLOW_LEGACY_FLOW"), "banco: CT-e pelo SmartFlow recusado no frete do fluxo antigo", refused.slice(0, 200));

      const owner = await t.open({ name: "dona" });
      await t.step("TMS: o GRP1G11 com o selo e o aviso do fluxo antigo");
      await t.login(OWNER, { page: owner });
      await openBoard(t, owner);
      await t.visible(segmentTab(owner, "propria"), "SmartFlow ligado de novo: abas Frota própria e Terceiros", 30000);
      await owner.getByPlaceholder("Buscar por frete, placa, motorista, cidade...").fill("GRP");
      await pause(300);
      await t.visible(card(owner, "GRP1G11").locator("[data-smartflow-legacy-badge]"), "card do GRP1G11: Fluxo antigo");
      await t.shot("quadro-fluxo-antigo", { page: owner, locator: card(owner, "GRP1G11") });
      await openFreight(owner, "GRP1G11", "propria");
      const banner = dialog(owner).locator("[data-smartflow-legacy]");
      await t.visible(banner, "detalhe: aviso de fluxo antigo", 30000);
      t.check(plain(await textOf(banner)).includes("Frete em andamento quando o SmartFlow foi ligado"), "aviso: frete em andamento quando o SmartFlow foi ligado");
      await t.visible(event(owner, "smartflow.fluxo_antigo"), "timeline: frete no fluxo antigo");
      const offEvent = plain(await textOf(event(owner, "smartflow.desligado")));
      t.check(offEvent.includes("SmartFlow desligado") && offEvent.includes(`Desligado por ${CLIENT_FACING_ACTOR}.`), "timeline: SmartFlow desligado, por Equipe FrotaK", offEvent);
      t.check(!offEvent.includes("@"), "timeline: sem o e-mail de quem da equipe FrotaK desligou");
      await scrollIntoView(banner);
      await t.shot("detalhe-fluxo-antigo", { page: owner, locator: panel(owner) });
      await closeDialog(owner);

      await t.step("TMS: o tiro longo mostra que o trecho 3 já entra no SmartFlow");
      await openFreight(owner, LONG, "propria");
      const sequence = panel(owner).locator("[data-smartflow-trip-sequence]");
      await t.visible(sequence, "sequência do tiro longo no painel do trecho 2 (fluxo antigo)", 30000);
      t.check((await attr(sequence.locator('[data-trip-segment="2"]'), "data-trip-segment-legacy")) === "sim", "trecho 2: Fluxo antigo");
      t.check((await attr(sequence.locator('[data-trip-segment="3"]'), "data-trip-segment-legacy")) === null, "trecho 3: SmartFlow");
      await t.shot("tiro-longo-fluxo-antigo", { page: owner, locator: sequence });
    },
  },

  {
    id: "focus-fora-alerta",
    demands: ["44"],
    title: "Frete novo no SmartFlow; a Focus NF cai na emissão do CT-e: alerta aberto e o dono avisado",
    criteria: [
      "O frete criado depois da ativação segue o SmartFlow (não o fluxo antigo)",
      "Com a Focus fora do ar o CT-e fica em processamento, sem emitir de novo, e cada chamada fica registrada",
      "Três erros técnicos seguidos abrem um alerta só, com o fornecedor, a placa e o último erro",
      "O dono recebe a notificação no TMS, com o link para a Central de Fretes",
    ],
    async run(t) {
      const owner = await t.open({ name: "dona" });
      await t.step("A dona cria pela tela o frete do SFA1A11 (Mineradora → Distribuidora Litoral)");
      await t.login(OWNER, { page: owner });
      const form = await openCreate(t, owner);
      await pick(owner, form, "Selecione o veículo", /^SFA1A11/);
      await pick(owner, form, "Selecione o remetente", /^Mineradora Vale do Sul/);
      await pick(owner, form, "Selecione o destinatário", /^Distribuidora Litoral/);
      await pick(owner, form, "Selecione o produto", "Calcário agrícola");
      await form.getByPlaceholder("Ex.: 12500,00").fill("12500,00");
      await form.getByRole("button", { name: /^CIF/ }).first().click();
      await dismissToasts(owner);
      await form.getByRole("button", { name: /^Criar frete$/ }).click();
      await until(t, () => freightIdOf(E2E), (value) => !!value, "banco: frete do SFA1A11 criado");
      const freightId = freightIdOf(E2E);
      t.log(`frete ${freightId}`);
      t.check(!legacyOf(freightId), "banco: frete novo no SmartFlow (não no fluxo antigo)");
      const rate = sqlValue(`select coalesce(freight_tax_rate::text, '') from public.freights where id = '${freightId}';`);
      t.log(`alíquota de ICMS gravada no frete: ${rate || "nenhuma"}`);
      await closeDialog(owner);

      const page = await t.open({ name: "operador" });
      await t.step("NF-e 8301 anexada e aprovada");
      await t.login(OPERATOR, { page });
      await openNfes(t, page, E2E);
      t.check((await dialog(page).locator("[data-smartflow-legacy]").count()) === 0, "tela: sem aviso de fluxo antigo");
      await attachXml(t, page, 8301);
      await approveXml(t, page, 8301);
      await closeDialog(page);

      await t.step("Carlos liga avisando que carregou: o operador leva o card para a documentação");
      await moveToDocumentation(t, page, E2E, "Motorista ligou: carregado, nota fiscal aprovada");

      await t.step("Conferência do CT-e pronta");
      await openCte(t, page, E2E);
      const pendencias = await openCteConference(t, page);
      t.log(`pendências do CT-e: ${JSON.stringify(pendencias)}`);
      t.check(pendencias.length === 0, "conferência do CT-e sem pendência", pendencias);
      await t.shot("cte-conferencia-pronta", { page, locator: cteConference(page) });

      await t.step("A Focus NF cai; o operador emite o CT-e");
      const mark = logMark("simulador-focus.jsonl");
      t.check((await focusDown(true)) === true, "simulador: Focus NF fora do ar (503 em tudo)");
      await dismissToasts(page);
      await emitCte(t, page);
      await expectToast(t, page, "CT-e enviado sem resposta da Focus NF", "aviso: enviado sem resposta da Focus NF");
      await until(t, () => cteStatus(page), (value) => value === "processando", "CT-e em processamento, sem emitir de novo");
      const [docId, reference] = currentDoc(E2E, "cte", "id, reference");
      t.log(`CT-e ${docId} referência ${reference}`);
      await t.shot("cte-sem-resposta", { page, locator: cteSection(page) });

      await t.step("Consultar agora: a Focus continua fora");
      for (let index = 0; index < 4 && openAlerts("integracao_falhando").length === 0; index += 1) {
        await dismissToasts(page);
        await until(t, () => cteAction(page, "consult").count(), (value) => value === 1, "botão Consultar agora", 20000);
        await cteAction(page, "consult").click();
        await expectToast(t, page, "Não foi possível consultar o CT-e", "aviso: não foi possível consultar o CT-e");
        await pause(400);
      }
      const consultToast = plain(await textOf(page.locator("[data-sonner-toast]").filter({ hasText: "Não foi possível consultar o CT-e" })));
      t.check(consultToast.includes("Não foi possível falar com a Focus NF agora"), "motivo: não foi possível falar com a Focus NF", consultToast);
      const attempts = sql(
        `select operation, outcome, coalesce(response_status::text, ''), correlation_id
         from public.freight_fiscal_attempts where document_id = '${docId}' order by started_at;`,
      );
      t.log(`tentativas: ${JSON.stringify(attempts.map((row) => `${row[0]}:${row[1]}:${row[2]}`))}`);
      t.check(attempts.filter((row) => row[1] === "erro_tecnico").length >= 3, "banco: pelo menos três erros técnicos seguidos");
      t.check(attempts.filter((row) => row[0] === "emissao").length === 1, "banco: uma emissão só (as outras são consultas)");
      t.check(logSince("simulador-focus.jsonl", mark).filter((entry) => entry.down).length >= 3, "simulador: as chamadas chegaram e receberam 503");

      await t.step("Alerta aberto: Focus NF com 3 erros técnicos seguidos");
      const [alert] = openAlerts("integracao_falhando");
      t.log(`alerta: ${JSON.stringify(alert)}`);
      t.check(!!alert && alert[1] === "focus_nfe" && alert[2] === freightId, "banco: alerta da Focus NF, no frete do SFA1A11");
      t.check(alert?.[5]?.startsWith("Focus NF com 3 erros técnicos seguidos em 15 minutos."), "alerta: 3 erros técnicos seguidos em 15 minutos", alert?.[5]);
      t.check(Number(alert?.[4]) >= 1, "alerta: o dono foi avisado");
      t.check(openAlerts("integracao_falhando").length === 1, "um alerta só, mesmo com mais erros");
      const notice = sql(
        `select title, body, link_path from public.notifications
         where source = 'smartflow' and source_id = '${alert[0]}' and user_id = '${userId(OWNER)}';`,
      )[0];
      t.check(
        notice?.[0] === "SmartFlow: falha nas integrações" && notice?.[1]?.startsWith("SFA1A11 · Focus NF com 3 erros") && notice?.[2] === "/gestao-frota",
        "banco: notificação para a dona, com a placa e o link da Central de Fretes",
        notice,
      );

      await t.step("A dona vê o aviso no TMS");
      await owner.reload({ waitUntil: "domcontentloaded" });
      const bell = owner.getByRole("button", { name: /^Notificações: \d+ não lidas?$/ });
      await t.visible(bell, "sino: notificações não lidas", 30000);
      await t.goto("/notificacoes", { page: owner });
      const item = owner.locator("li").filter({ hasText: "SmartFlow: falha nas integrações" }).first();
      await t.visible(item, "Notificações: SmartFlow: falha nas integrações", 30000);
      const itemText = plain(await textOf(item));
      t.check(itemText.includes("SFA1A11") && itemText.includes("Focus NF com 3 erros técnicos seguidos"), "a notificação diz a placa e o motivo", itemText);
      await t.shot("notificacao-alerta", { page: owner, locator: item });
      await item.getByRole("button").first().click();
      await owner.waitForURL((url) => url.pathname.startsWith("/gestao-frota"), { timeout: 20000 });
      t.check(true, "a notificação leva à Central de Fretes");
    },
  },

  {
    id: "monitoramento-central",
    demands: ["44"],
    title: "Monitoramento no Central: chamadas, falhas, busca do suporte e alertas que fecham sozinhos ou à mão",
    criteria: [
      "O Central mostra, por fornecedor e operação, chamadas, erros técnicos e tempo, só com metadados",
      "O alerta aberto aparece com o fornecedor, a placa, as ocorrências e quantos foram avisados",
      "Rastrear pela correlação, pela placa ou pela referência traz o frete, os documentos e as chamadas",
      "A Focus volta: o envio de novo autoriza o CT-e e o alerta fecha sozinho",
      "Documento parado em processamento abre alerta; encerrar à mão fica na auditoria e não reabre o mesmo problema",
      "O usuário de consulta vê o monitoramento, mas não encerra alerta nem liga ou desliga",
    ],
    async run(t) {
      const freightId = freightIdOf(E2E);
      const [, reference] = currentDoc(E2E, "cte", "id, reference");
      const [alert] = openAlerts("integracao_falhando");
      t.check(!!alert, "alerta da Focus aberto (cenário anterior)");
      const central = await openCentral(t);
      await t.step("Monitoramento: a Focus NF com erros técnicos e o alerta aberto");
      await openFiscal(t, central);
      await t.visible(monitor(central), "seção Monitoramento", 30000);
      await scrollIntoView(monitor(central));
      t.check((await attr(monitor(central), "data-monitor-hours")) === "24", "janela de 24 horas");
      t.check(Number(await attr(monitor(central), "data-monitor-open-alerts")) >= 1, "alertas abertos");
      const focusCard = monitor(central).locator('[data-monitor-provider="focus_nfe"]');
      await t.visible(focusCard, "cartão da Focus NF");
      t.check(Number(await attr(focusCard, "data-technical")) >= 3, "Focus NF: erros técnicos contados");
      t.check(plain(await textOf(focusCard)).includes("erro técnico"), "cartão: chamadas, sucesso, recusa e erro técnico");
      await t.visible(monitor(central).locator('[data-monitor-operation="focus_nfe:cte:emissao"]'), "operação: emissão do CT-e");
      await t.visible(monitor(central).locator('[data-monitor-operation="focus_nfe:cte:consulta"]'), "operação: consulta do CT-e");
      const openBox = monitor(central).locator(`[data-monitor-alert="${alert[0]}"]`);
      await t.visible(openBox, "alerta: Integração falhando");
      const alertText = plain(await textOf(openBox));
      t.check(
        alertText.includes("Integração falhando") && alertText.includes("Focus NF") && alertText.includes("SFA1A11") && alertText.includes("pessoa"),
        "alerta: fornecedor, placa, ocorrências e quem foi avisado",
        alertText,
      );
      const text = plain(await textOf(monitor(central)));
      t.check(!text.includes("token") && !text.includes("SEGREDO") && !text.includes("<html"), "nada do corpo das respostas nem segredo na tela");
      await t.shot("monitoramento-focus-fora", { page: central, locator: monitor(central) });

      await t.step("Falhas recentes: Rastrear pela correlação");
      const failure = monitor(central).locator('[data-monitor-attempt][data-attempt-outcome="erro_tecnico"]').first();
      await t.visible(failure, "falha recente da Focus NF");
      const failureText = plain(await textOf(failure));
      t.check(failureText.includes("HTTP 503") && failureText.includes(reference), "falha: HTTP 503 e a referência do CT-e", failureText);
      const correlation = await attr(failure.locator("[data-attempt-correlation]"), "data-attempt-correlation");
      await failure.locator("[data-attempt-trace]").click();
      await t.visible(trace(central).locator("[data-trace-result]"), "resultado da busca", 20000);
      t.check((await trace(central).locator("[data-trace-input]").inputValue()) === correlation, "a busca usa a correlação da falha");
      t.check((await attr(trace(central).locator("[data-trace-result]"), "data-trace-freights")) === "1", "um frete encontrado");
      t.check((await trace(central).locator(`[data-trace-freight="${freightId}"]`).count()) === 1, "o frete do SFA1A11");
      t.check((await trace(central).locator('[data-trace-document="cte"]').count()) === 1, "o CT-e do frete");
      const attemptsFound = await attrs(trace(central).locator("[data-trace-result] [data-attempt-correlation]"), "data-attempt-correlation");
      const freightAttempts = count(`select count(*) from public.freight_fiscal_attempts where freight_id = '${freightId}';`);
      t.log(`chamadas na busca: ${attemptsFound.length} (do frete no banco: ${freightAttempts})`);
      t.check(attemptsFound.includes(correlation), "a chamada daquela correlação está no resultado");
      t.check(attemptsFound.length === freightAttempts, "com as outras chamadas do mesmo frete (o contexto inteiro para o suporte)");
      await t.shot("rastrear-correlacao", { page: central, locator: trace(central) });

      await t.step("Rastrear pela placa e pela referência");
      await traceFor(t, central, "SFA1A11", "busca pela placa");
      t.check((await trace(central).locator(`[data-trace-freight="${freightId}"]`).count()) === 1, "placa: o frete do SFA1A11");
      await traceFor(t, central, reference, "busca pela referência do CT-e");
      t.check((await trace(central).locator(`[data-trace-freight="${freightId}"]`).count()) === 1, "referência: o mesmo frete");
      t.check(Number(await attr(trace(central).locator("[data-trace-result]"), "data-trace-attempts")) >= 3, "referência: todas as chamadas do CT-e");
      await trace(central).locator("[data-trace-input]").fill("ab");
      t.check(await trace(central).locator("[data-trace-submit]").isDisabled(), "busca curta: Buscar desabilitado");
      await traceFor(t, central, "ZZZ9Z99", "busca sem resultado");
      await t.visible(trace(central).locator("[data-trace-empty]"), "nada encontrado neste cliente");

      await t.step("Janela de 7 dias");
      await central.locator('[data-monitor-window="168"]').click();
      await until(t, () => attr(monitor(central), "data-monitor-hours"), (value) => value === "168", "janela de 7 dias");
      await central.locator('[data-monitor-window="24"]').click();
      await until(t, () => attr(monitor(central), "data-monitor-hours"), (value) => value === "24", "de volta a 24 horas");

      const support = await openCentral(t, SUPPORT_EMAIL, { name: "consulta" });
      await t.step("O usuário de consulta vê, mas não encerra nem liga ou desliga");
      await openFiscal(t, support);
      await t.visible(monitor(support).locator(`[data-monitor-alert="${alert[0]}"]`), "consulta: vê o alerta", 30000);
      t.check((await support.locator("[data-alert-resolve]").count()) === 0, "consulta: sem Encerrar");
      t.check(
        (await support.locator("[data-activation-off], [data-activation-on]").count()) === 0,
        "consulta: sem Ligar nem Desligar",
      );
      await t.shot("consulta-sem-acoes", { page: support, locator: monitor(support) });

      const page = await t.open({ name: "operador" });
      await t.step("A Focus NF volta; o operador consulta e envia o CT-e de novo");
      await t.login(OPERATOR, { page });
      t.check((await focusDown(false)) === false, "simulador: Focus NF no ar");
      await openCte(t, page, E2E);
      if ((await cteStatus(page)) === "processando") {
        await until(t, () => cteAction(page, "consult").count(), (value) => value === 1, "botão Consultar agora", 20000);
        await dismissToasts(page);
        await cteAction(page, "consult").click();
      }
      await until(t, () => cteStatus(page), (value) => value === "pendente", "a Focus não recebeu o envio da queda: CT-e pendente", 40000);
      const lost = plain(await textOf(cteCard(page).locator("[data-cte-error]")));
      t.check(lost.includes("o envio não chegou"), "motivo: o envio não chegou", lost);
      await t.shot("cte-envio-nao-chegou", { page, locator: cteSection(page) });
      const again = await openCteConference(t, page, "retry");
      t.check(again.length === 0, "conferência sem pendência", again);
      await dismissToasts(page);
      await emitCte(t, page);
      await until(t, () => cteStatus(page), (value) => value === "autorizado", "CT-e autorizado pela Focus NF", 40000);
      t.check(currentDoc(E2E, "cte", "reference")[0] === reference && docRows(freightId, "cte", "id").length === 1, "banco: o mesmo CT-e, com a mesma referência");
      await until(t, () => cteFile(page, "pdf").count(), (value) => value === 1, "XML e DACTE guardados", 30000);
      await t.shot("cte-autorizado-depois-da-queda", { page, locator: cteSection(page) });
      const [, resolvedAt, resolution, resolvedBy] = alertRow(alert[0]);
      t.check(!!resolvedAt && resolution === "automatico" && resolvedBy === "FrotaK", "banco: o alerta fechou sozinho com a resposta da Focus", [resolution, resolvedBy]);

      await t.step("Central: o alerta fechado sozinho");
      await refreshMonitor(central);
      const closedBox = monitor(central).locator(`[data-monitor-alert="${alert[0]}"]`);
      await until(t, () => attr(closedBox, "data-alert-open"), (value) => value === "false", "alerta encerrado na tela");
      t.check(plain(await textOf(closedBox.locator("[data-alert-resolution]"))).includes("Encerrado sozinho: o problema parou"), "encerrado sozinho: o problema parou");
      await t.shot("alerta-fechado-sozinho", { page: central, locator: closedBox });

      await t.step("Um MDF-e fica 40 minutos em processamento sem resposta: alerta de documento parado");
      // O roteiro volta o relogio do documento (como se o envio fosse de 40 minutos atras) e tira ele
      // da consulta agendada, para a varredura achar o documento parado.
      const parked = freightIdOf("SFJ0J00");
      sql(`begin;
set local session_replication_role = replica;
insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider, environment, reference,
  issuer_cnpj, issued_at, created_at, sync_due_at)
select tenant_id, id, 'mdfe', 'processando', 'focus_nfe', 'homologacao', 'MDFE' || replace(id::text, '-', '') || '7',
  '${CARRIER.taxId}', now() - interval '40 minutes', now() - interval '40 minutes', now() + interval '1 day'
from public.freights where id = '${parked}';
insert into public.freight_document_events (tenant_id, freight_id, document_id, doc_type, event_type, actor_kind,
  actor_label, from_status, to_status, occurred_at)
select d.tenant_id, d.freight_id, d.id, 'mdfe', 'mdfe.enviado', 'integracao', 'Simulador Focus NF', null, 'processando',
  now() - interval '40 minutes'
from public.freight_fiscal_documents d where d.freight_id = '${parked}' and d.doc_type = 'mdfe' and d.status = 'processando';
commit;`);
      const [parkedAlert] = await until(
        t,
        () => openAlerts("documento_parado"),
        (rows) => rows.length === 1,
        "banco: alerta de documento parado aberto pela varredura",
        30000,
      );
      t.log(`alerta: ${JSON.stringify(parkedAlert)}`);
      await refreshMonitor(central);
      const parkedBox = monitor(central).locator(`[data-monitor-alert="${parkedAlert[0]}"]`);
      await t.visible(parkedBox, "Central: alerta Documento parado");
      const parkedText = plain(await textOf(parkedBox));
      t.check(parkedText.includes("Documento parado") && parkedText.includes("em processamento desde") && parkedText.includes("SFJ0J00"), "alerta: MDF-e em processamento desde, sem resposta", parkedText);
      await t.shot("alerta-documento-parado", { page: central, locator: parkedBox });

      await t.step("A equipe FrotaK encerra o alerta à mão");
      const auditBefore = auditCount("smartflow_alert_resolved");
      await dismissToasts(central);
      await parkedBox.locator("[data-alert-resolve]").click();
      await expectToast(t, central, "Alerta encerrado", "aviso: alerta encerrado");
      await until(t, () => attr(parkedBox, "data-alert-open"), (value) => value === "false", "alerta encerrado na tela");
      const manual = plain(await textOf(parkedBox.locator("[data-alert-resolution]")));
      t.check(manual.includes(`Encerrado à mão por ${PLATFORM_EMAIL}`), "encerrado à mão, por quem", manual);
      const [, , parkedResolution, parkedBy] = alertRow(parkedAlert[0]);
      t.check(parkedResolution === "manual" && parkedBy === PLATFORM_EMAIL, "banco: encerrado à mão, por quem");
      t.check(auditCount("smartflow_alert_resolved") === auditBefore + 1, "auditoria: master.smartflow_alert_resolved");
      t.check(auditLast("smartflow_alert_resolved")?.alert_id === parkedAlert[0], "auditoria: qual alerta");
      await pause(10000);
      t.check(openAlerts("documento_parado").length === 0, "a varredura não reabre o mesmo documento parado (10 s, duas rodadas)");
      await t.shot("alerta-encerrado-a-mao", { page: central, locator: parkedBox });
      asIntegration(
        "Simulador Focus NF",
        `update public.freight_fiscal_documents set status = 'rejeitado', last_error_code = '999', last_error_kind = 'negocio',
           last_error_message = 'Rejeição de teste: documento do roteiro de alertas'
         where freight_id = '${parked}' and doc_type = 'mdfe' and status = 'processando';`,
      );
    },
  },

  {
    id: "ponta-a-ponta",
    demands: ["41", "42", "43", "44", "46"],
    title: "Ponta a ponta no SmartFlow ligado: CT-e, CIOT na ANTT, MDF-e, pacote, App Motorista e viagem liberada",
    criteria: [
      "Depois da queda, o mesmo frete segue: CIOT validado e declarado na ANTT, MDF-e autorizado na Focus",
      "O pacote junta DACTE, DAMDFE, CIOT e NF-e e vai ao motorista",
      "O motorista confirma no App Motorista e a viagem sai para a entrega pela regra, sem exceção",
      "O Central rastreia o frete com os documentos e as chamadas à Focus NF e à ANTT",
    ],
    async run(t) {
      const freightId = freightIdOf(E2E);
      const operator = userId(OPERATOR);
      const page = await t.open({ name: "operador" });
      await t.login(OPERATOR, { page });

      await t.step("CIOT: o operador digita o que não vem do cadastro e valida na ANTT");
      for (const [key, value] of Object.entries({
        data_fim: brDate(2),
        distancia_km: 140,
        "carga.natureza": "0101",
        "carga.tipo": "1",
        "pagamento.tipo": "2",
        // O frete criado pela tela nao tem prazo de pagamento: o operador escolhe "A vista".
        "pagamento.indicador": "0",
        "pagamento.banco": "001",
        "pagamento.agencia": "1234-5",
        "pagamento.conta": "56789-0",
      })) {
        setDraft(operator, E2E, key, value, "ciot");
      }
      t.log("rascunho do CIOT: fim da viagem, distância, natureza, tipo de carga e pagamento (mesma função da tela)");
      await openBoard(t, page);
      await openFreight(page, E2E, "propria");
      await t.visible(ciotSection(page), "seção CIOT no detalhe do SFA1A11", 30000);
      await until(t, () => ciotStatus(page), (value) => value === "nenhum", "nenhum CIOT ainda");
      await scrollIntoView(ciotSection(page));
      await dismissToasts(page);
      await ciotAction(page, "validate").click();
      await expectToast(t, page, "Transportador e frota liberados na ANTT", "aviso: transportador e frota liberados");
      await t.visible(ciotSection(page).locator('[data-ciot-validation="liberado"]'), "validação: Liberado");

      await t.step("Conferir e declarar o CIOT");
      await dismissToasts(page);
      await ciotAction(page, "declare").first().click();
      await t.visible(ciotConference(page), "conferência do CIOT aberta");
      await until(t, () => ciotConference(page).locator("[data-ciot-section]").count(), (value) => value > 0, "conferência montada", 30000);
      const ciotPendencias = await ciotConference(page)
        .locator("[data-ciot-pendencia]")
        .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()));
      t.log(`pendências do CIOT: ${JSON.stringify(ciotPendencias)}`);
      t.check(ciotPendencias.length === 0, "conferência do CIOT sem pendência", ciotPendencias);
      t.check((await attr(ciotConference(page).locator("[data-ciot-piso]"), "data-ciot-piso")) === "conforme", "piso mínimo conforme");
      await t.shot("ciot-conferencia", { page, locator: ciotConference(page) });
      await ciotConference(page).locator('[data-ciot-confirm="declare"]').dblclick();
      await t.hidden(ciotConference(page), "conferência fecha depois da declaração", 30000);
      await expectToast(t, page, "CIOT gerado na ANTT", "aviso: CIOT gerado na ANTT");
      await until(t, () => ciotStatus(page), (value) => value === "gerado", "CIOT gerado");
      const [ciotCode] = currentDoc(E2E, "ciot", "ciot_code");
      t.check(/^\d{12}$/.test(ciotCode ?? ""), `banco: CIOT ${ciotCode}`);
      await t.shot("ciot-gerado", { page, locator: ciotSection(page) });

      await t.step("MDF-e: o operador digita o seguro, a averbação e onde o frete é pago");
      await until(t, () => mdfeStatus(page), (value) => value === "nenhum", "MDF-e: pode ser conferido", 30000);
      await t.visible(mdfeAction(page, "emit"), "botão Conferir e emitir", 20000);
      await showMdfeDraft(page);
      await chooseMdfeDraft(t, page, "seguro", "seguro.responsavel", "Emitente do MDF-e");
      await editMdfeDraft(t, page, "seguro", "seguro.seguradora_cnpj", SEGURADORA.cnpj);
      await editMdfeDraft(t, page, "seguro", "seguro.seguradora_nome", SEGURADORA.nome);
      await editMdfeDraft(t, page, "seguro", "seguro.apolice", "APL2026000777");
      await editMdfeDraft(t, page, "seguro", "seguro.averbacao", "AV2026123101");
      // O frete criado pela tela nao tem prazo de pagamento: o operador escolhe "A vista".
      await chooseMdfeDraft(t, page, "pagamento", "pagamento.forma", "À vista");
      await chooseMdfeDraft(t, page, "pagamento", "pagamento.meio", "Banco e agência");
      await editMdfeDraft(t, page, "pagamento", "pagamento.banco", "001");
      await editMdfeDraft(t, page, "pagamento", "pagamento.agencia", "1234-5");
      await t.shot("mdfe-rascunho", { page, locator: mdfeDraft(page) });

      await t.step("Conferir e emitir o MDF-e");
      await scrollIntoView(mdfeSection(page));
      await dismissToasts(page);
      await mdfeAction(page, "emit").first().click();
      await t.visible(mdfeConference(page), "conferência do MDF-e aberta");
      await until(
        t,
        () => attr(mdfeConference(page).locator("[data-mdfe-conference]"), "data-mdfe-ready"),
        (value) => value === "true" || value === "false",
        "conferência montada",
        30000,
      );
      const mdfeLeft = await mdfePendencias(page);
      t.log(`pendências do MDF-e: ${JSON.stringify(mdfeLeft)}`);
      t.check(mdfeLeft.length === 0, "conferência do MDF-e sem pendência", mdfeLeft);
      await t.shot("mdfe-conferencia", { page, locator: mdfeConference(page) });
      await mdfeConference(page).locator('[data-mdfe-confirm="emit"]').click();
      await t.hidden(mdfeConference(page), "conferência fecha depois do envio", 30000);
      await expectToast(t, page, "MDF-e enviado para a SEFAZ", "aviso: MDF-e enviado para a SEFAZ");
      await until(t, () => mdfeStatus(page), (value) => value === "autorizado", "MDF-e autorizado (aviso da Focus)", 40000);
      await until(
        t,
        () => sqlValue(`select coalesce(pdf_storage_path, '') from public.freight_fiscal_documents where id = '${currentDoc(E2E, "mdfe", "id")[0]}';`),
        (value) => !!value,
        "DAMDFE guardado",
        30000,
      );
      await t.shot("mdfe-autorizado", { page, locator: mdfeSection(page) });

      await t.step("Pacote documental: DACTE, DAMDFE, CIOT e NF-e, enviado ao motorista");
      await scrollIntoView(release(page));
      await until(t, () => packageState(page), (value) => value === "pronto", "pacote pronto para enviar", 30000);
      const kinds = await attrs(release(page).locator("[data-package-item]"), "data-package-item");
      t.check(kinds.join(",") === "dacte,damdfe,ciot,nfe", "pacote: DACTE, DAMDFE, CIOT e a NF-e", kinds);
      t.check((await releaseState(page)) === "bloqueada", "liberação: bloqueada até o motorista confirmar");
      await dismissToasts(page);
      await releaseAction(page, "send").click();
      const send = releaseDialog(page, "send");
      await t.visible(send, "diálogo Enviar o pacote ao motorista");
      await send.locator("[data-package-note]").fill("Boa viagem. Confira o DAMDFE antes de sair.");
      await send.locator('[data-release-confirm="send"]').click();
      await expectToast(t, page, "Pacote enviado (versão 1)", "aviso: pacote enviado, versão 1");
      await until(t, () => attr(packageCard(page), "data-package-version"), (value) => value === "1", "cartão do pacote: versão 1");
      t.check(stageOf(E2E) === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "banco: aguardando a confirmação do motorista");
      await t.shot("pacote-enviado", { page, locator: release(page) });

      const phone = await t.open({ mobile: true, name: "motorista" });
      await t.step("App Motorista: Carlos Pereira confirma o recebimento");
      await driverLogin(t, phone, CARLOS);
      const pkg = phone.locator("[data-driver-package]");
      await t.visible(pkg, "app: pacote documental da viagem", 30000);
      t.check((await attr(pkg, "data-driver-package-version")) === "1", "app: versão 1");
      const appKinds = await attrs(pkg.locator("[data-driver-package-item]"), "data-driver-package-item");
      t.check(appKinds.join(",") === "dacte,damdfe,ciot,nfe", "app: DACTE, DAMDFE, CIOT e NF-e", appKinds);
      await t.shot("app-pacote", { page: phone });
      await dismissToasts(phone);
      await phone.getByRole("button", { name: "Confirmar recebimento" }).click();
      await expectToast(t, phone, "CT-e / MDF-e confirmado", "app: recebimento confirmado");
      await t.visible(phone.getByText("Em rota - indo descarregar").first(), "app: em rota para descarregar", 30000);
      t.check(stageOf(E2E) === "EM_ROTA_ENTREGA", "banco: etapa Em rota para entrega");
      const [releasedAt, mode] = sql(
        `select coalesce(released_at::text, ''), coalesce(release_mode, '') from public.freight_smartflow where freight_id = '${freightId}';`,
      )[0];
      t.check(!!releasedAt && mode === "regular", "banco: viagem liberada pela regra, sem exceção", [releasedAt, mode]);
      await t.shot("app-em-rota", { page: phone });

      await t.step("A Central de Fretes mostra a viagem liberada");
      await until(t, () => releaseState(page), (value) => value === "liberada", "TMS: Viagem liberada, sem recarregar", 30000);
      await t.shot("tms-viagem-liberada", { page, locator: release(page) });

      const central = await openCentral(t);
      await t.step("Central: o frete rastreado com os documentos e as chamadas");
      await openFiscal(t, central);
      await scrollIntoView(trace(central));
      await traceFor(t, central, E2E, "busca pela placa do ponta a ponta");
      const found = trace(central).locator(`[data-trace-freight="${freightId}"]`);
      await t.visible(found, "o frete do SFA1A11");
      const docs = await attrs(found.locator("[data-trace-document]"), "data-trace-document");
      t.log(`documentos: ${JSON.stringify(docs)}`);
      t.check(["cte", "ciot", "mdfe"].every((type) => docs.includes(type)), "CT-e, CIOT e MDF-e no frete", docs);
      const foundText = plain(await textOf(trace(central).locator("[data-trace-result]")));
      t.check(foundText.includes("Focus NF") && foundText.includes("ANTT"), "chamadas à Focus NF e à ANTT", foundText.slice(0, 300));
      await t.shot("rastrear-ponta-a-ponta", { page: central, locator: trace(central) });
      await refreshMonitor(central);
      await t.visible(monitor(central).locator('[data-monitor-provider="antt"]'), "monitoramento: a ANTT também");
      await t.shot("monitoramento-depois", { page: central, locator: monitor(central) });
    },
  },

  {
    id: "historico-auditoria",
    demands: ["43"],
    title: "Histórico do frete: filtro por documento, antes e depois, integração, correlação e nada editável",
    criteria: [
      "O histórico filtra por NF-e, CT-e, CIOT, MDF-e e Frete, com a contagem de cada um",
      "Cada evento mostra o documento, o antes e o depois, de onde veio e quem fez",
      "A correlação do evento é a mesma da chamada à Focus NF (o suporte acha pelo Central)",
      "Nem o dono altera ou apaga o histórico",
    ],
    async run(t) {
      const freightId = freightIdOf(E2E);
      const page = await t.open({ name: "dona" });
      await t.step("O histórico do SFA1A11 com os filtros");
      await t.login(OWNER, { page });
      await openBoard(t, page);
      await openFreight(page, E2E, "propria");
      await t.visible(timeline(page), "histórico documental", 30000);
      await scrollIntoView(timeline(page));
      const ids = await attrs(panel(page).locator("[data-timeline-filter]"), "data-timeline-filter");
      t.log(`filtros: ${JSON.stringify(ids)}`);
      t.check(["todos", "nfe", "cte", "ciot", "mdfe", "frete"].every((id) => ids.includes(id)), "filtros: Todos, NF-e, CT-e, CIOT, MDF-e e Frete", ids);
      const total = count(`select count(*) from public.freight_document_events where freight_id = '${freightId}';`);
      const countOf = async (id) =>
        Number((await textOf(panel(page).locator(`[data-timeline-filter="${id}"] span`).last())) || "-1");
      const shownOf = () => attr(timeline(page), "data-timeline-shown");
      t.check((await countOf("todos")) === total, `Todos: ${total} eventos, como no banco`);
      await t.shot("historico-todos", { page, locator: panel(page).locator("[data-timeline-shown]").locator("xpath=..") });

      await t.step("Filtro CT-e: só os eventos do CT-e, com o antes e o depois");
      const cteEvents = count(
        `select count(*) from public.freight_document_events e
         where e.freight_id = '${freightId}' and (e.doc_type = 'cte' or (e.doc_type is null and e.event_type like 'cte.%'));`,
      );
      await panel(page).locator('[data-timeline-filter="cte"]').click();
      await until(t, () => attr(timeline(page), "data-timeline-shown"), (value) => Number(value) === cteEvents, `CT-e: ${cteEvents} eventos`);
      const types = await attrs(timeline(page).locator("[data-smartflow-event]"), "data-smartflow-event");
      t.check(types.every((type) => type.startsWith("cte.")), "só eventos do CT-e", types);
      const changes = await timeline(page).locator("[data-event-change]").allTextContents();
      t.log(`mudanças: ${JSON.stringify(changes.map(plain))}`);
      t.check(changes.some((text) => plain(text).includes("→")), "o antes e o depois da situação do CT-e", changes);
      const docLabels = await timeline(page).locator("[data-event-document]").allTextContents();
      t.check(docLabels.some((text) => plain(text).startsWith("CT-e")), "o documento de cada evento", docLabels);
      await t.shot("historico-cte", { page, locator: timeline(page) });

      await t.step("A correlação do evento é a da chamada à Focus NF");
      const correlations = await attrs(timeline(page).locator("[data-event-correlation]"), "data-event-correlation");
      t.check(correlations.length > 0, "eventos com a correlação");
      const known = sql(
        `select distinct correlation_id::text from public.freight_fiscal_attempts where freight_id = '${freightId}';`,
      ).map((row) => row[0]);
      t.check(correlations.some((value) => known.includes(value)), "a correlação do histórico é a mesma das chamadas registradas");

      await t.step("Filtro Frete: pacote, confirmação e liberação");
      await panel(page).locator('[data-timeline-filter="frete"]').click();
      await until(t, () => attrs(timeline(page).locator("[data-smartflow-event]"), "data-smartflow-event"), (list) => list.includes("pacote.enviado") && list.includes("liberacao.liberada"), "Frete: pacote enviado e viagem liberada");
      await t.shot("historico-frete", { page, locator: timeline(page) });
      for (const id of ["nfe", "ciot", "mdfe"]) {
        const expected = await countOf(id);
        await panel(page).locator(`[data-timeline-filter="${id}"]`).click();
        await until(t, async () => Number(await shownOf()), (value) => value === expected, `${id}: ${expected} eventos, como na contagem`);
      }
      await panel(page).locator('[data-timeline-filter="todos"]').click();
      await until(t, () => attr(timeline(page), "data-timeline-shown"), (value) => Number(value) === total, "Todos: a lista inteira de volta");

      const central = await openCentral(t);
      await t.step("O suporte acha a mesma correlação no Central");
      await openFiscal(t, central);
      const target = correlations.find((value) => known.includes(value));
      await traceFor(t, central, target, "busca pela correlação do histórico");
      t.check((await trace(central).locator(`[data-trace-freight="${freightId}"]`).count()) === 1, "o mesmo frete");
      await t.shot("central-correlacao-do-historico", { page: central, locator: trace(central) });

      await t.step("Nem a dona altera ou apaga o histórico");
      const ownerId = userId(OWNER);
      const before = total;
      const edit = tryAs(ownerId, `update public.freight_document_events set message = 'alterado' where freight_id = '${freightId}';`);
      const erase = tryAs(ownerId, `delete from public.freight_document_events where freight_id = '${freightId}';`);
      t.log(`alterar: ${edit.slice(0, 160)} · apagar: ${erase.slice(0, 160)}`);
      t.check(
        count(`select count(*) from public.freight_document_events where freight_id = '${freightId}';`) === before &&
          count(`select count(*) from public.freight_document_events where freight_id = '${freightId}' and message = 'alterado';`) === 0,
        "banco: o histórico continua igual (nada alterado nem apagado)",
      );
      const raw = tryRaw(`update public.freight_document_events set message = 'alterado' where freight_id = '${freightId}';`);
      t.check(raw !== "passou", "banco: nem com acesso direto o histórico muda", raw.slice(0, 200));
    },
  },

  {
    id: "celular-e-tema-escuro",
    demands: ["41", "42", "43", "44", "46"],
    title: "Celular e tema escuro: TMS e Central sem quebrar a tela",
    criteria: [
      "No celular, o detalhe do frete com o histórico filtrado e o tiro longo cabem na largura",
      "No tema escuro, o aviso do fluxo antigo, o histórico e a sequência ficam legíveis",
      "O Central (ativação e monitoramento) cabe no celular e funciona no tema escuro",
    ],
    async run(t) {
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.step("TMS no celular: o SFA1A11 com o histórico filtrado");
      await t.login(OWNER, { page: phone });
      await openBoard(t, phone);
      await openFreight(phone, E2E, "propria");
      await t.visible(timeline(phone), "histórico no celular", 30000);
      await scrollIntoView(panel(phone).locator('[data-timeline-filter="cte"]'));
      await panel(phone).locator('[data-timeline-filter="cte"]').click();
      t.check(await fitsWidth(phone), "a tela não rola para o lado");
      await t.shot("celular-historico", { page: phone });
      await closeDialog(phone);
      await openFreight(phone, LONG, "propria");
      const sequence = panel(phone).locator("[data-smartflow-trip-sequence]");
      await t.visible(sequence, "tiro longo no celular", 30000);
      await scrollIntoView(sequence);
      t.check(await fitsWidth(phone), "a tela não rola para o lado (tiro longo)");
      await t.shot("celular-tiro-longo", { page: phone });

      const dark = await t.open({ dark: true, name: "escuro" });
      await t.step("TMS no tema escuro: fluxo antigo e histórico");
      await t.login(OWNER, { page: dark });
      await openBoard(t, dark);
      await openFreight(dark, "GRP1G11", "propria");
      await t.visible(dialog(dark).locator("[data-smartflow-legacy]"), "aviso do fluxo antigo no tema escuro", 30000);
      await t.shot("escuro-fluxo-antigo", { page: dark, locator: panel(dark) });
      await closeDialog(dark);
      await openFreight(dark, E2E, "propria");
      await t.visible(timeline(dark), "histórico no tema escuro", 30000);
      await scrollIntoView(timeline(dark));
      await t.shot("escuro-historico", { page: dark, locator: panel(dark) });

      const centralPhone = await openCentral(t, PLATFORM_EMAIL, { mobile: true, name: "central-celular" });
      await t.step("Central no celular: ativação e monitoramento");
      await openFiscal(t, centralPhone);
      await t.visible(activation(centralPhone), "ativação no celular", 30000);
      t.check(await fitsWidth(centralPhone), "Central: a tela não rola para o lado");
      await scrollIntoView(activation(centralPhone));
      await t.shot("central-celular-ativacao", { page: centralPhone });
      await scrollIntoView(monitor(centralPhone));
      await t.shot("central-celular-monitoramento", { page: centralPhone });

      const centralDark = await openCentral(t, PLATFORM_EMAIL, { dark: true, name: "central-escuro" });
      await t.step("Central no tema escuro");
      await openFiscal(t, centralDark);
      await t.visible(monitor(centralDark), "monitoramento no tema escuro", 30000);
      await scrollIntoView(monitor(centralDark));
      await t.shot("central-escuro-monitoramento", { page: centralDark, locator: monitor(centralDark) });
    },
  },
];
