// Onda 5 do SmartFlow documental: CIOT na ANTT, demandas 20 (validacao do transportador e da
// frota), 21 (piso minimo), 22 a 24 (conferencia, declaracao e o codigo no frete e no MDF-e), 25
// (consulta), 26 (retificacao), 27 (cancelamento), 28 (encerramento), 29 (rejeicao e contingencia)
// e U2 (CIOT de terceiro registrado a mao, com o comprovante).
//
// Dados: fixtures/onda-1.sql a onda-5.sql, no setup depois do stack.sh reset, mais o rascunho do
// CIOT de cada frete digitado como o operador faria (fim previsto, distancia, natureza, pagamento).
// A ANTT e o simulador (antt-ciot.mjs e simulators.mjs): HTTPS com o certificado A1 do cliente
// (mTLS), as respostas do DCS PEF e uma fila para o cenario pedir recusa, queda ou falta de
// resposta. O certificado A1 de teste e cifrado com a chave do ambiente, como o Central grava. A
// consulta e o encerramento agendados rodam como o agente da VPS (serve.mjs, a cada 4 segundos).
//
// Fretes:
//   SFI9I99  validacao bloqueada: a carreta SFR9E99 nao esta na frota do RNTRC (regra B15)
//   SFB2B22  validacao liberada, piso conforme, Preencher, declaracao, codigo no MDF-e, encerramento
//   SFJ0J00  piso abaixo e tabela C, rejeicao 291, ANTT fora, contingencia, frete arquivado
//   SFE5E55  ANTT registra sem responder: a consulta recupera; depois o cancelamento
//   SFD4D44  carga fracionada: declaracao e retificacao
//   SFF6F66  CIOT gerado com o MDF-e aberto: cancelamento bloqueado
//   TRC4D44  terceiro: CIOT da IPEF registrado a mao, trocado e cancelado
//   SFH8H88  terceiro com CIOT da IPEF: marcado como encerrado depois da viagem
//
// Os cenarios usam os mesmos fretes em sequencia: rode a onda inteira (ou com
// SMARTFLOW_SKIP_SETUP=1 so para ajustar um cenario com o banco ja na etapa certa).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { anttUrl, apiUrl, focusUrl, logDir, password, secretsKey } from "../config.mjs";
import { certFiles, TENANT_CNPJ } from "../certs.mjs";
import { samplePdf, sql, sqlValue, stackKeys, tmsRequest } from "../lib.mjs";
import { FROTA_RNTRC } from "../simulators.mjs";
import { prepare as prepareOnda4, setup as setupOnda4 } from "./onda-4.mjs";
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

const CURITIBA = { code: "4106902", name: "Curitiba", uf: "PR" };
const LITORAL_CNPJ = "96385274000115";
const CERAMICA_CNPJ = "77888999000181";
const IPEF_CNPJ = "11444777000161";

/** Data de hoje (ou daqui a N dias) em Brasilia, como a ANTT confere a viagem. */
function brDate(days = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

// Campos do CIOT que nao vem do cadastro: o operador digita no rascunho. O SFB2B22 fica sem o CEP
// de destino (a Construtora Pilar nao tem CEP no cadastro) para o cenario mostrar o "Preencher".
function ciotDrafts() {
  const common = {
    data_fim: brDate(3),
    "carga.natureza": "0101",
    "carga.tipo": "1",
    "pagamento.tipo": "2",
    "pagamento.banco": "001",
    "pagamento.agencia": "1234-5",
    "pagamento.conta": "56789-0",
  };
  return {
    SFB2B22: { ...common, distancia_km: 410, "carga.peso_kg": 32000, "destino.municipio": CURITIBA },
    SFI9I99: { ...common, distancia_km: 410, "destino.cep": "80010000" },
    SFE5E55: {
      ...common,
      distancia_km: 1100,
      "carga.peso_kg": 28000,
      "destino.municipio": CURITIBA,
      "destino.cep": "80010000",
    },
    SFJ0J00: { ...common, distancia_km: 700 },
    SFD4D44: {
      ...common,
      distancia_km: 410,
      "destino.cep": "80010000",
      tipo_operacao: "2",
      "carga.contratantes_frac": [LITORAL_CNPJ, CERAMICA_CNPJ],
    },
  };
}
// Campos com valor automatico que o rascunho troca (ficam "Alterado").
const AUTO_OF = { tipo_operacao: "1" };

// ------------------------------------------------------------------ setup

export async function setup() {
  await setupOnda4();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-5.sql"), "utf8"));
  console.log("    · eixos dos veículos e tabela de teste do piso TESTE-E2E (onda-5.sql)");
  const operator = userId(OPERATOR);
  // SFE5E55: o carregamento termina (o CIOT aparece no detalhe a partir da documentação).
  setStage(operator, "SFE5E55", "parado-aguardando-carga", "AGUARDANDO_NOTA", "Carregamento concluído.");
  for (const [plate, fields] of Object.entries(ciotDrafts())) {
    for (const [key, value] of Object.entries(fields)) {
      const auto = AUTO_OF[key] === undefined ? "null" : `'${JSON.stringify(AUTO_OF[key])}'::jsonb`;
      asUser(
        operator,
        `select public.smartflow_set_draft_field(${freightOf(plate)}, 'ciot', '${key}',
          '${JSON.stringify(value)}'::jsonb, ${auto}, null);`,
      );
    }
  }
  console.log(`    · rascunho do CIOT digitado: ${Object.keys(ciotDrafts()).join(", ")}`);
  await anttControl("/__control/antt/reset", {});
}

/** Antes de cada cenario: modulo ligado, configuracao fiscal e o certificado A1 de verdade. */
export async function prepare(id) {
  await prepareOnda4(id);
  ensureAnttCertificate();
  await anttSays({ clear: true });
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

/** CIOT que vale no frete (o ultimo criado). */
const ciotRow = (freight, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents
     where freight_id = ${freight} and doc_type = 'ciot' order by created_at desc limit 1;`,
  )[0] ?? [];
const currentCiot = (plate, columns) => ciotRow(freightOf(plate), columns);
const ciotCount = (plate) =>
  count(
    `select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf(plate)} and doc_type = 'ciot';`,
  );
const eventCount = (plate, type, freight = freightOf(plate)) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = ${freight} and event_type = '${type}';`,
  );
const attemptRows = (plate, columns, operation) =>
  sql(
    `select ${columns} from public.freight_fiscal_attempts
     where freight_id = ${freightOf(plate)} and provider = 'antt'
       ${operation ? `and operation = '${operation}'` : ""}
     order by started_at;`,
  );

/**
 * Liga ou desliga a tabela de teste do piso (TESTE-E2E). Desligada, vale a tabela oficial da ANTT
 * que a migration grava (D84); ligada, ela volta a comecar hoje e fica a frente da oficial.
 */
function setTestPiso(active) {
  sql(
    active
      ? `update public.smartflow_piso_versions
           set vigencia_inicio = (now() at time zone 'America/Sao_Paulo')::date, vigencia_fim = null
         where id = 'TESTE-E2E';`
      : `update public.smartflow_piso_versions
           set vigencia_inicio = date '2026-01-01', vigencia_fim = date '2026-01-02'
         where id = 'TESTE-E2E';`,
  );
}

/** Rascunho do CIOT do SFJ0J00 como o setup deixa (o cenario do piso muda e volta). */
function resetJ0Draft() {
  const operator = userId(OPERATOR);
  for (const [key, value] of [["distancia_km", "700"], ["carga.tipo", '"1"'], ["piso.alto_desempenho", "null"]]) {
    asUser(
      operator,
      `select public.smartflow_set_draft_field(${freightOf("SFJ0J00")}, 'ciot', '${key}', '${value}'::jsonb, null, null);`,
    );
  }
}

/** Retrato do cadastro de veiculos e carretas (a validacao na ANTT nao pode mudar nada). */
const cadastroFingerprint = () =>
  sqlValue(
    `select md5(string_agg(v.line, '|' order by v.line)) from (
       select row(plate, axles, renavam, ownership, license_uf, owner_id)::text as line from public.vehicles
       union all
       select row(identifier, axles, renavam, ownership, license_uf, owner_id)::text from public.trailers) v;`,
  );

/** Adianta a consulta, a transmissao ou o encerramento agendado (o agente roda a cada 4 s). */
function dueNow(documentId) {
  sql(`update public.freight_fiscal_documents set sync_due_at = now() where id = '${documentId}';`);
}

const b64url = (buffer) => buffer.toString("base64url");

/** Envelope como o Central grava (NodeSecretBox): AES-256-GCM com a chave do servidor e o AAD. */
function sealSecret(plain, aad) {
  const key = Buffer.from(secretsKey, "base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return {
    v: 1,
    alg: "A256GCM",
    kid: crypto.createHash("sha256").update(key).digest("hex").slice(0, 16),
    iv: b64url(iv),
    tag: b64url(cipher.getAuthTag()),
    data: b64url(data),
  };
}

/**
 * O Onda 2 grava um envelope vazio (so o retrato da tela). O CIOT precisa do certificado A1 de
 * verdade: o mesmo {cert, key, chain} que o Central cifra depois de abrir o PFX, e o endereco do
 * simulador da ANTT. Os certificados mudam a cada subida do serve.mjs: grava de novo quando muda.
 */
function ensureAnttCertificate() {
  const pem = JSON.parse(fs.readFileSync(certFiles.validPem, "utf8"));
  const x509 = new crypto.X509Certificate(pem.cert);
  const sha256 = x509.fingerprint256.replace(/:/g, "").toLowerCase();
  const [storedSha, storedUrl, status, eligible] =
    sql(
      `select config -> 'certificate' ->> 'sha256', config -> 'baseUrls' ->> 'homologacao', status,
         config -> 'tests' -> 'homologacao' ->> 'eligible'
       from public.workspace_integrations where tenant_id = ${TENANT} and provider = 'antt_ciot';`,
    )[0] ?? [];
  if (storedSha === sha256 && storedUrl === anttUrl && status === "active" && eligible === "true") return;
  const tenantId = sqlValue(`select ${TENANT};`);
  const envelope = sealSecret(JSON.stringify(pem), `${tenantId}:antt_ciot:certificate`);
  const settings = {
    environment: "homologacao",
    baseUrls: { homologacao: anttUrl },
    certificate: {
      notAfter: new Date(x509.validTo).toISOString(),
      notBefore: new Date(x509.validFrom).toISOString(),
      sha256,
      cnpj: TENANT_CNPJ,
      subject: x509.subject.replace(/\n/g, ", "),
      issuer: x509.issuer.replace(/\n/g, ", "),
    },
    secrets: { certificate: envelope },
    test: {
      environment: "homologacao",
      result: { ok: true, message: "Preparado pelo E2E com o A1 de teste.", eligible: true },
    },
    status: "active",
  };
  sql(
    `select public.smartflow_admin_save_integration(${TENANT}, 'antt_ciot',
      '${JSON.stringify(settings).replace(/'/g, "''")}'::jsonb, 'e2e-prepare');`,
  );
  console.log("    · certificado A1 de teste cifrado como o Central grava, com o endereço do simulador da ANTT");
}

// ------------------------------------------------------------------ simulador e API

async function anttControl(pathname, body) {
  const response = await fetch(`${focusUrl}${pathname}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`simulador ${pathname}: ${response.status}`);
  return response.json();
}
const anttState = () => anttControl("/__control/antt");
const anttSays = (body) => anttControl("/__control/antt", body);

/** Linhas do registro do simulador da ANTT desde o instante dado. */
function anttLog(since, filter = () => true) {
  const file = path.join(logDir, "simulador-antt.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => Date.parse(entry.at) >= since)
    .filter(filter);
}
/** Chamadas que chegaram ao servico (uma linha por resposta, sem a linha extra do registro). */
const anttCalls = (since, service, operation) =>
  anttLog(
    since,
    (entry) =>
      entry.service === service &&
      entry.registered !== true &&
      (operation === undefined || entry.operation === operation),
  );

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
async function ciotApi(email, action, body) {
  return tmsRequest("sf-teste", "POST", `/api/smartflow/ciot/${action}`, {
    headers: email ? { authorization: `Bearer ${await accessToken(email)}` } : {},
    body,
  });
}

// ------------------------------------------------------------------ tela

const ciotSection = (page) => page.locator("[data-smartflow-ciot-section]");
const ciotStatus = (page) => attr(ciotSection(page), "data-ciot-status");
const ciotCard = (page) => ciotSection(page).locator("[data-ciot-card]");
const ciotAction = (page, action) => ciotSection(page).locator(`[data-ciot-action="${action}"]`);
const conference = (page) =>
  page.getByRole("dialog").filter({ has: page.locator("[data-ciot-conference]") });
const confirmButton = (scope, kind) => scope.locator(`[data-ciot-confirm="${kind}"]`);
const dialogWith = (page, kind) =>
  page.getByRole("dialog").filter({ has: page.locator(`[data-ciot-confirm="${kind}"]`) });
const plain = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();

const drafts = (page) => page.locator("[data-smartflow-drafts]");
const draftPanel = (page, doc) => drafts(page).locator(`[data-draft-panel="${doc}"]`);
const draftField = (page, doc, key) => draftPanel(page, doc).locator(`[data-draft-field="${key}"]`);
const draftOrigin = (page, doc, key) => attr(draftField(page, doc, key), "data-origin");

async function listTexts(locator) {
  return Promise.all((await locator.all()).map(async (item) => plain(await item.textContent())));
}

function segmentOf(plate) {
  const fleet = sqlValue(
    `select fleet_type from public.freight_smartflow where freight_id = ${freightOf(plate)};`,
  );
  return fleet === "terceiro" ? "terceiros" : "propria";
}

async function openCiot(t, page, plate) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await openFreight(page, plate, segmentOf(plate));
  await t.visible(ciotSection(page), `seção CIOT no detalhe do ${plate}`, 30000);
  await until(t, () => ciotStatus(page), (value) => !!value && value !== "carregando", "CIOT carregado");
  await scrollIntoView(ciotSection(page));
}

async function waitStatus(t, page, status, message, timeout = 30000) {
  await until(t, () => ciotStatus(page), (value) => value === status, message, timeout);
}

/** Fecha o dialogo de cima (Escape) e espera ele sumir; o detalhe do frete continua aberto. */
async function closeTop(page, box) {
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
}

/** Abre a conferencia (declarar, de novo ou em contingencia) e espera a declaracao montada. */
async function openConference(t, page, action = "declare") {
  await dismissToasts(page);
  await ciotAction(page, action).first().click();
  await t.visible(conference(page), "conferência do CIOT aberta");
  await until(
    t,
    () => conference(page).locator("[data-ciot-section]").count(),
    (value) => value > 0,
    "conferência montada com os dados do frete",
    30000,
  );
}

const declareButton = (page) => conference(page).locator('[data-ciot-confirm="declare"]');
const fingerprintOf = (page) => attr(conference(page).locator("[data-ciot-conference]"), "data-ciot-fingerprint");
const pisoBox = (page) => conference(page).locator("[data-ciot-piso]");
const pendencias = (page) => listTexts(conference(page).locator("[data-ciot-pendencia]"));
const pendenciaIds = (page) =>
  conference(page)
    .locator("[data-ciot-pendencia]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-ciot-pendencia")));

/** Abre a secao do rascunho (fechada quando nao tem pendencia nem alteracao). */
async function openGroup(page, doc, group) {
  const header = draftPanel(page, doc).locator(`[data-draft-group="${group}"] > button`).first();
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
}

async function showDraftTab(page, doc) {
  const tab = drafts(page).locator(`[data-draft-tab="${doc}"]`);
  if ((await tab.getAttribute("data-state")) !== "active") await tab.click();
  await draftPanel(page, doc).waitFor({ state: "visible", timeout: 10000 });
}

async function editDraft(page, doc, key, value) {
  await dismissToasts(page);
  await draftField(page, doc, key).locator(`[data-draft-edit="${key}"]`).click();
  const input = draftField(page, doc, key).locator(`[data-draft-input="${key}"]`);
  await input.fill(String(value));
  await draftField(page, doc, key).locator(`[data-draft-save="${key}"]`).click();
}

async function chooseDraft(page, doc, key, option) {
  await dismissToasts(page);
  await draftField(page, doc, key).locator(`[data-draft-edit="${key}"]`).click();
  await draftField(page, doc, key).locator(`[data-draft-input="${key}"]`).click();
  await page.getByRole("option", { name: option }).first().click();
  await draftField(page, doc, key).locator(`[data-draft-save="${key}"]`).click();
}

async function expandAttempts(page) {
  const toggle = ciotSection(page).locator("[data-ciot-attempts-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

/**
 * Abre o comprovante guardado: a tela pede um link assinado ao armazenamento e abre em outra aba.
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
  return { popup, url: seen[0], status: response.status, bytes };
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

const proofPdf = (name, code) => ({
  name,
  mimeType: "application/pdf",
  buffer: samplePdf([
    "COMPROVANTE DE CIOT - TESTE, SEM VALOR LEGAL",
    `CIOT ${code}`,
    "Instituicao de pagamento simulada",
  ]),
});

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "tms-ciot-validacao",
    demands: ["20"],
    title: "Validação do transportador e da frota na ANTT: bloqueio com o motivo e liberação com validade",
    criteria: [
      "O FrotaK consulta a ANTT com o certificado A1 do cliente, sem mudar nenhum cadastro",
      "Carreta fora da frota do RNTRC: bloqueado, com a placa e o motivo, e a declaração não sai",
      "Transportador e frota regulares: liberado, com a validade de 12 horas e as placas conferidas",
      "Cada chamada fica nas tentativas do frete e a validação no histórico",
    ],
    async run(t) {
      const since = Date.now();
      const page = await t.open();
      await t.step("SFI9I99: cavalo na frota do RNTRC, carreta SFR9E99 fora");
      await t.login(OPERATOR);
      await openCiot(t, page, "SFI9I99");
      t.check((await ciotStatus(page)) === "nenhum", "nenhum CIOT no frete");
      t.check((await attr(ciotSection(page), "data-ciot-route")) === "direct", "rota direta na ANTT (frota própria)");
      await t.visible(ciotAction(page, "validate"), "botão Validar na ANTT");
      await t.visible(ciotAction(page, "declare"), "botão Conferir e declarar");
      await t.shot("ciot-nenhum", { locator: ciotSection(page) });
      const fingerprintBefore = cadastroFingerprint();

      await t.step("Validar na ANTT");
      await dismissToasts(page);
      await ciotAction(page, "validate").click();
      await expectToast(t, page, "A ANTT não liberou o transportador ou a frota", "aviso: frota não liberada");
      const blocked = ciotSection(page).locator('[data-ciot-validation="bloqueado"]');
      await t.visible(blocked, "cartão da validação: Bloqueado");
      const blockedText = plain(await textOf(blocked));
      t.log(`validação: ${blockedText}`);
      t.check(blockedText.includes("SFR9E99"), "o motivo aponta a carreta SFR9E99", blockedText);
      t.check(blockedText.split("regra B15").length === 2, "o motivo aparece uma vez só", blockedText);
      await t.shot("validacao-bloqueada", { locator: ciotSection(page) });
      const [outcome, plates, reasons] =
        sql(
          `select outcome, array_to_string(plates, ','), reasons::text from public.freight_antt_validations
           where freight_id = ${freightOf("SFI9I99")} order by checked_at desc limit 1;`,
        )[0] ?? [];
      t.log(`banco: ${outcome} ${plates} ${reasons}`);
      t.check(outcome === "bloqueado" && plates === "SFI9I99,SFR9E99", "banco: validação bloqueada com as duas placas");
      const calls = anttLog(since, (entry) => entry.service?.startsWith("Consultar"));
      t.log(`simulador: ${JSON.stringify(calls)}`);
      t.check(
        calls.some((entry) => entry.service === "ConsultarSituacaoTransportador") &&
          calls.some((entry) => entry.service === "ConsultarFrotaTransportador"),
        "ANTT: situação do transportador e frota consultadas",
      );
      t.check(
        calls.every((entry) => !!entry.client && entry.cnpj === TENANT_CNPJ && entry.rntrc === "012345678"),
        "ANTT: chamada com o certificado A1 do cliente (mTLS), CNPJ e RNTRC da empresa",
        calls.map((entry) => entry.client),
      );
      await t.visible(event(page, "ciot.validacao_bloqueada"), "linha do tempo: validação bloqueada");

      await t.step("Com a frota bloqueada, a declaração não sai");
      await openConference(t, page);
      const blockedPendencias = await pendencias(page);
      t.log(`pendências: ${JSON.stringify(blockedPendencias)}`);
      t.check(blockedPendencias.length === 0, "conferência sem pendência de dados", blockedPendencias);
      await declareButton(page).click();
      const dialogError = conference(page).locator("[data-ciot-dialog-error]");
      await t.visible(dialogError, "a declaração para com o motivo", 30000);
      const errorText = plain(await textOf(dialogError));
      t.log(`erro: ${errorText}`);
      t.check(/frota|transportador/i.test(errorText), "mensagem: transportador ou frota não liberados", errorText);
      await t.shot("declaracao-bloqueada", { locator: conference(page) });
      await closeTop(page, conference(page));
      t.check(ciotCount("SFI9I99") === 0, "banco: nenhum CIOT criado");
      t.check(anttCalls(since, "DeclaracaoOperacaoTransporte").length === 0, "ANTT: nenhuma declaração enviada");

      await t.step("SFB2B22: cavalo e carreta na frota");
      await openCiot(t, page, "SFB2B22");
      await dismissToasts(page);
      await ciotAction(page, "validate").click();
      await expectToast(t, page, "Transportador e frota liberados na ANTT", "aviso: liberados");
      const liberado = ciotSection(page).locator('[data-ciot-validation="liberado"]');
      await t.visible(liberado, "cartão da validação: Liberado");
      t.check((await attr(liberado, "data-ciot-validation-valid")) === "sim", "validação vale agora");
      const liberadoText = plain(await textOf(liberado));
      t.log(`validação: ${liberadoText}`);
      t.check(
        liberadoText.includes("SFB2B22") && liberadoText.includes("SFR2E22") && liberadoText.includes("vale até"),
        "placas conferidas e validade à vista",
        liberadoText,
      );
      const [okOutcome, okPlates] =
        sql(
          `select outcome, array_to_string(plates, ',') from public.freight_antt_validations
           where freight_id = ${freightOf("SFB2B22")} order by checked_at desc limit 1;`,
        )[0] ?? [];
      t.check(okOutcome === "liberado" && okPlates === "SFB2B22,SFR2E22", "banco: validação liberada");
      await expandAttempts(page);
      const attempts = await ciotSection(page).locator("[data-ciot-attempt]").evaluateAll((nodes) =>
        nodes.map((node) => `${node.getAttribute("data-ciot-attempt")}:${node.getAttribute("data-ciot-attempt-outcome")}`),
      );
      t.log(`tentativas: ${JSON.stringify(attempts)}`);
      t.check(
        attempts.includes("validacao_transportador:sucesso") && attempts.includes("validacao_frota:sucesso"),
        "tentativas: transportador e frota, com sucesso",
        attempts,
      );
      await ciotSection(page).locator("[data-ciot-attempt-details]").first().click();
      const details = plain(await textOf(ciotSection(page).locator("[data-ciot-attempt]").first()));
      t.check(details.includes("Enviado") && details.includes("Recebido"), "o que foi enviado e recebido à vista (auditoria)");
      await t.shot("validacao-liberada", { locator: ciotSection(page) });
      await t.visible(event(page, "ciot.validado"), "linha do tempo: transportador e frota validados");
      const fingerprintAfter = cadastroFingerprint();
      t.check(fingerprintBefore === fingerprintAfter, "cadastro de veículos e carretas não mudou com a validação");
      t.check(
        FROTA_RNTRC.includes("SFB2B22") && FROTA_RNTRC.includes("SFR2E22") && !FROTA_RNTRC.includes("SFR9E99"),
        "simulador: SFR9E99 fora da frota do RNTRC (de propósito)",
      );
    },
  },

  {
    id: "tms-ciot-piso",
    demands: ["21"],
    title: "Piso mínimo da ANTT: cálculo com a tabela vigente, bloqueio abaixo do piso e confirmação sem tabela",
    criteria: [
      "O piso sai da tabela vigente (A para lotação, C para alto desempenho), com eixos e distância",
      "A tabela de teste aparece marcada e não vale na produção",
      "Frete abaixo do piso segura a declaração, na tela e no servidor",
      "Sem coeficiente para o tipo de carga, o operador confirma antes de declarar",
      "Sem a tabela de teste vale a tabela oficial da ANTT (Portaria SUROC nº 22/2026), com o retorno vazio de 92% do CCD",
    ],
    async run(t) {
      const page = await t.open();
      await t.step("SFB2B22: R$ 13.400,00, 5 eixos (3 + 2), 410 km, granel sólido");
      await t.login(OPERATOR);
      await openCiot(t, page, "SFB2B22");
      await openConference(t, page);
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "conforme", "piso: conforme");
      const conforme = plain(await textOf(pisoBox(page)));
      t.log(`piso: ${conforme}`);
      t.check(conforme.includes("R$ 3.060,00"), "piso de R$ 3.060,00 (410 km x 6,0000 + 600,00)", conforme);
      t.check(conforme.includes("A · TESTE-E2E") && conforme.includes("Tabela de teste"), "tabela A da versão de teste, marcada");
      const compact = conforme.replace(/\s/g, "");
      t.check(compact.includes("Eixos:5") && compact.includes("Distância:410km"), "eixos e distância à vista", conforme);
      await t.shot("piso-conforme", { locator: pisoBox(page) });
      await closeTop(page, conference(page));

      resetJ0Draft();
      await t.step("SFJ0J00: R$ 9.800,00; o operador digita 2.000 km");
      await openCiot(t, page, "SFJ0J00");
      await showDraftTab(page, "ciot");
      await openGroup(page, "ciot", "rota");
      await editDraft(page, "ciot", "distancia_km", "2000");
      await expectToast(t, page, "Campo", "aviso: distância gravada no rascunho");
      await scrollIntoView(ciotSection(page));
      await openConference(t, page);
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "abaixo", "piso: abaixo");
      const below = plain(await textOf(pisoBox(page).locator("[data-ciot-piso-message]")));
      t.log(`piso: ${below}`);
      t.check(
        below.includes("R$ 2.800,00 abaixo do piso mínimo de R$ 12.600,00") && below.includes("B80"),
        "mensagem: R$ 2.800,00 abaixo do piso de R$ 12.600,00 (regra B80)",
        below,
      );
      const ids = await pendenciaIds(page);
      t.check(ids.includes("regra:piso"), "pendência: piso mínimo", ids);
      t.check(await declareButton(page).isDisabled(), "Declarar CIOT desligado");
      await t.visible(conference(page).locator('[data-ciot-fill="valor_frete"]'), "Preencher leva ao valor do frete");
      await t.shot("piso-abaixo", { locator: conference(page) });
      const fingerprint = await fingerprintOf(page);
      await closeTop(page, conference(page));
      const freightId = sqlValue(`select ${freightOf("SFJ0J00")};`);
      const refused = await ciotApi(OPERATOR, "declare", { freightId, fingerprint, pisoConfirmed: true });
      t.log(`servidor: HTTP ${refused.status} ${refused.text.slice(0, 400)}`);
      t.check(
        refused.status === 409 && refused.body?.code === "SMARTFLOW_CIOT_NOT_READY",
        "servidor: 409 abaixo do piso, mesmo pedindo para confirmar",
        refused.body,
      );
      t.check(
        (refused.body?.details?.pendencias ?? []).some((item) => item.label === "Piso mínimo"),
        "pendência compreensível: piso mínimo",
      );
      t.check(ciotCount("SFJ0J00") === 0, "banco: nenhum CIOT criado");

      await t.step("Veículo de alto desempenho: a tabela C cobre o frete");
      await showDraftTab(page, "ciot");
      await openGroup(page, "ciot", "piso");
      await chooseDraft(page, "ciot", "piso.alto_desempenho", /^Sim$/);
      await until(t, () => draftOrigin(page, "ciot", "piso.alto_desempenho"), (value) => value === "override", "alto desempenho: Alterado");
      await scrollIntoView(ciotSection(page));
      await openConference(t, page);
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "conforme", "piso: conforme na tabela C");
      const tableC = plain(await textOf(pisoBox(page)));
      t.check(tableC.includes("R$ 9.450,00") && tableC.includes("C · TESTE-E2E"), "piso de R$ 9.450,00 na tabela C", tableC);
      await t.shot("piso-tabela-c", { locator: pisoBox(page) });
      await closeTop(page, conference(page));

      await t.step("Tipo de carga sem coeficiente na tabela: o operador confirma");
      await showDraftTab(page, "ciot");
      await openGroup(page, "ciot", "carga");
      await chooseDraft(page, "ciot", "carga.tipo", /^2 · Granel líquido/);
      await scrollIntoView(ciotSection(page));
      await openConference(t, page);
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "sem_tabela", "piso: sem tabela para o tipo 2");
      const noTable = plain(await textOf(pisoBox(page).locator("[data-ciot-piso-message]")));
      t.log(`piso: ${noTable}`);
      t.check(noTable.includes("tipo de carga 2") && noTable.includes("Confira o valor"), "mensagem: sem coeficiente, conferir na ANTT", noTable);
      t.check((await pendencias(page)).length === 0, "sem pendência de dados");
      t.check(await declareButton(page).isDisabled(), "sem a confirmação: Declarar CIOT desligado");
      await conference(page).locator("[data-ciot-piso-confirm]").click();
      t.check(await declareButton(page).isEnabled(), "com a confirmação: Declarar CIOT ligado");
      await t.shot("piso-sem-tabela-confirmacao", { locator: conference(page) });
      await closeTop(page, conference(page));

      await t.step("Volta o SFJ0J00 para o cenário da contingência (700 km, granel sólido, sem alto desempenho)");
      resetJ0Draft();
      t.check(ciotCount("SFJ0J00") === 0, "nada foi declarado durante a conferência do piso");

      await t.step("Tabela oficial da ANTT (Portaria SUROC nº 22/2026): sem a de teste, o piso sai dos coeficientes oficiais");
      const operator = userId(OPERATOR);
      const resetB2EmptyReturn = () =>
        asUser(
          operator,
          `select public.smartflow_set_draft_field(${freightOf("SFB2B22")}, 'ciot', 'piso.retorno_vazio', 'null'::jsonb, null, null);`,
        );
      setTestPiso(false);
      try {
        t.check(
          sqlValue(`select count(*) from public.smartflow_piso_coefficients where version_id = 'ANTT-SUROC-22-2026';`) === "272",
          "banco: tabela oficial com 272 coeficientes (tabelas A a D)",
        );
        await openCiot(t, page, "SFB2B22");
        await openConference(t, page);
        t.check((await attr(pisoBox(page), "data-ciot-piso")) === "conforme", "piso: conforme na tabela oficial");
        const official = plain(await textOf(pisoBox(page)));
        t.log(`piso: ${official}`);
        t.check(
          official.includes("A · ANTT-SUROC-22-2026") && !official.includes("Tabela de teste"),
          "tabela A da versão oficial, sem a marca de teste",
          official,
        );
        t.check(
          official.includes("R$ 3.475,30"),
          "piso de R$ 3.475,30 (410 km x 6,8548 + 664,83: granel sólido, 5 eixos)",
          official,
        );
        t.check(official.includes("Fonte: Portaria SUROC nº 22/2026"), "fonte à vista: Portaria SUROC nº 22/2026", official);
        await t.shot("piso-tabela-oficial", { locator: pisoBox(page) });
        await closeTop(page, conference(page));

        await t.step("Retorno vazio: soma 92% do CCD pela distância de volta (Resolução 5.867/2020, art. 5º, § 6º)");
        await showDraftTab(page, "ciot");
        await openGroup(page, "ciot", "piso");
        await chooseDraft(page, "ciot", "piso.retorno_vazio", /^Sim$/);
        await until(t, () => draftOrigin(page, "ciot", "piso.retorno_vazio"), (value) => value === "override", "retorno vazio: Alterado");
        await scrollIntoView(ciotSection(page));
        await openConference(t, page);
        t.check((await attr(pisoBox(page), "data-ciot-piso")) === "conforme", "piso: conforme com o retorno vazio");
        const emptyReturn = plain(await textOf(pisoBox(page)));
        t.log(`piso: ${emptyReturn}`);
        t.check(
          emptyReturn.includes("R$ 6.060,93"),
          "piso de R$ 6.060,93 (3.475,30 + 0,92 x 6,8548 x 410 km)",
          emptyReturn,
        );
        t.check(
          emptyReturn.replace(/\s/g, "").includes("Retornovazio:fator0,92"),
          "retorno vazio com o fator 0,92 da versão oficial",
          emptyReturn,
        );
        await t.shot("piso-oficial-retorno-vazio", { locator: pisoBox(page) });
        await closeTop(page, conference(page));
      } finally {
        resetB2EmptyReturn();
        setTestPiso(true);
      }
      t.check(
        sqlValue(`select vigencia_fim is null from public.smartflow_piso_versions where id = 'TESTE-E2E';`) === "t",
        "tabela de teste de volta para os próximos cenários",
      );
      t.check(ciotCount("SFB2B22") === 0, "nada foi declarado durante a conferência da tabela oficial");
    },
  },

  {
    id: "tms-ciot-declaracao",
    demands: ["22", "23", "24"],
    title: "Conferência e declaração: Preencher, origem de cada dado, CIOT gerado com código, protocolo e aviso",
    criteria: [
      "A conferência mostra a declaração com os dados reais e a origem de cada campo",
      "Pendência segura a declaração e o Preencher leva ao campo do rascunho",
      "Homologação à vista; a validação de até 12 horas é reaproveitada",
      "Um clique gera um só CIOT: código e verificador, protocolo, aviso ao transportador",
      "O JSON enviado fica no frete; dados bancários mascarados nas tentativas",
      "Não declara de novo um CIOT gerado; o código segue para o rascunho do MDF-e",
    ],
    async run(t) {
      const plate = "SFB2B22";
      const since = Date.now();
      const page = await t.open();
      await t.step("Conferência do SFB2B22: falta o CEP de destino");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      await openConference(t, page);
      await t.visible(conference(page).locator('[data-ciot-env="homologacao"]'), "faixa: ambiente de homologação");
      const list = await pendencias(page);
      t.log(`pendências: ${JSON.stringify(list)}`);
      t.check(list.length === 1 && list[0].includes("CEP de destino"), "pendência: CEP de destino", list);
      t.check(await declareButton(page).isDisabled(), "Declarar CIOT desligado");
      t.check(plain(await textOf(conference(page))).includes("1 pendência segura a declaração."), "rodapé: 1 pendência");
      await t.shot("conferencia-com-pendencia", { locator: conference(page) });

      await t.step("Preencher leva ao CEP de destino no rascunho do CIOT");
      await conference(page).locator('[data-ciot-fill="destino.cep"]').click();
      await t.hidden(conference(page), "conferência fecha para corrigir");
      await until(
        t,
        () =>
          page.evaluate(
            () => document.activeElement?.closest("[data-draft-field]")?.getAttribute("data-draft-field") ?? null,
          ),
        (value) => value === "destino.cep",
        "o cursor está no CEP de destino do rascunho",
      );
      await t.shot("preencher-leva-ao-campo", { locator: draftPanel(page, "ciot") });
      await dismissToasts(page);
      await draftField(page, "ciot", "destino.cep").locator('[data-draft-input="destino.cep"]').fill("80010-000");
      await draftField(page, "ciot", "destino.cep").locator('[data-draft-save="destino.cep"]').click();
      await until(t, () => draftOrigin(page, "ciot", "destino.cep"), (value) => value === "manual", "CEP: Digitado");

      await t.step("Conferência de novo: pronta, com a origem de cada dado");
      await scrollIntoView(ciotSection(page));
      await openConference(t, page);
      t.check((await pendencias(page)).length === 0, "nenhuma pendência");
      t.check(await declareButton(page).isEnabled(), "Declarar CIOT ligado");
      const origins = await conference(page).locator("[data-ciot-origin]").evaluateAll((nodes) =>
        [...new Set(nodes.map((node) => node.getAttribute("data-ciot-origin")))],
      );
      t.check(origins.includes("auto") && origins.includes("manual"), "cada campo mostra a origem (automático e digitado)", origins);
      const field = async (key) => plain(await textOf(conference(page).locator(`[data-ciot-field="${key}"]`)));
      t.check((await field("valor_frete")).includes("13.400,00"), "valor do frete R$ 13.400,00 (do frete)");
      t.check((await field("destino.cep")).includes("Digitado"), "CEP de destino: Digitado");
      t.check(/11\.222\.333\/0001-81|11222333000181/.test(await field("contratado.documento")), "contratado: CNPJ do emitente");
      t.check((await field("veiculo.placa")).includes("SFB2B22"), "placa do cavalo SFB2B22");
      t.check((await field("piso.eixos")).includes("5"), "5 eixos (3 do cavalo e 2 da carreta)");
      const note = conference(page).locator("[data-ciot-validation-note]");
      t.check((await attr(note, "data-ciot-validation-note")) === "valida", "validação de antes reaproveitada (até 12 horas)");
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "conforme", "piso conforme");
      await t.shot("conferencia-pronta", { locator: conference(page) });
      const validationsBefore = count(`select count(*) from public.freight_antt_validations where freight_id = ${freightOf(plate)};`);

      await t.step("Declarar CIOT (dois cliques seguidos)");
      const declaredFingerprint = await fingerprintOf(page);
      await declareButton(page).dblclick();
      await t.hidden(conference(page), "conferência fecha depois da declaração", 30000);
      await expectToast(t, page, "CIOT gerado na ANTT", "aviso: CIOT gerado na ANTT");
      await waitStatus(t, page, "gerado", "CIOT gerado");
      const [code, verifier, protocol, notice, operationId, sentRntrc, sentAgencia, environment] = currentCiot(
        plate,
        "ciot_code, ciot_verifier, protocol, antt_notice, antt_operation_id, sent_payload ->> 'RNTRCContratado', sent_payload -> 'InfPagamento' -> 0 ->> 'NumeroAgencia', environment",
      );
      t.log(`CIOT ${code}-${verifier} protocolo ${protocol} identificador ${operationId}`);
      t.check(/^\d{12}$/.test(code) && /^\d{4}$/.test(verifier), "banco: CIOT de 12 dígitos e verificador de 4");
      t.check(!!protocol && !!notice && environment === "homologacao", "banco: protocolo, aviso e homologação");
      t.check(sentRntrc === "012345678" && sentAgencia === "1234-5", "banco: o JSON enviado fica no frete");
      t.check(ciotCount(plate) === 1, "banco: um só CIOT para os dois cliques");
      const declarations = anttCalls(since, "DeclaracaoOperacaoTransporte");
      t.check(declarations.length === 1 && declarations[0].operation === operationId, "ANTT: uma só declaração, com o identificador gravado");
      t.check(
        count(`select count(*) from public.freight_antt_validations where freight_id = ${freightOf(plate)};`) === validationsBefore &&
          anttLog(since, (entry) => entry.service?.startsWith("Consultar") && entry.service !== "ConsultarCIOTGerado").length === 0,
        "validação reaproveitada: nenhuma consulta nova de transportador e frota",
      );
      const [masked] = attemptRows(plate, "request_body -> 'InfPagamento' -> 0 ->> 'NumeroConta'", "declaracao")[0] ?? [];
      t.check(masked === "***", "tentativa: conta bancária mascarada", masked);
      const codeText = plain(await textOf(ciotCard(page).locator("[data-ciot-code]")));
      t.check(codeText === `${code.replace(/(.{4})(?=.)/g, "$1.")}-${verifier}`, `cartão: código ${codeText}`);
      const cardText = plain(await textOf(ciotCard(page)));
      t.check(cardText.includes(protocol) && cardText.includes("Cancela até"), "cartão: protocolo e prazo para cancelar", cardText);
      const [tripStart, tripEnd] = currentCiot(plate, "left(sent_payload ->> 'DataInicioViagem', 10), left(sent_payload ->> 'DataFimViagem', 10)");
      const dayBr = (iso) => iso.split("-").reverse().join("/");
      const compactCard = cardText.replace(/\s+/g, "");
      t.check(
        tripEnd === brDate(3) &&
          compactCard.includes(`Iníciodaviagem:${dayBr(tripStart)}`) &&
          compactCard.includes(`Fimdaviagem:${dayBr(tripEnd)}`) &&
          !compactCard.includes(`Iníciodaviagem:${dayBr(tripStart)},`) &&
          !compactCard.includes(`Fimdaviagem:${dayBr(tripEnd)},`),
        `cartão: viagem de ${dayBr(tripStart)} a ${dayBr(tripEnd)}, o dia declarado, sem hora nem fuso`,
        cardText,
      );
      await t.visible(ciotCard(page).locator("[data-ciot-notice]"), "aviso da ANTT ao transportador à vista");
      t.check((await attr(ciotCard(page).locator("[data-ciot-piso-record]"), "data-ciot-piso-record")) === "conforme", "cartão: piso conforme registrado");
      await t.shot("ciot-gerado", { locator: ciotSection(page) });
      await t.visible(event(page, "ciot.gerado"), "linha do tempo: CIOT gerado");
      await t.visible(event(page, "ciot.aviso_transportador"), "linha do tempo: aviso ao transportador");

      await t.step("O CIOT gerado não é declarado de novo");
      t.check((await ciotAction(page, "declare").count()) === 0 && (await ciotAction(page, "retry").count()) === 0, "sem botão de declarar");
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      // Mesma conferencia que foi declarada (a impressao digital da tela): o servidor recusa antes de
      // validar na ANTT ou reservar outro identificador.
      const sequence = () =>
        sqlValue(`select coalesce(sum(last_value), 0) from public.smartflow_ciot_sequences where tenant_id = ${TENANT};`);
      const sequenceBefore = sequence();
      const again = await ciotApi(OPERATOR, "declare", { freightId, fingerprint: declaredFingerprint, pisoConfirmed: false });
      t.log(`servidor: HTTP ${again.status} ${again.text.slice(0, 300)}`);
      t.check(
        again.status === 409 && again.body?.code === "SMARTFLOW_CIOT_ALREADY_GENERATED",
        "servidor: 409, o frete já tem CIOT gerado",
        again.body,
      );
      t.check(again.body?.message === "Este frete já tem um CIOT gerado.", `mensagem: ${again.body?.message}`);
      t.check(ciotCount(plate) === 1 && anttCalls(since, "DeclaracaoOperacaoTransporte").length === 1, "nada novo no banco nem na ANTT");
      t.check(sequence() === sequenceBefore, "nenhum identificador novo reservado");

      await t.step("O código vai para o rascunho do MDF-e");
      await showDraftTab(page, "mdfe");
      await openGroup(page, "mdfe", "documentos");
      const mdfe = plain(await textOf(draftField(page, "mdfe", "ciot.codigo")));
      t.log(`MDF-e: ${mdfe}`);
      t.check(mdfe.replace(/\D/g, "").includes(code), "rascunho do MDF-e: código do CIOT", mdfe);
      await t.shot("mdfe-com-ciot", { locator: draftField(page, "mdfe", "ciot.codigo") });
    },
  },

  {
    id: "tms-ciot-consulta",
    demands: ["25"],
    title: "Consulta: a ANTT registra sem responder, o FrotaK recupera sozinho; Consultar agora com intervalo",
    criteria: [
      "Sem resposta da ANTT, o CIOT fica aguardando e a tela explica que não precisa declarar de novo",
      "A consulta automática recupera o CIOT com o mesmo identificador, sem declaração duplicada",
      "Consultar agora não declara nada e respeita 15 segundos entre consultas (tela e servidor)",
    ],
    async run(t) {
      const plate = "SFE5E55";
      const since = Date.now();
      const page = await t.open();
      await t.step("SFE5E55: a ANTT registra a declaração, mas a resposta se perde");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      await anttSays({ declare: "registra_sem_resposta" });
      await openConference(t, page);
      t.check((await pendencias(page)).length === 0, "conferência pronta");
      await declareButton(page).click();
      await t.hidden(conference(page), "conferência fecha", 30000);
      await expectToast(t, page, "CIOT enviado sem resposta da ANTT", "aviso: sem resposta da ANTT");
      await waitStatus(t, page, "processando", "CIOT aguardando a ANTT");
      const summary = plain(await textOf(ciotCard(page).locator("[data-ciot-summary]")));
      t.check(summary.includes("O FrotaK consulta sozinho"), "cartão: o FrotaK consulta sozinho", summary);
      await t.shot("ciot-sem-resposta", { locator: ciotSection(page) });
      const [documentId, operationId] = currentCiot(plate, "id, antt_operation_id");
      const registered = (await anttState()).operations.filter((item) => item.id === operationId);
      t.check(registered.length === 1, "simulador: a ANTT registrou a operação");

      await t.step("A consulta agendada recupera o CIOT");
      dueNow(documentId);
      await waitStatus(t, page, "gerado", "CIOT gerado pela consulta automática", 45000);
      await t.visible(ciotCard(page).locator("[data-ciot-notice-lost]"), "aviso: a consulta não devolve o aviso ao transportador");
      const [code, source, sameId] = currentCiot(plate, `ciot_code, last_sync_source, antt_operation_id = '${operationId}'`);
      t.check(code === registered[0].code && sameId === "t", "banco: código da ANTT com o mesmo identificador");
      t.check(source === "agendada", `última consulta: automática (${source})`);
      t.check(anttCalls(since, "DeclaracaoOperacaoTransporte").length === 1, "ANTT: uma só declaração");
      t.check(ciotCount(plate) === 1, "banco: um só CIOT");
      await t.shot("ciot-recuperado", { locator: ciotSection(page) });
      await t.visible(event(page, "ciot.antt_indisponivel"), "linha do tempo: a ANTT não respondeu ao envio");
      await t.visible(event(page, "ciot.gerado"), "linha do tempo: CIOT gerado (a consulta automática não enche o histórico)");
      t.check(eventCount(plate, "ciot.consultado") === 0, "consulta automática sem linha própria no histórico");

      await t.step("Consultar agora");
      await dismissToasts(page);
      await ciotAction(page, "consult").click();
      await expectToast(t, page, "Consulta feita: nada mudou", "aviso: nada mudou");
      await t.visible(event(page, "ciot.consultado"), "linha do tempo: consulta pedida pelo operador");
      t.check(currentCiot(plate, "last_sync_source")[0] === "operador", "banco: última consulta pelo operador");
      await until(t, () => ciotAction(page, "consult").count(), (value) => value === 0, "Consultar agora some por 15 segundos");
      const tooSoon = await ciotApi(OPERATOR, "consult", { documentId });
      t.log(`servidor: HTTP ${tooSoon.status} ${tooSoon.body?.code}`);
      t.check(tooSoon.status === 429 && tooSoon.body?.code === "SMARTFLOW_CIOT_CONSULT_TOO_SOON", "servidor: 429 antes dos 15 segundos");
      await until(t, () => ciotAction(page, "consult").count(), (value) => value === 1, "Consultar agora volta depois de 15 segundos", 25000);
      t.check(anttCalls(since, "DeclaracaoOperacaoTransporte").length === 1, "consultar não declarou de novo");
      await t.shot("consultar-agora", { locator: ciotSection(page) });
    },
  },

  {
    id: "tms-ciot-rejeicao-contingencia",
    demands: ["29", "22"],
    title: "Rejeição da ANTT e contingência: recusa sem contingência, ANTT fora do ar, transmissão quando volta",
    criteria: [
      "Recusa de negócio mostra o código e o motivo e não oferece contingência",
      "ANTT fora do ar: falha técnica clara e a contingência oferecida",
      "Contingência exige justificativa e guarda quem declarou",
      "Enquanto a ANTT está fora o CIOT continua em contingência",
      "Quando volta, o FrotaK transmite sozinho com o mesmo identificador, sem duplicar",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const since = Date.now();
      const page = await t.open();
      await t.step("SFJ0J00: a ANTT recusa a declaração (291)");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      await anttSays({ declare: "rejeitar_piso" });
      await openConference(t, page);
      await declareButton(page).click();
      await t.hidden(conference(page), "conferência fecha", 30000);
      await expectToast(t, page, "A ANTT recusou a declaração", "aviso: recusado");
      await waitStatus(t, page, "rejeitado", "CIOT rejeitado");
      t.check((await attr(ciotCard(page).locator("[data-ciot-error]"), "data-ciot-error")) === "291", "cartão: código 291");
      const rejected = plain(await textOf(ciotCard(page).locator("[data-ciot-error]")));
      t.check(rejected.includes("piso mínimo"), "motivo da ANTT à vista", rejected);
      t.check((await ciotSection(page).locator("[data-ciot-contingency-offer]").count()) === 0, "recusa de negócio: sem contingência");
      await t.visible(ciotAction(page, "retry"), "Conferir e declarar de novo");
      await t.shot("ciot-rejeitado", { locator: ciotSection(page) });
      const [firstId] = currentCiot(plate, "antt_operation_id");

      await t.step("A ANTT sai do ar; o operador declara de novo");
      await anttSays({ down: true });
      await openConference(t, page, "retry");
      await t.visible(conference(page).locator("[data-ciot-previous-error]"), "conferência mostra o motivo da recusa anterior");
      await conference(page).locator('[data-ciot-confirm="declare"]').click();
      await t.hidden(conference(page), "conferência fecha", 30000);
      await expectToast(t, page, "CIOT enviado sem resposta da ANTT", "aviso: sem resposta");
      await waitStatus(t, page, "processando", "CIOT aguardando a ANTT");
      const [secondId] = currentCiot(plate, "antt_operation_id");
      t.check(!!secondId && secondId !== firstId, "depois da recusa, novo identificador (D55)", { firstId, secondId });
      const technical = ciotCard(page).locator("[data-ciot-error]");
      t.check(plain(await textOf(technical)).includes("Falha técnica"), "cartão: falha técnica, os dados não precisam mudar");
      const offer = ciotSection(page).locator("[data-ciot-contingency-offer]");
      await t.visible(offer, "contingência oferecida depois da falha técnica");
      await t.shot("antt-fora-contingencia-oferecida", { locator: ciotSection(page) });

      await t.step("Declarar em contingência, com justificativa");
      await dismissToasts(page);
      await ciotAction(page, "contingency").click();
      const box = page.getByRole("dialog").filter({ has: page.locator('[data-ciot-conference="contingency"]') });
      await t.visible(box, "conferência da contingência");
      await until(t, () => box.locator("[data-ciot-section]").count(), (value) => value > 0, "declaração montada");
      await t.visible(box.locator("[data-ciot-contingency-info]"), "explica o prazo de 168 horas");
      const confirm = box.locator('[data-ciot-confirm="contingency"]');
      await box.locator("[data-ciot-contingency-reason]").fill("ANTT fora");
      t.check(await confirm.isDisabled(), "justificativa curta: botão desligado");
      const justification = "Sistema da ANTT fora do ar e o caminhao precisa sair agora";
      await box.locator("[data-ciot-contingency-reason]").fill(justification);
      t.check(await confirm.isEnabled(), "com a justificativa: botão ligado");
      await t.shot("contingencia-janela", { locator: box });
      await confirm.click();
      await t.hidden(box, "janela fecha", 30000);
      await expectToast(t, page, "CIOT declarado em contingência", "aviso: contingência");
      await waitStatus(t, page, "contingencia", "CIOT em contingência");
      const contingencyText = plain(await textOf(ciotCard(page).locator("[data-ciot-contingency]")));
      t.check(contingencyText.includes(justification) && contingencyText.includes("declarada por"), "cartão: justificativa e quem declarou", contingencyText);
      const [documentId, thirdId] = currentCiot(plate, "id, antt_operation_id");
      t.check(thirdId === secondId, "contingência com o mesmo identificador da falha técnica");
      const provisional = ciotCard(page).locator('[data-ciot-code][data-ciot-code-provisional="true"]');
      await t.visible(provisional, "cartão: identificador provisório no lugar do CIOT");
      t.check(plain(await textOf(provisional)) === thirdId, `cartão: identificador ${thirdId} sem agrupar como CIOT`);
      await t.shot("ciot-contingencia", { locator: ciotSection(page) });

      await t.step("A transmissão agendada roda com a ANTT ainda fora: continua em contingência");
      const before = anttCalls(since, "DeclaracaoOperacaoTransporte", secondId).length;
      dueNow(documentId);
      await until(t, async () => anttCalls(since, "DeclaracaoOperacaoTransporte", secondId).length, (value) => value > before, "o FrotaK tentou transmitir", 30000);
      await pause(1500);
      t.check((await ciotStatus(page)) === "contingencia" && currentCiot(plate, "status")[0] === "contingencia", "tela e banco: contingência");

      await t.step("A ANTT volta: o FrotaK transmite sozinho");
      await anttSays({ down: false });
      dueNow(documentId);
      await waitStatus(t, page, "gerado", "CIOT gerado depois da transmissão", 45000);
      const [code, finalId, contingencyFlag] = currentCiot(plate, "ciot_code, antt_operation_id, sent_payload ->> 'IndContingencia'");
      const operations = (await anttState()).operations.filter((item) => item.id === secondId);
      t.log(`operações na ANTT: ${JSON.stringify(operations)}`);
      t.check(finalId === secondId && operations.length === 1 && operations[0].code === code, "ANTT: uma operação, o mesmo identificador e o código gravado");
      t.check(operations[0].contingency === true && contingencyFlag === "true", "declaração marcada como contingência");
      t.check(ciotCount(plate) === 1, "banco: um só CIOT para o frete");
      await t.shot("contingencia-transmitida", { locator: ciotSection(page) });
      await t.visible(event(page, "ciot.contingencia"), "linha do tempo: contingência");
      await t.visible(event(page, "ciot.gerado"), "linha do tempo: CIOT gerado");
    },
  },

  {
    id: "tms-ciot-retificacao",
    demands: ["26"],
    title: "Retificação: só carga fracionada, com o antes e o depois; recusa da ANTT mantém os dados",
    criteria: [
      "Lotação não retifica (sem botão e recusado no servidor)",
      "Carga fracionada declarada com os contratantes e o piso que não se aplica",
      "Retificação aceita mostra o antes e o depois e atualiza os dados do CIOT",
      "Retificação recusada fica no histórico e os dados continuam os de antes",
    ],
    async run(t) {
      const page = await t.open();
      await t.step("SFB2B22 (lotação) não retifica");
      await t.login(MANAGER);
      await openCiot(t, page, "SFB2B22");
      t.check((await ciotAction(page, "rectify").count()) === 0, "lotação: sem Retificar");
      const lotacaoId = currentCiot("SFB2B22", "id")[0];
      const refused = await ciotApi(MANAGER, "rectify", { documentId: lotacaoId, changes: { pesoCarga: "31000" }, reason: "Peso conferido na balanca da entrega" });
      t.log(`servidor: HTTP ${refused.status} ${refused.body?.code}`);
      t.check(refused.status === 409 && refused.body?.code === "SMARTFLOW_CIOT_RECTIFY_LOTACAO", "servidor: lotação não retifica");

      await t.step("SFD4D44: carga fracionada declarada");
      await openCiot(t, page, "SFD4D44");
      await openConference(t, page);
      t.check((await attr(pisoBox(page), "data-ciot-piso")) === "nao_aplica", "piso: não se aplica (carga fracionada)");
      const frac = plain(await textOf(conference(page).locator('[data-ciot-field="carga.contratantes_frac"]')));
      t.check(frac.includes("96.385.274/0001-15") || frac.includes("96385274000115"), "contratantes da carga fracionada", frac);
      await declareButton(page).click();
      await t.hidden(conference(page), "conferência fecha", 30000);
      await waitStatus(t, page, "gerado", "CIOT gerado");
      t.check(plain(await textOf(ciotCard(page))).includes("Fracionada"), "cartão: tipo fracionada");
      await t.visible(ciotAction(page, "rectify"), "Retificar");

      await t.step("Retificar o peso (31.000 kg para 30.500 kg)");
      await dismissToasts(page);
      await ciotAction(page, "rectify").click();
      const box = page.getByRole("dialog").filter({ has: page.locator('[data-ciot-confirm="rectify"]') });
      await t.visible(box, "janela da retificação");
      const current = plain(await textOf(box.locator('[data-ciot-rectify-field="pesoCarga"]')));
      t.log(`peso atual: ${current}`);
      t.check(current.includes("31.000"), "peso atual: 31.000 (da NF-e 7103)", current);
      await box.locator('[data-ciot-rectify-input="pesoCarga"]').fill("30500");
      await box.locator("[data-ciot-rectify-reason]").fill("Curto");
      t.check(await confirmButton(box, "rectify").isDisabled(), "motivo curto: botão desligado");
      await box.locator("[data-ciot-rectify-reason]").fill("Peso conferido na balanca da entrega");
      t.check(await confirmButton(box, "rectify").isEnabled(), "com o motivo: botão ligado");
      await t.shot("retificacao-janela", { locator: box });
      await confirmButton(box, "rectify").click();
      await t.hidden(box, "janela fecha", 30000);
      await expectToast(t, page, "CIOT retificado na ANTT", "aviso: retificado");
      const row = ciotSection(page).locator('[data-ciot-rectification="retificada"]');
      await t.visible(row, "retificação aceita na lista");
      const rowText = plain(await textOf(row));
      t.check(rowText.includes("31.000") && rowText.includes("30.500") && rowText.includes("→"), "antes e depois à vista", rowText);
      const [weight] = sql(
        `select r.status || ':' || coalesce(r.after_values ->> 'pesoCarga', '') from public.freight_ciot_rectifications r
         join public.freight_fiscal_documents d on d.id = r.document_id
         where d.freight_id = ${freightOf("SFD4D44")} order by r.requested_at desc limit 1;`,
      )[0] ?? [];
      t.log(`banco: ${weight}`);
      t.check(String(weight).startsWith("retificada"), "banco: retificação aceita");
      await t.shot("retificada", { locator: ciotSection(page) });

      await t.step("A ANTT recusa a retificação do valor");
      await anttSays({ rectify: "recusar" });
      await dismissToasts(page);
      await ciotAction(page, "rectify").click();
      await t.visible(box, "janela da retificação");
      await box.locator('[data-ciot-rectify-input="valorFrete"]').fill("13500");
      await box.locator("[data-ciot-rectify-reason]").fill("Valor combinado com o cliente depois da saida");
      await confirmButton(box, "rectify").click();
      const error = box.locator("[data-ciot-dialog-error]");
      await t.visible(error, "a recusa aparece na janela", 30000);
      t.log(`recusa: ${plain(await textOf(error))}`);
      await closeTop(page, box);
      await t.visible(ciotSection(page).locator('[data-ciot-rectification="recusada"]'), "retificação recusada na lista");
      t.check((await ciotStatus(page)) === "gerado", "o CIOT continua gerado");
      const valor = sqlValue(
        `select private.smartflow_ciot_current_values(d) ->> 'valorFrete'
         from public.freight_fiscal_documents d where d.freight_id = ${freightOf("SFD4D44")} and d.doc_type = 'ciot'
         order by d.created_at desc limit 1;`,
      );
      t.log(`valor do frete no CIOT: ${valor}`);
      t.check(!String(valor).startsWith("13500"), "o valor continua o de antes", valor);
      t.check(eventCount("SFD4D44", "ciot.retificado") === 1 && eventCount("SFD4D44", "ciot.retificacao_recusada") === 1, "histórico: uma aceita e uma recusada");
      await expandAttempts(page);
      const refusedAttempt = ciotSection(page).locator('[data-ciot-attempt="retificacao"][data-ciot-attempt-outcome="erro_negocio"]').first();
      await t.visible(refusedAttempt, "chamadas à ANTT: a retificação recusada");
      const refusedText = plain(await textOf(refusedAttempt));
      t.check((refusedText.match(/324:/g) ?? []).length === 1, "chamadas à ANTT: o código da recusa aparece uma vez", refusedText);
      await t.shot("retificacao-recusada", { locator: ciotSection(page) });
    },
  },

  {
    id: "tms-ciot-cancelamento",
    demands: ["27"],
    title: "Cancelamento: motivo e confirmação, recusa da ANTT mantém o CIOT, MDF-e aberto bloqueia",
    criteria: [
      "Motivo de 15 a 255 caracteres, prazo de 24 horas à vista e confirmação de que é definitivo",
      "A ANTT recusa (fora do prazo): o CIOT continua gerado e o motivo aparece",
      "Cancelado: motivo, data e histórico; o frete pode declarar um novo",
      "Com o MDF-e aberto o CIOT não cancela (tela e servidor)",
    ],
    async run(t) {
      const plate = "SFE5E55";
      const reason = "Viagem cancelada pelo cliente antes da saida do caminhao";
      const page = await t.open();
      await t.step("Gestor no SFE5E55 gerado: Cancelar CIOT");
      await t.login(MANAGER);
      await openCiot(t, page, plate);
      await dismissToasts(page);
      await ciotAction(page, "cancel").click();
      const box = dialogWith(page, "cancel");
      await t.visible(box, "janela de cancelamento");
      const deadline = plain(await textOf(box.locator("[data-ciot-cancel-deadline]")));
      t.check(deadline.includes("24 horas depois do início da viagem"), "prazo de 24 horas à vista", deadline);
      const confirm = confirmButton(box, "cancel");
      await box.locator("[data-ciot-cancel-reason]").fill("Cancelado");
      t.check(await confirm.isDisabled(), "motivo curto: botão desligado");
      await box.locator("[data-ciot-cancel-reason]").fill(reason);
      t.check(await confirm.isDisabled(), "sem a confirmação: botão desligado");
      await box.locator("[data-ciot-cancel-ack]").click();
      t.check(await confirm.isEnabled(), "com motivo e confirmação: botão ligado");
      await t.shot("cancelamento-janela", { locator: box });

      await t.step("A ANTT recusa: fora do prazo");
      await anttSays({ cancel: "fora_prazo" });
      await confirm.click();
      await expectToast(t, page, "A ANTT recusou o cancelamento", "aviso: cancelamento recusado");
      await t.visible(box.locator("[data-ciot-dialog-error]"), "a janela mostra o motivo da recusa");
      await closeTop(page, box);
      const state = ciotCard(page).locator('[data-ciot-cancel-state="recusado"]');
      await t.visible(state, "cartão: cancelamento recusado");
      const stateText = plain(await textOf(state));
      t.check(stateText.includes("221") || stateText.includes("prazo"), "motivo da ANTT", stateText);
      t.check(stateText.includes("O CIOT continua gerado"), "o CIOT continua gerado", stateText);
      t.check((await ciotStatus(page)) === "gerado" && currentCiot(plate, "status")[0] === "gerado", "tela e banco: gerado");
      await t.shot("cancelamento-recusado", { locator: ciotSection(page) });

      await t.step("Pede de novo: cancelado");
      await dismissToasts(page);
      await ciotAction(page, "cancel").click();
      await box.locator("[data-ciot-cancel-reason]").fill(reason);
      await box.locator("[data-ciot-cancel-ack]").click();
      await confirmButton(box, "cancel").click();
      await expectToast(t, page, "CIOT cancelado", "aviso: CIOT cancelado");
      await waitStatus(t, page, "cancelado", "CIOT cancelado");
      t.check(plain(await textOf(ciotCard(page).locator("[data-ciot-cancel-reason-view]"))).includes(reason), "motivo à vista");
      t.check(plain(await textOf(ciotCard(page))).includes("Cancelado em:"), "data do cancelamento");
      const [status, cancelReason, cancelledAt] = currentCiot(plate, "status, cancel_reason, cancelled_at");
      t.check(status === "cancelado" && cancelReason === reason && !!cancelledAt, "banco: cancelado, motivo e data");
      await t.visible(ciotAction(page, "declare"), "o frete pode declarar um novo CIOT");
      t.check(eventCount(plate, "ciot.cancelamento_recusado") === 1 && eventCount(plate, "ciot.cancelado") === 1, "histórico: recusa e cancelamento");
      await t.visible(event(page, "ciot.cancelado"), "linha do tempo: CIOT cancelado");
      await t.shot("ciot-cancelado", { locator: ciotSection(page) });

      await t.step("SFF6F66: CIOT gerado com o MDF-e autorizado");
      await openCiot(t, page, "SFF6F66");
      t.check((await ciotStatus(page)) === "gerado", "CIOT gerado");
      t.check((await ciotAction(page, "cancel").count()) === 0, "MDF-e aberto: sem Cancelar CIOT");
      const documentId = currentCiot("SFF6F66", "id")[0];
      const blocked = await ciotApi(MANAGER, "cancel", { documentId, reason });
      t.log(`servidor: HTTP ${blocked.status} ${blocked.body?.code} ${blocked.body?.message}`);
      t.check(blocked.status === 409 && blocked.body?.code === "SMARTFLOW_CIOT_CANCEL_MDFE", "servidor: encerre ou cancele o MDF-e antes");
      t.check(blocked.body?.message?.length > 10, `mensagem: ${blocked.body?.message}`);
      await t.shot("cancelamento-mdfe-aberto", { locator: ciotSection(page) });
    },
  },

  {
    id: "tms-ciot-encerramento",
    demands: ["28"],
    title: "Encerramento: agendado no fim da viagem, falha visível, Encerrar agora e frete arquivado",
    criteria: [
      "Antes do fim da viagem o CIOT não encerra (tela e servidor)",
      "Fim da viagem agenda o encerramento em 5 minutos, à vista no cartão",
      "Falha e recusa da ANTT aparecem; o CIOT continua gerado",
      "Encerrar agora encerra na ANTT com o peso da carga",
      "Arquivar o frete avisa e o FrotaK encerra o CIOT sozinho",
    ],
    async run(t) {
      const plate = "SFB2B22";
      const since = Date.now();
      const page = await t.open();
      await t.step("SFB2B22 em viagem: ainda não encerra");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      t.check((await ciotAction(page, "close").count()) === 0, "sem Encerrar agora");
      const documentId = currentCiot(plate, "id")[0];
      const early = await ciotApi(OPERATOR, "close", { documentId });
      t.log(`servidor: HTTP ${early.status} ${early.body?.code}`);
      t.check(early.status === 409 && early.body?.code === "SMARTFLOW_CIOT_CLOSE_TOO_EARLY", "servidor: a viagem não terminou");

      await t.step("A entrega termina: encerramento agendado");
      releaseByException(plate); // Onda 7 (D76): a saida para a Descarga passa pela regra de liberacao
      setStage(userId(OPERATOR), plate, "rota-retornando", "ENTREGA_FINALIZADA", "Entrega concluída.");
      const closing = ciotCard(page).locator("[data-ciot-closing]");
      await until(t, () => attr(closing, "data-ciot-closing"), (value) => value === "agendado", "cartão: encerramento agendado", 30000);
      const scheduled = plain(await textOf(closing));
      t.check(scheduled.includes("agendado para"), "horário do encerramento à vista", scheduled);
      const [due, created] = sql(
        `select extract(epoch from sync_due_at)::bigint, extract(epoch from now())::bigint from public.freight_fiscal_documents where id = '${documentId}';`,
      )[0];
      t.check(Number(due) - Number(created) >= 240 && Number(due) - Number(created) <= 310, "agendado para daqui a 5 minutos");
      await t.visible(ciotAction(page, "close"), "Encerrar agora aparece com a viagem concluída");
      await t.shot("encerramento-agendado", { locator: ciotSection(page) });

      await t.step("A ANTT não responde ao encerramento automático");
      await anttSays({ close: ["sem_resposta"] });
      dueNow(documentId);
      await until(t, () => attr(closing, "data-ciot-closing"), (value) => value === "erro", "cartão: encerramento sem resposta", 30000);
      const failed = plain(await textOf(closing));
      t.check(
        failed.includes("O encerramento não chegou à ANTT") && failed.includes("tenta de novo sozinho"),
        "cartão: o encerramento não chegou e o FrotaK tenta de novo sozinho",
        failed,
      );
      await t.shot("encerramento-falhou", { locator: ciotSection(page) });

      await t.step("A ANTT recusa o encerramento");
      await anttSays({ close: ["recusar"] });
      dueNow(documentId);
      await until(t, () => attr(closing, "data-ciot-closing"), (value) => value === "recusado", "cartão: encerramento recusado", 30000);
      t.check(plain(await textOf(closing)).includes("O CIOT continua gerado"), "o CIOT continua gerado");
      t.check((await ciotStatus(page)) === "gerado", "CIOT gerado");
      await t.shot("encerramento-recusado", { locator: ciotSection(page) });

      await t.step("Encerrar agora");
      await dismissToasts(page);
      await ciotAction(page, "close").click();
      const box = dialogWith(page, "close");
      await t.visible(box, "janela do encerramento");
      const weight = plain(await textOf(box.locator("[data-ciot-close-weight]")));
      t.check(weight.includes("32.000"), "peso total da carga informado à ANTT", weight);
      await t.shot("encerrar-agora", { locator: box });
      await confirmButton(box, "close").click();
      await expectToast(t, page, "CIOT encerrado", "aviso: CIOT encerrado");
      await waitStatus(t, page, "encerrado", "CIOT encerrado");
      const [status, closedAt] = currentCiot(plate, "status, closed_at");
      t.check(status === "encerrado" && !!closedAt, "banco: encerrado com a data");
      const closes = anttCalls(since, "EncerramentoOperacaoTransporte");
      t.log(`encerramentos na ANTT: ${JSON.stringify(closes)}`);
      t.check(
        closes.length >= 3 && closes[0].status === 503 && closes.at(-1).status === 200,
        "ANTT: sem resposta, recusa e o encerramento",
        closes.map((entry) => entry.status),
      );
      t.check(
        eventCount(plate, "ciot.encerramento_agendado") === 1 &&
          eventCount(plate, "ciot.encerramento_recusado") === 1 &&
          eventCount(plate, "ciot.encerrado") === 1,
        "histórico: agendado, recusado e encerrado",
      );
      await t.shot("ciot-encerrado", { locator: ciotSection(page) });

      await t.step("SFJ0J00: o gestor arquiva o frete com o CIOT gerado");
      const freightId = sqlValue(`select ${freightOf("SFJ0J00")};`);
      const jDocument = ciotRow(`'${freightId}'`, "id")[0];
      t.check(sqlValue(`select status from public.freight_fiscal_documents where id = '${jDocument}';`) === "gerado", "SFJ0J00: CIOT gerado");
      const manager = await t.open({ name: "gestor" });
      await t.login(MANAGER, { page: manager });
      await openBoard(t, manager);
      await t.visible(segmentTab(manager, "propria"), "SmartFlow ligado", 30000);
      await segmentTab(manager, "propria").click();
      await manager.getByPlaceholder("Buscar por frete, placa, motorista, cidade...").fill("SFJ0J00");
      await pause(400);
      await t.visible(card(manager, "SFJ0J00"), "SFJ0J00 no quadro");
      await drag(manager, card(manager, "SFJ0J00"), manager.locator('[data-pipeline-column="DISPONIVEIS"]'));
      const archive = manager.getByRole("dialog").filter({ hasText: "Encerrar frete - SFJ0J00" });
      await t.visible(archive, "janela Encerrar frete");
      const warning = plain(await textOf(archive.locator("[data-ciot-archive-warning]")));
      t.check(warning.includes("o FrotaK encerra o CIOT na ANTT sozinho"), "aviso: o FrotaK encerra o CIOT", warning);
      await t.shot("arquivar-com-ciot", { locator: archive });
      await archive.getByRole("button", { name: "Arquivar e disponibilizar" }).click();
      await t.hidden(archive, "frete arquivado", 30000);
      await until(t, () => sqlValue(`select metadata -> 'encerramento' ->> 'situacao' from public.freight_fiscal_documents where id = '${jDocument}';`), (value) => value === "agendado", "banco: encerramento agendado ao arquivar", 30000);
      dueNow(jDocument);
      await until(t, () => sqlValue(`select status from public.freight_fiscal_documents where id = '${jDocument}';`), (value) => value === "encerrado", "o FrotaK encerrou o CIOT do frete arquivado", 45000);
      t.check(eventCount("SFJ0J00", "ciot.encerrado", `'${freightId}'`) === 1, "histórico do frete arquivado: CIOT encerrado");
    },
  },

  {
    id: "tms-ciot-manual",
    demands: ["U2", "28"],
    title: "CIOT de terceiro registrado à mão: comprovante, troca, cancelamento e encerramento",
    criteria: [
      "Frete com terceiro: o CIOT é da instituição de pagamento (IPEF), registrado à mão",
      "Código, instituição, responsável e comprovante obrigatórios, com mensagem clara",
      "Comprovante guardado no armazenamento do cliente e aberto pela tela",
      "Trocar pede o motivo e deixa o anterior cancelado no histórico",
      "Nada vai para a ANTT; com MDF-e aberto o registro não cancela",
      "Depois da viagem, marcar como encerrado com a confirmação",
    ],
    async run(t) {
      const plate = "TRC4D44";
      const since = Date.now();
      const page = await t.open();
      await t.step("TRC4D44: tudo de terceiro");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      t.check((await attr(ciotSection(page), "data-ciot-route")) === "manual", "rota manual");
      t.check((await attr(ciotSection(page).locator("[data-ciot-manual-route]"), "data-ciot-manual-route")) === "ipef", "motivo: terceiro, CIOT da IPEF");
      t.check((await ciotAction(page, "validate").count()) === 0 && (await ciotAction(page, "declare").count()) === 0, "sem validar e sem declarar na ANTT");
      await t.shot("terceiro-sem-ciot", { locator: ciotSection(page) });

      await t.step("Registrar CIOT: o formulário pede tudo");
      await dismissToasts(page);
      await ciotAction(page, "manual").click();
      const box = dialogWith(page, "manual");
      await t.visible(box, "janela do registro");
      await confirmButton(box, "manual").click();
      const problems = plain(await textOf(box));
      t.log(`formulário: ${problems}`);
      t.check(box.locator('[aria-invalid="true"]') && (await box.locator('[aria-invalid="true"]').count()) >= 3, "código, instituição e responsável marcados");
      await t.shot("registro-incompleto", { locator: box });
      await box.locator('[data-ciot-manual="code"]').fill("2612.3456.7890-4321");
      await box.locator('[data-ciot-manual="institution"]').fill("Pagamentos Simulados IPEF");
      await box.locator('[data-ciot-manual="responsible"]').fill("11.444.777/0001-61");
      await box.locator("[data-ciot-manual-file-input]").setInputFiles(proofPdf("comprovante-ciot-1.pdf", "2612.3456.7890-4321"));
      t.check(plain(await textOf(box.locator("[data-ciot-manual-file-name]"))) === "comprovante-ciot-1.pdf", "arquivo escolhido");
      await box.locator('[data-ciot-manual="note"]').fill("Gerado pela IPEF a pedido do transportador.");
      await confirmButton(box, "manual").click();
      await t.hidden(box, "janela fecha", 30000);
      await expectToast(t, page, "CIOT registrado", "aviso: CIOT registrado");
      await waitStatus(t, page, "gerado", "CIOT registrado");
      t.check((await attr(ciotCard(page), "data-ciot-provider")) === "ipef", "cartão: CIOT da IPEF");
      t.check(plain(await textOf(ciotCard(page).locator("[data-ciot-code]"))) === "2612.3456.7890-4321", "código com o verificador");
      const cardText = plain(await textOf(ciotCard(page)));
      t.check(cardText.includes("Pagamentos Simulados IPEF") && cardText.includes("Registrado por"), "instituição e quem registrou", cardText);
      const [code, verifier, filePath, responsible] = currentCiot(plate, "ciot_code, ciot_verifier, pdf_storage_path, metadata ->> 'responsavel'");
      t.log(`banco: ${code} ${verifier} ${filePath} ${responsible}`);
      t.check(code === "261234567890" && verifier === "4321" && filePath?.includes("/ciot/"), "banco: código, verificador e comprovante");
      const proof = await openStoredFile(t, page, ciotCard(page).locator('[data-ciot-file="comprovante"]'), "comprovante");
      t.check(proof.status === 200 && proof.bytes.subarray(0, 4).toString() === "%PDF", "comprovante abre (PDF)");
      await proof.popup.close().catch(() => undefined);
      await t.shot("ciot-registrado", { locator: ciotSection(page) });

      t.check(
        (await ciotAction(page, "replace").count()) === 0 && (await ciotAction(page, "cancel").count()) === 0,
        "operador: sem Trocar e sem Cancelar registro (pedem a permissão de cancelar)",
      );

      await t.step("O gestor troca o CIOT: motivo obrigatório, o anterior fica cancelado");
      const mgr = await t.open({ name: "gestor" });
      await t.login(MANAGER, { page: mgr });
      await openCiot(t, mgr, plate);
      await dismissToasts(mgr);
      await ciotAction(mgr, "replace").click();
      const replaceBox = dialogWith(mgr, "manual");
      await t.visible(replaceBox, "janela da troca");
      await replaceBox.locator('[data-ciot-manual="code"]').fill("261234567891");
      await replaceBox.locator('[data-ciot-manual="institution"]').fill("Pagamentos Simulados IPEF");
      await replaceBox.locator('[data-ciot-manual="responsible"]').fill("11444777000161");
      await replaceBox
        .locator("[data-ciot-manual-file-input]")
        .setInputFiles(proofPdf("comprovante-ciot-2.pdf", "2612.3456.7891"));
      await confirmButton(replaceBox, "manual").click();
      t.check(
        (await replaceBox.locator('[data-ciot-manual="replace"][aria-invalid="true"]').count()) === 1,
        "sem o motivo da troca: não troca",
      );
      await replaceBox.locator('[data-ciot-manual="replace"]').fill("A instituicao gerou um novo CIOT com o valor corrigido");
      await t.shot("troca-janela", { page: mgr, locator: replaceBox });
      await confirmButton(replaceBox, "manual").click();
      await t.hidden(replaceBox, "janela fecha", 30000);
      await expectToast(t, mgr, "CIOT trocado", "aviso: CIOT trocado");
      await until(
        t,
        async () => plain(await textOf(ciotCard(mgr).locator("[data-ciot-code]"))),
        (value) => value === "2612.3456.7891",
        "cartão: o novo código",
      );
      await ciotSection(mgr).locator("[data-ciot-previous-toggle]").click();
      await t.visible(ciotSection(mgr).locator('[data-ciot-previous="cancelado"]'), "CIOT anterior cancelado no histórico");
      const [previousStatus, previousReason] =
        sql(
          `select status, cancel_reason from public.freight_fiscal_documents
           where freight_id = ${freightOf(plate)} and doc_type = 'ciot' and ciot_code = '261234567890';`,
        )[0] ?? [];
      t.check(previousStatus === "cancelado" && /novo CIOT/.test(previousReason ?? ""), "banco: o anterior cancelado com o motivo da troca");
      const replacedText = plain(await textOf(ciotCard(mgr)));
      t.check(replacedText.includes("11.444.777/0001-61"), "cartão: CNPJ do responsável com máscara", replacedText);
      await t.shot("ciot-trocado", { page: mgr, locator: ciotSection(mgr) });

      await t.step("O gestor cancela o registro");
      await dismissToasts(mgr);
      await ciotAction(mgr, "cancel").click();
      const cancelBox = dialogWith(mgr, "cancel");
      await t.visible(cancelBox, "janela de cancelamento do registro");
      t.check((await cancelBox.locator("[data-ciot-cancel-deadline]").count()) === 0, "registro à mão: sem o prazo da ANTT");
      await cancelBox.locator("[data-ciot-cancel-reason]").fill("Transportador desistiu da viagem antes da saida");
      await cancelBox.locator("[data-ciot-cancel-ack]").click();
      await confirmButton(cancelBox, "cancel").click();
      await expectToast(t, mgr, "CIOT cancelado", "aviso: registro cancelado");
      await waitStatus(t, mgr, "cancelado", "registro cancelado");
      await t.visible(ciotAction(mgr, "manual"), "pode registrar outro CIOT");
      t.check(ciotCount(plate) === 2, "banco: o primeiro e o trocado, os dois cancelados");
      t.check(
        anttLog(since, (entry) => ["261234567890", "261234567891"].some((value) => String(entry.operation ?? "").startsWith(value))).length === 0 &&
          anttCalls(since, "DeclaracaoOperacaoTransporte").length === 0,
        "nada foi para a ANTT",
      );
      await t.shot("registro-cancelado", { page: mgr, locator: ciotSection(mgr) });

      await t.step("SFH8H88: CIOT da IPEF com o MDF-e autorizado, em viagem");
      await openCiot(t, page, "SFH8H88");
      t.check((await ciotStatus(page)) === "gerado" && (await attr(ciotCard(page), "data-ciot-provider")) === "ipef", "CIOT da IPEF gerado");
      t.check((await ciotAction(page, "cancel").count()) === 0, "MDF-e aberto: sem Cancelar registro");
      t.check((await ciotAction(page, "close").count()) === 0, "em viagem: sem Marcar como encerrado");
      setStage(userId(OPERATOR), "SFH8H88", "rota-retornando", "ENTREGA_FINALIZADA", "Entrega concluída.");
      await until(t, () => ciotAction(page, "close").count(), (value) => value === 1, "viagem concluída: Marcar como encerrado", 30000);
      await dismissToasts(page);
      await ciotAction(page, "close").click();
      const closeBox = dialogWith(page, "close");
      await t.visible(closeBox, "janela para marcar como encerrado");
      t.check(await confirmButton(closeBox, "close").isDisabled(), "sem a confirmação: botão desligado");
      await closeBox.locator("[data-ciot-close-note]").fill("Encerrado na instituicao depois da entrega.");
      await closeBox.locator("[data-ciot-close-ack]").click();
      await t.shot("marcar-encerrado", { locator: closeBox });
      await confirmButton(closeBox, "close").click();
      await expectToast(t, page, "CIOT encerrado", "aviso: encerrado");
      await waitStatus(t, page, "encerrado", "CIOT da IPEF encerrado");
      t.check(anttCalls(since, "EncerramentoOperacaoTransporte").length === 0, "nada foi para a ANTT");
      await t.shot("ipef-encerrado", { locator: ciotSection(page) });
    },
  },

  {
    id: "permissoes-e-modulo",
    demands: ["20", "22", "26", "27", "28"],
    title: "Permissões do CIOT na tela e no servidor; módulo desligado",
    criteria: [
      "Operador declara, consulta e encerra, mas não cancela nem retifica (tela e servidor)",
      "Leitura acompanha o CIOT e não age (tela e servidor)",
      "Sem sessão o servidor recusa",
      "Com o SmartFlow desligado a seção some e o servidor recusa",
    ],
    async run(t) {
      const plate = "SFD4D44";
      const documentId = currentCiot(plate, "id")[0];
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const page = await t.open({ name: "operador" });
      await t.step("Operador no SFD4D44 gerado (fracionada)");
      await t.login(OPERATOR);
      await openCiot(t, page, plate);
      t.check((await ciotStatus(page)) === "gerado", "CIOT gerado");
      t.check((await ciotAction(page, "cancel").count()) === 0 && (await ciotAction(page, "rectify").count()) === 0, "operador: sem Cancelar e sem Retificar");
      await t.visible(ciotAction(page, "consult"), "operador: Consultar agora");
      await t.shot("operador", { locator: ciotSection(page) });
      const cancel = await ciotApi(OPERATOR, "cancel", { documentId, reason: "Teste de permissao do operador" });
      const rectify = await ciotApi(OPERATOR, "rectify", { documentId, changes: { pesoCarga: "30000" }, reason: "Teste de permissao do operador" });
      t.log(`operador no servidor: cancelar ${cancel.status} ${cancel.body?.code}; retificar ${rectify.status} ${rectify.body?.code}`);
      t.check(cancel.status === 403 && rectify.status === 403, "servidor: operador não cancela nem retifica (403)");

      await t.step("Leitura no mesmo frete");
      const viewer = await t.open({ name: "leitura" });
      await t.login(VIEWER, { page: viewer });
      await openCiot(t, viewer, plate);
      t.check((await ciotStatus(viewer)) === "gerado", "leitura vê o CIOT gerado");
      for (const action of ["consult", "validate", "declare", "manual", "rectify", "close", "cancel"]) {
        t.check((await ciotAction(viewer, action).count()) === 0, `leitura: sem ${action}`);
      }
      t.check(
        plain(await textOf(ciotSection(viewer).locator("[data-ciot-blocked]"))).includes("Seu perfil acompanha o CIOT, mas não declara nem registra."),
        "leitura: motivo à vista",
      );
      await t.shot("leitura", { page: viewer, locator: ciotSection(viewer) });
      const consult = await ciotApi(VIEWER, "consult", { documentId });
      const validate = await ciotApi(VIEWER, "validate", { freightId });
      t.log(`leitura no servidor: consultar ${consult.status} ${consult.body?.code}; validar ${validate.status} ${validate.body?.code}`);
      t.check(consult.status === 403 && validate.status === 403, "servidor: leitura não consulta nem valida (403)");
      const anonymous = await ciotApi(null, "consult", { documentId });
      t.check(anonymous.status === 401 || anonymous.status === 403, `sem sessão: recusado (${anonymous.status})`);

      await t.step("SmartFlow desligado para o cliente");
      setModule(false);
      try {
        await openBoard(t, page);
        await openFreight(page, plate);
        await pause(1500);
        t.check((await ciotSection(page).count()) === 0, "seção CIOT some do detalhe");
        const off = await ciotApi(OPERATOR, "consult", { documentId });
        t.log(`desligado: HTTP ${off.status} ${off.body?.code}`);
        t.check(off.status === 403 && /MODULE_DISABLED|SMARTFLOW_/.test(off.body?.code ?? ""), "servidor: recusa com o módulo desligado");
        await t.shot("modulo-desligado", { page, fullPage: false });
      } finally {
        setModule(true);
      }
    },
  },

  {
    id: "telas-celular-tema",
    demands: ["22", "25"],
    title: "CIOT no celular e no tema escuro",
    criteria: [
      "Seção do CIOT, tentativas e conferência cabem na tela do celular",
      "Tema escuro legível no cartão, nas retificações e na conferência",
    ],
    async run(t) {
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.step("Celular: SFD4D44 com a retificação e as tentativas");
      await t.login(OPERATOR, { page: phone });
      await openCiot(t, phone, "SFD4D44");
      await expandAttempts(phone);
      t.check(await fitsWidth(phone), "seção do CIOT cabe na largura do celular");
      await t.shot("celular-ciot", { page: phone, locator: ciotSection(phone) });
      await t.step("Celular: conferência de um novo CIOT do SFE5E55 (cancelado)");
      await closeTop(phone, phone.getByRole("dialog").last());
      await openCiot(t, phone, "SFE5E55");
      await openConference(t, phone, "declare");
      t.check(await fitsWidth(phone), "conferência cabe na largura do celular");
      await t.shot("celular-conferencia", { page: phone });
      await closeTop(phone, conference(phone));

      const dark = await t.open({ dark: true, name: "escuro" });
      await t.step("Tema escuro: SFD4D44 gerado, com as retificações");
      await t.login(MANAGER, { page: dark });
      await openCiot(t, dark, "SFD4D44");
      const background = await ciotCard(dark).evaluate((node) => getComputedStyle(node).backgroundColor);
      t.log(`fundo do cartão no escuro: ${background}`);
      await t.shot("escuro-ciot", { page: dark, locator: ciotSection(dark) });
      await closeTop(dark, dark.getByRole("dialog").last());
      await openCiot(t, dark, "SFE5E55");
      await openConference(t, dark, "declare");
      await t.shot("escuro-conferencia", { page: dark, locator: conference(dark) });
      t.check(true, "telas registradas no celular e no tema escuro");
    },
  },
];
