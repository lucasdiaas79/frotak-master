// Onda 4 do SmartFlow documental: CT-e pela Focus NF, demandas 11 (conferencia), 12 (payload), 13
// (emissao), 14 (aviso), 15 (consulta), 16 (rejeicao e nova tentativa), 17 (XML e DACTE), 18
// (cancelamento) e 19 (carta de correcao).
//
// Dados: fixtures/onda-1.sql a onda-4.sql, no setup depois do stack.sh reset, mais as NF-e em XML
// dos fretes do CT-e (arquivo de verdade no armazenamento e a mesma conferencia da tela). A Focus e
// o simulador (focus-cte.mjs): ele responde como a API v2, decide a SEFAZ depois do 202 e entrega o
// aviso na URL do cliente. A consulta agendada roda como o agente da VPS (serve.mjs).
//
// Fretes: SFI9I99 (emissao, carta de correcao e cancelamento), SFG7G77 (rejeicao e nova tentativa),
// SFD4D44 (Focus fora do ar), SFJ0J00 (uso denegado) e SFB2B22 (NF-e ainda nao chegou).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { apiUrl, focusUrl, logDir, password, secretsKey } from "../config.mjs";
import { sql, sqlValue, stackKeys, tmsRequest, uploadObject } from "../lib.mjs";
import { buildNfeXml, nfeKey } from "../nfe-fixture.mjs";
import { prepare as prepareOnda3, setup as setupOnda3 } from "./onda-3.mjs";
import {
  attr,
  closeDialog,
  dismissToasts,
  expectToast,
  fitsWidth,
  openBoard,
  openFreight,
  panel,
  pause,
  scrollIntoView,
  segmentTab,
  textOf,
  timeline,
  until,
} from "./shared.mjs";

// Conferencia, aviso, consulta e cancelamento usam o mesmo frete em sequencia: rode a onda inteira
// (ou com SMARTFLOW_SKIP_SETUP=1 so para ajustar um cenario com o banco ja na etapa certa).

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

// Partes das NF-e: as mesmas dos cadastros (fixtures/onda-1.sql, onda-3.sql e onda-4.sql).
export const MINERADORA = {
  taxId: "44555666000181",
  name: "Mineradora Vale do Sul Ltda",
  municipalityCode: "3552205",
  municipalityName: "Sorocaba",
  uf: "SP",
  street: "Rodovia Raposo Tavares",
  number: "km 92",
  district: "Distrito Industrial",
  postalCode: "18087000",
  stateRegistration: "798765432110",
};
export const CERAMICA = {
  taxId: "77888999000181",
  name: "Ceramica Horizonte S.A.",
  municipalityCode: "3170206",
  municipalityName: "Uberlandia",
  uf: "MG",
  street: "Avenida Joao Naves de Avila",
  number: "3200",
  district: "Santa Monica",
  postalCode: "38408100",
  stateRegistration: "0623456780012",
};
export const PILAR = {
  taxId: "32165498000139",
  name: "Construtora Pilar Ltda",
  municipalityCode: "4106902",
  municipalityName: "Curitiba",
  uf: "PR",
};
export const LITORAL = {
  taxId: "96385274000115",
  name: "Distribuidora Litoral Ltda",
  municipalityCode: "3548500",
  municipalityName: "Santos",
  uf: "SP",
  street: "Rua do Porto",
  number: "410",
  district: "Valongo",
  postalCode: "11010030",
  stateRegistration: "633123456114",
};
const CARRIER = { taxId: "11222333000181", name: "Transportes Serra Fiscal Ltda" };

// NF-e aprovadas no setup: uma por frete do CT-e.
const NFES = [
  { plate: "SFI9I99", uf: "35", number: 7101, emitter: MINERADORA, recipient: PILAR, value: 18000, kg: 32000 },
  { plate: "SFG7G77", uf: "35", number: 7102, emitter: MINERADORA, recipient: LITORAL, value: 16400, kg: 30500 },
  { plate: "SFD4D44", uf: "35", number: 7103, emitter: MINERADORA, recipient: PILAR, value: 17200, kg: 31000 },
  { plate: "SFJ0J00", uf: "31", number: 7104, emitter: CERAMICA, recipient: LITORAL, value: 9600, kg: 21000 },
];
const nfeKeyOf = (item) => nfeKey({ uf: item.uf, taxId: item.emitter.taxId, number: item.number });

const OPERATOR = "operador@smartflow.test";
const MANAGER = "gestor@smartflow.test";
const VIEWER = "leitura@smartflow.test";
const FOCUS_TOKEN = "token-hml-valido";

// ------------------------------------------------------------------ setup

export async function setup() {
  await setupOnda3();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-4.sql"), "utf8"));
  console.log("    · endereços da Cerâmica e da Litoral e alíquotas dos fretes (onda-4.sql)");
  const tenantId = sqlValue(`select ${TENANT};`);
  const operator = userId(OPERATOR);
  for (const item of NFES) {
    await attachApprovedNfe(tenantId, operator, item);
  }
  console.log(`    · NF-e em XML aprovadas: ${NFES.map((item) => `${item.plate} (${item.number})`).join(", ")}`);
  // SFD4D44: o destinatario e a Construtora Pilar (cidade errada); o municipio de fim fica digitado
  // no rascunho do CT-e, como o operador faria pela tela (o SFI9I99 mostra isso pela tela).
  asUser(
    operator,
    `select public.smartflow_set_draft_field(${freightOf("SFD4D44")}, 'cte', 'municipio_fim',
      '{"code":"4106902","name":"Curitiba","uf":"PR"}'::jsonb, null, 'Município de fim da prestação');`,
  );
  console.log("    · SFD4D44: município de fim digitado no rascunho do CT-e");
  await focusControl("/__control/reset");
}

/** Antes de cada cenario: modulo ligado, configuracao fiscal e o token da Focus de verdade. */
export async function prepare(id) {
  await prepareOnda3(id);
  ensureFocusToken();
  await focusControl("/__control/cte", { clear: true });
}

// ------------------------------------------------------------------ banco

const userId = (email) => sqlValue(`select id from auth.users where email = '${email}';`);
const count = (query) => Number(sqlValue(query));
const docStatus = (plate) =>
  sqlValue(`select doc_status from public.freight_smartflow where freight_id = ${freightOf(plate)};`);
const cteRows = (plate, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents
     where freight_id = ${freightOf(plate)} and doc_type = 'cte' order by created_at;`,
  );
const currentCte = (plate, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents d
     where d.freight_id = ${freightOf(plate)} and d.doc_type = 'cte'
       and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
     order by d.created_at desc limit 1;`,
  )[0] ?? [];
const eventCount = (plate, type) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)} and event_type = '${type}';`,
  );
const attemptCount = (plate, operation) =>
  count(
    `select count(*) from public.freight_fiscal_attempts a
     join public.freight_fiscal_documents d on d.id = a.document_id
     where d.freight_id = ${freightOf(plate)} and d.doc_type = 'cte'
       ${operation ? `and a.operation = '${operation}'` : ""};`,
  );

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

/** NF-e em XML no armazenamento, vinculada ao frete e aprovada na conferencia (Onda 3). */
export async function attachApprovedNfe(tenantId, operator, item) {
  const freightId = sqlValue(`select ${freightOf(item.plate)};`);
  const xml = buildNfeXml({
    uf: item.uf,
    number: item.number,
    emitter: item.emitter,
    recipient: item.recipient,
    carrier: CARRIER,
    items: [
      {
        description: item.emitter === CERAMICA ? "ARGILA EXPANDIDA" : "CALCARIO DOLOMITICO",
        ncm: "25210000",
        cfop: item.emitter.uf === item.recipient.uf ? "5102" : "6102",
        value: item.value,
      },
    ],
    volumes: [{ quantity: 1, grossKg: item.kg, netKg: item.kg - 200 }],
  });
  const bytes = Buffer.from(xml, "utf8");
  const name = `nfe-${item.number}.xml`;
  const objectPath = `${tenantId}/${freightId}/nota_fiscal/${crypto.randomUUID().replace(/-/g, "")}-${name}`;
  await uploadObject("freight-documents", objectPath, bytes, "application/xml");
  const file = JSON.stringify({ path: objectPath, name, mime: "application/xml", size: bytes.length });
  sql(`begin;
select set_config('request.jwt.claim.sub', '${operator}', true),
  set_config('request.jwt.claims', '${JSON.stringify({ sub: operator, role: "authenticated" })}', true);
set local role authenticated;
select (public.smartflow_link_nfe('${freightId}', '${file}'::jsonb, $nfe$${xml}$nfe$) ->> 'documentId') as nfe_id \\gset
select public.smartflow_review_nfe(:'nfe_id'::uuid, 'aprovar', null, true);
commit;`);
  const status = sqlValue(
    `select status from public.freight_fiscal_documents
     where freight_id = '${freightId}' and doc_type = 'nfe' and access_key = '${nfeKeyOf(item)}';`,
  );
  if (status !== "aprovada") throw new Error(`NF-e ${item.number} do ${item.plate}: ${status}`);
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
 * O Onda 2 grava um envelope vazio (so o retrato da tela). O CT-e precisa do token de verdade: o
 * mesmo envelope que o Central gravaria para "token-hml-valido".
 */
function ensureFocusToken() {
  const kid = sealSecret("x", "x").kid;
  const stored =
    sqlValue(
      `select c.credentials::text from public.workspace_integration_credentials c
       join public.workspace_integrations i on i.id = c.integration_id
       where i.tenant_id = ${TENANT} and i.provider = 'focus_nfe';`,
    ) ?? "";
  if (stored.includes(kid) && !stored.includes('"ZmFrZQ"')) return;
  const tenantId = sqlValue(`select ${TENANT};`);
  const envelope = sealSecret(FOCUS_TOKEN, `${tenantId}:focus_nfe:token_homologacao`);
  const settings = {
    environment: "homologacao",
    secrets: { token_homologacao: envelope },
    test: { environment: "homologacao", result: { ok: true, message: "Preparado pelo E2E." } },
    status: "active",
  };
  sql(
    `select public.smartflow_admin_save_integration(${TENANT}, 'focus_nfe',
      '${JSON.stringify(settings)}'::jsonb, 'e2e-prepare');`,
  );
  console.log("    · token de homologação da Focus cifrado como o Central grava");
}

// ------------------------------------------------------------------ simulador e API

async function focusControl(pathname, body) {
  const response = await fetch(`${focusUrl}${pathname}`, {
    method: body === undefined && pathname.endsWith("/cte") ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? (pathname.endsWith("/cte") ? undefined : "{}") : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`simulador ${pathname}: ${response.status}`);
  return response.json();
}
const focusState = () => focusControl("/__control/cte");
const focusSays = (body) => focusControl("/__control/cte", body);
const simulatorFor = async (reference) => (await focusState()).ctes.find((item) => item.ref === reference);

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
async function cteApi(email, action, body) {
  return tmsRequest("sf-teste", "POST", `/api/smartflow/cte/${action}`, {
    headers: email ? { authorization: `Bearer ${await accessToken(email)}` } : {},
    body,
  });
}

/** Segredo do aviso do cliente, como o servidor do TMS calcula (HMAC da chave do servidor). */
export function webhookSecret(tenantId) {
  return crypto
    .createHmac("sha256", Buffer.from(secretsKey, "base64"))
    .update(`frotak:focus-webhook:v1:${tenantId}`)
    .digest("base64url");
}

export function webhookPost(tenantId, body, secret) {
  return tmsRequest("sf-teste", "POST", `/api/smartflow/focus/webhook/${tenantId}`, {
    headers: secret === undefined ? {} : { "x-frotak-focus-token": secret },
    body,
  });
}

/** Linhas do registro do simulador do CT-e (o arquivo junta as rodadas; a referencia e unica). */
function simulatorEntries(kind, reference) {
  const file = path.join(logDir, "simulador-focus-cte.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.kind === kind && (!reference || entry.ref === reference));
}

// ------------------------------------------------------------------ tela

const cteSection = (page) => page.locator("[data-smartflow-cte-section]");
const cteStatus = (page) => attr(cteSection(page), "data-cte-status");
const cteCard = (page) => cteSection(page).locator("[data-cte-card]");
const cteAction = (page, action) => cteSection(page).locator(`[data-cte-action="${action}"]`);
const cteFile = (page, kind) => cteSection(page).locator(`[data-cte-file="${kind}"]`);
const conference = (page) => page.getByRole("dialog").filter({ has: page.locator("[data-cte-conference]") });
const cancelDialog = (page) => page.getByRole("dialog").filter({ has: page.locator('[data-cte-confirm="cancel"]') });
const correctionDialog = (page) =>
  page.getByRole("dialog").filter({ has: page.locator('[data-cte-confirm="correction"]') });
const plain = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();
const panelStatus = (page) => attr(panel(page).locator("[data-smartflow-status]"), "data-smartflow-status");

const drafts = (page) => page.locator("[data-smartflow-drafts]");
const draftPanel = (page, doc) => drafts(page).locator(`[data-draft-panel="${doc}"]`);
const draftField = (page, doc, key) => draftPanel(page, doc).locator(`[data-draft-field="${key}"]`);
const draftOrigin = (page, doc, key) => attr(draftField(page, doc, key), "data-origin");

async function waitSmartflow(t, page) {
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
}

async function openCte(t, page, plate, segment) {
  await openBoard(t, page);
  await waitSmartflow(t, page);
  await openFreight(page, plate, segment);
  await t.visible(cteSection(page), `seção CT-e no detalhe do ${plate}`, 30000);
  await until(t, () => cteStatus(page), (value) => !!value && value !== "carregando", "CT-e carregado");
  await scrollIntoView(cteSection(page));
}

/** Abre a conferencia (emitir, enviar de novo ou emitir novo) e espera o JSON montado. */
async function openConference(t, page, action = "emit") {
  await dismissToasts(page);
  await cteAction(page, action).first().click();
  await t.visible(conference(page), "conferência do CT-e aberta");
  await until(
    t,
    () => conference(page).locator("[data-cte-section]").count(),
    (value) => value > 0,
    "conferência montada com os dados do frete",
  );
}

const emitButton = (page) => conference(page).locator('[data-cte-confirm="emit"]');

async function listTexts(locator) {
  return Promise.all((await locator.all()).map(async (item) => plain(await item.textContent())));
}

/** Valor que a conferencia mostra para um campo do JSON. */
const conferenceField = (page, key) => conference(page).locator(`[data-cte-field="${key}"]`);

async function emitFromConference(t, page) {
  await emitButton(page).click();
  await t.hidden(conference(page), "conferência fecha depois do envio", 30000);
}

/** Abre a secao do rascunho (fechada quando nao tem pendencia nem alteracao). */
async function openGroup(page, doc, group) {
  const header = draftPanel(page, doc).locator(`[data-draft-group="${group}"] > button`).first();
  if ((await header.getAttribute("aria-expanded")) === "false") await header.click();
}

async function editDraft(page, doc, key, value) {
  await dismissToasts(page);
  await draftField(page, doc, key).locator(`[data-draft-edit="${key}"]`).click();
  const input = draftField(page, doc, key).locator(`[data-draft-input="${key}"]`);
  await input.fill(value);
  await draftField(page, doc, key).locator(`[data-draft-save="${key}"]`).click();
}

/**
 * Abre um arquivo guardado (XML, DACTE, XML do cancelamento ou da carta): a tela pede um link
 * assinado ao armazenamento e abre em outra aba. Devolve o link e o conteudo baixado por ele.
 */
async function openStoredFile(t, page, locator, label) {
  const context = page.context();
  const seen = [];
  const listener = (request) => {
    // O link assinado (GET com token), nao o pedido que cria o link.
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

async function waitStatus(t, page, status, message, timeout = 30000) {
  await until(t, () => cteStatus(page), (value) => value === status, message, timeout);
}

async function expandAttempts(page) {
  const toggle = cteSection(page).locator("[data-cte-attempts-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}

const cteTimeline = async (page) => listTexts(timeline(page).locator('[data-smartflow-event^="cte."]'));

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "tms-cte-conferencia",
    demands: ["11", "12"],
    title: "Conferência do CT-e: prévia com os dados reais, pendência segura o envio e leva ao campo",
    criteria: [
      "A prévia usa os dados reais do frete, dos cadastros e da NF-e aprovada",
      "Pendência impede a emissão e o botão leva ao campo para corrigir",
      "Dados da operação separados dos dados fiscais, com a origem de cada campo",
      "O ambiente (homologação) e o que mudou no frete ficam à vista",
      "A alteração fica registrada no histórico do frete",
      "Sem NF-e aprovada o CT-e não sai, nem pela tela nem direto no servidor, com pendência compreensível",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const page = await t.open();
      await t.step("SFI9I99: NF-e 7101 aprovada, nenhum CT-e");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "propria");
      t.check((await cteStatus(page)) === "nenhum", "seção CT-e: nenhum CT-e emitido");
      t.check(
        plain(await textOf(cteSection(page))).includes("Nenhum CT-e emitido para este frete."),
        "texto: nenhum CT-e emitido para este frete",
      );
      await t.visible(cteAction(page, "emit"), "botão Conferir e emitir");
      await t.shot("cte-nenhum", { locator: cteSection(page) });

      await t.step("O operador troca o CFOP por engano (5353, dentro do estado) no rascunho do CT-e");
      await t.visible(draftPanel(page, "cte"), "dados do CT-e no detalhe");
      await openGroup(page, "cte", "operacao");
      await dismissToasts(page);
      await draftField(page, "cte", "cfop").locator('[data-draft-edit="cfop"]').click();
      await draftField(page, "cte", "cfop").locator('[data-draft-input="cfop"]').click();
      await page.getByRole("option", { name: /^5353/ }).click();
      await draftField(page, "cte", "cfop").locator('[data-draft-save="cfop"]').click();
      await expectToast(t, page, "Campo alterado neste frete", "aviso: CFOP alterado");
      await until(t, () => draftOrigin(page, "cte", "cfop"), (value) => value === "override", "CFOP: Alterado");

      await t.step("Conferência: a pendência segura o envio");
      await scrollIntoView(cteSection(page));
      await openConference(t, page);
      await t.visible(conference(page).locator('[data-cte-env="homologacao"]'), "faixa: ambiente de homologação");
      const pendencias = await listTexts(conference(page).locator("[data-cte-pendencia]"));
      t.log(`pendências: ${JSON.stringify(pendencias)}`);
      t.check(
        pendencias.length === 1 && pendencias[0].includes("CFOP") && pendencias[0].includes("começa com 6"),
        "pendência: o CFOP tem de ser interestadual (SP para PR)",
        pendencias,
      );
      t.check(await emitButton(page).isDisabled(), "Emitir CT-e desligado enquanto há pendência");
      t.check(
        plain(await textOf(conference(page))).includes("1 pendência segura o envio."),
        "rodapé: 1 pendência segura o envio",
      );
      const avisos = await listTexts(conference(page).locator("[data-cte-aviso]"));
      t.log(`avisos do cadastro: ${JSON.stringify(avisos)}`);
      t.check(
        avisos.some((item) => item.includes("Curitba")),
        "aviso (não segura): cidade do cadastro do destinatário fora do IBGE; o CT-e usa a da NF-e",
        avisos,
      );
      t.check(
        (await attr(conferenceField(page, "cfop").locator("[data-cte-origin]"), "data-cte-origin")) === "override",
        "conferência: CFOP marcado como alterado neste frete",
      );
      await t.visible(conference(page).locator("[data-cte-changed]"), "conferência lista o que mudou no frete");
      await t.shot("conferencia-com-pendencia", { locator: conference(page) });

      await t.step("Preencher leva ao campo CFOP no rascunho, aberto e com o cursor nele");
      await conference(page).locator('[data-cte-fill="cfop"]').click();
      await t.hidden(conference(page), "conferência fecha para corrigir");
      await until(
        t,
        () =>
          page.evaluate(
            () => document.activeElement?.closest("[data-draft-field]")?.getAttribute("data-draft-field") ?? null,
          ),
        (value) => value === "cfop",
        "o cursor está no campo CFOP do rascunho",
      );
      await t.shot("preencher-leva-ao-campo", { locator: draftPanel(page, "cte") });
      await dismissToasts(page);
      await draftField(page, "cte", "cfop").locator('[data-draft-input="cfop"]').click();
      await page.getByRole("option", { name: /^6353/ }).click();
      await draftField(page, "cte", "cfop").locator('[data-draft-save="cfop"]').click();
      // 6353 e o valor automatico (SP para PR): o campo volta a ser automatico.
      await expectToast(t, page, "Valor automático de volta", "aviso: CFOP corrigido, automático de volta");
      await until(t, () => draftOrigin(page, "cte", "cfop"), (value) => value === "auto", "CFOP: Automático");

      await t.step("Conferência de novo: sem pendência, pronta para emitir");
      await scrollIntoView(cteSection(page));
      await openConference(t, page);
      t.check((await conference(page).locator("[data-cte-pendencia]").count()) === 0, "nenhuma pendência");
      t.check(await emitButton(page).isEnabled(), "Emitir CT-e ligado");
      const sections = await conference(page).locator("[data-cte-section]").evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-cte-section")),
      );
      t.check(
        sections.includes("operacao") && sections.includes("fiscal"),
        "dados da operação separados dos dados fiscais",
        sections,
      );
      const origins = await conference(page).locator("[data-cte-origin]").evaluateAll((nodes) =>
        [...new Set(nodes.map((node) => node.getAttribute("data-cte-origin")))],
      );
      t.check(origins.includes("auto"), "cada campo mostra a origem (automático, digitado ou alterado)", origins);
      const text = plain(await textOf(conference(page)));
      const key = nfeKeyOf(NFES[0]);
      t.check(text.replace(/\s/g, "").includes(key), "prévia: chave da NF-e 7101 aprovada", key);
      t.check(text.includes("6353"), "prévia: CFOP 6353");
      t.check(text.includes("Curitiba"), "prévia: fim em Curitiba (da NF-e)");
      t.check(text.includes("12.500,00"), "prévia: valor da prestação R$ 12.500,00 (do frete)");
      t.check(text.includes("11.222.333/0001-81") || text.includes("11222333000181"), "prévia: CNPJ do emitente (Central)");
      await t.shot("conferencia-pronta", { locator: conference(page) });
      await closeDialog(page);
      const changed = await textOf(event(page, "rascunho.campo_alterado"));
      t.check(changed.includes("CFOP"), "histórico: a troca do CFOP registrada com quem mudou", changed);

      await t.step("SFB2B22 sem NF-e: o CT-e não sai nem pela tela nem direto no servidor");
      await closeDialog(page);
      await openCte(t, page, "SFB2B22", "propria");
      t.check((await cteAction(page, "emit").count()) === 0, "sem botão de emitir");
      const blocked = plain(await textOf(cteSection(page)));
      t.check(blocked.includes("O CT-e sai depois da NF-e aprovada na conferência."), "motivo à vista", blocked);
      await t.shot("cte-sem-nfe", { locator: cteSection(page) });
      const freightId = sqlValue(`select ${freightOf("SFB2B22")};`);
      const reply = await cteApi(OPERATOR, "emit", { freightId, fingerprint: "0123456789abcdef" });
      t.log(`servidor: HTTP ${reply.status} ${reply.text.slice(0, 400)}`);
      t.check(
        reply.status === 409 && reply.body?.code === "SMARTFLOW_CTE_NOT_READY",
        "servidor: 409 CT-e com pendência",
        reply.body,
      );
      const labels = (reply.body?.details?.pendencias ?? []).map((item) => item.label);
      t.check(labels.includes("Chaves das NF-e"), "pendência compreensível: faltam as chaves das NF-e", labels);
      t.check(count(`select count(*) from public.freight_fiscal_documents where freight_id = '${freightId}' and doc_type = 'cte';`) === 0, "banco: nenhum CT-e criado");
    },
  },

  {
    id: "tms-cte-emissao",
    demands: ["13", "14", "17"],
    title: "Emissão do CT-e: processando na hora, aviso da Focus autoriza, XML e DACTE guardados no frete",
    criteria: [
      "O envio sai pelo FrotaK e o CT-e fica processando logo depois do aceite",
      "Um clique gera um só documento e uma só emissão na Focus",
      "O aviso da Focus autoriza o CT-e sozinho, sem recarregar a tela",
      "Chave, número, protocolo e datas ficam no frete",
      "XML e DACTE ficam guardados no armazenamento do cliente e abrem pela tela",
      "Cada passo fica no histórico (envio, aviso, autorização, arquivos)",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const page = await t.open();
      await t.step("Conferência pronta do SFI9I99");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "propria");
      await openConference(t, page);
      t.check(await emitButton(page).isEnabled(), "Emitir CT-e ligado");

      await t.step("Emitir CT-e (dois cliques seguidos no botão)");
      await focusSays({ delayMs: 3500 });
      await emitButton(page).dblclick();
      await t.hidden(conference(page), "conferência fecha depois do envio", 30000);
      await expectToast(t, page, "CT-e enviado para a SEFAZ", "aviso: CT-e enviado para a SEFAZ");
      await waitStatus(t, page, "processando", "CT-e processando logo depois do aceite", 10000);
      const summary = plain(await textOf(cteCard(page).locator("[data-cte-summary]")));
      t.check(summary.includes("O FrotaK consulta a situação sozinho"), "cartão: não precisa enviar de novo", summary);
      await t.shot("cte-processando", { locator: cteSection(page) });
      const [reference, sentCfop, sentKey, origin] = currentCte(
        plate,
        "reference, sent_payload ->> 'cfop', sent_payload -> 'nfes' -> 0 ->> 'chave_nfe', metadata -> 'origens' -> 'cfop' ->> 'origem'",
      );
      t.log(`referência: ${reference}`);
      t.check(sentCfop === "6353" && sentKey === nfeKeyOf(NFES[0]), "banco: o JSON enviado tem o CFOP 6353 e a chave da NF-e", { sentCfop, sentKey });
      t.check(!!origin, `banco: a origem de cada campo fica guardada com o envio (CFOP: ${origin})`);
      t.check(cteRows(plate, "id").length === 1, "banco: um só CT-e para os dois cliques");
      t.check(simulatorEntries("emissao", reference).length === 1, "Focus: uma só emissão para a referência");
      const hooks = (await focusState()).hooks;
      t.log(`aviso cadastrado na Focus: ${JSON.stringify(hooks)}`);
      t.check(
        hooks.some((hook) => hook.url.endsWith(`/api/smartflow/focus/webhook/${sqlValue(`select ${TENANT};`)}`) && hook.authorizationLength > 20),
        "aviso da Focus cadastrado para o cliente, com segredo próprio",
      );

      await t.step("A SEFAZ autoriza; o aviso da Focus atualiza a tela sozinho");
      await waitStatus(t, page, "autorizado", "CT-e autorizado sem recarregar a tela", 30000);
      const simulated = await simulatorFor(reference);
      const deliveries = (await focusState()).deliveries.filter((item) => item.ref === reference);
      t.log(`avisos entregues: ${JSON.stringify(deliveries)}`);
      t.check(deliveries.length === 1 && deliveries[0].http === 200, "aviso entregue e aceito (HTTP 200)");
      await until(t, () => cteFile(page, "pdf").count(), (value) => value === 1, "XML e DACTE guardados", 30000);
      const keyText = plain(await textOf(cteCard(page).locator("[data-cte-key]"))).replace(/\s/g, "");
      t.check(keyText === simulated.chave, "cartão: chave do CT-e autorizado", { keyText, chave: simulated.chave });
      const cardText = plain(await textOf(cteCard(page)));
      const compact = cardText.replace(/\s/g, "");
      t.check(compact.includes(`Número:${simulated.numero}`), `cartão: número ${simulated.numero}`, cardText);
      t.check(compact.includes(`Protocolo:${simulated.protocolo}`), `cartão: protocolo ${simulated.protocolo}`, cardText);
      t.check(cardText.includes("Autorizado em:"), "cartão: data da autorização");
      t.check(cardText.includes("aviso da Focus NF"), "cartão: última consulta veio do aviso da Focus");
      await t.shot("cte-autorizado", { locator: cteSection(page) });
      const [status, accessKey, protocol, xmlPath, pdfPath, authorizedAt, source] = currentCte(
        plate,
        "status, access_key, protocol, xml_storage_path, pdf_storage_path, authorized_at, last_sync_source",
      );
      t.check(
        status === "autorizado" && accessKey === simulated.chave && protocol === simulated.protocolo && !!authorizedAt,
        "banco: situação, chave, protocolo e data",
      );
      t.check(source === "aviso", "banco: atualizado pelo aviso");
      const stored = count(
        `select count(*) from storage.objects where bucket_id = 'freight-documents' and name in ('${xmlPath}', '${pdfPath}');`,
      );
      t.check(stored === 2, "armazenamento: XML e DACTE guardados no frete", { xmlPath, pdfPath });
      const microstatus = docStatus(plate);
      t.log(`microstatus depois do CT-e: ${microstatus}`);
      t.check(!microstatus.startsWith("CTE_"), `o frete segue para o próximo documento (${microstatus})`);
      await until(t, () => panelStatus(page), (value) => value === microstatus, "painel do frete com o microstatus novo");

      await t.step("XML e DACTE abrem pela tela");
      const xml = await openStoredFile(t, page, cteFile(page, "xml"), "XML do CT-e");
      t.check(xml.status === 200 && xml.bytes.toString("utf8").includes(`<ref>${reference}</ref>`), "XML do CT-e guardado e aberto");
      await xml.popup.waitForLoadState("domcontentloaded").catch(() => undefined);
      await t.shot("xml-do-cte", { page: xml.popup }).catch(() => undefined);
      await xml.popup.close();
      const pdf = await openStoredFile(t, page, cteFile(page, "pdf"), "DACTE");
      t.check(pdf.status === 200 && pdf.bytes.subarray(0, 5).toString("latin1") === "%PDF-", "DACTE (PDF) guardado e aberto");
      await pdf.popup.close().catch(() => undefined);

      await t.step("Histórico do frete");
      const events = await cteTimeline(page);
      t.log(`histórico: ${JSON.stringify(events.slice(0, 6))}`);
      for (const type of ["cte.processando", "cte.aviso_recebido", "cte.autorizado", "cte.arquivos_guardados"]) {
        t.check(eventCount(plate, type) === 1, `histórico: ${type} uma vez`);
      }
      await t.visible(event(page, "cte.autorizado"), "linha do tempo: CT-e autorizado");
      await scrollIntoView(timeline(page));
      await t.shot("historico-cte", { locator: timeline(page) });

      await t.step("Outro envio do mesmo CT-e é recusado pelo servidor");
      const [documentId, fingerprint] = currentCte(plate, "id, metadata ->> 'impressao'");
      const again = await cteApi(OPERATOR, "emit", { freightId: sqlValue(`select ${freightOf(plate)};`), fingerprint });
      t.log(`de novo: HTTP ${again.status} ${again.body?.code}`);
      t.check(again.status === 409, "servidor recusa (409)", again.body);
      t.check(cteRows(plate, "id").length === 1 && currentCte(plate, "id")[0] === documentId, "banco: continua um só CT-e");
      t.check(simulatorEntries("emissao", reference).length === 1, "Focus: continua uma só emissão");
      t.check((await cteAction(page, "emit").count()) === 0, "tela: sem botão de emitir com o CT-e autorizado");
    },
  },

  {
    id: "tms-cte-aviso-consulta",
    demands: ["14", "15"],
    title: "Aviso da Focus autenticado e sem duplicidade; Consultar agora sem nova emissão e sem excesso",
    criteria: [
      "O endereço do aviso só aceita a Focus com o segredo do cliente",
      "Aviso repetido não repete nada (nem consulta, nem histórico)",
      "Aviso de CT-e de outro sistema é confirmado e ignorado",
      "Consultar agora atualiza a situação, registra a última consulta e não emite de novo",
      "Consulta seguida espera 15 segundos (tela e servidor)",
      "O que vai e volta da Focus fica no histórico técnico sem o token",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const tenantId = sqlValue(`select ${TENANT};`);
      const [reference] = currentCte(plate, "reference");
      const page = await t.open();
      await t.step("SFI9I99 autorizado");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "propria");
      t.check((await cteStatus(page)) === "autorizado", "CT-e autorizado");
      const before = {
        avisos: eventCount(plate, "cte.aviso_recebido"),
        consultas: attemptCount(plate, "consulta"),
        eventos: count(`select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)};`),
      };

      await t.step("Aviso sem segredo ou com segredo errado: recusado");
      const body = { ref: reference, status: "autorizado" };
      const noSecret = await webhookPost(tenantId, body);
      const wrong = await webhookPost(tenantId, body, "segredo-errado");
      const otherTenant = await webhookPost(PLATFORM, body, webhookSecret(tenantId));
      t.log(`sem segredo: ${noSecret.status}; errado: ${wrong.status}; outro cliente: ${otherTenant.status}`);
      t.check(noSecret.status === 401 && wrong.status === 401, "sem segredo ou com segredo errado: 401");
      t.check(otherTenant.status === 401, "segredo de um cliente não vale para outro: 401");

      await t.step("A Focus repete o mesmo aviso");
      await focusSays({ redeliver: reference });
      await until(
        t,
        async () => (await focusState()).deliveries.filter((item) => item.ref === reference).length,
        (value) => value === 2,
        "segundo aviso entregue",
      );
      const repeated = (await focusState()).deliveries.filter((item) => item.ref === reference).at(-1);
      t.log(`resposta ao aviso repetido: ${repeated.answer}`);
      t.check(repeated.http === 200 && repeated.answer.includes('"duplicate":true'), "aviso repetido: confirmado como repetido");
      t.check(
        eventCount(plate, "cte.aviso_recebido") === before.avisos && attemptCount(plate, "consulta") === before.consultas,
        "banco: nada repetido (histórico e consultas iguais)",
      );

      await t.step("Aviso de um CT-e de outro sistema no mesmo CNPJ");
      const foreign = await webhookPost(
        tenantId,
        { chave: `CTe${nfeKey({ uf: "28", taxId: CARRIER.taxId, model: "57", number: 99001 })}`, status: "autorizado" },
        webhookSecret(tenantId),
      );
      t.log(`outro sistema: HTTP ${foreign.status} ${foreign.text}`);
      t.check(foreign.status === 200 && foreign.body?.ignored === true, "confirmado e ignorado (a Focus não repete)");
      t.check(
        count(`select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)};`) === before.eventos,
        "banco: nenhum evento novo no frete",
      );

      await t.step("Consultar agora");
      await dismissToasts(page);
      await cteAction(page, "consult").click();
      await expectToast(t, page, "Consulta feita: nada mudou", "aviso: consulta feita, nada mudou");
      await until(t, () => cteAction(page, "consult").count(), (value) => value === 0, "botão some por 15 segundos");
      const [source, synced] = currentCte(plate, "last_sync_source, last_synced_at");
      t.check(source === "operador" && !!synced, "banco: última consulta pedida na tela, com a hora");
      t.check(plain(await textOf(cteCard(page))).includes("consulta pedida na tela"), "cartão: última consulta pedida na tela");
      t.check(simulatorEntries("emissao", reference).length === 1, "Focus: consulta não emite de novo");
      t.check(eventCount(plate, "cte.consultado") === 1, "histórico: CT-e consultado");
      await t.shot("consulta-feita", { locator: cteSection(page) });
      const documentId = currentCte(plate, "id")[0];
      const tooSoon = await cteApi(OPERATOR, "consult", { documentId });
      t.log(`consulta seguida no servidor: HTTP ${tooSoon.status} ${tooSoon.body?.code}`);
      t.check(tooSoon.status === 429 && tooSoon.body?.code === "SMARTFLOW_CTE_CONSULT_TOO_SOON", "servidor: espera 15 segundos (429)");
      await t.visible(cteAction(page, "consult"), "botão Consultar agora volta depois de 15 segundos", 30000);

      await t.step("Histórico técnico das chamadas");
      await expandAttempts(page);
      const attempts = await cteSection(page).locator("[data-cte-attempt]").evaluateAll((nodes) =>
        nodes.map((node) => `${node.getAttribute("data-cte-attempt")}:${node.getAttribute("data-cte-attempt-outcome")}`),
      );
      t.log(`tentativas: ${JSON.stringify(attempts)}`);
      t.check(
        attempts.includes("emissao:pendente") && attempts.includes("aviso:sucesso") && attempts.includes("consulta:sucesso"),
        "tentativas: emissão aceita (aguardando a SEFAZ), aviso cadastrado e consultas",
      );
      await cteSection(page).locator('[data-cte-attempt="emissao"] [data-cte-attempt-details]').first().click();
      await t.visible(cteSection(page).getByText("Enviado", { exact: true }).first(), "o que foi enviado à Focus");
      await t.shot("tentativas-focus", { locator: cteSection(page) });
      const leaked = count(
        `select count(*) from public.freight_fiscal_attempts
         where coalesce(request_body::text, '') || coalesce(response_body::text, '') || coalesce(endpoint, '') like '%${FOCUS_TOKEN}%';`,
      );
      t.check(leaked === 0, "banco: o token da Focus não aparece no histórico técnico");
      const secretLeaked = count(
        `select count(*) from public.freight_fiscal_attempts
         where coalesce(request_body::text, '') like '%${webhookSecret(tenantId)}%';`,
      );
      t.check(secretLeaked === 0, "banco: o segredo do aviso não aparece no histórico técnico");
    },
  },

  {
    id: "tms-cte-rejeicao",
    demands: ["16", "15"],
    title: "Rejeição da SEFAZ: motivo à vista, correção auditada e novo envio com a mesma referência",
    criteria: [
      "A rejeição aparece com o código e a mensagem da SEFAZ",
      "O operador corrige o que pode e a alteração fica no histórico",
      "O novo envio usa os dados corrigidos e a mesma referência (um só documento)",
      "As tentativas anteriores e a mensagem original continuam disponíveis",
      "O aviso sem referência acha o CT-e pela chave",
    ],
    async run(t) {
      const plate = "SFG7G77";
      const note = "Descarregar no patio 2; agendar com a portaria.";
      const page = await t.open();
      await t.step("SFG7G77 (implemento de terceiro): emitir");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "terceiros");
      await focusSays({ emit: "rejeitar" });
      await openConference(t, page);
      await emitFromConference(t, page);
      await expectToast(t, page, "CT-e enviado para a SEFAZ", "aviso: enviado");
      await waitStatus(t, page, "processando", "processando");

      await t.step("A SEFAZ rejeita (a Focus não avisa rejeição): Consultar agora");
      await pause(2500);
      await dismissToasts(page);
      await cteAction(page, "consult").click();
      await expectToast(t, page, "CT-e: Rejeitado", "aviso: CT-e rejeitado");
      await waitStatus(t, page, "rejeitado", "CT-e rejeitado");
      const error = plain(await textOf(cteCard(page).locator("[data-cte-error]")));
      t.check(error.includes("209") && error.includes("IE do emitente inválida"), "código e mensagem da SEFAZ à vista", error);
      t.check(
        plain(await textOf(cteCard(page).locator("[data-cte-summary]"))).includes("Corrija os dados e envie de novo"),
        "cartão: o que fazer",
      );
      const [reference, code] = currentCte(plate, "reference, last_error_code");
      t.check(code === "209" && docStatus(plate) === "CTE_REJEITADO", "banco: rejeitado (209) e microstatus CT-e rejeitado");
      await until(t, () => panelStatus(page), (value) => value === "CTE_REJEITADO", "painel: CT-e rejeitado");
      await t.shot("cte-rejeitado", { locator: cteSection(page) });

      await t.step("O operador corrige a observação do CT-e (alteração auditada)");
      await openGroup(page, "cte", "observacoes");
      await editDraft(page, "cte", "observacao", note);
      await expectToast(t, page, "Campo alterado neste frete", "aviso: observação salva");
      const changed = await textOf(event(page, "rascunho.campo_alterado"));
      t.check(changed.includes("Observações"), "histórico: observação alterada, com quem mudou", changed);

      await t.step("Conferir e enviar de novo: motivo anterior à vista");
      await scrollIntoView(cteSection(page));
      await openConference(t, page, "retry");
      const previous = plain(await textOf(conference(page).locator("[data-cte-previous-error]")));
      t.check(previous.includes("209") && previous.includes("IE do emitente inválida"), "conferência: motivo do envio anterior", previous);
      t.check(plain(await emitButton(page).textContent()) === "Enviar de novo", "botão: Enviar de novo");
      t.check(plain(await textOf(conferenceField(page, "observacao"))).includes("patio 2"), "conferência: observação corrigida");
      await t.shot("conferencia-reenvio", { locator: conference(page) });
      await focusSays({ webhook: "sem_ref" });
      await emitFromConference(t, page);
      await expectToast(t, page, "CT-e enviado para a SEFAZ", "aviso: enviado de novo");

      await t.step("Autorizado pelo aviso sem referência (achado pela chave)");
      await waitStatus(t, page, "autorizado", "CT-e autorizado", 30000);
      const deliveries = (await focusState()).deliveries.filter((item) => item.ref === reference);
      t.check(deliveries.length === 1 && deliveries[0].withRef === false && deliveries[0].http === 200, "aviso sem a referência aceito");
      t.check(cteRows(plate, "id").length === 1 && currentCte(plate, "reference")[0] === reference, "banco: um só documento, mesma referência");
      t.check(simulatorEntries("emissao", reference).length === 2, "Focus: duas emissões na mesma referência");
      const sent = sql(
        `select coalesce(a.request_body ->> 'observacao', '-') from public.freight_fiscal_attempts a
         join public.freight_fiscal_documents d on d.id = a.document_id
         where d.freight_id = ${freightOf(plate)} and a.operation = 'emissao' order by a.started_at;`,
      ).map((row) => row[0] ?? "");
      t.log(`observação em cada envio: ${JSON.stringify(sent)}`);
      t.check(sent.length === 2 && !sent[0].includes("patio 2") && sent[1].includes("patio 2"), "o novo envio leva a observação corrigida");

      await t.step("Histórico anterior continua disponível");
      await expandAttempts(page);
      const outcomes = await cteSection(page).locator("[data-cte-attempt]").evaluateAll((nodes) =>
        nodes.map((node) => `${node.getAttribute("data-cte-attempt")}:${node.getAttribute("data-cte-attempt-outcome")}`),
      );
      t.log(`tentativas: ${JSON.stringify(outcomes)}`);
      t.check(outcomes.filter((item) => item.startsWith("emissao")).length === 2, "tentativas: as duas emissões");
      t.check(outcomes.includes("consulta:erro_negocio"), "tentativas: a consulta que trouxe a rejeição");
      t.check(
        plain(await textOf(cteSection(page).locator('[data-cte-attempt-outcome="erro_negocio"]'))).includes("IE do emitente inválida"),
        "a mensagem original da SEFAZ continua na tentativa",
      );
      t.check(eventCount(plate, "cte.rejeitado") === 1 && eventCount(plate, "cte.autorizado") === 1, "histórico: rejeitado e depois autorizado");
      await t.shot("rejeicao-historico", { locator: cteSection(page) });
    },
  },

  {
    id: "tms-cte-focus-fora-do-ar",
    demands: ["15", "13"],
    title: "Focus fora do ar no envio: nada duplica, a consulta automática resolve sozinha",
    criteria: [
      "Rejeição antiga (539) aparece na conferência do novo envio",
      "Envio sem resposta fica processando, com a próxima consulta automática marcada",
      "Envio que não chegou vira pendente com o motivo técnico, sem pedir correção de dados",
      "Envio que chegou sem resposta é autorizado pela consulta automática, sem novo envio",
      "Um só documento na mesma referência",
    ],
    async run(t) {
      const plate = "SFD4D44";
      const [reference] = currentCte(plate, "reference");
      const page = await t.open();
      await t.step("SFD4D44: CT-e rejeitado antes (539)");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "propria");
      t.check((await cteStatus(page)) === "rejeitado", "CT-e rejeitado");
      t.check(plain(await textOf(cteCard(page).locator("[data-cte-error]"))).includes("539"), "motivo 539 à vista");
      await openConference(t, page, "retry");
      const previous = plain(await textOf(conference(page).locator("[data-cte-previous-error]")));
      t.check(previous.includes("Duplicidade de CT-e"), "conferência: motivo do envio anterior", previous);

      await t.step("A Focus não responde e o envio não chegou");
      await focusSays({ emit: "nao_chegou" });
      await emitFromConference(t, page);
      await expectToast(t, page, "CT-e enviado sem resposta da Focus NF", "aviso: enviado sem resposta");
      await waitStatus(t, page, "processando", "processando, sem mandar de novo");
      const due = plain(await textOf(cteCard(page)));
      t.check(due.includes("Próxima consulta automática"), "cartão: próxima consulta automática marcada", due);
      await t.shot("cte-sem-resposta", { locator: cteSection(page) });

      await t.step("Consulta automática: a Focus não conhece o CT-e");
      await waitStatus(t, page, "pendente", "CT-e pendente pela consulta automática", 45000);
      const error = plain(await textOf(cteCard(page).locator("[data-cte-error]")));
      t.check(error.includes("o envio não chegou") && error.includes("Falha técnica"), "motivo técnico, sem pedir mudança de dados", error);
      const [status, source] = currentCte(plate, "status, last_sync_source");
      t.check(status === "pendente" && source === "agendada", "banco: pendente pela consulta automática");
      await t.shot("cte-nao-chegou", { locator: cteSection(page) });

      await t.step("Envia de novo; a Focus recebe, mas a resposta e o aviso se perdem");
      await focusSays({ emit: "sem_resposta_autoriza", webhook: "desligado" });
      await openConference(t, page, "retry");
      await emitFromConference(t, page);
      await expectToast(t, page, "CT-e enviado sem resposta da Focus NF", "aviso: enviado sem resposta");
      await waitStatus(t, page, "processando", "processando");

      await t.step("A consulta automática acha o CT-e autorizado");
      await waitStatus(t, page, "autorizado", "autorizado pela consulta automática, sem clique", 45000);
      await until(t, () => cteFile(page, "pdf").count(), (value) => value === 1, "XML e DACTE guardados", 30000);
      const [finalStatus, finalSource] = currentCte(plate, "status, last_sync_source");
      t.check(finalStatus === "autorizado" && finalSource === "agendada", "banco: autorizado pela consulta automática");
      t.check(plain(await textOf(cteCard(page))).includes("consulta automática"), "cartão: última consulta automática");
      t.check(cteRows(plate, "id").length === 1 && currentCte(plate, "reference")[0] === reference, "banco: um só documento, mesma referência");
      t.check(simulatorEntries("emissao", reference).length === 2, "Focus: duas tentativas de envio, um só CT-e");
      t.check((await simulatorFor(reference)).status === "autorizado", "Focus: CT-e autorizado");
      await expandAttempts(page);
      const outcomes = await cteSection(page).locator("[data-cte-attempt]").evaluateAll((nodes) =>
        nodes.map((node) => `${node.getAttribute("data-cte-attempt")}:${node.getAttribute("data-cte-attempt-outcome")}`),
      );
      t.log(`tentativas: ${JSON.stringify(outcomes)}`);
      t.check(outcomes.filter((item) => item === "emissao:erro_tecnico").length === 2, "tentativas: os dois envios sem resposta");
      await t.shot("cte-autorizado-pela-consulta", { locator: cteSection(page) });
    },
  },

  {
    id: "tms-cte-denegado",
    demands: ["13", "16"],
    title: "Dois envios ao mesmo tempo viram um só; uso denegado leva a um CT-e novo, com o anterior guardado",
    criteria: [
      "Dois pedidos de emissão ao mesmo tempo geram um só documento e uma só emissão",
      "Uso denegado aparece com o motivo e não deixa reenviar o mesmo número",
      "Emitir novo CT-e cria outro documento com outra referência, ligado ao denegado",
      "O denegado fica em CT-e anteriores, com chave e motivo",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const freightId = sqlValue(`select ${freightOf(plate)};`);
      const page = await t.open();
      await t.step("SFJ0J00: conferência pronta");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "propria");
      await openConference(t, page);
      const fingerprint = await attr(conference(page).locator("[data-cte-conference]"), "data-cte-fingerprint");
      t.check(/^[0-9a-f]{8,64}$/.test(fingerprint ?? ""), "conferência com a impressão do que será enviado");
      await closeDialog(page);

      await t.step("Duas pessoas pedem a emissão ao mesmo tempo");
      await focusSays({ emit: "denegar" });
      const [first, second] = await Promise.all([
        cteApi(OPERATOR, "emit", { freightId, fingerprint }),
        cteApi(MANAGER, "emit", { freightId, fingerprint }),
      ]);
      const codes = [first, second].map((reply) => `${reply.status} ${reply.body?.code ?? reply.body?.value?.status ?? ""}`);
      t.log(`respostas: ${JSON.stringify(codes)} ${first.text.slice(0, 200)} ${second.text.slice(0, 200)}`);
      const accepted = [first, second].filter((reply) => reply.status === 200);
      const refused = [first, second].filter((reply) => reply.status === 409);
      t.check(accepted.length === 1 && refused.length === 1, "um envio aceito e o outro recusado");
      t.check(refused[0].body?.code === "SMARTFLOW_CTE_IN_PROGRESS", "recusa: CT-e já em processamento");
      const [reference] = currentCte(plate, "reference");
      t.check(cteRows(plate, "id").length === 1, "banco: um só documento");
      t.check(simulatorEntries("emissao", reference).length === 1, "Focus: uma só emissão");
      await waitStatus(t, page, "processando", "a tela mostra o CT-e processando sem recarregar");

      await t.step("A SEFAZ denega o uso: Consultar agora");
      await pause(2500);
      await dismissToasts(page);
      await cteAction(page, "consult").click();
      await waitStatus(t, page, "denegado", "uso denegado");
      const card = plain(await textOf(cteCard(page)));
      t.check(card.includes("Este número não pode mais ser usado"), "cartão: o número não pode ser usado de novo", card);
      t.check(plain(await textOf(cteCard(page).locator("[data-cte-error]"))).includes("Uso Denegado"), "motivo da SEFAZ à vista");
      t.check((await cteAction(page, "retry").count()) === 0, "sem enviar de novo o mesmo número");
      await t.visible(cteAction(page, "emit"), "botão Emitir novo CT-e");
      const [deniedId, deniedKey] = currentCte(plate, "id, access_key");
      t.check(/^\d{44}$/.test(deniedKey ?? ""), "banco: a chave do denegado fica guardada");
      await t.shot("cte-denegado", { locator: cteSection(page) });

      await t.step("Emitir novo CT-e");
      await openConference(t, page, "emit");
      await emitFromConference(t, page);
      await expectToast(t, page, "CT-e enviado para a SEFAZ", "aviso: enviado");
      await waitStatus(t, page, "autorizado", "o novo CT-e é autorizado", 30000);
      const rows = cteRows(plate, "id, reference, status, replaces_document_id");
      t.log(`documentos: ${JSON.stringify(rows)}`);
      t.check(rows.length === 2, "banco: dois documentos");
      t.check(rows[1][1] !== reference && rows[1][3] === deniedId && rows[0][2] === "denegado", "o novo tem outra referência e aponta para o denegado");
      await cteSection(page).getByRole("button", { name: /CT-e anteriores/ }).click();
      const previous = cteSection(page).locator('[data-cte-previous="denegado"]');
      await t.visible(previous, "CT-e anteriores: o denegado");
      const previousText = plain(await textOf(previous));
      t.check(previousText.replace(/\s/g, "").includes(deniedKey) && previousText.includes("Uso Denegado"), "anterior com chave e motivo", previousText);
      await t.shot("cte-novo-e-anterior", { locator: cteSection(page) });
    },
  },

  {
    id: "tms-cte-carta-correcao",
    demands: ["19"],
    title: "Carta de correção: só campos permitidos, número em sequência, XML guardado e recusa à vista",
    criteria: [
      "A carta autorizada aparece no CT-e com o número, o campo, o valor e o XML",
      "Valores, partes, datas, CFOP e municípios não aparecem para corrigir e o servidor recusa",
      "Valor inválido é recusado antes do envio",
      "A recusa da SEFAZ aparece e fica registrada, sem perder as cartas anteriores",
      "As cartas seguem a sequência da SEFAZ",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const page = await t.open();
      await t.step("Gestor no SFI9I99 autorizado: Carta de correção");
      await t.login(MANAGER);
      await openCte(t, page, plate, "propria");
      await dismissToasts(page);
      await cteAction(page, "correct").click();
      const box = correctionDialog(page);
      await t.visible(box, "janela da carta de correção");
      t.log(`contagem: ${await textOf(box.locator("[data-cte-correction-count]"))}`);
      await box.locator("[data-cte-correction-field]").click();
      const options = await page.getByRole("option").allTextContents();
      t.log(`campos que podem ser corrigidos: ${JSON.stringify(options)}`);
      t.check(
        !options.some((item) => /valor|CFOP|munic|CNPJ|inscri|data/i.test(item)),
        "valores, CFOP, municípios, documentos e datas fora da lista",
      );
      await t.shot("campos-da-carta", { page });
      await page.getByRole("option", { name: "Observações", exact: true }).click();
      t.check(plain(await textOf(box.locator("[data-cte-correction-current]"))).includes("vazio"), "valor no CT-e: vazio");
      const blockedList = plain(await textOf(box.getByText("Não se corrige por carta de correção").locator("xpath=..")));
      t.check(blockedList.includes("Valores da prestação"), "lista do que não se corrige à vista", blockedList);
      await box.locator("[data-cte-correction-value]").fill("Entrega agendada com a portaria; descarregar no patio 2.");
      await box.locator('[data-cte-confirm="correction"]').click();
      await expectToast(t, page, "Carta de correção nº 1 autorizada", "aviso: carta nº 1 autorizada");
      const first = cteSection(page).locator('[data-cte-correction="autorizada"]').first();
      await t.visible(first, "carta autorizada ligada ao CT-e");
      t.check(plain(await textOf(first)).includes("Nº 1 · Observações"), "carta: número e campo");
      await t.visible(first.locator('[data-cte-file="cce"]'), "carta: XML guardado");
      await t.shot("carta-autorizada", { locator: cteSection(page) });

      await t.step("CEP inválido é recusado antes do envio");
      await dismissToasts(page);
      await cteAction(page, "correct").click();
      await t.visible(box, "janela da carta de correção");
      t.check(plain(await textOf(box.locator("[data-cte-correction-count]"))).includes("1"), "contagem: uma carta autorizada");
      await box.locator("[data-cte-correction-field]").click();
      await page.getByRole("option", { name: "CEP do destinatário", exact: true }).click();
      await box.locator("[data-cte-correction-value]").fill("8000");
      await t.visible(box.locator("[data-cte-correction-problem]"), "aviso: o CEP tem 8 números");
      t.check(await box.locator('[data-cte-confirm="correction"]').isDisabled(), "envio desligado");

      await t.step("A SEFAZ recusa a carta: a recusa fica à vista");
      await focusSays({ correction: "recusar" });
      await box.locator("[data-cte-correction-field]").click();
      await page.getByRole("option", { name: "Bairro do destinatário", exact: true }).click();
      await box.locator("[data-cte-correction-value]").fill("Centro Civico");
      await box.locator('[data-cte-confirm="correction"]').click();
      await t.visible(box.locator("[data-cte-dialog-error]"), "a recusa aparece na janela");
      const refusal = plain(await textOf(box.locator("[data-cte-dialog-error]")));
      t.check(refusal.includes("grupo alterado inválido"), "mensagem da SEFAZ", refusal);
      await t.shot("carta-recusada", { locator: box });
      await closeDialog(page);
      await t.visible(cteSection(page).locator('[data-cte-correction="rejeitada"]'), "carta recusada registrada no CT-e");

      await t.step("Nova carta: segue a sequência");
      await dismissToasts(page);
      await cteAction(page, "correct").click();
      await box.locator("[data-cte-correction-field]").click();
      await page.getByRole("option", { name: "Complemento do destinatário", exact: true }).click();
      await box.locator("[data-cte-correction-value]").fill("Obra Linha Verde, portao 3");
      await box.locator('[data-cte-confirm="correction"]').click();
      await expectToast(t, page, "Carta de correção nº 2 autorizada", "aviso: carta nº 2 autorizada");
      const rows = sql(
        `select c.sequence, c.status, c.field, c.xml_storage_path is not null from public.freight_fiscal_corrections c
         join public.freight_fiscal_documents d on d.id = c.document_id
         where d.freight_id = ${freightOf(plate)} order by c.requested_at;`,
      );
      t.log(`cartas: ${JSON.stringify(rows)}`);
      t.check(
        rows.length === 3 && rows[0][0] === "1" && rows[1][1] === "rejeitada" && rows[2][0] === "2" && rows[2][3] === "t",
        "banco: nº 1, a recusada e nº 2, com o XML",
      );
      t.check(eventCount(plate, "cte.carta_correcao") === 2 && eventCount(plate, "cte.carta_correcao_recusada") === 1, "histórico: duas autorizadas e uma recusada");
      const xml = await openStoredFile(t, page, cteSection(page).locator('[data-cte-correction="autorizada"] [data-cte-file="cce"]'), "XML da carta");
      t.log(`XML da carta: ${xml.bytes.toString("utf8").slice(0, 200)}`);
      t.check(xml.status === 200 && /-cce-\d+\.xml/.test(xml.bytes.toString("utf8")), "XML da carta abre");
      await xml.popup.close().catch(() => undefined);
      await t.shot("cartas", { locator: cteSection(page) });

      await t.step("Campo bloqueado direto no servidor");
      const documentId = currentCte(plate, "id")[0];
      const blocked = await cteApi(MANAGER, "correction", { documentId, field: "valor_total", value: "1,00" });
      t.log(`servidor: HTTP ${blocked.status} ${blocked.text}`);
      t.check(blocked.status === 400 && blocked.body?.code === "SMARTFLOW_CCE_FIELD_BLOCKED", "servidor recusa o campo bloqueado");
      t.check(blocked.body?.message?.length > 10, `mensagem: ${blocked.body?.message}`);
    },
  },

  {
    id: "tms-cte-cancelamento",
    demands: ["18", "15"],
    title: "Cancelamento: justificativa e confirmação, recusa sem perder o CT-e, XML do cancelamento guardado",
    criteria: [
      "Só CT-e autorizado tem Cancelar",
      "Justificativa de 15 a 255 caracteres e confirmação de que é definitivo",
      "Recusa da SEFAZ aparece e o CT-e continua autorizado",
      "Cancelamento sem resposta é confirmado pela consulta",
      "Cancelado: motivo, data e XML do cancelamento guardados; o frete pode emitir um novo",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const reason = "Frete cancelado pelo cliente antes da saida do caminhao";
      const page = await t.open();
      await t.step("Gestor no SFI9I99 autorizado: Cancelar CT-e");
      await t.login(MANAGER);
      await openCte(t, page, plate, "propria");
      await dismissToasts(page);
      await cteAction(page, "cancel").click();
      const box = cancelDialog(page);
      await t.visible(box, "janela de cancelamento");
      const confirm = box.locator('[data-cte-confirm="cancel"]');
      await box.locator("[data-cte-cancel-reason]").fill("Cancelado");
      t.check(await confirm.isDisabled(), "justificativa curta: botão desligado");
      await box.locator("[data-cte-cancel-reason]").fill(reason);
      t.check(await confirm.isDisabled(), "sem a confirmação de definitivo: botão desligado");
      await box.locator("[data-cte-cancel-ack]").click();
      t.check(await confirm.isEnabled(), "com justificativa e confirmação: botão ligado");
      await t.shot("cancelamento-janela", { locator: box });

      await t.step("A SEFAZ recusa o cancelamento");
      await focusSays({ cancel: "recusar" });
      await confirm.click();
      await expectToast(t, page, "A SEFAZ recusou o cancelamento", "aviso: cancelamento recusado");
      const state = cteCard(page).locator('[data-cte-cancel-state="recusado"]');
      await t.visible(state, "cartão: cancelamento recusado");
      const stateText = plain(await textOf(state));
      t.check(stateText.includes("220") && stateText.includes("O CT-e continua autorizado"), "motivo e CT-e autorizado", stateText);
      t.check((await cteStatus(page)) === "autorizado" && currentCte(plate, "status")[0] === "autorizado", "tela e banco: autorizado");
      t.check(eventCount(plate, "cte.cancelamento_recusado") === 1, "histórico: cancelamento recusado");
      await t.shot("cancelamento-recusado", { locator: cteSection(page) });

      await t.step("Pede de novo; a SEFAZ cancela, mas a resposta se perde");
      await focusSays({ cancel: "sem_resposta_cancela" });
      await dismissToasts(page);
      await cteAction(page, "cancel").click();
      await box.locator("[data-cte-cancel-reason]").fill(reason);
      await box.locator("[data-cte-cancel-ack]").click();
      await box.locator('[data-cte-confirm="cancel"]').click();
      await expectToast(t, page, "Cancelamento sem resposta", "aviso: cancelamento sem resposta");
      t.log(`cartão: ${plain(await textOf(cteCard(page)))}`);
      t.check((await cteStatus(page)) === "autorizado", "sem resposta, a tela não dá o CT-e como cancelado");

      await t.step("Consultar agora confirma o cancelamento");
      await t.visible(cteAction(page, "consult"), "Consultar agora", 30000);
      await dismissToasts(page);
      await cteAction(page, "consult").click();
      await waitStatus(t, page, "cancelado", "CT-e cancelado");
      await until(t, () => cteFile(page, "cancelXml").count(), (value) => value === 1, "XML do cancelamento guardado", 30000);
      t.check(plain(await textOf(cteCard(page).locator("[data-cte-cancel-reason-view]"))).includes(reason), "motivo do cancelamento à vista");
      t.check(plain(await textOf(cteCard(page))).includes("Cancelado em:"), "data do cancelamento");
      const [status, cancelReason, cancelledAt, cancelXml] = currentCte(plate, "status, cancel_reason, cancelled_at, cancel_xml_storage_path");
      t.check(status === "cancelado" && cancelReason === reason && !!cancelledAt && !!cancelXml, "banco: cancelado, motivo, data e XML");
      const xml = await openStoredFile(t, page, cteFile(page, "cancelXml"), "XML do cancelamento");
      t.check(xml.status === 200 && xml.bytes.toString("utf8").includes("-can.xml"), "XML do cancelamento abre");
      await xml.popup.close().catch(() => undefined);
      t.check(
        (await cteFile(page, "xml").count()) === 1 && (await cteFile(page, "pdf").count()) === 1,
        "XML e DACTE originais continuam no frete",
      );
      t.check((await cteAction(page, "cancel").count()) === 0 && (await cteAction(page, "correct").count()) === 0, "cancelado: sem cancelar nem corrigir");
      await t.visible(cteAction(page, "emit"), "o frete pode emitir um novo CT-e");
      t.check(eventCount(plate, "cte.cancelado") === 1, "histórico: CT-e cancelado");
      await t.visible(event(page, "cte.cancelado"), "linha do tempo: CT-e cancelado");
      await t.shot("cte-cancelado", { locator: cteSection(page) });
    },
  },

  {
    id: "permissoes-e-modulo",
    demands: ["11", "13", "18", "19"],
    title: "Permissões do CT-e na tela e no servidor; módulo desligado",
    criteria: [
      "Operador emite e consulta, mas não cancela nem corrige (tela e servidor)",
      "Leitura acompanha o CT-e, baixa os arquivos e não emite (tela e servidor)",
      "Sem sessão o servidor recusa",
      "Com o SmartFlow desligado a seção some e o servidor recusa",
    ],
    async run(t) {
      const plate = "SFG7G77";
      const documentId = currentCte(plate, "id")[0];
      const page = await t.open({ name: "operador" });
      await t.step("Operador no SFG7G77 autorizado");
      await t.login(OPERATOR);
      await openCte(t, page, plate, "terceiros");
      t.check((await cteStatus(page)) === "autorizado", "CT-e autorizado");
      t.check((await cteAction(page, "cancel").count()) === 0 && (await cteAction(page, "correct").count()) === 0, "operador: sem Cancelar e sem Carta de correção");
      await t.visible(cteAction(page, "consult"), "operador: Consultar agora");
      await t.shot("operador", { locator: cteSection(page) });
      const cancel = await cteApi(OPERATOR, "cancel", { documentId, reason: "Teste de permissao do operador" });
      const correct = await cteApi(OPERATOR, "correction", { documentId, field: "observacao", value: "teste" });
      t.log(`operador no servidor: cancelar ${cancel.status} ${cancel.body?.code}; corrigir ${correct.status} ${correct.body?.code}`);
      t.check(cancel.status === 403 && correct.status === 403, "servidor: operador não cancela nem corrige (403)");

      await t.step("Leitura no mesmo frete");
      const viewer = await t.open({ name: "leitura" });
      await t.login(VIEWER, { page: viewer });
      await openCte(t, viewer, plate, "terceiros");
      t.check((await cteStatus(viewer)) === "autorizado", "leitura vê o CT-e autorizado");
      for (const action of ["consult", "emit", "retry", "cancel", "correct"]) {
        t.check((await cteAction(viewer, action).count()) === 0, `leitura: sem ${action}`);
      }
      t.check(
        plain(await textOf(cteSection(viewer).locator("[data-cte-blocked]"))).includes("Seu perfil acompanha o CT-e, mas não emite."),
        "leitura: motivo à vista",
      );
      await t.visible(cteFile(viewer, "xml"), "leitura baixa o XML");
      await t.shot("leitura", { page: viewer, locator: cteSection(viewer) });
      const consult = await cteApi(VIEWER, "consult", { documentId });
      const emit = await cteApi(VIEWER, "emit", { freightId: sqlValue(`select ${freightOf(plate)};`), fingerprint: "0123456789abcdef" });
      t.log(`leitura no servidor: consultar ${consult.status} ${consult.body?.code}; emitir ${emit.status} ${emit.body?.code}`);
      t.check(consult.status === 403 && emit.status === 403, "servidor: leitura não consulta nem emite (403)");
      const anonymous = await cteApi(null, "consult", { documentId });
      t.check(anonymous.status === 401 || anonymous.status === 403, `sem sessão: recusado (${anonymous.status})`);

      await t.step("SmartFlow desligado para o cliente");
      setModule(false);
      await openBoard(t, page);
      await openFreight(page, plate);
      await pause(1500);
      t.check((await cteSection(page).count()) === 0, "seção CT-e some do detalhe");
      const off = await cteApi(OPERATOR, "consult", { documentId });
      t.log(`desligado: HTTP ${off.status} ${off.body?.code}`);
      t.check(off.status === 403 && /MODULE_DISABLED|SMARTFLOW_/.test(off.body?.code ?? ""), "servidor: recusa com o módulo desligado");
      await t.shot("modulo-desligado", { page, fullPage: false });
      setModule(true);
    },
  },

  {
    id: "telas-celular-tema",
    demands: ["11", "17"],
    title: "CT-e no celular e no tema escuro",
    criteria: [
      "Seção do CT-e, tentativas e conferência cabem na tela do celular",
      "Tema escuro legível no cartão, nos anteriores e na conferência",
    ],
    async run(t) {
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.step("Celular: SFJ0J00 com o CT-e novo e o denegado");
      await t.login(OPERATOR, { page: phone });
      await openCte(t, phone, "SFJ0J00", "propria");
      await cteSection(phone).getByRole("button", { name: /CT-e anteriores/ }).click();
      await expandAttempts(phone);
      t.check(await fitsWidth(phone), "seção do CT-e cabe na largura do celular");
      await t.shot("celular-cte", { page: phone, locator: cteSection(phone) });
      await t.step("Celular: conferência do novo CT-e do SFI9I99 (cancelado)");
      await closeDialog(phone);
      await openCte(t, phone, "SFI9I99", "propria");
      await openConference(t, phone, "emit");
      t.check(await fitsWidth(phone), "conferência cabe na largura do celular");
      await t.shot("celular-conferencia", { page: phone });
      await closeDialog(phone);

      const dark = await t.open({ dark: true, name: "escuro" });
      await t.step("Tema escuro: SFI9I99 cancelado, com as cartas");
      await t.login(MANAGER, { page: dark });
      await openCte(t, dark, "SFI9I99", "propria");
      const background = await cteCard(dark).evaluate((node) => getComputedStyle(node).backgroundColor);
      t.log(`fundo do cartão no escuro: ${background}`);
      await t.shot("escuro-cte", { page: dark, locator: cteSection(dark) });
      await openConference(t, dark, "emit");
      await t.shot("escuro-conferencia", { page: dark, locator: conference(dark) });
      t.check(true, "telas registradas no celular e no tema escuro");
    },
  },
];
