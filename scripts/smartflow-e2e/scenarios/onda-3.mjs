// Onda 3 do SmartFlow documental: demandas 08 (receber e vincular a NF-e), 09 (aprovar ou reprovar
// com motivo, reenvio com historico) e 10 (dados do CT-e, CIOT e MDF-e com AUTO, MANUAL e
// OVERRIDE, sem mexer no cadastro mestre).
//
// Dados: fixtures/onda-1.sql, fixtures/onda-2.sql e fixtures/onda-3.sql, no setup depois do
// stack.sh reset. As NF-e (XML, PDF e foto) entram pela tela; o reenvio do motorista entra pelo App
// Motorista de verdade, com um login criado so neste banco descartavel.
//
// NF-e de teste: XML no leiaute 4.00 com a chave e o digito verificador certos (nfe-fixture.mjs).
// Dados FICTICIOS, sem valor fiscal.
import fs from "node:fs";
import path from "node:path";
import { apiUrl, clientUrl, password } from "../config.mjs";
import { samplePdf, sql, sqlValue, stackKeys } from "../lib.mjs";
import { buildNfeXml, nfeKey } from "../nfe-fixture.mjs";
import { prepare as prepareOnda2, setup as setupOnda2 } from "./onda-2.mjs";
import {
  attachNfeFile,
  approveNfe,
  attr,
  card,
  chooseNfeFile,
  closeDialog,
  dialog,
  dismissToasts,
  expectToast,
  fitsWidth,
  nfeAction,
  nfeCurrent,
  nfeDialog,
  nfeSection,
  nfeWithReason,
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

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

// Cadastros do fixture (fixtures/onda-1.sql).
const RECIPIENT_PILAR = "5f000000-0000-4000-8200-000000000001";
const DRIVER_TRC = "5f000000-0000-4000-8400-000000000003";
// Login do motorista do TRC4D44 no App Motorista (telefone vira o e-mail tecnico do app).
const DRIVER_PHONE = "11988887777";

// Partes das NF-e de teste: as mesmas dos cadastros do fixture.
const MINERADORA = {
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
const CERAMICA = {
  taxId: "77888999000181",
  name: "Ceramica Horizonte Ltda",
  municipalityCode: "3170206",
  municipalityName: "Uberlandia",
  uf: "MG",
};
const PILAR = {
  taxId: "32165498000139",
  name: "Construtora Pilar Ltda",
  municipalityCode: "4106902",
  municipalityName: "Curitiba",
  uf: "PR",
};
const LITORAL = {
  taxId: "96385274000115",
  name: "Distribuidora Litoral Ltda",
  municipalityCode: "3548500",
  municipalityName: "Santos",
  uf: "SP",
};
const CARRIER = { taxId: "11222333000181", name: "Transportes Serra Fiscal Ltda" };

const KEY_4521 = nfeKey({ uf: "35", taxId: MINERADORA.taxId, number: 4521 });
const KEY_8812 = nfeKey({ uf: "31", taxId: CERAMICA.taxId, number: 8812 });
const KEY_6120 = nfeKey({ uf: "35", taxId: MINERADORA.taxId, number: 6120 });
const wrongDigit = (key) => key.slice(0, 43) + String((Number(key.slice(43)) + 1) % 10);

export async function setup() {
  await setupOnda2();
  sql(fs.readFileSync(path.join(import.meta.dirname, "..", "fixtures", "onda-3.sql"), "utf8"));
  console.log("    · endereço fiscal do remetente e alíquota do SFI9I99 (onda-3.sql)");
}

/** Antes de cada cenario: modulo ligado e a configuracao fiscal que o Central faria (Onda 2). */
export async function prepare(id) {
  await prepareOnda2(id);
}

// ------------------------------------------------------------------ banco

const stageOf = (plate) =>
  sqlValue(`select freight_stage from public.vehicles where plate = '${plate}';`);
const docStatus = (plate) =>
  sqlValue(`select doc_status from public.freight_smartflow where freight_id = ${freightOf(plate)};`);
const count = (query) => Number(sqlValue(query));
const nfeCount = (plate) =>
  count(
    `select count(*) from public.freight_fiscal_documents where freight_id = ${freightOf(plate)} and doc_type = 'nfe';`,
  );
/** Arquivos de nota do frete no armazenamento (o que a tela enviou e nao apagou). */
const storedNotes = (plate) =>
  count(
    `select count(*) from storage.objects where bucket_id = 'freight-documents'
     and name like (${TENANT})::text || '/' || (${freightOf(plate)})::text || '/nota_fiscal/%';`,
  );
const nfeByNumber = (plate, number, columns) =>
  sql(
    `select ${columns} from public.freight_fiscal_documents
     where freight_id = ${freightOf(plate)} and doc_type = 'nfe' and number = '${number}'
     order by created_at desc limit 1;`,
  )[0] ?? [];
const userId = (email) => sqlValue(`select id from auth.users where email = '${email}';`);

function setModule(code, enabled) {
  sql(`select public.master_set_tenant_module(${TENANT}, '${code}', ${enabled}, '${PLATFORM}');`);
}

/**
 * Login do motorista do TRC4D44 no App Motorista: usuario no Auth do banco local (API de admin, como
 * o cadastro de acesso do TMS faz), ligado ao motorista, e o modulo do app ligado para o cliente.
 */
async function ensureDriverLogin() {
  const email = `55${DRIVER_PHONE}@driver.frotak.local`;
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
  sql(`update public.drivers set auth_user_id = '${id}' where id = '${DRIVER_TRC}';`);
  setModule("driver_app", true);
}

// ------------------------------------------------------------------ tela

const panelStatus = (page) =>
  attr(panel(page).locator("[data-smartflow-status]"), "data-smartflow-status");
const uploadError = (page) => nfeSection(page).locator("[data-nfe-upload-error]");
const sendButton = (page) => nfeSection(page).locator("[data-nfe-send]");
/** Card da NF-e em uso (ou reprovada sem substituta) pelo numero. */
const nfeCard = (page, number) =>
  nfeSection(page)
    .locator('[data-nfe-id][data-nfe-replaced="false"]')
    .filter({ hasText: `NF-e ${number} ·` });
const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();
const pointer = (page, status) =>
  dialog(page).locator(`[data-smartflow-note-pointer${status ? `="${status}"` : ""}]`);

const drafts = (page) => page.locator("[data-smartflow-drafts]");
const draftPanel = (page, doc) => drafts(page).locator(`[data-draft-panel="${doc}"]`);
const draftField = (page, doc, key) => draftPanel(page, doc).locator(`[data-draft-field="${key}"]`);
const draftValue = (page, doc, key) =>
  textOf(draftField(page, doc, key).locator(`[data-draft-value="${key}"]`));
const draftOrigin = (page, doc, key) => attr(draftField(page, doc, key), "data-origin");
const plain = (text) => (text ?? "").replace(/\s+/g, " ").trim();

async function waitSmartflow(t, page) {
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
}

async function openNfes(t, page, plate, segment) {
  await openBoard(t, page);
  await waitSmartflow(t, page);
  await openFreight(page, plate, segment);
  await t.visible(nfeSection(page), `seção Notas fiscais no detalhe do ${plate}`, 30000);
  await until(t, () => nfeSection(page).locator("[data-nfe-summary]").count(), (value) => value === 1, "notas fiscais carregadas");
  await scrollIntoView(nfeSection(page));
}

async function openDrafts(t, page, plate, segment) {
  await openBoard(t, page);
  await waitSmartflow(t, page);
  await openFreight(page, plate, segment);
  await t.visible(drafts(page), `seção Dados dos documentos no detalhe do ${plate}`, 30000);
  await t.visible(draftPanel(page, "cte"), "dados do CT-e montados", 30000);
  await scrollIntoView(drafts(page));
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

const xmlFile = (name, xml) => ({ name, mimeType: "application/xml", buffer: Buffer.from(xml, "utf8") });
const pdfFile = (name, lines) => ({
  name,
  mimeType: "application/pdf",
  buffer: samplePdf(["DANFE DE TESTE - SEM VALOR FISCAL", ...lines]),
});

/** Foto de uma nota (JPEG) desenhada no navegador, fora do video do cenario. */
async function notePhoto(t, lines) {
  const page = await t.browser.newPage({ viewport: { width: 640, height: 820 } });
  await page.setContent(
    `<body style="margin:0;padding:36px;background:#efe9dc;font-family:Arial,sans-serif;color:#222">
      <div style="border:2px solid #444;padding:24px;background:#fffdf7">
        ${lines.map((line, index) => `<p style="font-size:${index ? 18 : 24}px;margin:10px 0">${line}</p>`).join("")}
      </div></body>`,
  );
  const buffer = await page.screenshot({ type: "jpeg", quality: 80 });
  await page.close();
  return buffer;
}

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "tms-nfe-xml",
    demands: ["08", "09"],
    title: "NF-e em XML: recebe, confere, aprova com avisos, reprova com motivo e reenvia, com várias notas no frete",
    criteria: [
      "Aceita o XML da NF-e, guarda o arquivo original e lê emitente, destinatário e chave",
      "A NF-e fica no frete certo e o frete aceita mais de uma NF-e",
      "A NF-e aparece no detalhe do frete e o microstatus vai para conferência",
      "Falha no envio (formato recusado, XML inválido, NF-e repetida) não muda o status",
      "Avisos da conferência precisam ser confirmados para aprovar; a confirmação fica registrada",
      "Com uma NF-e ainda em conferência o frete não avança; com todas aprovadas, o CT-e é liberado",
      "Reprovar exige motivo e segura o CT-e",
      "O reenvio substitui a reprovada e guarda a versão anterior no histórico",
      "Registra quem aprovou ou reprovou e quando",
    ],
    async run(t) {
      const plate = "SFB2B22";
      const operator = userId("operador@smartflow.test");
      const page = await t.open();
      await t.step("SFB2B22 carregado, aguardando a NF-e");
      await t.login("operador@smartflow.test");
      await openNfes(t, page, plate, "propria");
      await t.visible(pointer(page, "pendente"), "etapa aponta para a seção Notas fiscais");
      t.check(
        (await dialog(page).getByRole("button", { name: "Aprovar nota" }).count()) === 0,
        "sem os botões antigos de aprovar e reprovar a nota",
      );
      t.check(plain(await textOf(nfeSection(page).locator("[data-nfe-summary]"))) === "nenhuma em uso", "nenhuma NF-e no frete");
      await t.shot("nfe-vazia", { locator: nfeSection(page) });

      await t.step("Arquivo de outro formato é recusado antes do envio");
      const stageBefore = stageOf(plate);
      await chooseNfeFile(page, {
        name: "planilha-carga.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: Buffer.from("PK planilha de teste"),
      });
      await t.visible(uploadError(page), "aviso de formato não aceito");
      t.log(`recusa: ${await textOf(uploadError(page))}`);
      t.check(await sendButton(page).isDisabled(), "envio desligado para o arquivo recusado");
      await t.shot("nfe-formato-recusado", { locator: nfeSection(page) });

      await t.step("XML com DOCTYPE (entidade externa) é recusado");
      await chooseNfeFile(
        page,
        xmlFile(
          "nfe-doctype.xml",
          '<?xml version="1.0"?><!DOCTYPE nfeProc [<!ENTITY x SYSTEM "file:///etc/passwd">]><nfeProc>&x;</nfeProc>',
        ),
      );
      await sendButton(page).click();
      await t.visible(uploadError(page), "aviso de XML recusado");
      t.log(`recusa: ${await textOf(uploadError(page))}`);
      t.check(nfeCount(plate) === 0 && storedNotes(plate) === 0, "banco e armazenamento sem nada do envio recusado");
      t.check(stageOf(plate) === stageBefore && docStatus(plate) === "NFE_PENDENTE", "a etapa e o microstatus não mudaram");
      await t.shot("nfe-xml-recusado", { locator: nfeSection(page) });

      await t.step("XML da NF-e 4521: remetente, destinatário e transportadora do frete");
      const xml4521 = buildNfeXml({
        number: 4521,
        emitter: MINERADORA,
        recipient: PILAR,
        carrier: CARRIER,
        items: [{ description: "CALCARIO DOLOMITICO", ncm: "25210000", cfop: "6102", value: 18000 }],
        volumes: [{ quantity: 1, grossKg: 32000, netKg: 31800 }],
      });
      await attachNfeFile(page, xmlFile("nfe-4521.xml", xml4521));
      await expectToast(t, page, "NF-e anexada", "aviso: NF-e anexada");
      const first = nfeCard(page, 4521);
      await t.visible(first, "card da NF-e 4521");
      t.check((await attr(first, "data-nfe-status")) === "em_conferencia", "NF-e 4521 em conferência");
      const firstText = await textOf(first);
      t.check(firstText.includes("XML"), "card: formato XML", firstText);
      t.check(
        firstText.includes("44.555.666/0001-81") && firstText.includes("Sorocaba/SP"),
        "card: emitente lido do XML (CNPJ e cidade)",
        firstText,
      );
      t.check(firstText.includes("32.165.498/0001-39") && firstText.includes("Curitiba/PR"), "card: destinatário lido do XML", firstText);
      t.check(plain(await textOf(first.locator("[data-nfe-key]"))).replace(/\s/g, "") === KEY_4521, "card: chave de acesso do XML");
      t.check((await first.locator("[data-nfe-check]").count()) === 0, "conferência sem erros nem avisos");
      await until(t, () => panelStatus(page), (value) => value === "NFE_EM_CONFERENCIA", "painel: NF-e em conferência, sem recarregar");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "banco: etapa Nota em conferência");
      const [status, format, hash, xmlPath, key] = nfeByNumber(
        plate,
        4521,
        "status, metadata ->> 'formato', xml_sha256, xml_storage_path, access_key",
      );
      t.check(
        status === "em_conferencia" && format === "xml" && /^[0-9a-f]{64}$/.test(hash ?? "") && key === KEY_4521,
        "banco: NF-e em conferência, XML com o hash e a chave",
        { status, format, key },
      );
      t.check(
        count(`select count(*) from storage.objects where bucket_id = 'freight-documents' and name = '${xmlPath}';`) === 1,
        "armazenamento: o XML original está guardado",
      );
      const [popup] = await Promise.all([page.waitForEvent("popup"), first.locator("[data-nfe-open-file]").click()]);
      const original = await page.request.get(popup.url());
      t.check((await original.text()) === xml4521, "Abrir arquivo devolve o XML original, byte a byte");
      await popup.close();
      const attached = event(page, "nfe.em_conferencia");
      await t.visible(attached, "timeline: NF-e anexada para conferência");
      const attachedText = await textOf(attached);
      t.check(attachedText.includes("XML, enviado pela Central de Fretes"), "timeline: formato e origem do arquivo", attachedText);
      await t.shot("nfe-4521-em-conferencia", { locator: nfeSection(page) });

      await t.step("O mesmo XML de novo é recusado e não deixa arquivo para trás");
      const objectsBefore = storedNotes(plate);
      await attachNfeFile(page, xmlFile("nfe-4521-copia.xml", xml4521));
      await until(t, () => textOf(uploadError(page)), (text) => text.includes("Esta NF-e já está neste frete."), "aviso: NF-e repetida");
      t.check(nfeCount(plate) === 1, "banco: continua uma NF-e");
      await until(t, async () => storedNotes(plate), (value) => value === objectsBefore, "armazenamento: o arquivo repetido foi apagado");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "a etapa não mudou");
      await t.shot("nfe-repetida", { locator: nfeSection(page) });
      await nfeSection(page).locator("[data-nfe-upload]").getByRole("button", { name: "Cancelar" }).click();

      await t.step("Segunda NF-e (4522): outro destinatário e ambiente de homologação");
      const xml4522 = buildNfeXml({
        number: 4522,
        emitter: MINERADORA,
        recipient: LITORAL,
        carrier: CARRIER,
        environment: 2,
        items: [{ description: "CALCARIO CALCITICO", ncm: "25210000", cfop: "5102", value: 9400 }],
        volumes: [{ quantity: 1, grossKg: 15000, netKg: 14900 }],
      });
      await attachNfeFile(page, xmlFile("nfe-4522.xml", xml4522));
      await expectToast(t, page, "NF-e anexada", "aviso: segunda NF-e anexada");
      const second = nfeCard(page, 4522);
      await t.visible(second.locator('[data-nfe-check="destinatario_divergente"][data-level="aviso"]'), "aviso: destinatário diferente do frete");
      await t.visible(second.locator('[data-nfe-check="homologacao"][data-level="aviso"]'), "aviso: NF-e de homologação");
      await until(
        t,
        async () => plain(await textOf(nfeSection(page).locator("[data-nfe-summary]"))),
        (text) => text === "2 em conferência",
        "duas NF-e no frete, as duas em conferência",
      );
      await t.shot("nfe-4522-avisos", { locator: nfeSection(page) });

      await t.step("Aprova a 4521: com a 4522 ainda em conferência, o frete não avança");
      await approveNfe(page, first);
      await expectToast(t, page, "NF-e aprovada", "aviso: NF-e aprovada");
      await until(t, () => attr(first, "data-nfe-status"), (value) => value === "aprovada", "NF-e 4521 aprovada");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA" && docStatus(plate) === "NFE_EM_CONFERENCIA", "banco: o frete continua em conferência");
      const review4521 = await textOf(first.locator("[data-nfe-review]"));
      t.check(review4521.includes("Aprovada por Operador Serra Fiscal em"), "card: quem aprovou e quando", review4521);

      await t.step("Aprova a 4522: os avisos precisam ser confirmados");
      await dismissToasts(page);
      await nfeAction(second, "approve").first().click();
      const approveBox = nfeDialog(page, "approve");
      await t.visible(approveBox.locator('[data-nfe-warning="destinatario_divergente"]'), "o diálogo lista os avisos");
      t.check(await approveBox.locator('[data-nfe-dialog-confirm="approve"]').isDisabled(), "aprovar fica desligado até confirmar os avisos");
      await t.shot("nfe-aprovar-com-avisos", { locator: approveBox });
      await approveBox.locator("[data-nfe-confirm-warnings]").click();
      await approveBox.locator("#nfe-approve-note").fill("Destinatário confirmado com o comercial.");
      await approveBox.locator('[data-nfe-dialog-confirm="approve"]').click();
      await approveBox.waitFor({ state: "hidden", timeout: 15000 });
      await expectToast(t, page, "NF-e aprovada", "aviso: NF-e aprovada com os avisos confirmados");
      await until(t, () => panelStatus(page), (value) => value === "CTE_PENDENTE", "painel: todas aprovadas, CT-e pendente");
      t.check(stageOf(plate) === "NOTA_APROVADA_AG_CTE", "banco: etapa Nota aprovada, aguardando CT-e");
      await t.visible(dialog(page).getByText("Enviar CT-e/MDF-e", { exact: true }), "etapa libera o envio do CT-e/MDF-e");
      const review4522 = await textOf(second.locator("[data-nfe-review]"));
      t.check(
        review4522.includes("Observação: Destinatário confirmado com o comercial.") && review4522.includes("Avisos confirmados:"),
        "card: observação e avisos confirmados",
        review4522,
      );
      const [reviewedBy, reviewedAt, confirmed] = nfeByNumber(
        plate,
        4522,
        "reviewed_by, reviewed_at, jsonb_array_length(coalesce(metadata -> 'avisos_confirmados', '[]'::jsonb))",
      );
      t.check(reviewedBy === operator && !!reviewedAt && confirmed === "2", "banco: quem aprovou, quando e os dois avisos confirmados", {
        reviewedBy,
        reviewedAt,
        confirmed,
      });
      await t.shot("nfe-todas-aprovadas", { page });

      await t.step("Reprova a 4522: o motivo é obrigatório e o CT-e volta a ficar preso");
      const reason = "Destinatário errado: esta carga vai para a Construtora Pilar, em Curitiba.";
      await dismissToasts(page);
      await nfeAction(second, "reject").first().click();
      const rejectBox = nfeDialog(page, "reject");
      await rejectBox.locator("[data-nfe-reason]").fill("curto");
      t.check(await rejectBox.locator('[data-nfe-dialog-confirm="reject"]').isDisabled(), "motivo curto: reprovar desligado");
      await t.shot("nfe-motivo-curto", { locator: rejectBox });
      await rejectBox.locator("[data-nfe-reason]").fill(reason);
      await rejectBox.locator('[data-nfe-dialog-confirm="reject"]').click();
      await rejectBox.waitFor({ state: "hidden", timeout: 15000 });
      await expectToast(t, page, "NF-e reprovada", "aviso: NF-e reprovada");
      await until(t, () => panelStatus(page), (value) => value === "NFE_REPROVADA", "painel: NF-e reprovada");
      t.check(stageOf(plate) === "AGUARDANDO_NOTA", "banco: a etapa volta para Aguardando nota");
      await t.visible(pointer(page, "reprovada"), "etapa: nota reprovada, sem o envio do CT-e");
      t.check((await dialog(page).getByText("Enviar CT-e/MDF-e", { exact: true }).count()) === 0, "o envio do CT-e/MDF-e sumiu");
      const rejected = nfeCurrent(page, "reprovada");
      const rejectedReview = await textOf(rejected.locator("[data-nfe-review]"));
      t.check(
        rejectedReview.includes("Reprovada por Operador Serra Fiscal em") && rejectedReview.includes(`Motivo: ${reason}`),
        "card: quem reprovou, quando e o motivo",
        rejectedReview,
      );
      const rejectedEvent = await textOf(event(page, "nfe.reprovada"));
      t.check(rejectedEvent.includes(`Motivo: ${reason}`) && rejectedEvent.includes("Operador Serra Fiscal"), "timeline: motivo e quem reprovou", rejectedEvent);
      const [rejectedSource] = nfeByNumber(
        plate,
        4522,
        "(select status from public.freight_documents where id = source_document_id)",
      );
      t.check(rejectedSource === "rejeitado", "banco: o anexo da nota também ficou reprovado (o app do motorista pede outra)");
      await t.shot("nfe-4522-reprovada", { page });
      await closeDialog(page);
      await until(t, () => textOf(card(page, plate)), (text) => text.includes("NF-e reprovada"), "card do quadro: NF-e reprovada");
      t.check((await attr(card(page, plate), "data-macro-stage")) === "AGUARDANDO_CTE", "o card continua em Documentação");
      await t.shot("card-nfe-reprovada");

      await t.step("Nova versão (NF-e 4523) substitui a reprovada; a 4522 vai para o histórico");
      await openFreight(page, plate, "propria");
      await t.visible(nfeSection(page), "seção Notas fiscais aberta de novo");
      await scrollIntoView(nfeSection(page));
      const xml4523 = buildNfeXml({
        number: 4523,
        emitter: MINERADORA,
        recipient: PILAR,
        carrier: CARRIER,
        items: [{ description: "CALCARIO CALCITICO", ncm: "25210000", cfop: "6102", value: 9400 }],
        volumes: [{ quantity: 1, grossKg: 15000, netKg: 14900 }],
      });
      await attachNfeFile(page, xmlFile("nfe-4523.xml", xml4523), { from: nfeCurrent(page, "reprovada") });
      await expectToast(t, page, "Nova versão enviada para conferência", "aviso: nova versão enviada");
      const third = nfeCard(page, 4523);
      await t.visible(third, "card da NF-e 4523 em conferência");
      await until(t, () => panelStatus(page), (value) => value === "NFE_EM_CONFERENCIA", "painel: a nova versão em conferência");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "banco: etapa Nota em conferência");
      const toggle = nfeSection(page).locator("[data-nfe-history-toggle]");
      await t.visible(toggle, "Versões anteriores");
      await toggle.click();
      const old = nfeSection(page).locator('[data-nfe-replaced="true"]').filter({ hasText: "NF-e 4522" });
      await t.visible(old, "a 4522 reprovada está nas versões anteriores");
      t.check((await old.locator("[data-nfe-action]").count()) === 0, "a versão anterior fica só para consulta");
      const [replaces] = nfeByNumber(plate, 4523, "replaces_document_id");
      const [id4522] = nfeByNumber(plate, 4522, "id");
      t.check(replaces === id4522 && nfeCount(plate) === 3, "banco: a 4523 aponta a 4522; as três NF-e continuam guardadas");
      await until(
        t,
        () => textOf(event(page, "nfe.em_conferencia")),
        (text) => text.includes("Substitui a NF-e reprovada."),
        "timeline: a nova versão substitui a reprovada",
      );
      await t.shot("nfe-historico-versoes", { locator: nfeSection(page) });

      await t.step("Aprova a 4523: as duas NF-e em uso aprovadas liberam o CT-e");
      await approveNfe(page, third);
      await expectToast(t, page, "NF-e aprovada", "aviso: NF-e 4523 aprovada");
      await until(t, () => panelStatus(page), (value) => value === "CTE_PENDENTE", "painel: CT-e pendente");
      t.check(stageOf(plate) === "NOTA_APROVADA_AG_CTE", "banco: etapa Nota aprovada, aguardando CT-e");
      t.check(plain(await textOf(nfeSection(page).locator("[data-nfe-summary]"))).startsWith("2 aprovadas"), "resumo: 2 aprovadas");
      await t.shot("nfe-final", { page });
    },
  },

  {
    id: "tms-nfe-pdf-chave",
    demands: ["08", "09"],
    title: "NF-e em PDF: chave digitada com dígito verificador, nota de outro frete recusada e remoção com motivo",
    criteria: [
      "Aceita o PDF do DANFE e guarda o arquivo original",
      "Sem a chave de acesso, a NF-e não pode ser aprovada",
      "A chave digitada passa pelo dígito verificador e fica no histórico",
      "A mesma NF-e não entra em dois fretes em andamento",
      "Remover do frete pede motivo, guarda a versão e libera a chave",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const page = await t.open();
      await t.step("SFJ0J00 (frete de antes do SmartFlow) aguardando a nota");
      await t.login("operador@smartflow.test");
      await openNfes(t, page, plate, "propria");

      await t.step("PDF do DANFE sem a chave");
      await attachNfeFile(page, pdfFile("danfe-8812.pdf", ["NF-e 8812 - Ceramica Horizonte"]));
      await expectToast(t, page, "NF-e anexada", "aviso: NF-e anexada");
      const pdfCard = nfeCurrent(page, "em_conferencia");
      await t.visible(pdfCard, "card da NF-e em PDF em conferência");
      t.check((await textOf(pdfCard)).includes("Sem chave de acesso."), "card: sem chave de acesso");
      await t.visible(pdfCard.locator('[data-nfe-check="sem_chave"][data-level="erro"]'), "conferência: falta a chave (erro)");
      t.check((await nfeAction(pdfCard, "approve").count()) === 0, "sem a chave, não há Aprovar");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "banco: etapa Nota em conferência");
      t.check(
        count(
          `select count(*) from public.freight_fiscal_documents d where d.freight_id = ${freightOf(plate)} and d.doc_type = 'nfe'
           and d.metadata ->> 'formato' = 'pdf' and d.access_key is null
           and exists (select 1 from storage.objects o where o.bucket_id = 'freight-documents' and o.name = d.pdf_storage_path);`,
        ) === 1,
        "banco: PDF original guardado, sem chave",
      );
      await t.shot("nfe-pdf-sem-chave", { locator: nfeSection(page) });

      await t.step("Informar a chave: o dígito verificador errado é barrado");
      await dismissToasts(page);
      await nfeAction(pdfCard, "key").first().click();
      const keyBox = nfeDialog(page, "key");
      await keyBox.locator("[data-nfe-key-input]").fill(wrongDigit(KEY_8812));
      t.check(await keyBox.locator('[data-nfe-dialog-confirm="key"]').isDisabled(), "dígito verificador errado: salvar desligado");
      await t.shot("nfe-chave-errada", { locator: keyBox });
      await keyBox.locator("[data-nfe-key-input]").fill(KEY_8812);
      await keyBox.locator('[data-nfe-dialog-confirm="key"]').click();
      await keyBox.waitFor({ state: "hidden", timeout: 15000 });
      await expectToast(t, page, "Chave da NF-e salva", "aviso: chave salva");
      await until(t, () => pdfCard.locator('[data-nfe-check="sem_chave"]').count(), (value) => value === 0, "a falta da chave sumiu");
      await t.visible(nfeAction(pdfCard, "approve"), "com a chave, Aprovar aparece");
      t.check((await textOf(pdfCard)).includes("NF-e 8812"), "card: número lido da chave");
      const keyEvent = await textOf(event(page, "nfe.chave_informada"));
      t.check(keyEvent.includes("Chave da NF-e informada") && keyEvent.includes("Operador Serra Fiscal"), "timeline: chave informada e por quem", keyEvent);
      t.check(nfeByNumber(plate, 8812, "access_key")[0] === KEY_8812, "banco: chave gravada");
      await t.shot("nfe-chave-informada", { locator: nfeSection(page) });

      await t.step("PDF com a chave da NF-e 4521 (já no SFB2B22) é recusado");
      const objectsBefore = storedNotes(plate);
      await attachNfeFile(page, pdfFile("danfe-4521.pdf", ["NF-e 4521 - Mineradora Vale do Sul"]), { key: KEY_4521 });
      await until(
        t,
        () => textOf(uploadError(page)),
        (text) => text.includes("Esta NF-e já está em outro frete em andamento (veículo SFB2B22)."),
        "aviso: NF-e já está no SFB2B22",
      );
      t.check(nfeCount(plate) === 1, "banco: nenhuma NF-e nova");
      await until(t, async () => storedNotes(plate), (value) => value === objectsBefore, "armazenamento: o PDF recusado foi apagado");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "a etapa não mudou");
      await t.shot("nfe-outro-frete", { locator: nfeSection(page) });
      await nfeSection(page).locator("[data-nfe-upload]").getByRole("button", { name: "Cancelar" }).click();

      await t.step("Remover do frete: pede motivo e guarda a versão");
      const removeReason = "Nota de outra carga, enviada por engano pelo cliente.";
      await nfeWithReason(page, pdfCard, "remove", removeReason);
      await expectToast(t, page, "NF-e removida do frete", "aviso: NF-e removida");
      await until(
        t,
        async () => plain(await textOf(nfeSection(page).locator("[data-nfe-summary]"))),
        (text) => text === "nenhuma em uso",
        "nenhuma NF-e em uso",
      );
      t.check(stageOf(plate) === "AGUARDANDO_NOTA", "banco: a etapa volta para Aguardando nota");
      const [removedStatus, removedSource] = nfeByNumber(
        plate,
        8812,
        "status, (select status from public.freight_documents where id = source_document_id)",
      );
      t.check(removedStatus === "cancelada" && removedSource === "excluido", "banco: NF-e cancelada e anexo excluído, guardados");
      const removedEvent = await textOf(event(page, "nfe.cancelada"));
      t.check(removedEvent.includes("NF-e removida do frete") && removedEvent.includes(`Motivo: ${removeReason}`), "timeline: removida, com o motivo", removedEvent);
      await nfeSection(page).locator("[data-nfe-history-toggle]").click();
      await t.visible(nfeSection(page).locator('[data-nfe-status="cancelada"]'), "a removida fica nas versões anteriores");
      await t.shot("nfe-removida", { locator: nfeSection(page) });

      await t.step("A chave ficou livre: o mesmo DANFE volta para o frete");
      await attachNfeFile(page, pdfFile("danfe-8812-reenvio.pdf", ["NF-e 8812 - Ceramica Horizonte"]), { key: KEY_8812 });
      await expectToast(t, page, "NF-e anexada", "aviso: NF-e anexada de novo");
      await t.visible(nfeCard(page, 8812), "NF-e 8812 em conferência de novo");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "banco: etapa Nota em conferência");
      await t.shot("nfe-chave-liberada", { locator: nfeSection(page) });
    },
  },

  {
    id: "tms-nfe-motorista",
    demands: ["08", "09"],
    title: "Nota do motorista: reprovada na Central, reenviada pelo App Motorista e aprovada, sem pular a conferência",
    criteria: [
      "A nota enviada pelo app aparece no detalhe do frete, em tempo real",
      "Reprovar a nota do app pede uma nova ao motorista",
      "O reenvio pelo app substitui a reprovada e guarda a versão anterior",
      "O envio pelo app não pula a conferência: o frete fica em Nota em conferência",
      "Foto sem chave: a chave é digitada antes de aprovar",
    ],
    async run(t) {
      const plate = "TRC4D44";
      await ensureDriverLogin();
      t.log("login do motorista do TRC4D44 criado no banco local; App Motorista ligado para o cliente");
      const page = await t.open({ name: "central-de-fretes" });
      await t.step("A nota do TRC4D44 (frete de terceiro) está em conferência, sem a chave");
      await t.login("operador@smartflow.test");
      await openNfes(t, page, plate, "terceiros");
      const legacy = nfeCurrent(page, "em_conferencia");
      await t.visible(legacy, "nota do fixture em conferência");
      await t.visible(legacy.locator('[data-nfe-check="sem_chave"]'), "conferência: falta a chave");
      await t.shot("motorista-nota-inicial", { locator: nfeSection(page) });

      await t.step("O conferente reprova: foto cortada");
      const reason = "Foto cortada: não dá para ler o valor total nem a chave.";
      await nfeWithReason(page, legacy, "reject", reason);
      await expectToast(t, page, "NF-e reprovada", "aviso: NF-e reprovada");
      await until(t, () => panelStatus(page), (value) => value === "NFE_REPROVADA", "painel: NF-e reprovada");
      t.check(stageOf(plate) === "AGUARDANDO_NOTA", "banco: etapa Aguardando nota (o app pede a nota de novo)");
      t.check(
        sqlValue(
          `select status from public.freight_documents where freight_id = ${freightOf(plate)} and kind = 'nota_fiscal'
           order by created_at desc limit 1;`,
        ) === "rejeitado",
        "banco: anexo da nota reprovado",
      );

      await t.step("O motorista abre o App Motorista e vê a nota reprovada");
      const phone = await t.open({ mobile: true, name: "app-motorista" });
      await phone.goto(`${clientUrl("sf-teste")}/app-motorista/`, { waitUntil: "domcontentloaded" });
      await phone.getByPlaceholder("79999999999").fill(DRIVER_PHONE);
      await phone.getByPlaceholder("Sua senha").fill(password);
      await phone.getByRole("button", { name: "Entrar no aplicativo" }).click();
      await t.visible(phone.getByText("Nota reprovada").first(), "app: Nota reprovada", 30000);
      await t.shot("app-nota-reprovada", { page: phone });

      await t.step("O motorista fotografa a nota de novo e envia");
      await phone.getByText("Continuar viagem").first().click();
      await t.visible(phone.getByText("Fotografar nota fiscal").first(), "app: tela da viagem com o envio da nota");
      const photo = await notePhoto(t, [
        "DANFE - NF-e 6120 - SEM VALOR FISCAL",
        "Mineradora Vale do Sul Ltda",
        "Destinatario: Distribuidora Litoral Ltda",
        "Valor total: R$ 21.300,00",
      ]);
      const upload = phone.getByText("Fotografar nota fiscal").first();
      const [chooser] = await Promise.all([phone.waitForEvent("filechooser"), upload.click()]);
      await chooser.setFiles({ name: "nota-trc4d44.jpg", mimeType: "image/jpeg", buffer: photo });
      await t.visible(phone.getByText("Nota enviada para a expedicao").first(), "app: nota enviada");
      await t.shot("app-nota-enviada", { page: phone });

      await t.step("Na Central de Fretes a nota nova chega sozinha e o frete fica em conferência");
      const fromApp = nfeCurrent(page, "em_conferencia");
      await until(t, () => fromApp.count(), (value) => value === 1, "a nota do app aparece sem recarregar", 30000);
      t.check((await textOf(fromApp)).includes("App do motorista"), "card: enviada pelo app do motorista");
      await until(t, () => panelStatus(page), (value) => value === "NFE_EM_CONFERENCIA", "painel: NF-e em conferência");
      t.check(stageOf(plate) === "NOTA_EM_CONFERENCIA", "banco: o app não pulou a conferência (Nota em conferência)");
      t.check(
        count(
          `select count(*) from public.fleet_events where vehicle_id = (select id from public.vehicles where plate = '${plate}')
           and event_type = 'driver_invoice_sent' and freight_stage = 'NOTA_EM_CONFERENCIA';`,
        ) === 1,
        "banco: o evento do app registra a etapa Nota em conferência",
      );
      t.check(
        count(
          `select count(*) from public.freight_fiscal_documents d where d.freight_id = ${freightOf(plate)} and d.doc_type = 'nfe'
           and d.status = 'em_conferencia' and d.metadata ->> 'origem' = 'motorista_app'
           and exists (select 1 from public.freight_fiscal_documents r where r.id = d.replaces_document_id and r.status = 'reprovada');`,
        ) === 1,
        "banco: a nota do app substitui a reprovada",
      );
      await nfeSection(page).locator("[data-nfe-history-toggle]").click();
      await t.visible(nfeSection(page).locator('[data-nfe-replaced="true"][data-nfe-status="reprovada"]'), "a reprovada fica nas versões anteriores");
      await t.shot("central-nota-do-app", { page });

      await t.step("O conferente digita a chave da foto e aprova");
      await dismissToasts(page);
      await nfeAction(fromApp, "key").first().click();
      const keyBox = nfeDialog(page, "key");
      await keyBox.locator("[data-nfe-key-input]").fill(KEY_6120);
      await keyBox.locator('[data-nfe-dialog-confirm="key"]').click();
      await keyBox.waitFor({ state: "hidden", timeout: 15000 });
      await expectToast(t, page, "Chave da NF-e salva", "aviso: chave salva");
      const keyed = nfeCard(page, 6120);
      await t.visible(nfeAction(keyed, "approve"), "com a chave, Aprovar aparece");
      await approveNfe(page, keyed, { confirmWarnings: (await keyed.locator('[data-level="aviso"]').count()) > 0 });
      await expectToast(t, page, "NF-e aprovada", "aviso: NF-e aprovada");
      await until(t, () => panelStatus(page), (value) => value === "CTE_PENDENTE", "painel: CT-e pendente");
      t.check(stageOf(plate) === "NOTA_APROVADA_AG_CTE", "banco: etapa Nota aprovada, aguardando CT-e");
      await t.shot("central-nota-do-app-aprovada", { page });

      await t.step("Dados dos documentos: frete com terceiro tem o CIOT por registro manual");
      await scrollIntoView(drafts(page));
      await drafts(page).locator('[data-draft-tab="ciot"]').click();
      const ciot = drafts(page).locator('[data-draft-unavailable="ciot"]');
      await t.visible(ciot, "CIOT: sem dados para emitir aqui");
      const ciotText = await textOf(ciot);
      t.check(ciotText.includes("IPEF"), "motivo: registro manual pela instituição de pagamento (IPEF)", ciotText);
      await t.shot("terceiro-ciot-manual", { locator: drafts(page) });

      await t.step("O app do motorista mostra que agora falta o CT-e");
      await phone.reload({ waitUntil: "domcontentloaded" });
      await t.visible(phone.getByText("Aguardando CT-e").first(), "app: Aguardando CT-e", 30000);
      await t.shot("app-aguardando-cte", { page: phone });
    },
  },

  {
    id: "tms-trava-documentos-enviados",
    demands: ["09", "10"],
    title: "Depois do CT-e e do MDF-e enviados, as NF-e e os dados dos documentos ficam travados",
    criteria: [
      "Com CT-e ou MDF-e enviado, a NF-e não é anexada, reprovada nem removida",
      "Os dados do CT-e, do CIOT e do MDF-e emitidos ficam só para consulta",
    ],
    async run(t) {
      const plate = "SFF6F66";
      const page = await t.open();
      await t.step("SFF6F66: CT-e, CIOT e MDF-e autorizados");
      await t.login("operador@smartflow.test");
      await openNfes(t, page, plate, "propria");
      await t.visible(nfeSection(page).locator("[data-nfe-locked]"), "aviso: NF-e travadas pelo CT-e/MDF-e");
      t.check((await nfeSection(page).locator("[data-nfe-attach]").count()) === 0, "sem Anexar NF-e");
      t.check((await nfeSection(page).locator("[data-nfe-action]").count()) === 0, "sem aprovar, reprovar ou remover");
      await t.shot("trava-nfe", { locator: nfeSection(page) });
      await scrollIntoView(drafts(page));
      await t.visible(drafts(page).locator('[data-draft-locked="cte"]'), "dados do CT-e travados");
      t.check((await draftPanel(page, "cte").locator("[data-draft-edit]").count()) === 0, "CT-e sem Alterar");
      await t.shot("trava-cte", { locator: drafts(page) });
      await drafts(page).locator('[data-draft-tab="mdfe"]').click();
      await t.visible(drafts(page).locator('[data-draft-locked="mdfe"]'), "dados do MDF-e travados");
      t.check((await draftPanel(page, "mdfe").locator("[data-draft-edit]").count()) === 0, "MDF-e sem Alterar");
    },
  },

  {
    id: "tms-rascunho",
    demands: ["10"],
    title: "Dados do CT-e, CIOT e MDF-e: automático, digitado e alterado só neste frete, com o cadastro intacto",
    criteria: [
      "Os campos vêm pré-preenchidos da operação, dos cadastros e das NF-e aprovadas",
      "O dado que falta é digitado (MANUAL); o automático pode ser trocado (OVERRIDE)",
      "O campo alterado fica marcado, com o valor automático ao lado",
      "A alteração vale só para o frete: o cadastro mestre e o frete não mudam",
      "A origem de cada campo e cada alteração ficam auditáveis no histórico",
      "Valor inválido é recusado; o automático pode voltar",
      "Outra pessoa com o frete aberto vê a alteração sem recarregar",
    ],
    async run(t) {
      const plate = "SFI9I99";
      const recipientName = sqlValue(`select name from public.recipients where id = '${RECIPIENT_PILAR}';`);
      const freightValue = sqlValue(`select freight_value from public.freights where id = ${freightOf(plate)};`);
      const page = await t.open({ name: "operador" });
      await t.step("SFI9I99 (NF-e aprovada, CT-e pendente): dados do CT-e");
      await t.login("operador@smartflow.test");
      await openDrafts(t, page, plate, "propria");
      // Secao sem pendencia nem alteracao abre fechada.
      await openGroup(page, "cte", "emitente");
      await openGroup(page, "cte", "operacao");
      t.check((await draftOrigin(page, "cte", "emitente.cnpj")) === "auto", "emitente: automático (Central)");
      t.check(plain(await draftValue(page, "cte", "emitente.cnpj")) === "11.222.333/0001-81", "emitente: CNPJ da empresa");
      t.check((await draftField(page, "cte", "emitente.cnpj").locator("[data-draft-edit]").count()) === 0, "emitente não muda aqui");
      t.check(
        (await draftOrigin(page, "cte", "municipio_inicio")) === "auto" &&
          plain(await draftValue(page, "cte", "municipio_inicio")).includes("Sorocaba/SP"),
        "início: Sorocaba/SP, do cadastro do remetente",
      );
      t.check((await attr(draftField(page, "cte", "municipio_fim"), "data-missing")) === "true", "fim: falta (cidade do destinatário fora do IBGE)");
      t.check((await attr(draftField(page, "cte", "cfop"), "data-missing")) === "true", "CFOP: falta enquanto não há o fim");
      await t.shot("rascunho-cte-inicial", { locator: drafts(page) });

      await t.step("O gestor abre o mesmo frete em outra janela");
      const manager = await t.open({ name: "gestor" });
      await t.login("gestor@smartflow.test", { page: manager });
      await openDrafts(t, manager, plate, "propria");

      await t.step("Município de fim digitado (MANUAL): o CFOP sai sozinho");
      await dismissToasts(page);
      await draftField(page, "cte", "municipio_fim").locator('[data-draft-edit="municipio_fim"]').click();
      await page.locator("#draft-municipio_fim").fill("Curitiba");
      await page.locator('[data-municipality-option="4106902"]').click();
      await draftField(page, "cte", "municipio_fim").locator('[data-draft-save="municipio_fim"]').click();
      await expectToast(t, page, "Campo alterado neste frete", "aviso: campo salvo");
      await until(t, () => draftOrigin(page, "cte", "municipio_fim"), (value) => value === "manual", "fim: Manual");
      t.check(plain(await draftValue(page, "cte", "municipio_fim")).includes("Curitiba/PR"), "fim: Curitiba/PR");
      await until(
        t,
        async () => [await draftOrigin(page, "cte", "cfop"), plain(await draftValue(page, "cte", "cfop"))],
        ([origin, value]) => origin === "auto" && value.includes("6353"),
        "CFOP automático: 6353 (início e fim em UFs diferentes)",
      );
      await t.shot("rascunho-manual-cfop", { locator: draftPanel(page, "cte").locator('[data-draft-group="operacao"]') });

      await t.step("Valor da prestação trocado só neste frete (OVERRIDE)");
      await openGroup(page, "cte", "valores");
      await editDraft(page, "cte", "valor_total", "5.250,00");
      await expectToast(t, page, "Campo alterado neste frete", "aviso: valor alterado");
      await until(t, () => draftOrigin(page, "cte", "valor_total"), (value) => value === "override", "valor: Alterado");
      const override = plain(await textOf(draftField(page, "cte", "valor_total")));
      t.check(override.includes("R$ 5.250,00") && override.includes("Automático: R$ 12.500,00"), "valor: o alterado e o automático lado a lado", override);
      t.check(plain(await draftValue(page, "cte", "valor_receber")).includes("R$ 5.250,00"), "valor a receber segue o valor alterado");
      t.check(
        sqlValue(`select freight_value from public.freights where id = ${freightOf(plate)};`) === freightValue,
        `banco: o valor do frete continua ${freightValue}`,
      );
      t.check(
        sqlValue(
          `select fields -> 'valor_total' ->> 'origin' from public.freight_document_drafts
           where freight_id = ${freightOf(plate)} and doc_type = 'cte';`,
        ) === "override",
        "banco: a troca fica no rascunho do CT-e deste frete",
      );
      await until(
        t,
        () => draftOrigin(manager, "cte", "valor_total"),
        (value) => value === "override",
        "a janela do gestor mostra o valor alterado sem recarregar",
      );
      await t.shot("rascunho-gestor-tempo-real", { page: manager, locator: drafts(manager) });
      const changed = await textOf(event(page, "rascunho.campo_alterado"));
      t.check(
        changed.includes("CT-e: Valor total da prestação alterado") &&
          changed.includes("Vale só para este frete; o cadastro não mudou.") &&
          changed.includes("Operador Serra Fiscal"),
        "timeline: o que mudou, o automático e quem mudou",
        changed,
      );
      await t.shot("rascunho-override", { locator: draftPanel(page, "cte").locator('[data-draft-group="valores"]') });

      await t.step("Nome do destinatário trocado no CT-e: o cadastro do cliente não muda");
      await openGroup(page, "cte", "destinatario");
      await editDraft(page, "cte", "destinatario.nome", "Construtora Pilar - Obra Linha Verde");
      await expectToast(t, page, "Campo alterado neste frete", "aviso: nome alterado");
      await until(t, () => draftOrigin(page, "cte", "destinatario.nome"), (value) => value === "override", "destinatário: Alterado");
      t.check(
        sqlValue(`select name from public.recipients where id = '${RECIPIENT_PILAR}';`) === recipientName,
        `banco: o cadastro continua "${recipientName}"`,
      );

      await t.step("CNPJ inválido é recusado");
      await openGroup(page, "cte", "remetente");
      await draftField(page, "cte", "remetente.documento").locator('[data-draft-edit="remetente.documento"]').click();
      await draftField(page, "cte", "remetente.documento").locator('[data-draft-input="remetente.documento"]').fill("11.111.111/1111-11");
      await draftField(page, "cte", "remetente.documento").locator('[data-draft-save="remetente.documento"]').click();
      await t.visible(draftField(page, "cte", "remetente.documento").locator("[data-draft-problem]"), "aviso: CNPJ inválido");
      t.log(`recusa: ${await textOf(draftField(page, "cte", "remetente.documento").locator("[data-draft-problem]"))}`);
      await t.shot("rascunho-cnpj-invalido", { locator: draftField(page, "cte", "remetente.documento") });
      await draftField(page, "cte", "remetente.documento").getByRole("button", { name: "Cancelar" }).click();
      t.check((await draftOrigin(page, "cte", "remetente.documento")) === "auto", "remetente continua automático");

      await t.step("Voltar ao automático");
      await dismissToasts(page);
      await draftField(page, "cte", "valor_total").locator('[data-draft-restore="valor_total"]').click();
      await expectToast(t, page, "Valor automático de volta", "aviso: automático de volta");
      await until(t, () => draftOrigin(page, "cte", "valor_total"), (value) => value === "auto", "valor: Automático");
      t.check(plain(await draftValue(page, "cte", "valor_total")).includes("R$ 12.500,00"), "valor: R$ 12.500,00 de novo");
      const restored = await textOf(event(page, "rascunho.campo_restaurado"));
      t.check(restored.includes("CT-e: valor automático de volta"), "timeline: valor automático de volta", restored);

      await t.step("MDF-e: apólice do seguro digitada; CIOT direto com o contratado da Central");
      await drafts(page).locator('[data-draft-tab="mdfe"]').click();
      await t.visible(draftPanel(page, "mdfe"), "dados do MDF-e");
      await openGroup(page, "mdfe", "seguro");
      await editDraft(page, "mdfe", "seguro.apolice", "AP-2026-7781");
      await expectToast(t, page, "Campo alterado neste frete", "aviso: apólice salva");
      await until(t, () => draftOrigin(page, "mdfe", "seguro.apolice"), (value) => value === "manual", "apólice: Manual");
      await t.shot("rascunho-mdfe", { locator: drafts(page) });
      await drafts(page).locator('[data-draft-tab="ciot"]').click();
      await t.visible(draftPanel(page, "ciot"), "dados do CIOT (frota própria: CIOT direto)");
      await openGroup(page, "ciot", "operacao");
      t.check(
        (await draftOrigin(page, "ciot", "contratado.documento")) === "auto" &&
          plain(await draftValue(page, "ciot", "contratado.documento")) === "11.222.333/0001-81",
        "CIOT: contratado automático, a empresa emitente do Central",
      );
      t.check(
        plain(await draftValue(page, "ciot", "valor_frete")).includes("R$ 12.500,00"),
        "CIOT: valor do frete automático",
      );
      await t.shot("rascunho-ciot", { locator: drafts(page) });
      t.check(
        count(
          `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)}
           and event_type in ('rascunho.campo_alterado', 'rascunho.campo_restaurado');`,
        ) === 5,
        "banco: cinco mudanças no histórico (fim, valor, nome, volta do valor e apólice)",
      );
    },
  },

  {
    id: "permissoes-e-modulo",
    demands: ["08", "09", "10"],
    title: "Perfil de leitura só consulta; com o SmartFlow desligado volta a tela de nota de hoje",
    criteria: [
      "Perfil de leitura vê as NF-e e os dados, sem anexar, aprovar, reprovar ou alterar",
      "Com o módulo desligado, as seções do SmartFlow somem e a conferência de hoje volta",
      "A NF-e anexada pelo SmartFlow continua no frete com o módulo desligado",
    ],
    async run(t) {
      const viewer = await t.open({ name: "leitura" });
      await t.step("Perfil de leitura no SFJ0J00 (NF-e em conferência)");
      await t.login("leitura@smartflow.test", { page: viewer });
      await openNfes(t, viewer, "SFJ0J00", "propria");
      await t.visible(nfeCurrent(viewer, "em_conferencia"), "vê a NF-e em conferência");
      t.check((await nfeSection(viewer).locator("[data-nfe-attach]").count()) === 0, "sem Anexar NF-e");
      t.check((await nfeSection(viewer).locator("[data-nfe-action]").count()) === 0, "sem aprovar, reprovar, chave ou remover");
      await t.visible(nfeSection(viewer).getByText("Seu perfil só consulta."), "aviso: perfil só consulta");
      await t.shot("leitura-nfe", { page: viewer, locator: nfeSection(viewer) });
      await scrollIntoView(drafts(viewer));
      await t.visible(draftPanel(viewer, "cte"), "vê os dados do CT-e");
      t.check((await drafts(viewer).locator("[data-draft-edit], [data-draft-restore]").count()) === 0, "sem Alterar nem Voltar ao automático");
      await t.shot("leitura-rascunho", { page: viewer, locator: drafts(viewer) });

      await t.step("SmartFlow desligado: o operador vê a conferência de hoje");
      setModule("smartflow_docs", false);
      t.log("SmartFlow desligado para o cliente (master_set_tenant_module)");
      const page = await t.open({ name: "operador" });
      await t.login("operador@smartflow.test", { page });
      await openBoard(t, page);
      await openFreight(page, "SFJ0J00");
      await t.visible(dialog(page).getByRole("button", { name: "Aprovar nota" }), "volta o Aprovar nota de hoje", 30000);
      await pause(1500);
      t.check((await nfeSection(page).count()) === 0, "sem a seção Notas fiscais");
      t.check((await drafts(page).count()) === 0, "sem os dados dos documentos");
      t.check((await pointer(page).count()) === 0, "sem o aviso da etapa do SmartFlow");
      await t.shot("modulo-desligado", { page });
      setModule("smartflow_docs", true);
      t.log("SmartFlow religado");
    },
  },

  {
    id: "telas-celular-tema",
    demands: ["08", "09", "10"],
    title: "Notas fiscais e dados dos documentos no celular e no tema escuro",
    criteria: [
      "A seção Notas fiscais cabe no celular, no tema escuro, com o histórico aberto",
      "Os dados dos documentos cabem no celular e a edição de um campo também",
    ],
    async run(t) {
      const phone = await t.open({ mobile: true, dark: true, name: "celular-escuro" });
      await t.step("Gestor no celular, tema escuro: NF-e do SFB2B22");
      await t.login("gestor@smartflow.test", { page: phone });
      await openNfes(t, phone, "SFB2B22", "propria");
      await nfeSection(phone).locator("[data-nfe-history-toggle]").click();
      t.check(await fitsWidth(phone), "a seção Notas fiscais não rola para o lado");
      await t.shot("celular-nfe", { page: phone, locator: nfeSection(phone) });

      await t.step("Dados do CT-e do SFI9I99 no celular");
      await closeDialog(phone);
      await openFreight(phone, "SFI9I99", "propria");
      await t.visible(draftPanel(phone, "cte"), "dados do CT-e no celular", 30000);
      await scrollIntoView(drafts(phone));
      t.check(await fitsWidth(phone), "os dados dos documentos não rolam para o lado");
      await t.shot("celular-rascunho", { page: phone, locator: drafts(phone) });
      await openGroup(phone, "cte", "operacao");
      await draftField(phone, "cte", "natureza_operacao").locator('[data-draft-edit="natureza_operacao"]').click();
      await t.visible(draftField(phone, "cte", "natureza_operacao").locator("[data-draft-editor]"), "edição aberta no celular");
      t.check(await fitsWidth(phone), "a edição cabe na largura do celular");
      await t.shot("celular-edicao", { page: phone, locator: draftField(phone, "cte", "natureza_operacao") });
      await draftField(phone, "cte", "natureza_operacao").getByRole("button", { name: "Cancelar" }).click();
    },
  },
];
