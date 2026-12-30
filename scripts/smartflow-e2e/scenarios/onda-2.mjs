// Onda 2 do SmartFlow documental: demandas 05 (credenciais da Focus NF por cliente e ambiente),
// 06 (ANTT com certificado A1 ICP-Brasil e TLS mutuo) e 07 (checklist do que falta depois da NF-e
// aprovada, com acesso para corrigir).
//
// Dados: fixtures/onda-1.sql e fixtures/onda-2.sql, no setup depois do stack.sh reset.
//
// Focus NF e ANTT sao SIMULADORES locais (scripts/smartflow-e2e/simulators.mjs), com o mesmo
// contrato das APIs reais: a Focus em HTTP com Basic (token), a ANTT em HTTPS com TLS mutuo e uma
// AC de teste com O=ICP-Brasil. O Central conversa com eles como conversaria com os de verdade;
// so o endereco muda (SMARTFLOW_FOCUS_URL_* e o endereco da ANTT gravado pela tela).
//
// Os cenarios do Central configuram o cliente pela tela, na ordem; os do TMS usam essa
// configuracao. Rodando um cenario do TMS sozinho, o prepare grava uma configuracao equivalente
// direto no banco (e avisa no log).
import fs from "node:fs";
import path from "node:path";
import { certFiles, PFX_PASSWORD } from "../certs.mjs";
import { anttUrl, centralUrl, logDir, qaRoot } from "../config.mjs";
import { sql, sqlValue } from "../lib.mjs";
import { FROTA_RNTRC } from "../simulators.mjs";
import { setup as setupOnda1 } from "./onda-1.mjs";
import {
  attr,
  centralLogin,
  dialog,
  dismissToasts,
  expectToast,
  fitsWidth,
  openBoard,
  openFreight,
  pause,
  scrollIntoView,
  textOf,
  timeline,
  until,
} from "./shared.mjs";

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const PLATFORM_EMAIL = "plataforma@smartflow.test";
const SUPPORT_EMAIL = "consulta@smartflow.test";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const FISCAL_URL = `${centralUrl}/clientes/sf-teste?aba=fiscal`;
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

// Cadastros do fixture.
const RECIPIENT_PILAR = "5f000000-0000-4000-8200-000000000001";
const RECIPIENT_LITORAL = "5f000000-0000-4000-8200-000000000002";
const VEHICLE_TRC = "5f000000-0000-4000-8500-000000000004";
const TRAILER_TRR = "5f000000-0000-4000-8600-000000000003";

// Tokens do simulador da Focus (veja simulators.mjs): nenhum deles pode aparecer em resposta da
// tela, no banco em texto aberto, na auditoria ou nos logs.
const FOCUS_TOKENS_USED = ["token-errado-0001", "token-hml-sem-mdfe", "token-hml-valido", "token-prd-valido"];
const SECRET_MARKERS = ["A256GCM", "BEGIN CERTIFICATE", "PRIVATE KEY", PFX_PASSWORD];

const sessionFiles = new Map();

export async function setup() {
  await setupOnda1();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-2.sql"), "utf8"));
  // O reset apagou os autenticadores: as chaves e sessoes de antes nao valem mais.
  fs.rmSync(path.join(qaRoot, "mfa-local.json"), { force: true });
  console.log("    · usuário de consulta do Master e dados antigos inválidos (onda-2.sql)");
}

/** Antes de cada cenario: modulo ligado; nos do TMS, a configuracao fiscal que o Central faria. */
export async function prepare(id) {
  if (sqlValue(`select private.smartflow_enabled(${TENANT});`) !== "t") {
    console.log("    · religando o SmartFlow deixado desligado pelo cenário anterior");
    setModule(true);
  }
  if (!["central-emitente", "central-focus", "central-antt"].includes(id)) {
    ensureFiscalConfig();
  }
}

// ------------------------------------------------------------------ banco

function setModule(enabled) {
  sql(`select public.master_set_tenant_module(${TENANT}, 'smartflow_docs', ${enabled}, '${PLATFORM}');`);
}

const integration = (provider, column) =>
  sqlValue(
    `select ${column} from public.workspace_integrations where tenant_id = ${TENANT} and provider = '${provider}';`,
  );
const credentialsText = (provider) =>
  sqlValue(
    `select c.credentials::text from public.workspace_integration_credentials c
     join public.workspace_integrations i on i.id = c.integration_id
     where i.tenant_id = ${TENANT} and i.provider = '${provider}';`,
  ) ?? "";
const auditCount = (action) =>
  Number(
    sqlValue(
      `select count(*) from public.audit_logs where tenant_id = ${TENANT} and action = 'master.smartflow_${action}';`,
    ),
  );
const auditText = () =>
  sqlValue(
    `select coalesce(string_agg(metadata::text, ' '), '') from public.audit_logs
     where tenant_id = ${TENANT} and action like 'master.smartflow_%';`,
  ) ?? "";
const eventCount = (plate, type) =>
  Number(
    sqlValue(
      `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)} and event_type = '${type}';`,
    ),
  );

// Envelope no formato que o banco aceita, sem nada dentro: so para o retrato do TMS (o Central
// nao abre este; os cenarios do Central gravam os de verdade).
const FAKE_ENVELOPE = {
  v: 1,
  alg: "A256GCM",
  kid: "0123456789abcdef",
  iv: "AAAAAAAAAAAAAAAA",
  tag: "AAAAAAAAAAAAAAAAAAAAAA",
  data: "ZmFrZQ",
};
const EMITTER = {
  cnpj: "11222333000181",
  legalName: "Transportes Serra Fiscal Ltda",
  tradeName: "Serra Fiscal",
  stateRegistration: "798123456110",
  taxRegime: "3",
  rntrc: "12345678",
  addressStreet: "Avenida Itavuvu",
  addressNumber: "1500",
  addressComplement: "",
  addressDistrict: "Jardim Santa Cecília",
  postalCode: "18087101",
  ibgeCityCode: "3552205",
  phone: "1532221000",
  email: "fiscal@serrafiscal.test",
};

function ensureFiscalConfig() {
  const jsonb = (value) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  if (sqlValue(`select count(*) from public.smartflow_fiscal_settings where tenant_id = ${TENANT};`) === "0") {
    console.log("    · cenário sozinho: grava a empresa emitente direto no banco");
    sql(`select public.smartflow_admin_save_emitter(${TENANT}, ${jsonb(EMITTER)}, 'e2e-prepare');`);
  }
  const ok = { environment: "homologacao", result: { ok: true, message: "Preparado pelo E2E." } };
  if (integration("focus_nfe", "status") !== "active") {
    console.log("    · cenário sozinho: Focus NF ativa direto no banco");
    sql(
      `select public.smartflow_admin_save_integration(${TENANT}, 'focus_nfe', ${jsonb({
        environment: "homologacao",
        secrets: { token_homologacao: FAKE_ENVELOPE },
        test: ok,
        status: "active",
      })}, 'e2e-prepare');`,
    );
  }
  if (integration("antt_ciot", "status") !== "active") {
    console.log("    · cenário sozinho: ANTT ativa e elegível direto no banco");
    const notAfter = new Date(Date.now() + 300 * 86_400_000).toISOString();
    sql(
      `select public.smartflow_admin_save_integration(${TENANT}, 'antt_ciot', ${jsonb({
        environment: "homologacao",
        certificate: {
          notAfter,
          notBefore: new Date().toISOString(),
          sha256: "e".repeat(64),
          cnpj: EMITTER.cnpj,
          subject: "TRANSPORTES SERRA FISCAL LTDA",
          issuer: "AC SmartFlow Teste ICP",
        },
        secrets: { certificate: FAKE_ENVELOPE },
        test: { environment: "homologacao", result: { ok: true, message: "Preparado pelo E2E.", eligible: true } },
        status: "active",
      })}, 'e2e-prepare');`,
    );
  }
}

/** Linhas dos registros dos simuladores desde o instante dado. */
function simulatorLog(name, since) {
  const file = path.join(logDir, `simulador-${name}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => Date.parse(entry.at) >= since);
}

/** Procura os textos nos logs do Central, do TMS e dos simuladores. */
function logsWith(needles) {
  const found = [];
  for (const file of ["frotak-central.log", "frotak-tms.log", "simulador-focus.jsonl", "simulador-antt.jsonl"]) {
    const full = path.join(logDir, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, "utf8");
    for (const needle of needles) if (text.includes(needle)) found.push(`${file}: ${needle}`);
  }
  return found;
}

// ------------------------------------------------------------------ Central

/** Abre o Central ja logado (a primeira vez de cada usuario faz o login com o segundo fator). */
async function openCentral(t, email = PLATFORM_EMAIL, options = {}) {
  const saved = sessionFiles.get(email);
  const page = await t.open({ name: "central", ...options, storageState: saved });
  if (!saved) {
    await t.step(`${email} entra no Central com e-mail, senha e o código do autenticador`);
    await centralLogin(t, page, email);
    const file = path.join(qaRoot, "onda-2", `.sessao-${email.split("@")[0]}.json`);
    await page.context().storageState({ path: file });
    sessionFiles.set(email, file);
  }
  return page;
}

async function openFiscalTab(t, page) {
  await page.goto(FISCAL_URL, { waitUntil: "domcontentloaded" });
  await t.visible(page.locator("[data-fiscal-tab]"), "ficha do cliente, aba Fiscal", 30000);
}

/** Respostas do Central para a tela (sem os arquivos estaticos), para procurar segredo nelas. */
function watchResponses(page) {
  const bodies = [];
  page.on("response", async (response) => {
    const url = response.url();
    if (!url.startsWith(centralUrl) || /\.(js|css|png|jpe?g|svg|webp|woff2?|ico)(\?|$)/.test(url)) return;
    try {
      bodies.push({ url, body: await response.text() });
    } catch {
      // resposta sem corpo (redirecionamento)
    }
  });
  return bodies;
}

function checkResponses(t, bodies, needles) {
  const calls = bodies.filter((item) => item.url.includes("_serverFn"));
  t.check(calls.length > 0, `respostas das funções do servidor capturadas (${calls.length})`);
  const leaks = bodies.flatMap((item) =>
    needles.filter((needle) => item.body.includes(needle)).map((needle) => `${needle} em ${item.url}`),
  );
  t.check(leaks.length === 0, "nenhuma resposta do Central para a tela traz token, certificado, chave, senha ou envelope", leaks);
}

async function checkPageClean(t, page, needles) {
  const text = await page.evaluate(() => {
    const values = [...document.querySelectorAll("input, textarea")].map((node) => node.value);
    return `${document.body.innerText}\n${document.documentElement.outerHTML}\n${values.join("\n")}`;
  });
  const leaks = needles.filter((needle) => text.includes(needle));
  t.check(leaks.length === 0, "a tela não guarda o segredo depois de gravar (texto, HTML e campos)", leaks);
}

const section = (page, id) => page.locator(`[data-fiscal-section="${id}"]`);
const emitterInput = (page, key) =>
  section(page, "emitter").locator(`[data-fiscal-field="${key}"] input`);
const emitterProblem = (page, key) =>
  section(page, "emitter").locator(`[data-fiscal-problem="${key}"]`);
const statusOf = (page, provider) => textOf(page.locator(`[data-fiscal-status="${provider}"]`));
const testLine = (page, provider, environment) =>
  section(page, provider).locator(`[data-fiscal-test="${environment}"]`);
const testButton = (page, provider, environment) =>
  page.locator(`[data-fiscal-test-button="${environment}"][data-section="${provider}"]`);
const statusButton = (page, provider, value) =>
  page.locator(`[data-fiscal-status-button="${value}"][data-section="${provider}"]`);
const gaps = (page, provider) => section(page, provider).locator("[data-fiscal-gaps]");
const envOption = (page, provider, environment) =>
  page.locator(`[data-fiscal-env-option="${environment}"][data-section="${provider}"]`);
const onlyDigits = (value) => (value ?? "").replace(/\D/g, "");

async function saveEmitter(page) {
  await dismissToasts(page);
  await page.locator("[data-fiscal-emitter-save]").click();
}

async function saveToken(t, page, environment, token) {
  await dismissToasts(page);
  await page.locator(`[data-fiscal-token-input="${environment}"]`).fill(token);
  await page.locator(`[data-fiscal-token-save="${environment}"]`).click();
  // Espera a resposta do servidor (o aviso): o selo "gravado" ja pode estar ligado pelo token anterior.
  const label = environment === "producao" ? "produção" : "homologação";
  await expectToast(t, page, `Token de ${label} gravado.`, `token de ${label} gravado`);
  t.check(
    (await attr(page.locator(`[data-fiscal-token="${environment}"]`), "data-stored")) === "true",
    `selo: token de ${label} guardado no servidor`,
  );
  t.check(
    (await attr(testLine(page, "focus_nfe", environment), "data-ok")) === "none",
    "token novo apaga o teste anterior do ambiente",
  );
  t.check(
    (await page.locator(`[data-fiscal-token-input="${environment}"]`).inputValue()) === "",
    "o campo do token fica vazio depois de gravar",
  );
}

async function runTest(t, page, provider, environment, expectOk, message) {
  await dismissToasts(page);
  await testButton(page, provider, environment).click();
  const line = testLine(page, provider, environment);
  await until(t, () => attr(line, "data-ok"), (value) => value === String(expectOk), message, 40000);
  const text = await textOf(line);
  t.log(`teste ${provider}/${environment}: ${text}`);
  return text;
}

async function uploadCertificate(page, file, secret = PFX_PASSWORD) {
  await dismissToasts(page);
  await page.locator("[data-antt-pfx]").setInputFiles(file);
  await page.locator("[data-antt-pfx-password]").fill(secret);
  await page.locator("[data-antt-upload]").click();
}

// ------------------------------------------------------------------ TMS

const readiness = (page) => page.locator("[data-smartflow-readiness]");
const readinessDoc = (page, doc) => page.locator(`[data-readiness-doc="${doc}"]`);
const readinessItem = (page, id) => page.locator(`[data-readiness-item="${id}"]`);
const fixButton = (page, group, subjectPart = "") =>
  page.locator(`[data-readiness-fix^="${group}|"]${subjectPart ? `[data-readiness-fix*="${subjectPart}"]` : ""}`);
const correction = (page, kind) => page.locator(`[data-fiscal-dialog="${kind}"]`);
const fieldInput = (scope, key) => scope.locator(`[data-fiscal-field="${key}"] input`).first();
const fieldProblem = (scope, key) => scope.locator(`[data-fiscal-problem="${key}"]`);
// O grupo todo valido se recolhe (mostra "tudo válido"): abre os grupos, como o operador faria,
// para conferir item por item.
async function expandGroups(page) {
  const closed = page.locator('[data-readiness-group] button[aria-expanded="false"]');
  for (let i = await closed.count(); i > 0; i -= 1) {
    await closed.first().click();
    await pause(80);
  }
}

async function itemStatus(page, id) {
  await expandGroups(page);
  return attr(readinessItem(page, id), "data-status");
}

async function choose(page, scope, key, option) {
  await scope.locator(`[data-fiscal-field="${key}"] [role="combobox"]`).first().click();
  await page.getByRole("option", { name: option, exact: true }).first().click();
}

async function saveCorrection(page) {
  await dismissToasts(page);
  await dialog(page).getByRole("button", { name: "Salvar dados fiscais" }).click();
}

async function waitItem(t, page, id, status, message, timeout = 20000) {
  return until(t, () => itemStatus(page, id), (value) => value === status, message, timeout);
}

async function openChecklist(t, page, plate, segment) {
  await openBoard(t, page);
  await openFreight(page, plate, segment);
  await t.visible(readiness(page), `checklist de prontidão no detalhe do frete ${plate}`, 30000);
  await until(t, () => readinessDoc(page, "cte").count(), (value) => value === 1, "checklist carregado");
  await scrollIntoView(readiness(page));
}

const docLabel = (page, doc) => textOf(readinessDoc(page, doc));
const canIssue = (page, doc) => attr(readinessDoc(page, doc), "data-can-issue");

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "central-emitente",
    demands: ["05", "06"],
    title: "Empresa emitente no Central: o próprio cliente ou uma filial, com município do IBGE",
    criteria: [
      "A configuração fiscal é por cliente (tenant-aware), na ficha do cliente no Central",
      "Sem empresa emitente válida, a Focus NF e a ANTT não ativam",
      "Dados inválidos e CNPJ de outra empresa são recusados com mensagem clara, sem gravar nada",
      "Município escolhido na tabela do IBGE; a gravação fica na auditoria",
    ],
    async run(t) {
      const page = await openCentral(t);
      await t.step("Ficha do cliente Transportes Serra Fiscal, aba Fiscal");
      await openFiscalTab(t, page);
      t.check(
        (await attr(page.locator("[data-fiscal-tab]"), "data-module-enabled")) === "true",
        "SmartFlow ligado para o cliente",
      );
      t.check(
        onlyDigits(await emitterInput(page, "cnpj").inputValue()) === "11222333000181",
        "formulário já vem com o CNPJ do cliente",
      );
      await until(
        t,
        () => textOf(gaps(page, "focus_nfe")),
        (text) => text.includes("Cadastre a empresa emitente."),
        "Focus NF: para ativar falta cadastrar a empresa emitente",
      );
      await until(
        t,
        () => textOf(gaps(page, "antt_ciot")),
        (text) => text.includes("Cadastre a empresa emitente."),
        "ANTT: para ativar falta cadastrar a empresa emitente",
      );
      await t.shot("aba-fiscal-sem-emitente", { fullPage: true });

      await t.step("Dados errados: CNPJ com dígito errado, IE com letras, RNTRC e CEP curtos");
      await emitterInput(page, "cnpj").fill("11.222.333/0001-82");
      await emitterInput(page, "stateRegistration").fill("ISENTO");
      await emitterInput(page, "rntrc").fill("1234");
      await emitterInput(page, "postalCode").fill("1808");
      await emitterInput(page, "email").fill("fiscal-sem-arroba");
      await saveEmitter(page);
      await expectToast(t, page, "Confira os campos marcados.", "aviso para conferir os campos");
      for (const [key, text] of [
        ["cnpj", "CNPJ inválido: confira os dígitos."],
        ["stateRegistration", "Obrigatório para emitir CT-e e MDF-e."],
        ["rntrc", "8 dígitos, ou 9 começando com 0."],
        ["postalCode", "8 dígitos."],
        ["email", "E-mail inválido."],
        ["taxRegime", "Escolha o regime."],
        ["ibgeCityCode", "Escolha o município."],
        ["addressStreet", "Obrigatório."],
      ]) {
        await t.visible(emitterProblem(page, key).filter({ hasText: text }), `${key}: "${text}"`);
      }
      t.check(
        sqlValue(`select count(*) from public.smartflow_fiscal_settings where tenant_id = ${TENANT};`) === "0",
        "nada gravado no banco do cliente",
      );
      await t.shot("emitente-dados-errados", { locator: section(page, "emitter") });

      await t.step("CNPJ de outra empresa: o emitente precisa ser o cliente ou uma filial");
      await emitterInput(page, "cnpj").fill("11.444.777/0001-61");
      await saveEmitter(page);
      await t.visible(
        emitterProblem(page, "cnpj").filter({ hasText: "O emitente precisa ser o cliente ou uma filial dele" }),
        "CNPJ de outra raiz recusado",
      );

      await t.step("Dados certos e o município escolhido na tabela do IBGE");
      await emitterInput(page, "cnpj").fill("11.222.333/0001-81");
      await emitterInput(page, "stateRegistration").fill(EMITTER.stateRegistration);
      await section(page, "emitter").getByRole("combobox", { name: "Regime tributário" }).click();
      await page.getByRole("option", { name: "Regime normal", exact: true }).click();
      await emitterInput(page, "rntrc").fill(EMITTER.rntrc);
      await emitterInput(page, "phone").fill("(15) 3222-1000");
      await emitterInput(page, "email").fill(EMITTER.email);
      await emitterInput(page, "postalCode").fill("18087-101");
      await emitterInput(page, "addressStreet").fill(EMITTER.addressStreet);
      await emitterInput(page, "addressNumber").fill(EMITTER.addressNumber);
      await emitterInput(page, "addressDistrict").fill(EMITTER.addressDistrict);
      await page.locator("[data-fiscal-municipality-search]").fill("Sorocaba");
      const sorocaba = page.locator('[data-fiscal-municipality-option="3552205"]');
      await t.visible(sorocaba, "Sorocaba/SP na busca do IBGE (código 3552205)");
      await t.shot("emitente-busca-ibge", { locator: section(page, "emitter") });
      await sorocaba.click();
      await t.visible(
        page.locator('[data-fiscal-municipality-selected="3552205"]'),
        "município escolhido: Sorocaba/SP · 3552205",
      );
      await saveEmitter(page);
      await expectToast(t, page, "Empresa emitente salva.", "empresa emitente salva");
      await t.visible(page.getByText("Cadastrada", { exact: true }), "selo da seção: Cadastrada");

      const row = sql(
        `select cnpj, rntrc, state_registration, tax_regime, ibge_city_code, postal_code, updated_by
         from public.smartflow_fiscal_settings where tenant_id = ${TENANT};`,
      )[0];
      t.check(
        row &&
          row[0] === "11222333000181" &&
          row[1] === "12345678" &&
          row[2] === "798123456110" &&
          row[3] === "3" &&
          row[4] === "3552205" &&
          row[5] === "18087101" &&
          row[6] === PLATFORM_EMAIL,
        "banco do cliente: emitente gravado só com dígitos e com quem gravou",
        row,
      );
      t.check(auditCount("emitter_saved") === 1, "auditoria: master.smartflow_emitter_saved");
      await until(
        t,
        () => textOf(gaps(page, "focus_nfe")),
        (text) => !text.includes("empresa emitente") && text.includes("Grave o token da Focus."),
        "Focus NF: agora falta só o token",
      );
      await t.shot("emitente-salvo", { fullPage: true });
    },
  },

  {
    id: "central-focus",
    demands: ["05"],
    title: "Focus NF por ambiente: token cifrado, teste sem emitir, produção separada da homologação",
    criteria: [
      "Token por ambiente; homologação nunca usa o de produção, e produção nunca usa o de homologação",
      "Teste de conectividade sem emitir nada; token recusado e CNPJ sem MDF-e com mensagem clara",
      "Só ativa com teste aprovado no ambiente escolhido; produção pede confirmação",
      "O token não volta para a tela, fica cifrado no banco do cliente e não aparece na auditoria nem nos logs",
    ],
    async run(t) {
      const since = Date.now();
      const page = await openCentral(t);
      const bodies = watchResponses(page);
      await openFiscalTab(t, page);
      t.check((await statusOf(page, "focus_nfe")) === "Não configurada", "Focus NF: Não configurada");
      t.check(
        await testButton(page, "focus_nfe", "homologacao").isDisabled(),
        "sem token gravado, o teste fica desabilitado",
      );

      await t.step("Token errado em homologação: a Focus recusa");
      await saveToken(t, page, "homologacao", "token-errado-0001");
      const refused = await runTest(t, page, "focus_nfe", "homologacao", false, "teste recusado");
      t.check(refused.includes("A Focus recusou o token."), "mensagem: a Focus recusou o token", refused);
      t.check((await statusOf(page, "focus_nfe")) === "Teste recusado", "situação: Teste recusado");
      t.check(await statusButton(page, "focus_nfe", "active").isDisabled(), "não dá para ativar");
      await t.shot("focus-token-recusado", { locator: section(page, "focus_nfe") });

      await t.step("Token de uma empresa sem MDF-e liberado na Focus");
      await saveToken(t, page, "homologacao", "token-hml-sem-mdfe");
      const noMdfe = await runTest(t, page, "focus_nfe", "homologacao", false, "teste recusado no MDF-e");
      t.check(noMdfe.includes("MDF-e: A Focus não liberou este CNPJ"), "mensagem diz qual documento falta", noMdfe);

      await t.step("Token certo de homologação: CT-e e MDF-e respondem");
      await saveToken(t, page, "homologacao", "token-hml-valido");
      const accepted = await runTest(t, page, "focus_nfe", "homologacao", true, "teste aprovado");
      t.check(accepted.includes("Token aceito pela Focus em homologação"), "mensagem do teste aprovado", accepted);
      await t.hidden(gaps(page, "focus_nfe"), "nada mais falta para ativar");
      await statusButton(page, "focus_nfe", "active").click();
      await expectToast(t, page, "Focus NF ativa para emitir.", "Focus NF ativada");
      await until(t, () => statusOf(page, "focus_nfe"), (text) => text === "Ativa em homologação", "situação: Ativa em homologação");
      t.check(integration("focus_nfe", "status") === "active", "banco: integração ativa");
      await t.shot("focus-ativa-homologacao", { locator: section(page, "focus_nfe") });

      await t.step("Produção pede confirmação e não aceita o token de homologação");
      await saveToken(t, page, "producao", "token-hml-valido");
      await envOption(page, "focus_nfe", "producao").click();
      const confirm = page.locator('[data-fiscal-production-confirm="focus_nfe"]');
      await t.visible(confirm, "confirmação antes de usar produção");
      await t.shot("focus-confirma-producao");
      await dismissToasts(page);
      await confirm.getByRole("button", { name: "Usar produção" }).click();
      await expectToast(t, page, "A integração ficou desativada até passar no teste deste ambiente.", "trocar de ambiente desativa até testar");
      await until(t, () => statusOf(page, "focus_nfe"), (text) => text !== "Ativa em homologação" && !text.startsWith("Ativa"), "em produção, sem teste, a integração fica desativada");
      t.check(integration("focus_nfe", "status") === "inactive", "banco: integração inativa em produção sem teste");
      const wrongEnv = await runTest(t, page, "focus_nfe", "producao", false, "produção recusa o token de homologação");
      t.check(wrongEnv.includes("A Focus recusou o token."), "o token de homologação não serve em produção", wrongEnv);

      await t.step("Token de produção certo");
      await saveToken(t, page, "producao", "token-prd-valido");
      const production = await runTest(t, page, "focus_nfe", "producao", true, "teste de produção aprovado");
      t.check(production.includes("Token aceito pela Focus em produção"), "mensagem do teste de produção", production);
      await t.shot("focus-producao-testada", { locator: section(page, "focus_nfe") });

      await t.step("Volta para homologação e ativa de novo");
      await dismissToasts(page);
      await envOption(page, "focus_nfe", "homologacao").click();
      await expectToast(t, page, "Ambiente trocado para homologação", "voltou para homologação sem pedir confirmação");
      t.check(
        (await attr(testLine(page, "focus_nfe", "homologacao"), "data-ok")) === "true",
        "o teste de homologação continua valendo",
      );
      await statusButton(page, "focus_nfe", "active").click();
      await until(t, () => statusOf(page, "focus_nfe"), (text) => text === "Ativa em homologação", "Focus NF ativa em homologação");

      await t.step("Conferências: simulador, banco, auditoria, respostas e logs");
      const calls = simulatorLog("focus", since);
      t.check(calls.length >= 8, `simulador da Focus recebeu as consultas (${calls.length})`);
      t.check(
        calls.every((call) => call.method === "GET" && /\/v2\/(cte|mdfe)\/frotakteste0conexao$/.test(call.path)),
        "só consultas (GET) de uma referência que não existe: nada emitido",
      );
      t.check(
        calls.filter((call) => call.environment === "homologacao" && call.status !== 401).every((call) => call.token.startsWith("token-hml")),
        "homologação só aceitou token de homologação",
      );
      t.check(
        calls.filter((call) => call.environment === "producao" && call.status !== 401).every((call) => call.token.startsWith("token-prd")),
        "produção só aceitou token de produção",
      );
      t.check(
        calls.some((call) => call.environment === "producao" && call.token.startsWith("token-hml") && call.status === 401),
        "o token de homologação foi recusado na produção",
      );
      const stored = credentialsText("focus_nfe");
      t.check(stored.includes("A256GCM") && stored.includes("token_homologacao") && stored.includes("token_producao"), "banco do cliente: os dois tokens cifrados (AES-256-GCM)");
      t.check(FOCUS_TOKENS_USED.every((token) => !stored.includes(token)), "banco do cliente: nenhum token em texto aberto");
      const audit = auditText();
      t.check(auditCount("integration_tested") >= 5, "auditoria: cada teste registrado");
      t.check([...FOCUS_TOKENS_USED, "A256GCM"].every((needle) => !audit.includes(needle)), "auditoria sem token e sem envelope");
      checkResponses(t, bodies, [...FOCUS_TOKENS_USED, "A256GCM"]);
      await checkPageClean(t, page, FOCUS_TOKENS_USED);
      const leaks = logsWith(FOCUS_TOKENS_USED);
      t.check(leaks.length === 0, "logs do Central, do TMS e dos simuladores sem o token inteiro", leaks);
      await t.shot("focus-final", { fullPage: true });
    },
  },

  {
    id: "central-antt",
    demands: ["06"],
    title: "ANTT: certificado A1 ICP-Brasil conferido no servidor, TLS mútuo e elegibilidade ao CIOT direto",
    criteria: [
      "Certificado A1 (e-CNPJ ICP-Brasil) conferido no backend: senha, validade, ICP-Brasil e CNPJ",
      "Certificado inválido ou vencido dá erro claro e nada é gravado",
      "TLS mútuo: certificado válido comunica; certificado não cadastrado na ANTT dá erro operacional claro",
      "Geração direta bloqueada quando a empresa não é elegível (TAC): vai para IPEF, registro manual",
      "Trocar o RNTRC da empresa emitente pede teste novo",
      "Certificado, chave e senha não chegam à tela, ao banco em texto aberto, à auditoria nem aos logs",
    ],
    async run(t) {
      const since = Date.now();
      const page = await openCentral(t);
      const bodies = watchResponses(page);
      await openFiscalTab(t, page);
      await t.visible(section(page, "antt_ciot").getByText("Nenhum certificado enviado."), "nenhum certificado ainda");

      await t.step("Senha errada, vencido, outro CNPJ e fora da ICP-Brasil: recusados");
      for (const [file, secret, text, label] of [
        [certFiles.valid, "senha-errada", "Senha do certificado incorreta.", "senha errada"],
        [certFiles.expired, PFX_PASSWORD, "Certificado vencido.", "certificado vencido"],
        [certFiles.otherCnpj, PFX_PASSWORD, "O certificado é de outro CNPJ.", "e-CNPJ de outra empresa"],
        [certFiles.notIcp, PFX_PASSWORD, "O certificado não é da ICP-Brasil.", "AC fora da ICP-Brasil"],
      ]) {
        await uploadCertificate(page, file, secret);
        await expectToast(t, page, text, `${label}: "${text}"`);
        await pause(400);
      }
      t.check(!credentialsText("antt_ciot").includes("certificate"), "nenhum certificado gravado no banco");
      await t.shot("antt-certificados-recusados", { locator: section(page, "antt_ciot") });

      await t.step("Certificado de uma AC que a ANTT não cadastrou (regra C1)");
      await uploadCertificate(page, certFiles.unregistered);
      await expectToast(t, page, "Certificado conferido e gravado.", "certificado conferido e gravado");
      await t.visible(
        section(page, "antt_ciot").locator("[data-antt-certificate]").filter({ hasText: "e-CNPJ 11.222.333/0001-81" }),
        "certificado mostra o e-CNPJ do cliente e a validade",
      );
      await t.step("Endereço do simulador da ANTT em homologação");
      await dismissToasts(page);
      await page.locator('[data-antt-url="homologacao"]').fill(anttUrl);
      await page.locator('[data-antt-url-save="homologacao"]').click();
      await expectToast(t, page, "Endereço salvo. Teste de novo.", "endereço gravado");
      const rejected = await runTest(t, page, "antt_ciot", "homologacao", false, "a ANTT recusou a conexão segura");
      t.check(rejected.includes("regra C1"), "mensagem operacional: certificado não cadastrado na ANTT (C1)", rejected);
      t.check((await statusOf(page, "antt_ciot")) === "Teste recusado", "situação: Teste recusado");
      t.check(await statusButton(page, "antt_ciot", "active").isDisabled(), "não dá para ativar");
      await t.shot("antt-certificado-nao-cadastrado", { locator: section(page, "antt_ciot") });

      await t.step("Certificado válido: TLS mútuo, situação do transportador e frota própria");
      await uploadCertificate(page, certFiles.valid);
      await expectToast(t, page, "Certificado conferido e gravado.", "certificado trocado");
      t.check(
        (await attr(testLine(page, "antt_ciot", "homologacao"), "data-ok")) === "none",
        "certificado novo apaga o teste anterior",
      );
      const ok = await runTest(t, page, "antt_ciot", "homologacao", true, "comunicação com a ANTT aprovada");
      t.check(ok.includes("A empresa pode gerar CIOT direto."), "empresa elegível ao CIOT direto", ok);
      const details = section(page, "antt_ciot");
      t.check((await attr(details.locator("[data-antt-eligible]"), "data-antt-eligible")) === "true", "elegível");
      t.check((await attr(details.locator("[data-antt-kind]"), "data-antt-kind")) === "ETC", "categoria ETC");
      const fleet = await attr(details.locator("[data-antt-fleet]"), "data-antt-fleet");
      // Todas as placas da frota do RNTRC do simulador sao do cliente de teste; as outras ficam fora.
      const [inside, total] = (fleet ?? "").split("/").map(Number);
      t.check(
        inside === FROTA_RNTRC.length && total > inside,
        `frota própria conferida no RNTRC: ${fleet}`,
        fleet,
      );
      const warnings = await textOf(details.locator("[data-antt-warnings]"));
      t.check(warnings.includes("não aparecem no RNTRC da empresa"), "aviso das placas fora do RNTRC", warnings);
      await statusButton(page, "antt_ciot", "active").click();
      await expectToast(t, page, "CIOT direto ativo.", "CIOT direto ativado");
      await until(t, () => statusOf(page, "antt_ciot"), (text) => text === "Ativa em homologação", "ANTT ativa em homologação");
      await t.shot("antt-ativa", { locator: section(page, "antt_ciot") });

      await t.step("RNTRC de um TAC na empresa emitente: teste novo, sem CIOT direto");
      await emitterInput(page, "rntrc").fill("87654321");
      await saveEmitter(page);
      await expectToast(t, page, "teste de novo a conexão com a ANTT", "aviso: com o RNTRC novo, testar a ANTT de novo");
      await until(t, () => statusOf(page, "antt_ciot"), (text) => text === "Incompleta", "ANTT voltou para Incompleta");
      t.check(integration("focus_nfe", "status") === "active", "a Focus NF continua ativa (o CNPJ não mudou)");
      const tac = await runTest(t, page, "antt_ciot", "homologacao", true, "a ANTT respondeu");
      t.check(tac.includes("a empresa não gera CIOT direto"), "não gera CIOT direto", tac);
      t.check((await attr(details.locator("[data-antt-kind]"), "data-antt-kind")) === "TAC", "categoria TAC");
      t.check((await textOf(details.locator("[data-antt-reasons]"))).includes("Só ETC gera CIOT direto"), "motivo: só ETC gera CIOT direto");
      await t.visible(details.getByText("CIOT por uma IPEF (registro manual)"), "caminho: IPEF, registro manual");
      await until(t, () => textOf(gaps(page, "antt_ciot")), (text) => text.includes("não libera CIOT direto"), "para ativar: a ANTT não libera CIOT direto");
      t.check(await statusButton(page, "antt_ciot", "active").isDisabled(), "geração direta bloqueada: não ativa");
      await t.shot("antt-tac-ipef", { locator: section(page, "antt_ciot") });

      await t.step("Volta o RNTRC da ETC, testa e ativa");
      await emitterInput(page, "rntrc").fill(EMITTER.rntrc);
      await saveEmitter(page);
      await expectToast(t, page, "teste de novo a conexão com a ANTT", "aviso de novo teste");
      await runTest(t, page, "antt_ciot", "homologacao", true, "comunicação aprovada");
      t.check((await attr(details.locator("[data-antt-eligible]"), "data-antt-eligible")) === "true", "elegível de novo");
      await statusButton(page, "antt_ciot", "active").click();
      await until(t, () => statusOf(page, "antt_ciot"), (text) => text === "Ativa em homologação", "ANTT ativa em homologação");

      await t.step("Conferências: simulador, banco, auditoria, respostas e logs");
      const calls = simulatorLog("antt", since);
      t.check(calls.length >= 6, `simulador da ANTT recebeu as consultas (${calls.length})`);
      t.check(
        calls.every((call) => ["ConsultarSituacaoTransportador", "ConsultarFrotaTransportador"].includes(call.service)),
        "só consultas (situação e frota): nenhum CIOT declarado",
        [...new Set(calls.map((call) => call.service))],
      );
      t.check(
        calls.every((call) => call.client === "TRANSPORTES SERRA FISCAL LTDA:11222333000181" && call.cnpj === "11222333000181"),
        "toda chamada que chegou veio com o e-CNPJ do cliente no TLS",
      );
      t.check(
        calls.filter((call) => call.service === "ConsultarSituacaoTransportador").map((call) => call.rntrc).join() ===
          "012345678,087654321,012345678",
        "RNTRC de 8 dígitos vai com o zero na frente (012345678)",
      );
      t.check(calls.some((call) => call.plates > 0), "frota própria consultada por placa");
      const stored = credentialsText("antt_ciot");
      t.check(stored.includes("A256GCM") && stored.includes("certificate"), "banco do cliente: certificado cifrado (AES-256-GCM)");
      t.check(!stored.includes("PRIVATE KEY") && !stored.includes("BEGIN"), "banco do cliente: nada do certificado em texto aberto");
      const certificateRow = sqlValue(
        `select config -> 'certificate' ->> 'cnpj' from public.workspace_integrations where tenant_id = ${TENANT} and provider = 'antt_ciot';`,
      );
      t.check(certificateRow === "11222333000181", "banco: metadados do certificado (CNPJ, validade, impressão digital)");
      t.check(auditCount("certificate_saved") === 2, "auditoria: os dois certificados gravados");
      const audit = auditText();
      t.check(SECRET_MARKERS.every((needle) => !audit.includes(needle)), "auditoria sem certificado, chave, senha ou envelope");
      checkResponses(t, bodies, SECRET_MARKERS);
      await checkPageClean(t, page, [PFX_PASSWORD]);
      const leaks = logsWith([PFX_PASSWORD, "PRIVATE KEY"]);
      t.check(leaks.length === 0, "logs sem a senha do certificado e sem a chave privada", leaks);
      await t.shot("antt-final", { fullPage: true });
    },
  },

  {
    id: "central-consulta",
    demands: ["05", "06"],
    title: "Equipe do Master só de consulta vê a situação fiscal sem gravar nem testar",
    criteria: [
      "O papel de consulta do Master não grava, não testa e não ativa",
      "Nenhum campo de token ou certificado para quem só consulta",
    ],
    async run(t) {
      const page = await openCentral(t, SUPPORT_EMAIL);
      await openFiscalTab(t, page);
      await until(t, () => statusOf(page, "focus_nfe"), (text) => text === "Ativa em homologação", "vê a Focus NF ativa em homologação");
      await until(t, () => statusOf(page, "antt_ciot"), (text) => text === "Ativa em homologação", "vê a ANTT ativa em homologação");
      t.check((await page.locator("[data-fiscal-token-input]").count()) === 0, "sem campo de token");
      t.check((await page.locator("[data-antt-pfx]").count()) === 0, "sem envio de certificado");
      t.check((await page.locator("[data-fiscal-emitter-save]").count()) === 0, "sem botão de salvar a empresa emitente");
      t.check(await emitterInput(page, "cnpj").isDisabled(), "campos da empresa emitente só leitura");
      t.check((await page.locator("[data-fiscal-test-button]").count()) === 0, "sem botão de teste");
      t.check((await page.locator("[data-fiscal-status-button]").count()) === 0, "sem ativar ou desativar");
      t.check(
        await page.locator("[data-fiscal-env-option]").evaluateAll((nodes) => nodes.every((node) => node.disabled)),
        "ambiente só leitura",
      );
      await t.shot("central-consulta", { fullPage: true });
    },
  },

  {
    id: "tms-checklist",
    demands: ["07"],
    title: "Checklist depois da NF-e aprovada: o que falta, o que está errado e a correção que libera a emissão",
    criteria: [
      "Após a NF-e aprovada, o frete mostra o que falta para CT-e, MDF-e e CIOT",
      "Dado ausente e dado inválido aparecem com o motivo, agrupados por cadastro",
      "O botão Corrigir abre o cadastro certo; dado errado é recusado com mensagem clara",
      "Corrigido o cadastro, a emissão é liberada na hora; a correção fica no histórico do frete",
      "Quem só consulta vê o checklist, sem o botão Corrigir",
    ],
    async run(t) {
      const page = await t.open();
      await t.step("Operador abre o frete SFI9I99 (NF-e aprovada, CT-e pendente)");
      await t.login("operador@smartflow.test");
      await openChecklist(t, page, "SFI9I99", "propria");
      t.check((await canIssue(page, "cte")) === "false", "CT-e bloqueado", await docLabel(page, "cte"));
      t.check((await canIssue(page, "mdfe")) === "false", "MDF-e bloqueado");
      t.check((await canIssue(page, "ciot")) === "false", "CIOT bloqueado");
      t.check((await page.locator('[data-readiness-ciot-route="manual"]').count()) === 0, "frota própria de ETC elegível: CIOT direto");
      await waitItem(t, page, "sequencia.nfe", "ok", "NF-e aprovada");
      await waitItem(t, page, "emitente.dados", "ok", "empresa emitente do Central");
      t.check((await textOf(readinessItem(page, "emitente.dados"))).includes("Transportes Serra Fiscal Ltda"), "emitente com a razão social gravada no Central");
      await waitItem(t, page, "integracoes.focus", "ok", "Focus NF ativa");
      await waitItem(t, page, "remetente.street", "missing", "remetente sem logradouro (falta)");
      await waitItem(t, page, "destinatario.city", "invalid", "destinatário com cidade fora do IBGE (inválido)");
      t.check((await textOf(readinessItem(page, "destinatario.city"))).includes("não foi encontrado na tabela do IBGE"), "motivo: cidade fora da tabela do IBGE");
      await waitItem(t, page, "motorista.cpf", "invalid", "CPF do motorista com dígito errado (inválido)");
      t.log(`contagem: ${await textOf(page.locator("[data-readiness-counts]"))}`);
      await t.shot("checklist-inicial", { locator: readiness(page) });

      await t.step("Corrigir o remetente: CEP curto é recusado");
      await fixButton(page, "remetente").click();
      const sender = correction(page, "sender");
      await t.visible(sender, "abre o cadastro do remetente");
      await fieldInput(sender, "street").fill("Rodovia Raposo Tavares");
      await fieldInput(sender, "number").fill("km 92");
      await fieldInput(sender, "district").fill("Distrito Industrial");
      await fieldInput(sender, "postalCode").fill("1808");
      await saveCorrection(page);
      await t.visible(fieldProblem(sender, "postalCode"), "CEP curto recusado");
      t.log(`motivo: ${await textOf(fieldProblem(sender, "postalCode"))}`);
      await t.shot("corrigir-remetente-cep", { locator: dialog(page) });
      await fieldInput(sender, "postalCode").fill("18087-000");
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "remetente corrigido");
      await t.hidden(sender, "diálogo fechado");
      await waitItem(t, page, "remetente.street", "ok", "remetente com logradouro");
      await waitItem(t, page, "remetente.postalCode", "ok", "remetente com CEP");

      await t.step("Corrigir o destinatário: município pela tabela do IBGE");
      await fixButton(page, "destinatario").click();
      const recipient = correction(page, "recipient");
      await t.visible(recipient, "abre o cadastro do destinatário");
      await recipient.getByPlaceholder("Digite o nome da cidade").fill("Curitiba");
      const curitiba = recipient.locator('[data-municipality-option="4106902"]');
      await t.visible(curitiba, "Curitiba/PR na busca (4106902)");
      await curitiba.click();
      await fieldInput(recipient, "street").fill("Rua XV de Novembro");
      await fieldInput(recipient, "number").fill("1200");
      await fieldInput(recipient, "district").fill("Centro");
      await fieldInput(recipient, "postalCode").fill("80020-310");
      await t.shot("corrigir-destinatario", { locator: dialog(page) });
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "destinatário corrigido");
      await waitItem(t, page, "destinatario.city", "ok", "destinatário em Curitiba/PR (IBGE 4106902)");
      await until(t, () => canIssue(page, "cte"), (value) => value === "true", "CT-e liberado");
      t.check((await docLabel(page, "cte")).includes("Liberado"), "CT-e: Liberado");
      await t.shot("cte-liberado", { locator: readiness(page) });

      await t.step("Motorista: CPF com dígito errado é recusado");
      await fixButton(page, "motorista").click();
      const driver = correction(page, "driver");
      await t.visible(driver, "abre o cadastro do motorista");
      await fieldInput(driver, "cpf").fill("529.982.247-24");
      await saveCorrection(page);
      await t.visible(fieldProblem(driver, "cpf"), "CPF com dígito errado recusado");
      await fieldInput(driver, "cpf").fill("529.982.247-25");
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "CPF corrigido");
      await waitItem(t, page, "motorista.cpf", "ok", "CPF do motorista válido");

      await t.step("Veículo e carreta: tara, rodado, carroceria, UF e eixos");
      await fixButton(page, "veiculo").click();
      const vehicle = correction(page, "vehicle");
      await t.visible(vehicle, "abre o cadastro do veículo");
      await fieldInput(vehicle, "tareKg").fill("9200");
      await choose(page, vehicle, "wheelType", "03 · Cavalo mecânico");
      await choose(page, vehicle, "bodyType", "00 · Não aplicável");
      await choose(page, vehicle, "licenseUf", "SP");
      await fieldInput(vehicle, "axles").fill("3");
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "veículo corrigido");
      await fixButton(page, "carreta").click();
      const trailer = correction(page, "trailer");
      await t.visible(trailer, "abre o cadastro da carreta");
      await fieldInput(trailer, "tareKg").fill("7400");
      await fieldInput(trailer, "capacityKg").fill("36000");
      await choose(page, trailer, "bodyType", "03 · Graneleira");
      await choose(page, trailer, "licenseUf", "SP");
      await fieldInput(trailer, "axles").fill("3");
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "carreta corrigida");
      await until(t, () => canIssue(page, "ciot"), (value) => value === "true", "CIOT direto liberado");
      await until(t, () => docLabel(page, "mdfe"), (text) => text.includes("Aguardando etapa anterior"), "MDF-e só espera o CT-e e o CIOT");
      const counts = await textOf(page.locator("[data-readiness-counts]"));
      t.check(counts.startsWith("Nenhum dado de cadastro pendente"), "nenhum dado faltando ou inválido", counts);
      t.log(`contagem: ${counts}`);
      await t.shot("checklist-corrigido", { locator: readiness(page) });

      await t.step("A correção fica no histórico documental do frete");
      t.check(eventCount("SFI9I99", "cadastro.corrigido") === 5, "banco: 5 correções no histórico do frete");
      await scrollIntoView(timeline(page));
      await until(
        t,
        () => timeline(page).getByText("Cadastro corrigido", { exact: true }).count(),
        (value) => value === 5,
        "timeline: 5 eventos Cadastro corrigido",
      );
      await t.shot("timeline-correcoes", { locator: timeline(page) });

      await t.step("Perfil Leitura vê o checklist sem o botão Corrigir");
      const viewer = await t.open({ name: "leitura" });
      await t.login("leitura@smartflow.test", { page: viewer });
      await openChecklist(t, viewer, "SFI9I99", "propria");
      t.check((await viewer.locator("[data-readiness-fix]").count()) === 0, "sem botão Corrigir para a Leitura");
      t.check((await canIssue(viewer, "cte")) === "true", "a Leitura vê o CT-e liberado");
      await t.shot("checklist-leitura", { page: viewer, locator: readiness(viewer) });
    },
  },

  {
    id: "tms-terceiro-tempo-real",
    demands: ["06", "07"],
    title: "Frete com terceiro: CIOT pela IPEF, proprietário do veículo e correção em tempo real",
    criteria: [
      "Frete com terceiro não gera CIOT direto: o checklist indica o registro manual pela IPEF",
      "Veículo de terceiro pede o proprietário (CPF ou CNPJ, RNTRC, UF e tipo) para o MDF-e",
      "Correção feita em outra tela (Clientes) aparece no checklist aberto, em tempo real",
    ],
    async run(t) {
      const page = await t.open({ name: "operador" });
      await t.step("Operador abre o frete TRC4D44 (cavalo, motorista e carreta de terceiro)");
      await t.login("operador@smartflow.test");
      await openChecklist(t, page, "TRC4D44", "terceiros");
      const route = page.locator('[data-readiness-ciot-route="manual"]');
      await t.visible(route, "CIOT por registro manual");
      t.check((await textOf(route)).includes("instituição de pagamento (IPEF)"), "motivo: frete com terceiro vai pela IPEF");
      t.check((await docLabel(page, "ciot")).includes("Registro manual (IPEF)"), "CIOT: Registro manual (IPEF)");
      await waitItem(t, page, `vehicle:${VEHICLE_TRC}.owner`, "missing", "proprietário do cavalo TRC4D44 falta");
      await waitItem(t, page, `trailer:${TRAILER_TRR}.owner`, "missing", "proprietário da carreta TRR3F33 falta");
      await waitItem(t, page, "destinatario.street", "missing", "Distribuidora Litoral sem logradouro");
      await t.shot("terceiro-inicial", { locator: readiness(page) });

      await t.step("Gestor corrige a Distribuidora Litoral na tela de Clientes, em outra janela");
      const manager = await t.open({ name: "gestor" });
      await t.login("gestor@smartflow.test", { page: manager });
      await t.goto("/clientes", { page: manager });
      const button = manager.locator(`[data-smartflow-fiscal-button*="${RECIPIENT_LITORAL}"]`);
      await t.visible(button, "botão de dados fiscais no cadastro de clientes", 30000);
      await button.first().click();
      const litoral = correction(manager, "recipient");
      await t.visible(litoral, "abre o cadastro da Distribuidora Litoral");
      await fieldInput(litoral, "street").fill("Avenida Conselheiro Nébias");
      await fieldInput(litoral, "number").fill("300");
      await fieldInput(litoral, "district").fill("Vila Mathias");
      await fieldInput(litoral, "postalCode").fill("11015-001");
      await t.shot("clientes-corrige-destinatario", { page: manager, locator: dialog(manager) });
      await saveCorrection(manager);
      await expectToast(t, manager, "Cadastro atualizado", "gestor salvou a correção");
      await waitItem(t, page, "destinatario.street", "ok", "o checklist do operador mudou sozinho, sem recarregar", 15000);
      await t.shot("terceiro-tempo-real", { page, locator: readiness(page) });

      await t.step("Proprietário do cavalo: cadastro novo pelo checklist");
      await fixButton(page, "proprietario", "TRC4D44").click();
      const vehicle = correction(page, "vehicle");
      await t.visible(vehicle, "abre o veículo com o proprietário em destaque");
      await vehicle.getByRole("button", { name: "Novo proprietário" }).click();
      const owner = vehicle.locator("[data-fiscal-new-owner]");
      await fieldInput(owner, "taxId").fill("111.444.777-35");
      await fieldInput(owner, "name").fill("João Terceiro");
      await fieldInput(owner, "rntrc").fill("87654321");
      await choose(page, owner, "uf", "SP");
      await choose(page, owner, "ownerKind", "TAC independente");
      await t.shot("novo-proprietario", { locator: dialog(page) });
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "proprietário cadastrado e ligado ao cavalo");
      await waitItem(t, page, `vehicle:${VEHICLE_TRC}.owner.taxId`, "ok", "proprietário do cavalo com CPF válido");
      await waitItem(t, page, `vehicle:${VEHICLE_TRC}.owner.rntrc`, "ok", "proprietário do cavalo com RNTRC");

      await t.step("Carreta: o mesmo proprietário, escolhido na lista");
      await fixButton(page, "proprietario", "TRR3F33").click();
      const trailer = correction(page, "trailer");
      await t.visible(trailer, "abre a carreta");
      await choose(page, trailer, "ownerId", "João Terceiro · 111.444.777-35");
      await saveCorrection(page);
      await expectToast(t, page, "Cadastro atualizado", "proprietário ligado à carreta");
      await waitItem(t, page, `trailer:${TRAILER_TRR}.owner.ownerKind`, "ok", "carreta com proprietário TAC independente");
      t.check(
        sqlValue(`select count(*) from public.fleet_owners where tenant_id = ${TENANT};`) === "1" &&
          sqlValue(`select count(*) from public.vehicles v join public.trailers r on r.owner_id = v.owner_id
                    where v.id = '${VEHICLE_TRC}' and r.id = '${TRAILER_TRR}';`) === "1",
        "banco: um proprietário, ligado ao cavalo e à carreta",
      );
      await t.shot("terceiro-proprietarios", { locator: readiness(page) });
    },
  },

  {
    id: "modulo-desligado",
    demands: ["05", "07"],
    title: "SmartFlow desligado: nada aparece no TMS e a configuração fica guardada no Central",
    criteria: [
      "Com o módulo desligado, o TMS não mostra o checklist nem os botões de dados fiscais",
      "O Central avisa que o módulo está desligado e mantém a configuração gravada",
    ],
    async run(t) {
      setModule(false);
      t.log("SmartFlow desligado para o cliente (master_set_tenant_module)");
      const page = await t.open();
      await t.step("Operador abre o frete SFI9I99 com o SmartFlow desligado");
      await t.login("operador@smartflow.test");
      await openBoard(t, page);
      await openFreight(page, "SFI9I99");
      await pause(2500);
      t.check((await readiness(page).count()) === 0, "sem checklist no detalhe do frete");
      await t.shot("tms-modulo-desligado");
      await t.goto("/clientes");
      await page.getByRole("table").first().waitFor({ timeout: 30000 }).catch(() => undefined);
      await pause(2000);
      t.check((await page.locator("[data-smartflow-fiscal-button]").count()) === 0, "sem botão de dados fiscais em Clientes");

      await t.step("No Central, a aba Fiscal avisa e guarda a configuração");
      const central = await openCentral(t, PLATFORM_EMAIL, { name: "central" });
      await openFiscalTab(t, central);
      t.check((await attr(central.locator("[data-fiscal-tab]"), "data-module-enabled")) === "false", "aba sabe que o módulo está desligado");
      await t.visible(central.getByText("O SmartFlow está desligado para este cliente."), "aviso do módulo desligado");
      t.check((await statusOf(central, "focus_nfe")) === "Ativa em homologação", "Focus NF continua configurada");
      await t.shot("central-modulo-desligado", { page: central, fullPage: true });
      setModule(true);
      t.log("SmartFlow religado");
    },
  },

  {
    id: "telas-celular-tema",
    demands: ["05", "06", "07"],
    title: "Aba Fiscal e checklist no celular e nos temas claro e escuro",
    criteria: [
      "A aba Fiscal do Central cabe no celular, no tema escuro (padrão do Master) e no claro",
      "O checklist e a correção do TMS cabem no celular, no tema escuro",
    ],
    async run(t) {
      await t.step("Central no celular, tema escuro");
      const phone = await openCentral(t, PLATFORM_EMAIL, { mobile: true, name: "central-celular" });
      await openFiscalTab(t, phone);
      await scrollIntoView(section(phone, "antt_ciot"));
      t.check(await fitsWidth(phone), "aba Fiscal não rola para o lado no celular");
      await t.shot("central-celular-escuro", { page: phone, fullPage: true });

      await t.step("Central no computador, tema claro");
      const light = await openCentral(t, PLATFORM_EMAIL, { name: "central-claro" });
      await light.addInitScript(() => window.localStorage.setItem("frotak-theme", "light"));
      await openFiscalTab(t, light);
      t.check(!(await light.evaluate(() => document.documentElement.classList.contains("dark"))), "tema claro aplicado");
      await t.shot("central-claro", { page: light, fullPage: true });

      await t.step("TMS no celular, tema escuro: checklist e correção");
      const tms = await t.open({ mobile: true, dark: true, name: "tms-celular-escuro" });
      await t.login("gestor@smartflow.test", { page: tms });
      await openChecklist(t, tms, "TRC4D44", "terceiros");
      t.check(await fitsWidth(tms), "detalhe do frete com o checklist não rola para o lado");
      await t.shot("tms-celular-checklist", { page: tms });
      await fixButton(tms, "veiculo").first().click();
      await t.visible(correction(tms, "vehicle"), "correção abre no celular");
      t.check(await fitsWidth(tms), "a correção cabe na largura do celular");
      await t.shot("tms-celular-correcao", { page: tms });
    },
  },
];
