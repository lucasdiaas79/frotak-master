// Onda 1 do SmartFlow documental: demandas 01 (Kanban por tipo de frota), 02 (coluna
// Documentação), 03 (microstatus), 04 (estrutura de documentos) e a base de 43 (timeline) e 44
// (erro de negócio x técnico, correlação com o frete).
//
// Dados: fixtures/onda-1.sql, aplicado no setup depois do stack.sh reset. CT-e, CIOT e MDF-e sao
// SIMULADOS (as integracoes chegam nas Ondas 4 a 6): quem grava esses documentos aparece na
// timeline como "Integração Simulador Focus NF" ou "Integração Simulador ANTT".
//
// Cada coluna do quadro mostra no maximo 5 cards. Para conferir ou abrir um frete, o cenario
// isola a placa pela busca, como o operador faria.
//
// Os textos sao lidos com textContent: o Badge usa text-transform uppercase e o innerText
// devolveria o texto em caixa alta.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { repo } from "../config.mjs";
import { samplePdf, sql, sqlValue, uploadObject } from "../lib.mjs";
import { nfeKey } from "../nfe-fixture.mjs";
import { approveNfe, attachNfeFile, nfeCurrent, nfeWithReason } from "./shared.mjs";

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const SEARCH = "Buscar por frete, placa, motorista, cidade...";
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

// Situacao do fixture (veja fixtures/onda-1.sql).
const OWN = ["SFB2B22", "SFD4D44", "SFE5E55", "SFF6F66", "SFI9I99", "SFJ0J00"];
const OWN_IN_DOCS = ["SFB2B22", "SFD4D44", "SFF6F66", "SFI9I99", "SFJ0J00"];
const THIRD = ["TRC4D44", "SFG7G77", "SFH8H88"];

export async function setup() {
  execFileSync("bash", [path.join(repo, "scripts/smartflow-e2e/stack.sh"), "reset"], {
    cwd: repo,
    env: process.env,
    stdio: "inherit",
  });
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-1.sql"), "utf8"));
  // O fixture grava as notas como a tela; o arquivo vai para o mesmo caminho no armazenamento, para
  // o detalhe abrir a nota como abriria a enviada pela tela ou pelo motorista.
  const notes = sql(
    `select d.storage_bucket, d.storage_path, d.file_name, v.plate from public.freight_documents d
     join public.vehicles v on v.id = d.vehicle_id where d.tenant_id = ${TENANT};`,
  );
  for (const [bucket, objectPath, fileName, plate] of notes) {
    const file = samplePdf([
      "NOTA FISCAL DE TESTE - SEM VALOR FISCAL",
      `SmartFlow, Onda 1 - placa ${plate}`,
      `Arquivo ${fileName}`,
    ]);
    await uploadObject(bucket, objectPath, file, "application/pdf");
  }
  console.log(`    · ${notes.length} notas do fixture no armazenamento`);
  // O TMS guarda o endereco do banco do cliente por 30 s (server/lib/tenant-connection.ts) e o
  // reset trocou o id do cliente: espera o cache vencer.
  console.log("    · aguardando o TMS reler o cliente (31 s)");
  await new Promise((resolve) => setTimeout(resolve, 31_000));
}

/** Antes de cada cenario: o modulo ligado, mesmo que um cenario anterior tenha parado no meio. */
export async function prepare() {
  if (sqlValue(`select private.smartflow_enabled(${TENANT});`) !== "t") {
    console.log("    · religando o SmartFlow deixado desligado pelo cenário anterior");
    setModule(true);
  }
}

// ------------------------------------------------------------------ banco

const state = (plate, column) =>
  sqlValue(`select s.${column} from public.freight_smartflow s where s.freight_id = ${freightOf(plate)};`);
const docStatus = (plate) => state(plate, "doc_status");
const fleetType = (plate) => state(plate, "fleet_type");
const fleetLocked = (plate) => state(plate, "fleet_type_locked") === "t";
const stageOf = (plate) =>
  sqlValue(`select freight_stage from public.vehicles where plate = '${plate}';`);
const count = (query) => Number(sqlValue(query));
const eventCount = (plate, type) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)}` +
      (type ? ` and event_type = '${type}';` : ";"),
  );

function setModule(enabled) {
  sql(`select public.master_set_tenant_module(${TENANT}, 'smartflow_docs', ${enabled}, '${PLATFORM}');`);
}

/** Retorno de integracao SIMULADO: grava como a integracao vai gravar nas Ondas 4 a 6. */
function simulate(label, body, { correlationId = "" } = {}) {
  sql(
    `begin;
select set_config('smartflow.actor_kind', 'integracao', true),
       set_config('smartflow.actor_label', '${label}', true),
       set_config('smartflow.correlation_id', '${correlationId}', true);
${body}
commit;`,
  );
}

/** Confirmacao do motorista SIMULADA (o App Motorista entra na Onda 7). */
function simulateDriver(name, plate) {
  sql(
    `begin;
select set_config('smartflow.actor_kind', 'motorista', true),
       set_config('smartflow.actor_label', '${name}', true);
update public.freight_smartflow set driver_confirmed_at = clock_timestamp()
where freight_id = ${freightOf(plate)};
commit;`,
  );
}

const key = (model, number, dv) =>
  `'35' || '2612' || '11222333000181' || '${model}' || '001' || lpad('${number}', 9, '0') || '1' || lpad('${number}', 8, '0') || '${dv}'`;

const reference = (plate, prefix, attempt) =>
  `'${prefix}' || replace(${freightOf(plate)}::text, '-', '') || '${attempt}'`;

function insertFiscal(plate, type, status, prefix, attempt, { provider = "focus_nfe", replaces } = {}) {
  const replaced = replaces
    ? `(select id from public.freight_fiscal_documents where reference = ${reference(plate, prefix, replaces)})`
    : "null";
  return `insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
  environment, reference, issuer_cnpj, issued_at, replaces_document_id)
values (${TENANT}, ${freightOf(plate)}, '${type}', '${status}', '${provider}', 'homologacao',
  ${reference(plate, prefix, attempt)}, '11222333000181', clock_timestamp(), ${replaced});`;
}

const updateFiscal = (plate, prefix, attempt, assignments) =>
  `update public.freight_fiscal_documents set ${assignments} where reference = ${reference(plate, prefix, attempt)};`;

// ------------------------------------------------------------------ tela

const card = (page, plate) => page.locator(`[data-freight-card="${plate}"]`);
const availableCard = (page, plate) => page.locator(`[data-available-card="${plate}"]`);
const segmentTab = (page, id) => page.locator(`[data-smartflow-segment="${id}"]`);
const column = (page, id) => page.locator(`[data-pipeline-column="${id}"]`);
const searchBox = (page) => page.getByPlaceholder(SEARCH);
const dialog = (page) => page.getByRole("dialog").last();
// FrotakSection e uma <section> com o titulo em <h2>; .last() fica com a mais interna.
const panel = (page) =>
  dialog(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Documentação SmartFlow", exact: true }) })
    .last();
const timeline = (page) => panel(page).getByRole("list", { name: "Histórico documental" });
const streamCard = (page, stream) => panel(page).locator(`[data-smartflow-stream-card="${stream}"]`);
const reclassifyModal = (page) =>
  page
    .getByRole("dialog")
    .filter({ has: page.getByRole("radiogroup", { name: "Nova classificação" }) });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const QUICK = { timeout: 3000 };
const attr = (locator, name) => locator.first().getAttribute(name, QUICK);
async function textOf(locator) {
  const text = await locator.first().textContent(QUICK);
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** Espera ate a leitura satisfazer a condicao; registra a verificacao com o ultimo valor lido. */
async function until(t, read, accept, message, timeout = 20000) {
  const started = Date.now();
  let value;
  while (Date.now() - started < timeout) {
    try {
      value = await read();
      if (accept(value)) {
        t.check(true, message);
        return value;
      }
    } catch (error) {
      value = error instanceof Error ? error.message.split("\n")[0] : String(error);
    }
    await pause(300);
  }
  t.check(false, message, value);
  return value;
}

function platesOf(page, attribute) {
  return page
    .locator(`[${attribute}]`)
    .evaluateAll((nodes, name) => nodes.map((node) => node.getAttribute(name)), attribute);
}

const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
const columnLabels = (page) =>
  page
    .locator("[data-pipeline-column]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-pipeline-label")).join(" | "));

async function openBoard(t, page, query = "") {
  await t.goto(`/gestao-frota${query}`, { page });
  await page.locator("[data-pipeline-column]").first().waitFor({ timeout: 30000 });
}

async function waitSmartflow(t, page) {
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
}

async function searchFor(page, text) {
  await searchBox(page).fill(text);
  await pause(250);
}

async function openFreight(page, plate) {
  await searchFor(page, plate);
  const target = card(page, plate);
  await target.first().waitFor({ state: "visible", timeout: 15000 });
  // O primeiro botao do card abre o detalhe; o puxador do arraste fica dentro dele.
  await target.getByRole("button").first().click();
  await dialog(page).waitFor({ state: "visible" });
}

async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog")
    .first()
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => undefined);
}

async function ensureNoDialog(page) {
  await pause(600);
  if (await page.getByRole("dialog").count()) await closeDialog(page);
}

async function scrollToPanel(page) {
  await panel(page).scrollIntoViewIfNeeded().catch(() => undefined);
  await pause(300);
}

async function shotPanel(t, page, name) {
  await scrollToPanel(page);
  await t.shot(name, { page });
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

const pdf = (name) => ({
  name,
  mimeType: "application/pdf",
  buffer: samplePdf(["NOTA FISCAL DE TESTE - SEM VALOR FISCAL", `Arquivo ${name}`]),
});

/** Select vazio, achado pelo texto de "Selecione...". */
async function pick(page, scope, placeholder, option) {
  await scope.getByRole("combobox").filter({ hasText: placeholder }).first().click();
  await page.getByRole("option", { name: option }).first().click();
}

/** Select achado pelo rotulo ao lado (o valor inicial pode ja vir escolhido). */
async function chooseByLabel(page, scope, label, option) {
  await scope
    .getByText(label, { exact: true })
    .locator("xpath=following-sibling::*[@role='combobox'][1]")
    .click();
  await page.getByRole("option", { name: option }).first().click();
}

const panelStatus = (page) =>
  attr(panel(page).locator("[data-smartflow-status]"), "data-smartflow-status");

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "kanban-por-tipo-de-frota",
    demands: ["01"],
    title: "Kanban separado em Frota própria e Terceiros, com Pipeline, Tabela, busca e filtros",
    criteria: [
      "Fretes próprios aparecem somente no Kanban Frota Própria",
      "Fretes terceiros não aparecem nessa visão",
      "Filtros e busca continuam funcionando",
      "Mantém Pipeline, Tabela, busca e filtros; a visão escolhida fica no endereço e é lembrada",
    ],
    async run(t) {
      const page = await t.open();
      await t.step("Operador entra na Central de Fretes");
      await t.login("operador@smartflow.test");
      await openBoard(t, page);
      await waitSmartflow(t, page);
      t.check((await attr(segmentTab(page, "propria"), "data-state")) === "active", "abre em Frota própria");

      await t.step("Frota própria: só fretes com cavalo, motorista e implementos próprios");
      await until(
        t,
        () => platesOf(page, "data-freight-card"),
        (list) => sameSet(list, OWN),
        `cards da Frota própria: ${OWN.join(", ")}`,
      );
      const ownAvailable = await platesOf(page, "data-available-card");
      t.check(sameSet(ownAvailable, ["SFA1A11", "SFC3C33"]), "disponíveis da Frota própria: SFA1A11 e SFC3C33", ownAvailable);
      t.check(
        (await page.locator('[data-fleet-type="terceiro"]').count()) === 0,
        "nenhum frete de terceiro (TRC4D44, SFG7G77, SFH8H88) na Frota própria",
      );
      t.log(`abas: ${(await page.locator("[data-smartflow-segment]").allTextContents()).join(" / ")}`);
      await t.shot("frota-propria");

      await t.step("Terceiros: basta um item de terceiro (cavalo, motorista ou implemento)");
      await segmentTab(page, "terceiros").click();
      await until(
        t,
        () => platesOf(page, "data-freight-card"),
        (list) => sameSet(list, THIRD),
        "cards de Terceiros: TRC4D44 (tudo de terceiro), SFG7G77 (implemento) e SFH8H88 (motorista)",
      );
      t.check(
        (await page.locator('[data-fleet-type="propria"]').count()) === 0,
        "nenhum frete próprio em Terceiros",
      );
      await until(t, () => page.url(), (url) => url.includes("frota=terceiros"), "o endereço guarda ?frota=terceiros");
      await t.shot("terceiros");

      await t.step("A visão escolhida continua ao recarregar e ao voltar sem o parâmetro");
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitSmartflow(t, page);
      await until(t, () => attr(segmentTab(page, "terceiros"), "data-state"), (v) => v === "active", "recarregou em Terceiros");
      await openBoard(t, page);
      await waitSmartflow(t, page);
      await until(
        t,
        () => attr(segmentTab(page, "terceiros"), "data-state"),
        (v) => v === "active",
        "sem ?frota no endereço, a tela lembra Terceiros",
      );

      await t.step("Busca pela placa de um frete próprio estando em Terceiros");
      await searchFor(page, "SFD4D44");
      await until(t, () => page.locator("[data-freight-card]").count(), (n) => n === 0, "nenhum card de Terceiros com SFD4D44");
      const hint = page.locator('[data-smartflow-other-segment="propria"]');
      await t.visible(hint, "aviso de que o resultado está na outra visão");
      const hintText = await textOf(hint);
      t.check(hintText.includes("1 resultado com estes filtros está em Frota própria."), "o aviso diz quantos e onde", hintText);
      await t.shot("busca-outro-segmento");
      await hint.getByRole("button", { name: "Ver Frota própria" }).click();
      await t.visible(card(page, "SFD4D44"), "Ver Frota própria leva ao card do SFD4D44");
      await until(
        t,
        () => platesOf(page, "data-freight-card"),
        (list) => sameSet(list, ["SFD4D44"]),
        "a busca continua valendo na outra visão",
      );

      await t.step("Busca pelo microstatus e pelo motorista");
      await searchFor(page, "CT-e rejeitado");
      await until(
        t,
        () => platesOf(page, "data-freight-card"),
        (list) => sameSet(list, ["SFD4D44"]),
        "a busca 'CT-e rejeitado' acha só o SFD4D44",
      );
      await t.shot("busca-microstatus");
      await searchFor(page, "João");
      await t.visible(
        page.locator('[data-smartflow-other-segment="terceiros"]'),
        "motorista de terceiro (João Terceiro): o aviso aponta Terceiros",
      );
      t.check((await page.locator("[data-freight-card]").count()) === 0, "nenhum frete próprio com esse motorista");
      await t.shot("busca-motorista-terceiro");
      await page.getByRole("button", { name: "Limpar filtros" }).click();
      await until(t, () => searchBox(page).inputValue(), (v) => v === "", "Limpar filtros esvazia a busca");

      await t.step("Filtro de etapa: Documentação");
      await page.getByRole("combobox").filter({ hasText: "Todas as etapas" }).click();
      await page.getByRole("option", { name: "Documentação", exact: true }).click();
      await until(
        t,
        () => platesOf(page, "data-freight-card"),
        (list) => sameSet(list, OWN_IN_DOCS),
        `filtro Documentação: ${OWN_IN_DOCS.join(", ")}`,
      );
      t.check((await card(page, "SFE5E55").count()) === 0, "SFE5E55 (a caminho da carga) fica fora do filtro");
      await t.shot("filtro-documentacao");
      await page.getByRole("button", { name: "Limpar filtros" }).click();

      await t.step("Tabela: a mesma separação, com a coluna Documentação");
      await page.getByRole("button", { name: "Tabela", exact: true }).click();
      await t.visible(page.getByRole("columnheader", { name: "Documentação" }), "a tabela tem a coluna Documentação");
      await until(
        t,
        () => platesOf(page, "data-freight-row"),
        (list) => OWN.every((plate) => list.includes(plate)) && !THIRD.some((plate) => list.includes(plate)),
        "tabela em Frota própria: só fretes próprios",
      );
      const row = await textOf(page.locator('[data-freight-row="SFD4D44"]'));
      t.check(row.includes("CT-e rejeitado"), "a linha do SFD4D44 mostra CT-e rejeitado", row);
      const loadingRow = await textOf(page.locator('[data-freight-row="SFE5E55"]'));
      t.check(
        !loadingRow.includes("Aguardando NF-e"),
        "SFE5E55 ainda vai carregar: a coluna Documentação fica vazia, como no card",
        loadingRow,
      );
      await t.shot("tabela-frota-propria");
      await segmentTab(page, "terceiros").click();
      await until(
        t,
        () => platesOf(page, "data-freight-row"),
        (list) => THIRD.every((plate) => list.includes(plate)) && !OWN.some((plate) => list.includes(plate)),
        "tabela em Terceiros: só fretes de terceiros",
      );
      const deliveringRow = await textOf(page.locator('[data-freight-row="SFH8H88"]'));
      t.check(
        deliveringRow.includes("Documentação concluída"),
        "SFH8H88 em descarga: a tabela mostra Documentação concluída",
        deliveringRow,
      );
      await t.shot("tabela-terceiros");
      await page.getByRole("button", { name: "Pipeline", exact: true }).click();
    },
  },
  {
    id: "classificacao-e-reclassificacao",
    demands: ["01", "03"],
    title: "O frete nasce classificado; só quem tem permissão reclassifica, com motivo; arrastar não troca",
    criteria: [
      "Um frete deve possuir classificação de tipo de frota",
      "Frota própria utiliza motorista + cavalo + implemento próprios",
      "Alterar o tipo da operação não pode ocorrer por simples arraste do card",
      "Reclassificar exige permissão e motivo e fica no histórico (decisão D3)",
      "O frete entra em Documentação e só então ganha o microstatus (fluxo da demanda 03, D27)",
    ],
    async run(t) {
      const owner = await t.open({ name: "dona" });
      await t.step("A dona cria pela tela um frete para o SFA1A11 (cavalo, motorista e implemento próprios)");
      await t.login("dono@smartflow.test", { page: owner });
      await openBoard(t, owner);
      await waitSmartflow(t, owner);
      await owner.getByRole("button", { name: "Criar frete", exact: true }).click();
      const form = dialog(owner);
      await form.waitFor();
      await pick(owner, form, "Selecione o veículo", /^SFA1A11/);
      await pick(owner, form, "Selecione o remetente", /^Mineradora Vale do Sul/);
      await pick(owner, form, "Selecione o destinatário", /^Construtora Pilar/);
      await pick(owner, form, "Selecione o produto", "Calcário agrícola");
      await form.getByPlaceholder("Ex.: 12500,00").fill("12500,00");
      await form.getByRole("button", { name: /^CIF/ }).click();
      await t.shot("criar-frete", { page: owner });
      await form.getByRole("button", { name: /^Criar frete$/ }).click();
      await until(t, () => fleetType("SFA1A11"), (value) => value === "propria", "banco: o frete nasce como Frota própria");
      t.check(state("SFA1A11", "fleet_type_source") === "auto", "banco: classificação automática pelos cadastros");
      await ensureNoDialog(owner);
      await openFreight(owner, "SFA1A11");
      t.check((await attr(card(owner, "SFA1A11"), "data-fleet-type")) === "propria", "o card está marcado como Frota própria");
      await scrollToPanel(owner);
      const fleetBox = panel(owner).locator('[data-smartflow-fleet="propria"]');
      await t.visible(fleetBox, "detalhe: tipo de frota Frota própria");
      const fleetText = await textOf(fleetBox);
      t.check(fleetText.includes("Automática pelos cadastros"), "detalhe: automática pelos cadastros", fleetText);
      const born = timeline(owner).locator('[data-smartflow-event="frota.classificada"]');
      await t.visible(born, "timeline: Frete classificado");
      const bornText = await textOf(born);
      t.check(
        bornText.includes("Frete classificado como Frota própria.") && bornText.includes("Dona Serra Fiscal"),
        "timeline: a classificação e quem criou o frete",
        bornText,
      );
      await t.visible(
        panel(owner).locator('[data-smartflow-waiting="carregamento"]'),
        "o caminhão ainda não carregou: o painel mostra Aguardando carregamento (D27)",
      );
      const ownerPanel = await textOf(panel(owner));
      t.check(
        ownerPanel.includes("A documentação começa quando o carregamento terminar") &&
          !ownerPanel.includes("Carregamento confirmado"),
        "o painel não diz que o caminhão carregou",
        ownerPanel.slice(0, 240),
      );
      t.check(
        (await timeline(owner).locator('[data-smartflow-event="documentacao.iniciada"], [data-smartflow-event="microstatus.alterado"]').count()) === 0,
        "timeline: nenhum microstatus antes de o frete entrar em Documentação",
      );
      t.check(docStatus("SFA1A11") === null, "banco: frete novo sem microstatus até carregar");
      await shotPanel(t, owner, "frete-novo-classificado");
      await closeDialog(owner);

      const operator = await t.open({ name: "operador" });
      await t.step("O operador abre um frete de Terceiros: não pode reclassificar");
      await t.login("operador@smartflow.test", { page: operator });
      await openBoard(t, operator, "?frota=terceiros");
      await waitSmartflow(t, operator);
      await openFreight(operator, "SFG7G77");
      await scrollToPanel(operator);
      await t.visible(
        panel(operator).locator('[data-smartflow-fleet="terceiro"]'),
        "SFG7G77 está em Terceiros (implemento de terceiro)",
      );
      t.check(
        (await panel(operator).getByRole("button", { name: "Reclassificar" }).count()) === 0,
        "o operador não vê o botão Reclassificar",
      );
      await shotPanel(t, operator, "operador-sem-reclassificar");
      await closeDialog(operator);

      const manager = await t.open({ name: "gestor" });
      await t.step("O gestor reclassifica o SFG7G77 para Frota própria, com motivo");
      await t.login("gestor@smartflow.test", { page: manager });
      await openBoard(t, manager, "?frota=terceiros");
      await waitSmartflow(t, manager);
      await openFreight(manager, "SFG7G77");
      await scrollToPanel(manager);
      await panel(manager).getByRole("button", { name: "Reclassificar" }).click();
      const modal = reclassifyModal(manager);
      await modal.waitFor();
      t.check(
        await modal.getByRole("radio", { name: /Terceiros/ }).isDisabled(),
        "a classificação atual (Terceiros) não pode ser escolhida",
      );
      t.check(
        (await attr(modal.getByRole("radio", { name: /Frota própria/ }), "data-state")) === "checked",
        "Frota própria já vem marcada",
      );
      const reasonBox = modal.getByRole("textbox");
      const confirm = modal.getByRole("button", { name: "Reclassificar", exact: true });
      await reasonBox.fill("curto");
      t.check(await confirm.isDisabled(), "motivo com menos de 8 caracteres não deixa reclassificar");
      t.check((await textOf(modal)).includes("Mínimo de 8 caracteres (5/8)."), "a tela avisa o mínimo do motivo");
      await t.shot("reclassificar-motivo-curto", { page: manager });
      const reason = "Implemento locado em contrato de longo prazo, operação da casa";
      await reasonBox.fill(reason);
      t.check(!(await confirm.isDisabled()), "um motivo válido libera o botão");
      await t.shot("reclassificar-pronto", { page: manager });
      await confirm.click();
      await t.visible(manager.getByText("Frete reclassificado", { exact: true }), "aviso: Frete reclassificado");
      await until(t, () => fleetType("SFG7G77"), (value) => value === "propria", "banco: SFG7G77 agora é Frota própria");
      t.check(state("SFG7G77", "fleet_type_source") === "manual", "banco: classificação manual");
      t.check(state("SFG7G77", "fleet_type_reason") === reason, "banco: motivo gravado");
      const reclassified = timeline(manager).locator('[data-smartflow-event="frota.reclassificada"]');
      await t.visible(reclassified, "timeline: Frete reclassificado");
      const reclassText = await textOf(reclassified);
      t.check(
        reclassText.includes("Terceiros → Frota própria.") &&
          reclassText.includes(`Motivo: ${reason}.`) &&
          reclassText.includes("Gestor Serra Fiscal"),
        "timeline: de/para, motivo e quem reclassificou",
        reclassText,
      );
      await until(
        t,
        () => textOf(panel(manager).locator('[data-smartflow-fleet="propria"]')),
        (text) => text.includes(`Motivo: ${reason}`),
        "o detalhe mostra Frota própria e o motivo",
      );
      await shotPanel(t, manager, "reclassificado-timeline");
      await closeDialog(manager);
      await t.hidden(card(manager, "SFG7G77"), "SFG7G77 sai de Terceiros");

      await t.step("O quadro do operador acompanha sem recarregar");
      await t.hidden(card(operator, "SFG7G77"), "no quadro do operador, SFG7G77 sai de Terceiros sozinho");
      const moved = operator.locator('[data-smartflow-other-segment="propria"]');
      await t.visible(moved, "o aviso do operador mostra o SFG7G77 em Frota própria");
      await t.shot("operador-tempo-real-aviso", { page: operator });
      await moved.getByRole("button", { name: "Ver Frota própria" }).click();
      await t.visible(card(operator, "SFG7G77"), "o operador vê o SFG7G77 em Frota própria");
      t.check((await attr(card(operator, "SFG7G77"), "data-fleet-type")) === "propria", "card marcado como Frota própria");
      await t.shot("operador-tempo-real", { page: operator });

      await t.step("Arrastar o SFE5E55 para Documentação muda a etapa, não o tipo de frota");
      await segmentTab(manager, "propria").click();
      await searchFor(manager, "SFE5E55");
      await t.visible(card(manager, "SFE5E55"), "SFE5E55 no quadro da Frota própria");
      t.check((await attr(card(manager, "SFE5E55"), "data-macro-stage")) === "INDO_CARREGAR", "SFE5E55 está em Carregamento");
      t.check(docStatus("SFE5E55") === null, "banco: indo carregar, ainda sem microstatus");
      await drag(manager, card(manager, "SFE5E55"), column(manager, "AGUARDANDO_CTE"));
      const move = manager.getByRole("dialog").filter({ hasText: "Conciliação manual da etapa" });
      await t.visible(move, "o arraste abre a conciliação manual da etapa");
      await t.visible(move.getByText("Documentação", { exact: true }), "destino: Documentação");
      await chooseByLabel(manager, move, "Microetapa exata", "Carregado, aguardando nota");
      await chooseByLabel(manager, move, "Fonte da informação", "Ligação do motorista");
      await move
        .getByPlaceholder("Ex.: motorista informou a etapa por telefone")
        .fill("Motorista avisou que terminou de carregar");
      await t.shot("arrastar-para-documentacao", { page: manager });
      await move.getByRole("button", { name: "Confirmar movimentação" }).click();
      await until(
        t,
        () => attr(card(manager, "SFE5E55"), "data-macro-stage"),
        (value) => value === "AGUARDANDO_CTE",
        "SFE5E55 foi para Documentação",
      );
      t.check(stageOf("SFE5E55") === "AGUARDANDO_NOTA", "banco: etapa Carregado, aguardando nota");
      t.check((await attr(card(manager, "SFE5E55"), "data-fleet-type")) === "propria", "SFE5E55 continua em Frota própria");
      t.check(
        fleetType("SFE5E55") === "propria" && state("SFE5E55", "fleet_type_source") === "auto",
        "banco: o tipo de frota não mudou",
      );
      t.check(
        eventCount("SFE5E55", "frota.reclassificada") + eventCount("SFE5E55", "frota.recalculada") === 0,
        "banco: nenhuma troca de tipo registrada",
      );
      await t.shot("arrastar-nao-troca-tipo", { page: manager });

      await t.step("Ao entrar em Documentação, o SFE5E55 ganha o primeiro microstatus (D27)");
      await until(t, () => docStatus("SFE5E55"), (value) => value === "NFE_PENDENTE", "banco: Aguardando NF-e");
      t.check(
        sqlValue(
          `select actor_label from public.freight_document_events where freight_id = ${freightOf("SFE5E55")} and event_type = 'documentacao.iniciada';`,
        ) === "Gestor Serra Fiscal",
        "banco: a Documentação começou com a movimentação do gestor",
      );
      await openFreight(manager, "SFE5E55");
      await scrollToPanel(manager);
      await until(t, () => panelStatus(manager), (value) => value === "NFE_PENDENTE", "painel: Aguardando NF-e");
      const started = timeline(manager).locator('[data-smartflow-event="documentacao.iniciada"]');
      await t.visible(started, "timeline: Documentação iniciada");
      const startedText = await textOf(started);
      t.check(
        startedText.includes("O frete entrou em Documentação.") && startedText.includes("Gestor Serra Fiscal"),
        "timeline: quando e por quem o frete entrou em Documentação",
        startedText,
      );
      const first = await textOf(timeline(manager).locator('[data-smartflow-event="microstatus.alterado"]'));
      t.check(
        first.includes("Microstatus: Aguardando NF-e") && first.includes("Primeiro microstatus do frete."),
        "timeline: o primeiro microstatus vem depois da entrada em Documentação",
        first,
      );
      await shotPanel(t, manager, "documentacao-iniciada");
      await closeDialog(manager);
    },
  },
  {
    id: "coluna-documentacao",
    demands: ["02"],
    title: "Documentação substitui Aguardando CT-e/MDF-e; com o módulo desligado, o quadro é o de hoje",
    criteria: [
      "Coluna Documentação substitui a coluna anterior",
      "Não criar colunas separadas para CT-e, CIOT ou MDF-e",
      "Cards existentes continuam corretamente posicionados",
      "Microstatus é exibido no card/detalhe",
      "O histórico anterior é preservado",
      "Desligado, o TMS fica como hoje (decisão D2)",
    ],
    async run(t) {
      const historyBefore = count(
        `select count(*) from public.fleet_events where freight_id = ${freightOf("SFI9I99")};`,
      );
      setModule(false);
      const page = await t.open();
      await t.step("Módulo desligado: a Central de Fretes de hoje");
      await t.login("operador@smartflow.test");
      await openBoard(t, page);
      // O acesso ao modulo e lido ao abrir a tela; desligado nao ha sinal visual, so a ausencia.
      await pause(3000);
      t.check((await page.locator("[data-smartflow-segment]").count()) === 0, "sem as abas Frota própria e Terceiros");
      const classic = await columnLabels(page);
      t.check(
        classic === "Disponíveis | Carregamento | Aguardando CT-e/MDF-e | Descarga | Rota finalizada",
        "as colunas de hoje, com Aguardando CT-e/MDF-e",
        classic,
      );
      t.check((await page.locator("[data-smartflow-stream]").count()) === 0, "nenhum card com as frentes documentais");
      t.check(
        (await page.locator("[data-freight-card][data-fleet-type]").count()) === 0,
        "nenhum card de frete classificado por tipo de frota",
      );
      await t.shot("desligado-quadro");
      await searchFor(page, "SFJ0J00");
      await t.visible(card(page, "SFJ0J00"), "SFJ0J00 no quadro");
      t.check(
        (await attr(card(page, "SFJ0J00"), "data-macro-stage")) === "INDO_CARREGAR",
        "SFJ0J00 (carregado, aguardando nota) em Carregamento, como hoje",
      );
      await searchFor(page, "TRC4D44");
      await t.visible(card(page, "TRC4D44"), "TRC4D44 (terceiro) no mesmo quadro, como hoje");
      await openFreight(page, "SFI9I99");
      t.check((await attr(card(page, "SFI9I99"), "data-macro-stage")) === "AGUARDANDO_CTE", "SFI9I99 em Aguardando CT-e/MDF-e");
      await t.visible(
        dialog(page).getByText("Enviar CT-e/MDF-e", { exact: true }),
        "o detalhe de hoje: a etapa Enviar CT-e/MDF-e",
      );
      await pause(800);
      t.check(
        (await page.getByRole("heading", { name: "Documentação SmartFlow" }).count()) === 0,
        "o detalhe não tem o painel do SmartFlow",
      );
      await t.shot("desligado-detalhe");
      await closeDialog(page);
      await searchFor(page, "");
      await page.getByRole("button", { name: "Tabela", exact: true }).click();
      await page.locator("[data-freight-row]").first().waitFor();
      t.check(
        (await page.getByRole("columnheader", { name: "Documentação" }).count()) === 0,
        "a tabela não tem a coluna Documentação",
      );
      const rows = await platesOf(page, "data-freight-row");
      t.check(
        [...OWN, ...THIRD, "SFA1A11"].every((plate) => rows.includes(plate)),
        "próprios e terceiros juntos na mesma tabela, como hoje",
        rows,
      );
      await t.shot("desligado-tabela");
      await page.getByRole("button", { name: "Pipeline", exact: true }).click();

      await t.step("Liga o módulo: Documentação no lugar de Aguardando CT-e/MDF-e");
      setModule(true);
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitSmartflow(t, page);
      const columns = await columnLabels(page);
      t.check(
        columns === "Disponíveis | Carregamento | Documentação | Descarga | Rota finalizada",
        "cinco colunas: Documentação no lugar da anterior e nenhuma coluna de CT-e, CIOT ou MDF-e",
        columns,
      );
      await t.shot("ligado-quadro");
      await searchFor(page, "SFJ0J00");
      await t.visible(card(page, "SFJ0J00"), "SFJ0J00 no quadro");
      await until(
        t,
        () => attr(card(page, "SFJ0J00"), "data-macro-stage"),
        (value) => value === "AGUARDANDO_CTE",
        "SFJ0J00 (carregado, aguardando nota) passa para Documentação (decisão D4)",
      );
      t.check((await textOf(card(page, "SFJ0J00"))).includes("Aguardando NF-e"), "card do SFJ0J00: Aguardando NF-e");
      await searchFor(page, "SFA1A11");
      await t.visible(card(page, "SFA1A11"), "SFA1A11 no quadro");
      t.check((await attr(card(page, "SFA1A11"), "data-macro-stage")) === "INDO_CARREGAR", "SFA1A11 continua em Carregamento");
      await searchFor(page, "SFI9I99");
      await t.visible(card(page, "SFI9I99"), "SFI9I99 no quadro");
      t.check(
        (await attr(card(page, "SFI9I99"), "data-macro-stage")) === "AGUARDANDO_CTE",
        "SFI9I99 continua na coluna dos documentos",
      );
      t.check((await textOf(card(page, "SFI9I99"))).includes("CT-e pendente"), "card do SFI9I99: CT-e pendente");
      t.check(
        (await attr(card(page, "SFI9I99").locator('[data-smartflow-stream="nfe"]'), "data-smartflow-stream-status")) ===
          "aprovada",
        "frente NF-e do SFI9I99 aprovada (a nota de antes do módulo)",
      );
      await t.shot("ligado-card");

      await t.step("Detalhe: painel documental e o histórico de antes");
      await openFreight(page, "SFI9I99");
      await t.visible(
        dialog(page).getByText("Enviar CT-e/MDF-e", { exact: true }),
        "a etapa de hoje continua no detalhe, acima do painel",
      );
      await scrollToPanel(page);
      await until(t, () => panelStatus(page), (value) => value === "CTE_PENDENTE", "painel: CT-e pendente");
      const start = timeline(page).locator('[data-smartflow-event="documentacao.iniciada"]');
      await t.visible(start, "timeline: Documentação iniciada");
      const startText = await textOf(start);
      t.check(startText.includes("Ativação do SmartFlow"), "a carga inicial sai em nome da Ativação do SmartFlow", startText);
      await t.visible(
        timeline(page).locator('[data-smartflow-event="nfe.aprovada"]'),
        "timeline: NF-e aprovada (a nota anexada antes do módulo)",
      );
      await shotPanel(t, page, "ligado-detalhe");
      await closeDialog(page);
      const historyAfter = count(
        `select count(*) from public.fleet_events where freight_id = ${freightOf("SFI9I99")};`,
      );
      t.check(historyBefore > 0 && historyAfter >= historyBefore, "banco: os eventos de antes continuam", {
        historyBefore,
        historyAfter,
      });

      await t.step("Terceiros: frete de antes com a NF-e em conferência e frete em descarga");
      await segmentTab(page, "terceiros").click();
      await searchFor(page, "TRC4D44");
      await t.visible(card(page, "TRC4D44"), "TRC4D44 em Terceiros");
      t.check((await attr(card(page, "TRC4D44"), "data-macro-stage")) === "AGUARDANDO_CTE", "TRC4D44 em Documentação");
      t.check((await textOf(card(page, "TRC4D44"))).includes("NF-e em conferência"), "card do TRC4D44: NF-e em conferência");
      await t.shot("ligado-terceiros");
      await searchFor(page, "SFH8H88");
      await t.visible(card(page, "SFH8H88"), "SFH8H88 em Terceiros");
      t.check((await attr(card(page, "SFH8H88"), "data-macro-stage")) === "EM_ROTA_ENTREGA", "SFH8H88 continua em Descarga");
      t.check(
        (await card(page, "SFH8H88").locator("[data-smartflow-stream]").count()) === 0,
        "fora de Documentação, o card não mostra as frentes",
      );
    },
  },
  {
    id: "microstatus-nfe-pela-tela",
    demands: ["03", "43"],
    title: "Anexar, reprovar, reenviar e aprovar a NF-e pela tela atualiza o microstatus na hora",
    criteria: [
      "Cada ação atualiza o microstatus correto",
      "Erros não movem o card para a próxima macroetapa",
      "Histórico registra as mudanças",
      "O card permanece na mesma macroetapa",
    ],
    async run(t) {
      const page = await t.open();
      await t.step("SFB2B22 carregado, aguardando a NF-e");
      await t.login("operador@smartflow.test");
      await openBoard(t, page);
      await waitSmartflow(t, page);
      await openFreight(page, "SFB2B22");
      t.check((await textOf(card(page, "SFB2B22"))).includes("Aguardando NF-e"), "card: Aguardando NF-e");
      await scrollToPanel(page);
      await until(t, () => panelStatus(page), (value) => value === "NFE_PENDENTE", "painel: Aguardando NF-e");
      await shotPanel(t, page, "aguardando-nfe");

      // Onda 3: com o SmartFlow ligado, a nota e anexada, reprovada (com motivo) e aprovada na secao
      // Notas fiscais do painel; o bloco da etapa so aponta para ela.
      await t.visible(dialog(page).locator('[data-smartflow-note-pointer="pendente"]'), "etapa aponta para a seção Notas fiscais");
      await t.step("O operador anexa a nota pela tela");
      await attachNfeFile(page, pdf("nf-sfb2b22.pdf"));
      await until(t, () => panelStatus(page), (value) => value === "NFE_EM_CONFERENCIA", "painel: NF-e em conferência, sem recarregar");
      t.check(docStatus("SFB2B22") === "NFE_EM_CONFERENCIA", "banco: NFE_EM_CONFERENCIA");
      await t.visible(timeline(page).locator('[data-smartflow-event="nfe.em_conferencia"]'), "timeline: NF-e em conferência");
      await shotPanel(t, page, "nfe-em-conferencia");

      await t.step("O operador reprova a nota, com o motivo");
      await nfeWithReason(page, nfeCurrent(page, "em_conferencia"), "reject", "Foto ilegível, sem a chave de acesso");
      await until(t, () => panelStatus(page), (value) => value === "NFE_REPROVADA", "painel: NF-e reprovada");
      await t.visible(timeline(page).locator('[data-smartflow-event="nfe.reprovada"]'), "timeline: NF-e reprovada");
      await shotPanel(t, page, "nfe-reprovada");
      await closeDialog(page);
      await until(t, () => textOf(card(page, "SFB2B22")), (text) => text.includes("NF-e reprovada"), "card: NF-e reprovada");
      t.check(
        (await attr(card(page, "SFB2B22"), "data-macro-stage")) === "AGUARDANDO_CTE",
        "com a nota reprovada, o card continua em Documentação",
      );
      await t.shot("card-nfe-reprovada");

      await t.step("Uma nota nova substitui a reprovada");
      await openFreight(page, "SFB2B22");
      await attachNfeFile(page, pdf("nf-sfb2b22-correta.pdf"), {
        from: nfeCurrent(page, "reprovada"),
        key: nfeKey({ uf: "35", taxId: "44555666000181", number: 4521 }),
      });
      await until(t, () => panelStatus(page), (value) => value === "NFE_EM_CONFERENCIA", "painel: a nota nova em conferência");
      await until(
        t,
        () => textOf(timeline(page).locator('[data-smartflow-event="nfe.em_conferencia"]')),
        (text) => text.includes("Substitui a NF-e reprovada."),
        "timeline: a nota nova substitui a reprovada",
      );
      const nfeTotal = count(
        `select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf("SFB2B22")} and doc_type = 'nfe';`,
      );
      t.check(nfeTotal === 2, "banco: duas NF-e no frete (a reprovada continua guardada)", nfeTotal);
      t.check(
        count(
          `select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf("SFB2B22")} and replaces_document_id is not null;`,
        ) === 1,
        "banco: a nota nova aponta a reprovada",
      );
      await shotPanel(t, page, "nfe-substituida");

      await t.step("O operador aprova: a próxima pendência é o CT-e");
      await approveNfe(page, nfeCurrent(page, "em_conferencia"));
      await until(t, () => panelStatus(page), (value) => value === "CTE_PENDENTE", "painel: CT-e pendente");
      await until(t, () => textOf(streamCard(page, "nfe")), (text) => text.includes("Aprovada"), "frente NF-e: Aprovada");
      const approved = timeline(page).locator('[data-smartflow-event="nfe.aprovada"]');
      await t.visible(approved, "timeline: NF-e aprovada");
      const approvedText = await textOf(approved);
      t.check(approvedText.includes("Operador Serra Fiscal"), "timeline: quem aprovou", approvedText);
      await shotPanel(t, page, "nfe-aprovada-cte-pendente");
      await closeDialog(page);
      await until(t, () => textOf(card(page, "SFB2B22")), (text) => text.includes("CT-e pendente"), "card: CT-e pendente");
      t.check(
        (await attr(card(page, "SFB2B22").locator('[data-smartflow-stream="nfe"]'), "data-smartflow-stream-status")) ===
          "aprovada",
        "card: frente NF-e aprovada",
      );
      t.check((await attr(card(page, "SFB2B22"), "data-macro-stage")) === "AGUARDANDO_CTE", "o card continua em Documentação");
      t.check(stageOf("SFB2B22") === "NOTA_APROVADA_AG_CTE", "banco: etapa Nota aprovada, aguardando CT-e (como hoje)");
      await t.shot("card-cte-pendente");
    },
  },
  {
    id: "documentos-fiscais-e-erros",
    demands: ["03", "04", "43", "44"],
    title: "CT-e, CIOT e MDF-e (simulados) atualizam o microstatus; rejeição não move o card nem apaga o histórico",
    criteria: [
      "Documentos ficam associados ao frete correto",
      "Status, identificadores e eventos permanecem disponíveis no detalhe",
      "Uma falha de integração não apaga histórico anterior",
      "Erros não movem o card para a próxima macroetapa",
      "O operador consegue identificar a pendência sem abrir integrações externas",
      "Não duplicar dados comuns da operação desnecessariamente",
      "Timeline ordena os eventos; erro de negócio separado do técnico; a falha se liga ao frete",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const stageBefore = stageOf(plate);
      const page = await t.open();
      await t.login("operador@smartflow.test");
      await openBoard(t, page);
      await waitSmartflow(t, page);
      await openFreight(page, plate);
      await scrollToPanel(page);

      const reach = async (code, label, shot) => {
        await until(t, () => panelStatus(page), (value) => value === code, `painel: ${label}`);
        t.check(docStatus(plate) === code, `banco: ${code}`);
        t.check(stageOf(plate) === stageBefore, `a etapa do frete não mudou (${stageBefore})`);
        if (shot) await shotPanel(t, page, shot);
      };

      await t.step("Simulador Focus NF: CT-e enviado para autorização");
      t.check(!fleetLocked(plate), "antes do CT-e, o tipo de frota ainda segue os cadastros");
      t.check(
        (await panel(page).locator("[data-smartflow-fleet-lock]").count()) === 0,
        "sem envio, o painel não fala em trava",
      );
      simulate("Simulador Focus NF", insertFiscal(plate, "cte", "processando", "CTE", 1));
      await reach("CTE_PROCESSANDO", "CT-e processando", "cte-processando");
      t.check(fleetLocked(plate), "banco: o primeiro envio do CT-e trava o tipo de frota (D3)");
      await t.visible(
        panel(page).locator("[data-smartflow-fleet-lock]"),
        "o painel explica por que o tipo de frota não segue mais os cadastros",
      );

      await t.step("Simulador Focus NF: a SEFAZ rejeita o CT-e (539, duplicidade)");
      const correlation = "5f000000-0000-4000-9000-000000000539";
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "CTE",
          1,
          "status = 'rejeitado', last_error_code = '539', last_error_kind = 'negocio', last_error_message = 'Rejeição: Duplicidade de CT-e [nRec:351000000099887]'",
        ),
        { correlationId: correlation },
      );
      await reach("CTE_REJEITADO", "CT-e rejeitado");
      const rejectedCte = await until(
        t,
        () => textOf(streamCard(page, "cte")),
        (text) => text.includes("539: Rejeição: Duplicidade de CT-e"),
        "a frente CT-e mostra o código e o motivo da SEFAZ",
      );
      t.check(
        String(rejectedCte).includes("Enviado em") && !String(rejectedCte).includes("Emitido em"),
        "CT-e rejeitado não aparece como emitido: a data é a do envio",
        rejectedCte,
      );
      await t.visible(
        panel(page).getByText("CT-e rejeitado: corrija o motivo informado e envie de novo."),
        "o painel diz o que fazer, sem abrir a Focus NF",
      );
      const rejected = timeline(page).locator('[data-smartflow-event="cte.rejeitado"]');
      await t.visible(rejected, "timeline: CT-e rejeitado");
      const rejectedText = await textOf(rejected);
      t.check(
        rejectedText.includes("Rejeição: Duplicidade de CT-e") && rejectedText.includes("Código 539 (erro de negócio)."),
        "timeline: mensagem, código e tipo do erro",
        rejectedText,
      );
      t.check(
        count(
          `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)} and event_type = 'cte.rejeitado' and correlation_id = '${correlation}';`,
        ) === 1,
        "banco: a falha fica ligada ao frete e ao identificador da chamada (correlation id)",
      );
      await shotPanel(t, page, "cte-rejeitado");
      await closeDialog(page);
      t.check(
        (await attr(card(page, plate), "data-macro-stage")) === "AGUARDANDO_CTE",
        "com o CT-e rejeitado, o card continua em Documentação",
      );
      t.check((await textOf(card(page, plate))).includes("CT-e rejeitado"), "card: CT-e rejeitado");
      await t.shot("card-cte-rejeitado");
      await openFreight(page, plate);
      await scrollToPanel(page);

      await t.step("Simulador Focus NF: nova tentativa, autorizada");
      // D46 (Onda 4): o reenvio de um CT-e rejeitado usa o mesmo documento e a mesma referencia,
      // como smartflow_cte_begin faz; o banco recusa um segundo CT-e aberto no frete.
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "CTE",
          1,
          "status = 'processando', issued_at = clock_timestamp(), last_error_code = null, last_error_message = null, last_error_kind = null",
        ),
      );
      await reach("CTE_PROCESSANDO", "CT-e reenviado, processando");
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "CTE",
          1,
          `status = 'autorizado', number = '1301', series = '1', access_key = ${key("57", 1301, "4")}, protocol = '135260000001301', authorized_at = clock_timestamp(), xml_storage_path = 'fixture/cte-1301.xml', pdf_storage_path = 'fixture/dacte-1301.pdf'`,
        ),
      );
      await reach("CIOT_PENDENTE", "CIOT pendente (CT-e autorizado)");
      const cteText = await until(
        t,
        () => textOf(streamCard(page, "cte")),
        (text) => text.includes("Nº 1301"),
        "a frente CT-e mostra o documento autorizado",
      );
      for (const [needed, what] of [
        ["Autorizado", "status"],
        ["Nº 1301 · série 1", "número e série"],
        ["3526 1211 2223 3300 0181 5700 1000 0013 0110 0001 3014", "chave de acesso em blocos"],
        ["Protocolo 135260000001301", "protocolo"],
        ["Emitido em", "data de emissão"],
        ["Autorizado em", "data de autorização"],
        ["XML e PDF guardados", "XML e PDF"],
        ["Focus NF · homologação", "fornecedor e ambiente"],
        ["Ref. CTE", "referência interna"],
      ]) {
        t.check(String(cteText).includes(needed), `frente CT-e: ${what}`, needed);
      }
      t.check(
        count(
          `select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf(plate)} and doc_type = 'cte';`,
        ) === 1,
        "banco: o reenvio usou o mesmo CT-e, sem documento novo (D46)",
      );
      t.check(eventCount(plate, "cte.processando") === 2, "banco: os dois envios do CT-e ficam no histórico");
      t.check(eventCount(plate, "cte.rejeitado") === 1, "banco: a rejeição continua no histórico depois da autorização");
      await shotPanel(t, page, "cte-autorizado-ciot-pendente");

      await t.step("Simulador ANTT: CIOT gerado");
      simulate("Simulador ANTT", insertFiscal(plate, "ciot", "processando", "CIOT", 1, { provider: "antt" }));
      await reach("CIOT_PROCESSANDO", "CIOT processando");
      simulate(
        "Simulador ANTT",
        updateFiscal(
          plate,
          "CIOT",
          1,
          "status = 'gerado', ciot_code = '260000013010', protocol = 'ANTT2612001301', authorized_at = clock_timestamp()",
        ),
      );
      await reach("MDFE_PENDENTE", "MDF-e pendente (CIOT gerado)");
      const ciotText = await until(
        t,
        () => textOf(streamCard(page, "ciot")),
        (text) => text.includes("CIOT 260000013010"),
        "a frente CIOT mostra o código do CIOT",
      );
      t.check(
        String(ciotText).includes("ANTT · homologação") && String(ciotText).includes("Gerado em"),
        "frente CIOT: fornecedor, ambiente e data",
        ciotText,
      );
      await shotPanel(t, page, "ciot-gerado-mdfe-pendente");

      await t.step("Simulador Focus NF: MDF-e rejeitado (erro técnico) e depois autorizado");
      simulate("Simulador Focus NF", insertFiscal(plate, "mdfe", "processando", "MDFE", 1));
      await reach("MDFE_PROCESSANDO", "MDF-e processando");
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "MDFE",
          1,
          "status = 'rejeitado', last_error_code = '999', last_error_kind = 'tecnico', last_error_message = 'Rejeição: Erro não catalogado (SEFAZ fora do ar)'",
        ),
      );
      await reach("MDFE_REJEITADO", "MDF-e rejeitado", "mdfe-rejeitado");
      // D71 (Onda 6): um MDF-e aberto por frete; a nova tentativa reaproveita o documento rejeitado
      // e a mesma referencia, nao cria outro.
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "MDFE",
          1,
          "status = 'processando', last_error_code = null, last_error_kind = null, last_error_message = null",
        ),
      );
      simulate(
        "Simulador Focus NF",
        updateFiscal(
          plate,
          "MDFE",
          1,
          `status = 'autorizado', number = '330', series = '1', access_key = ${key("58", 330, "2")}, protocol = '935260000000330', authorized_at = clock_timestamp()`,
        ),
      );
      await reach("AGUARDANDO_MOTORISTA", "documentos prontos, aguardando a confirmação do motorista", "documentos-prontos");
      await closeDialog(page);
      await until(
        t,
        () => textOf(card(page, plate)),
        (text) => text.includes("Confirmação pendente"),
        "card: Confirmação pendente (do motorista)",
      );
      t.check(
        (await attr(card(page, plate), "data-smartflow-doc")) === "AGUARDANDO_MOTORISTA",
        "card: o selo é o microstatus do SmartFlow, não o rótulo da etapa",
      );
      const badge = await card(page, plate).getByText("Confirmação pendente", { exact: true }).boundingBox();
      t.check(Boolean(badge) && badge.height < 20, "o selo do card cabe numa linha", badge);
      await t.shot("card-confirmacao-motorista");
      await openFreight(page, plate);
      await scrollToPanel(page);

      await t.step("O motorista confirma (simulação do App Motorista, Onda 7)");
      simulateDriver("Felipe Nunes", plate);
      await reach("DOCUMENTACAO_CONCLUIDA", "Documentação concluída");
      const streams = await panel(page).locator("[data-smartflow-stream-card]").count();
      t.check(streams === 5, "cinco frentes no detalhe: NF-e, CT-e, CIOT, MDF-e e motorista", streams);
      await until(
        t,
        () => textOf(streamCard(page, "motorista")),
        (text) => text.includes("Confirmado em"),
        "frente do motorista: confirmado, com data e hora",
      );
      await shotPanel(t, page, "documentacao-concluida");

      await t.step("A timeline guarda tudo, em ordem, com quem fez");
      const events = (await timeline(page).locator("li").allTextContents()).map((text) => text.replace(/\s+/g, " "));
      const joined = events.join("\n");
      for (const needed of [
        "CT-e enviado para autorização",
        "CT-e rejeitado",
        "CT-e autorizado",
        "CIOT enviado à ANTT",
        "CIOT gerado",
        "MDF-e rejeitado",
        "Código 999 (erro técnico).",
        "MDF-e autorizado",
        "Microstatus: Documentação concluída",
        "Integração Simulador Focus NF",
        "Integração Simulador ANTT",
        "Motorista Felipe Nunes",
      ]) {
        t.check(joined.includes(needed), `timeline tem "${needed}"`);
      }
      const times = await timeline(page)
        .locator("time")
        .evaluateAll((nodes) => nodes.map((node) => Date.parse(node.getAttribute("datetime") ?? "")));
      t.check(
        times.length > 10 && times.every((value, index) => index === 0 || value <= times[index - 1]),
        "timeline do mais novo para o mais antigo",
        times.length,
      );
      await scrollToPanel(page);
      await timeline(page).evaluate((node) => node.scrollTo(0, 0));
      await t.shot("timeline");

      const fiscal = count(`select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf(plate)};`);
      // O CT-e rejeitado e reenviado continua um documento so (D46), e o MDF-e tambem (D71, Onda 6).
      t.check(fiscal === 4, "banco: 4 documentos no frete certo (NF-e, CT-e, CIOT, MDF-e)", fiscal);
      const duplicated = sqlValue(
        `select string_agg(column_name, ',') from information_schema.columns
         where table_schema = 'public' and table_name = 'freight_fiscal_documents'
           and column_name in ('vehicle_id', 'driver_id', 'trailer_id', 'sender_id', 'recipient_id',
             'product_id', 'freight_value', 'plate', 'origin', 'destination');`,
      );
      t.check(
        duplicated === null,
        "banco: o documento aponta o frete, sem copiar veículo, motorista, remetente ou valor",
        duplicated,
      );
      await closeDialog(page);
      await until(
        t,
        () => textOf(card(page, plate)),
        (text) => text.includes("Documentação concluída"),
        "card: Documentação concluída",
      );
      await t.shot("card-documentacao-concluida");
    },
  },
  {
    id: "historico-e-permissoes",
    demands: ["01", "43"],
    title: "Leitura vê a timeline; encerrar o frete leva a classificação ao histórico e nada se apaga",
    criteria: [
      "A classificação permanece vinculada ao histórico do frete",
      "Usuário autorizado consulta o histórico",
      "Histórico não pode ser alterado pelo operador comum (nem pelo banco)",
    ],
    async run(t) {
      const viewer = await t.open({ name: "leitura" });
      await t.step("Perfil Leitura: vê documentos e timeline, sem ações");
      await t.login("leitura@smartflow.test", { page: viewer });
      await openBoard(t, viewer, "?frota=terceiros");
      await waitSmartflow(t, viewer);
      await openFreight(viewer, "TRC4D44");
      await scrollToPanel(viewer);
      await t.visible(timeline(viewer).locator("li"), "o perfil Leitura vê a timeline");
      t.check(
        (await panel(viewer).getByRole("button", { name: "Reclassificar" }).count()) === 0,
        "o perfil Leitura não vê Reclassificar",
      );
      await shotPanel(t, viewer, "leitura-timeline");
      await closeDialog(viewer);

      const plate = "SFH8H88";
      const freightId = sqlValue(`select current_freight_id from public.vehicles where plate = '${plate}';`);
      const eventsBefore = eventCount(plate);
      const manager = await t.open({ name: "gestor" });
      await t.step("O gestor encerra o SFH8H88 (motorista de terceiro) arrastando para Disponíveis");
      await t.login("gestor@smartflow.test", { page: manager });
      await openBoard(t, manager, "?frota=terceiros");
      await waitSmartflow(t, manager);
      await searchFor(manager, plate);
      await t.visible(card(manager, plate), "SFH8H88 em Descarga, em Terceiros");
      await drag(manager, card(manager, plate), column(manager, "DISPONIVEIS"));
      const close = manager.getByRole("dialog").filter({ hasText: `Encerrar frete - ${plate}` });
      await t.visible(close, "arrastar para Disponíveis abre Encerrar frete");
      await t.shot("encerrar-frete", { page: manager });
      await close.getByRole("button", { name: "Arquivar e disponibilizar" }).click();
      await until(
        t,
        () => sqlValue(`select fleet_type from public.freight_history where freight_id = '${freightId}';`),
        (value) => value === "terceiro",
        "banco: o histórico do frete guarda a classificação Terceiros",
      );
      await t.visible(availableCard(manager, plate), "SFH8H88 volta como disponível em Terceiros (motorista de terceiro)");
      t.check((await attr(availableCard(manager, plate), "data-fleet-type")) === "terceiro", "disponível marcado como terceiro");
      const eventsAfter = count(`select count(*) from public.freight_document_events where freight_id = '${freightId}';`);
      t.check(eventsAfter >= eventsBefore && eventsBefore > 0, "banco: a timeline do frete encerrado continua inteira", {
        eventsBefore,
        eventsAfter,
      });
      await t.shot("encerrado-disponivel", { page: manager });

      await t.step("Nem o banco altera ou apaga a timeline");
      const blockedBy = (query) => {
        try {
          sql(query);
          return "passou";
        } catch (error) {
          return String(error.stderr ?? error.message);
        }
      };
      const deleted = blockedBy(`delete from public.freight_document_events where freight_id = '${freightId}';`);
      t.check(deleted.includes("SMARTFLOW_HISTORY_IMMUTABLE"), "apagar evento: bloqueado", deleted.slice(0, 160));
      const changed = blockedBy(
        `update public.freight_document_events set message = 'alterado' where freight_id = '${freightId}';`,
      );
      t.check(changed.includes("SMARTFLOW_HISTORY_IMMUTABLE"), "alterar evento: bloqueado", changed.slice(0, 160));
      t.check(
        count(`select count(*) from public.freight_document_events where freight_id = '${freightId}';`) === eventsAfter,
        "banco: nenhum evento sumiu",
      );
    },
  },
  {
    id: "celular-e-tema-escuro",
    demands: ["01", "02", "03"],
    title: "Abas, cards, detalhe e reclassificação no celular e no tema escuro",
    criteria: ["No celular a tela se recompõe, sem rolagem lateral", "Claro e escuro seguem a identidade FrotaK"],
    async run(t) {
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.step("Celular: abas de tipo de frota e quadro");
      await t.login("gestor@smartflow.test", { page: phone });
      await openBoard(t, phone);
      await waitSmartflow(t, phone);
      await t.shot("celular-quadro", { page: phone });
      const tabs = await phone.locator('[aria-label="Tipo de frota"]').boundingBox();
      t.check(tabs && tabs.x >= 0 && tabs.x + tabs.width <= 390, "as abas cabem na largura do celular", tabs);
      const boardWidth = await phone.evaluate(() => document.documentElement.scrollWidth);
      t.check(boardWidth <= 390, "o quadro não rola para o lado", boardWidth);
      await column(phone, "AGUARDANDO_CTE").scrollIntoViewIfNeeded();
      await t.shot("celular-documentacao", { page: phone });

      await t.step("Celular: detalhe com o painel documental");
      await openFreight(phone, "SFD4D44");
      await shotPanel(t, phone, "celular-painel");
      await timeline(phone).scrollIntoViewIfNeeded();
      await t.shot("celular-timeline", { page: phone });
      const detailWidth = await phone.evaluate(() => document.documentElement.scrollWidth);
      t.check(detailWidth <= 390, "o detalhe não rola para o lado", detailWidth);

      await t.step("Celular: diálogo de reclassificação");
      await panel(phone).getByRole("button", { name: "Reclassificar" }).click();
      const modal = reclassifyModal(phone);
      await modal.waitFor();
      await t.visible(
        modal.getByText("Este frete já enviou CT-e, CIOT ou MDF-e.", { exact: false }),
        "frete com CT-e enviado (rejeitado): o diálogo avisa que esses documentos não mudam",
      );
      t.check(
        (await modal.getByText("documento emitido", { exact: false }).count()) === 0,
        "o diálogo não chama de emitido um CT-e que só foi enviado",
      );
      await t.shot("celular-reclassificar", { page: phone });
      await modal.getByRole("button", { name: "Cancelar" }).click();
      t.check(fleetType("SFD4D44") === "propria", "cancelar não muda nada");

      const dark = await t.open({ dark: true, name: "escuro" });
      await t.step("Tema escuro: quadro e painel");
      await t.login("operador@smartflow.test", { page: dark });
      await openBoard(t, dark);
      await waitSmartflow(t, dark);
      t.check(
        await dark.evaluate(() => document.documentElement.classList.contains("dark")),
        "o TMS abriu no tema escuro",
      );
      await t.shot("escuro-quadro", { page: dark });
      await openFreight(dark, "SFD4D44");
      await shotPanel(t, dark, "escuro-painel");
    },
  },
];
