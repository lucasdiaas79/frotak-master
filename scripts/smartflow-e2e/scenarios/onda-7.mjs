// Onda 7 do SmartFlow documental: demandas 37 (pacote documental ao motorista), 38 (confirmacao no
// App Motorista), 39 (regra de liberacao da viagem, com a excecao autorizada) e 40 (conciliacao
// manual, sem fabricar documento oficial).
//
// Dados: o setup da Onda 6 (fixtures/onda-1.sql a onda-6.sql) e, por cima, o que a Onda 7 precisa:
// o App Motorista ligado, o login de dois motoristas, os PDFs do DACTE, do DAMDFE e do comprovante
// do CIOT guardados na pasta de cada frete (o motorista so le a pasta do proprio frete), o aviso da
// ANTT no CIOT do SFD4D44 e o MDF-e autorizado do TRC4D44.
//
// Fretes:
//   SFD4D44  Paulo Souza (App Motorista): o pacote espera o MDF-e, sai na versao 1, fica
//            desatualizado com o ticket de balanca, vira a 2; no app o motorista abre os arquivos,
//            a viagem e segurada quando o pacote muda e sai quando ele confirma a versao 3
//   SFJ0J00  sem MDF-e e sem pacote: o arraste para a Descarga e recusado com o motivo; operador e
//            gestor nao autorizam excecao; a dona autoriza e a viagem sai uma vez pela excecao
//   TRC4D44  motorista de terceiro sem o app: o link do terceiro recusa a saida com o motivo, a
//            expedicao registra a entrega e a viagem sai
//   SFE5E55  carga propria: o MDF-e emitido fora e dispensado com comprovante e o motorista
//            confirma por telefone (conciliacao)
//   SFG7G77  divergencia no CT-e: a conciliacao pede a consulta a integracao, sem mexer no status
//   SFF6F66  Ana Ribeiro (App Motorista): sem pacote, a confirmacao espera; com o SmartFlow
//            desligado o app volta ao fluxo antigo
//   SFI9I99  quatro pendencias, para o tema escuro
//
// Os cenarios usam os mesmos fretes em sequencia: rode a onda inteira (ou com
// SMARTFLOW_SKIP_SETUP=1 so para ajustar um cenario com o banco ja na etapa certa).
import { createHash, randomBytes } from "node:crypto";
import { apiUrl, clientUrl, password } from "../config.mjs";
import { samplePdf, sql, sqlValue, stackKeys, uploadObject } from "../lib.mjs";
import { nfeKey } from "../nfe-fixture.mjs";
import { prepare as prepareOnda6, setup as setupOnda6 } from "./onda-6.mjs";
import {
  attr,
  card,
  closeDialog,
  dismissToasts,
  expectToast,
  fitsWidth,
  openBoard,
  openFreight,
  pause,
  scrollIntoView,
  segmentTab,
  textOf,
  timeline,
  toast,
  until,
} from "./shared.mjs";

const PLATFORM = "5f000000-0000-4000-8000-000000000001";
const TENANT = "(select id from public.tenants where slug = 'sf-teste')";
const freightOf = (plate) =>
  `(select current_freight_id from public.vehicles where plate = '${plate}')`;

const OWNER = "dono@smartflow.test";
const MANAGER = "gestor@smartflow.test";
const OPERATOR = "operador@smartflow.test";
const VIEWER = "leitura@smartflow.test";
const OWNER_LABEL = "Dona Serra Fiscal";
const MANAGER_LABEL = "Gestor Serra Fiscal";
const OPERATOR_LABEL = "Operador Serra Fiscal";

const EMITTER_CNPJ = "11222333000181";
const SEARCH = "Buscar por frete, placa, motorista, cidade...";

// Motoristas com login no App Motorista (o telefone vira o e-mail tecnico do app).
const DRIVERS = {
  paulo: { id: "5f000000-0000-4000-8400-000000000004", phone: "11988887704", name: "Paulo Souza" },
  ana: { id: "5f000000-0000-4000-8400-000000000006", phone: "11988887706", name: "Ana Ribeiro" },
};

const SFD_CIOT = "260000013003";
const MDFES = { SFD4D44: 501, TRC4D44: 502 };
const mdfeKey = (number) => nfeKey({ uf: "35", taxId: EMITTER_CNPJ, model: "58", number });
const ANTT_NOTICE =
  "Transportador com cadastro em atualização na ANTT: leve o comprovante do CIOT na cabine.";

const NOTE_V1 = "Confira o DAMDFE antes de sair do pátio.";
const NOTE_V2 = "Ticket de balança incluído. Confira o peso antes de sair.";
const NOTE_V3 = "Ticket removido: o peso certo vem na balança do destino.";
const OVERRIDE_REASON =
  "SEFAZ do MDF-e fora do ar; o motorista segue com o DACTE e o MDF-e sai em contingência no posto.";

const q = (text) => String(text).replace(/'/g, "''");

// ------------------------------------------------------------------ setup

export async function setup() {
  await setupOnda6();
  setModule("driver_app", true);
  for (const driver of Object.values(DRIVERS)) await ensureDriverLogin(driver);
  console.log("    · App Motorista ligado; login de Paulo Souza (SFD4D44) e Ana Ribeiro (SFF6F66)");
  // O motorista so abre arquivos da pasta do proprio frete: os PDFs do fixture vao para la.
  await storeFiscalPdf("SFD4D44", "cte", "dacte-1303.pdf", dacteLines(1303, "Paulo Souza"));
  await storeFiscalPdf("SFJ0J00", "cte", "dacte-1304.pdf", dacteLines(1304, "Gustavo Reis"));
  await storeFiscalPdf("TRC4D44", "cte", "dacte-1305.pdf", dacteLines(1305, "João Terceiro"));
  await storeFiscalPdf("SFG7G77", "cte", "dacte-1302.pdf", dacteLines(1302, "Bruno Costa"));
  await storeFiscalPdf("SFF6F66", "cte", "dacte-1201.pdf", dacteLines(1201, "Ana Ribeiro"));
  await storeFiscalPdf("SFF6F66", "mdfe", "damdfe-301.pdf", damdfeLines(301));
  await storeFiscalPdf("TRC4D44", "ciot", "comprovante-ciot-trc4d44.pdf", [
    "COMPROVANTE DE CIOT - IPEF DE TESTE - SEM VALOR",
    "CIOT 260000013005",
    "Contratado: proprietario TAC do TRC4D44",
  ]);
  console.log("    · DACTE, DAMDFE e comprovante do CIOT guardados na pasta de cada frete");
  asIntegration(
    "Simulador ANTT",
    `update public.freight_fiscal_documents set antt_notice = '${q(ANTT_NOTICE)}'
     where freight_id = ${freightOf("SFD4D44")} and doc_type = 'ciot';`,
  );
  console.log("    · aviso da ANTT ao transportador no CIOT do SFD4D44");
  await seedMdfe("TRC4D44", MDFES.TRC4D44);
  console.log(`    · TRC4D44: MDF-e ${MDFES.TRC4D44} autorizado, com o DAMDFE`);
}

/** Antes de cada cenario: o que a Onda 6 prepara e o App Motorista ligado. */
export async function prepare(id) {
  await prepareOnda6(id);
  if (sqlValue(`select private.tenant_has_module(${TENANT}, 'driver_app');`) !== "t") {
    setModule("driver_app", true);
  }
}

// ------------------------------------------------------------------ banco

const userId = (email) => sqlValue(`select id from auth.users where email = '${email}';`);
const driverUser = (driver) => userId(`55${driver.phone}@driver.frotak.local`);
const count = (query) => Number(sqlValue(query));
const tenantId = () => sqlValue(`select ${TENANT};`);
const freightIdOf = (plate) => sqlValue(`select ${freightOf(plate)};`);
const stageOf = (plate) =>
  sqlValue(`select freight_stage from public.vehicles where plate = '${plate}';`);

/**
 * Link do motorista terceiro (pagina publica /motorista/<token>), gravado como a transportadora
 * grava ao mandar o link: no banco fica so o SHA-256 do token.
 */
function createDriverLink(plate, phone) {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  sql(`with profile as (
  insert into public.driver_network_profiles (phone_digits, full_name)
  select '${phone}', d.name from public.vehicles v join public.drivers d on d.id = v.driver_id
  where v.plate = '${plate}'
  returning id
)
insert into public.driver_trip_links
  (tenant_id, vehicle_id, freight_id, driver_id, profile_id, token_hash, phone_digits, expires_at)
select v.tenant_id, v.id, v.current_freight_id, v.driver_id, profile.id, '${hash}', '${phone}',
  now() + interval '2 days'
from public.vehicles v, profile
where v.plate = '${plate}';`);
  return token;
}

function setModule(code, enabled) {
  sql(`select public.master_set_tenant_module(${TENANT}, '${code}', ${enabled}, '${PLATFORM}');`);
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

/** Ultimo valor que o comando devolveu, como o usuario logado. */
function asUserValue(user, statement) {
  const rows = asUser(user, statement);
  return rows[rows.length - 1]?.[0] ?? null;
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

const dacteLines = (number, driver) => [
  `DACTE - CT-e ${number} - SEM VALOR FISCAL`,
  "Emitente: Transportes Serra Fiscal Ltda",
  `Motorista: ${driver}`,
];
const damdfeLines = (number) => [
  `DAMDFE - MDF-e ${number} - SEM VALOR FISCAL`,
  "Emitente: Transportes Serra Fiscal Ltda",
];

/** Documento oficial vigente do frete (o mais recente nao substituido). */
const liveDocument = (plate, docType) =>
  sqlValue(
    `select d.id from public.freight_fiscal_documents d
     where d.freight_id = ${freightOf(plate)} and d.doc_type = '${docType}'
       and not exists (select 1 from public.freight_fiscal_documents n where n.replaces_document_id = d.id)
     order by d.created_at desc limit 1;`,
  );

/** PDF do documento na pasta do frete, como a copia dos arquivos da Focus NF deixa. */
async function storeFiscalPdf(plate, docType, fileName, lines) {
  const docId = liveDocument(plate, docType);
  if (!docId) throw new Error(`${plate}: sem ${docType} para guardar o PDF`);
  const objectPath = `${tenantId()}/${freightIdOf(plate)}/${docType}/${docId}/${fileName}`;
  await uploadObject("freight-documents", objectPath, samplePdf(lines), "application/pdf");
  asIntegration(
    docType === "ciot" ? "Simulador ANTT" : "Simulador Focus NF",
    `update public.freight_fiscal_documents set pdf_storage_path = '${objectPath}' where id = '${docId}';`,
  );
  return objectPath;
}

/** MDF-e autorizado como a Onda 6 deixa, ja com o DAMDFE guardado. */
async function seedMdfe(plate, number) {
  const tenant = tenantId();
  const freight = freightIdOf(plate);
  asIntegration(
    "Simulador Focus NF",
    `insert into public.freight_fiscal_documents (tenant_id, freight_id, doc_type, status, provider,
       environment, reference, issuer_cnpj, issued_at)
     values ('${tenant}', '${freight}', 'mdfe', 'processando', 'focus_nfe', 'homologacao',
       'MDFE${freight.replace(/-/g, "")}1', '${EMITTER_CNPJ}', now());`,
  );
  const docId = sqlValue(
    `select id from public.freight_fiscal_documents
     where freight_id = '${freight}' and doc_type = 'mdfe' and status = 'processando';`,
  );
  const objectPath = `${tenant}/${freight}/mdfe/${docId}/damdfe-${number}.pdf`;
  await uploadObject("freight-documents", objectPath, samplePdf(damdfeLines(number)), "application/pdf");
  asIntegration(
    "Simulador Focus NF",
    `update public.freight_fiscal_documents
     set status = 'autorizado', number = '${number}', series = '1', access_key = '${mdfeKey(number)}',
         protocol = '93526000000${number}', authorized_at = now(),
         xml_storage_path = '${tenant}/fixture/mdfe-${number}.xml', pdf_storage_path = '${objectPath}'
     where id = '${docId}';`,
  );
  return docId;
}

/** Anexo do frete, como a tela de documentos do frete grava. */
async function attachToFreight(plate, kind, fileName, lines) {
  const tenant = tenantId();
  const freight = freightIdOf(plate);
  const objectPath = `${tenant}/${freight}/${kind}/${fileName}`;
  const body = samplePdf(lines);
  await uploadObject("freight-documents", objectPath, body, "application/pdf");
  sql(`insert into public.freight_documents (tenant_id, vehicle_id, freight_id, kind, source, file_name,
    storage_bucket, storage_path, mime_type, size_bytes, status)
  select '${tenant}', v.id, '${freight}', '${kind}', 'gestao_central', '${fileName}', 'freight-documents',
    '${objectPath}', 'application/pdf', ${body.length}, 'anexado'
  from public.vehicles v where v.plate = '${plate}';`);
  return objectPath;
}

const segmentOf = (plate) =>
  sqlValue(`select fleet_type from public.freight_smartflow where freight_id = ${freightOf(plate)};`) ===
  "terceiro"
    ? "terceiros"
    : "propria";

const packageCount = (plate) =>
  count(`select count(*) from public.freight_driver_packages where freight_id = ${freightOf(plate)};`);

/** Versao do pacote no banco. */
function packageRow(plate, version) {
  const [row] = sql(
    `select id, status, channel, jsonb_array_length(items), coalesce(note, ''), coalesce(sent_by_label, ''),
       coalesce(superseded_at::text, ''), coalesce(confirmed_at::text, ''), coalesce(confirmed_source, ''),
       coalesce(confirmed_by_label, ''), coalesce(confirm_channel, ''), coalesce(confirm_reason, ''),
       coalesce(viewed_at::text, ''), (select count(*) from jsonb_object_keys(views)),
       (select string_agg(i ->> 'kind', ',' order by n) from jsonb_array_elements(items) with ordinality x(i, n))
     from public.freight_driver_packages
     where freight_id = ${freightOf(plate)} and version = ${version};`,
  );
  if (!row) return null;
  return {
    id: row[0],
    status: row[1],
    channel: row[2],
    items: Number(row[3]),
    note: row[4],
    sentBy: row[5],
    supersededAt: row[6] || null,
    confirmedAt: row[7] || null,
    confirmedSource: row[8] || null,
    confirmedBy: row[9] || null,
    confirmChannel: row[10] || null,
    confirmReason: row[11] || null,
    viewedAt: row[12] || null,
    views: Number(row[13]),
    kinds: row[14] ?? "",
  };
}

function releaseOf(plate) {
  const [row] = sql(
    `select coalesce(released_at::text, ''), coalesce(release_mode, ''), coalesce(release_override::text, ''),
       coalesce(driver_confirmed_at::text, ''), doc_requirements::text
     from public.freight_smartflow where freight_id = ${freightOf(plate)};`,
  );
  return {
    releasedAt: row?.[0] || null,
    mode: row?.[1] || null,
    override: row?.[2] ? JSON.parse(row[2]) : null,
    driverConfirmedAt: row?.[3] || null,
    requirements: row?.[4] ? JSON.parse(row[4]) : {},
  };
}

const blockersOf = (plate) =>
  sql(
    `select b ->> 'code' from jsonb_array_elements(private.smartflow_release_blockers(${freightOf(plate)})) b;`,
  ).map((row) => row[0]);

const eventCount = (plate, type) =>
  count(
    `select count(*) from public.freight_document_events where freight_id = ${freightOf(plate)} and event_type = '${type}';`,
  );
const eventDetails = (plate, type) =>
  JSON.parse(
    sqlValue(
      `select details::text from public.freight_document_events
       where freight_id = ${freightOf(plate)} and event_type = '${type}' order by occurred_at desc limit 1;`,
    ) ?? "null",
  );

const sameList = (a, b) => [...a].sort().join(",") === [...b].sort().join(",");

// ------------------------------------------------------------------ tela

const release = (page) => page.locator("[data-smartflow-release-section]");
const releaseState = (page) => attr(release(page), "data-release-state");
const packageState = (page) => attr(release(page), "data-package-state");
const releaseAction = (page, action) => release(page).locator(`[data-release-action="${action}"]`);
const packageCard = (page) => release(page).locator("[data-package-card]");
const releaseDialog = (page, kind) =>
  page.getByRole("dialog").filter({ has: page.locator(`[data-release-confirm="${kind}"]`) });
const event = (page, type) => timeline(page).locator(`[data-smartflow-event="${type}"]`).first();
const attrs = (locator, name) =>
  locator.evaluateAll((nodes, attribute) => nodes.map((node) => node.getAttribute(attribute)), name);
const blockerCodes = (page) => attrs(release(page).locator("[data-release-blocker]"), "data-release-blocker");
const itemKinds = (page) => attrs(release(page).locator("[data-package-item]"), "data-package-item");

/** Abre o detalhe do frete na Central de Fretes e espera a liberacao carregar. */
async function openRelease(t, page, plate) {
  await openBoard(t, page);
  await t.visible(segmentTab(page, "propria"), "SmartFlow ligado: abas Frota própria e Terceiros", 30000);
  await openFreight(page, plate, segmentOf(plate));
  await t.visible(release(page), `seção Liberação da viagem no detalhe do ${plate}`, 30000);
  await until(
    t,
    () => releaseState(page),
    (value) => !!value && value !== "carregando",
    "liberação carregada",
    30000,
  );
  await scrollIntoView(release(page));
}

/** Escolhe a opcao de um Select (Radix): o gatilho e a opcao pelo atributo. */
async function choose(page, trigger, option) {
  await trigger.click();
  await page.locator(option).first().click();
}

/** Select achado pelo rotulo ao lado (dialogo da movimentacao manual). */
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

/** Fecha os dialogos abertos (detalhe do frete e o que estiver por cima). */
async function closeAll(page) {
  for (let index = 0; index < 4; index += 1) {
    if ((await page.getByRole("dialog").count()) === 0) return;
    await closeDialog(page);
  }
}

/**
 * Arrasta o card para a Descarga pelo quadro, como o operador faz: a conciliacao manual da etapa
 * pede a microetapa, a fonte e o motivo. Devolve o dialogo (fica aberto quando o banco recusa).
 */
async function moveToDelivery(t, page, plate, reason) {
  await closeAll(page);
  await openBoard(t, page);
  await segmentTab(page, segmentOf(plate)).click();
  await page.getByPlaceholder(SEARCH).fill(plate);
  await pause(300);
  await t.visible(card(page, plate), `${plate} no quadro`);
  await drag(page, card(page, plate), page.locator('[data-pipeline-column="EM_ROTA_ENTREGA"]'));
  const move = page.getByRole("dialog").filter({ hasText: "Conciliação manual da etapa" });
  await t.visible(move, "o arraste para a Descarga abre a conciliação manual da etapa");
  await chooseByLabel(page, move, "Microetapa exata", "Em rota para entrega");
  await chooseByLabel(page, move, "Fonte da informação", "Ligação do motorista");
  await move.getByPlaceholder("Ex.: motorista informou a etapa por telefone").fill(reason);
  await dismissToasts(page);
  await move.getByRole("button", { name: "Confirmar movimentação" }).click();
  return move;
}

/**
 * Clica para abrir um arquivo e confere a aba nova: link assinado do armazenamento que devolve o
 * PDF guardado (o mesmo arquivo que o motorista recebe).
 */
async function expectPdf(t, page, trigger, message) {
  const [popup] = await Promise.all([
    page.context().waitForEvent("page", { timeout: 20000 }),
    trigger.first().click(),
  ]);
  let url = popup.url();
  for (let index = 0; index < 60 && !url.includes("/storage/v1/object/sign/"); index += 1) {
    await pause(250);
    url = popup.url();
  }
  let ok = false;
  let detail = { url: url.split("?")[0].slice(0, 160) };
  try {
    const response = await fetch(url);
    const bytes = Buffer.from(await response.arrayBuffer());
    ok = response.ok && bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    detail = { ...detail, status: response.status, bytes: bytes.length };
  } catch (error) {
    detail = { ...detail, error: error instanceof Error ? error.message : String(error) };
  }
  await popup.close().catch(() => undefined);
  t.log(`arquivo aberto: ${detail.url.split("/storage/v1/object/sign/")[1] ?? detail.url}`);
  t.check(ok, message, detail);
}

/** Envia (ou reenvia) o pacote pela tela e espera a versao nova no cartao. */
async function sendPackage(t, page, note, version) {
  await dismissToasts(page);
  await releaseAction(page, "send").click();
  const box = releaseDialog(page, "send");
  await t.visible(box, version === 1 ? "diálogo Enviar o pacote ao motorista" : `diálogo Reenviar o pacote (versão ${version})`);
  if (note) await box.locator("[data-package-note]").fill(note);
  await box.locator('[data-release-confirm="send"]').click();
  await expectToast(t, page, `Pacote enviado (versão ${version})`, `aviso: pacote enviado, versão ${version}`);
  await until(
    t,
    () => attr(packageCard(page), "data-package-version"),
    (value) => value === String(version),
    `cartão do pacote: versão ${version}`,
  );
}

/** Login no App Motorista e a tela da viagem. */
async function driverLogin(t, phone, driver) {
  await phone.goto(`${clientUrl("sf-teste")}/app-motorista/`, { waitUntil: "domcontentloaded" });
  await phone.getByPlaceholder("79999999999").fill(driver.phone);
  await phone.getByPlaceholder("Sua senha").fill(password);
  await phone.getByRole("button", { name: "Entrar no aplicativo" }).click();
  await t.visible(phone.getByText("Continuar viagem").first(), `${driver.name} entrou no App Motorista`, 30000);
  await phone.getByText("Continuar viagem").first().click();
}

const driverPackage = (phone) => phone.locator("[data-driver-package]");
const confirmReceipt = (phone) => phone.getByRole("button", { name: "Confirmar recebimento" });

// ------------------------------------------------------------------ cenarios

export const scenarios = [
  {
    id: "tms-pacote-envio",
    demands: ["37"],
    title: "Pacote documental: só sai com os documentos prontos, leva os arquivos vigentes e vira versão nova quando algo muda",
    criteria: [
      "Sem o MDF-e autorizado o pacote não sai (tela e banco) e a pendência aparece com o motivo",
      "O pacote junta DACTE, DAMDFE, CIOT (com o aviso da ANTT) e as NF-e, nessa ordem, com os arquivos guardados",
      "O envio registra versão, canal, autor e observação, e o frete passa a aguardar a confirmação do motorista",
      "Enviar de novo sem mudança é recusado; anexo novo deixa o pacote desatualizado e o reenvio vira a versão 2",
      "A versão anterior fica guardada como substituída e a timeline registra cada envio",
    ],
    async run(t) {
      const plate = "SFD4D44";
      const operator = userId(OPERATOR);
      const page = await t.open();
      await t.login(OPERATOR);

      await t.step("SFD4D44: CT-e autorizado e CIOT gerado, MDF-e ainda pendente");
      await openRelease(t, page, plate);
      t.check((await releaseState(page)) === "bloqueada", "liberação: viagem bloqueada");
      const firstBlockers = await blockerCodes(page);
      t.check(
        sameList(firstBlockers, ["MDFE_PENDENTE", "PACOTE_NAO_ENVIADO"]),
        "motivos: falta o MDF-e e o pacote não foi enviado",
        firstBlockers,
      );
      t.check((await packageState(page)) === "sem_documentos", "pacote: ainda não pode sair");
      const pendencia = await textOf(release(page).locator('[data-package-pendencia="MDFE"]'));
      t.check(pendencia.includes("O MDF-e ainda não foi autorizado."), "pendência do pacote: o MDF-e", pendencia);
      t.check((await releaseAction(page, "send").count()) === 0, "sem o botão de enviar o pacote");
      const driverLine = await textOf(release(page).locator("[data-package-driver]"));
      t.check(
        driverLine.includes("Paulo Souza") && driverLine.includes("usa o App Motorista"),
        "motorista: Paulo Souza, que usa o App Motorista",
        driverLine,
      );
      await t.shot("pacote-aguarda-mdfe", { locator: release(page) });
      const early = tryAs(operator, `select public.smartflow_send_driver_package(${freightOf(plate)}, null);`);
      t.check(early.includes("SMARTFLOW_PACKAGE_NOT_READY"), "banco: envio recusado sem o MDF-e", early.slice(0, 200));
      t.check(packageCount(plate) === 0, "banco: nenhum pacote criado");

      await t.step("O MDF-e é autorizado (Onda 6) com o DAMDFE guardado: o pacote pode sair");
      await seedMdfe(plate, MDFES[plate]);
      await until(t, () => packageState(page), (value) => value === "pronto", "pacote pronto para enviar, sem recarregar", 30000);
      t.check(
        sameList(await blockerCodes(page), ["PACOTE_NAO_ENVIADO"]),
        "motivo que sobra na liberação: o pacote não foi enviado",
      );
      const kinds = await itemKinds(page);
      t.check(kinds.join(",") === "dacte,damdfe,ciot,nfe,nfe", "ordem do pacote: DACTE, DAMDFE, CIOT e as NF-e", kinds);
      const ciotItem = await textOf(release(page).locator('[data-package-item="ciot"]'));
      t.check(ciotItem.includes(SFD_CIOT), "o CIOT vai com o código", ciotItem);
      const notice = await textOf(release(page).locator("[data-package-notice]"));
      t.check(notice.includes(ANTT_NOTICE), "o CIOT leva o aviso da ANTT ao transportador", notice);
      const damdfe = await textOf(release(page).locator('[data-package-item="damdfe"]'));
      t.check(damdfe.includes(`DAMDFE nº ${MDFES[plate]}`), "DAMDFE do MDF-e autorizado", damdfe);
      await t.shot("pacote-pronto", { locator: release(page) });

      await t.step("A expedição confere o DACTE antes de enviar");
      await expectPdf(
        t,
        page,
        release(page).locator('[data-package-item="dacte"] [data-package-open]'),
        "o DACTE abre o PDF guardado do CT-e",
      );

      await t.step("Enviar o pacote ao motorista com uma observação");
      await dismissToasts(page);
      await releaseAction(page, "send").click();
      const send = releaseDialog(page, "send");
      await t.visible(send, "diálogo Enviar o pacote ao motorista");
      const sendKinds = await attrs(send.locator("[data-package-send-item]"), "data-package-send-item");
      t.check(sendKinds.join(",") === "dacte,damdfe,ciot,nfe,nfe", "o diálogo lista os documentos na ordem do pacote", sendKinds);
      const sendText = await textOf(send);
      t.check(sendText.includes("Paulo Souza recebe no App Motorista"), "o diálogo avisa que vai pelo App Motorista", sendText);
      await send.locator("[data-package-note]").fill(NOTE_V1);
      await t.shot("pacote-enviar", { page });
      await send.locator('[data-release-confirm="send"]').click();
      await expectToast(t, page, "Pacote enviado (versão 1)", "aviso: pacote enviado, versão 1");
      await until(t, () => attr(packageCard(page), "data-package-version"), (value) => value === "1", "cartão do pacote: versão 1");
      t.check((await attr(packageCard(page), "data-package-channel")) === "app", "canal: App Motorista");
      const meta = await textOf(release(page).locator("[data-package-meta]"));
      t.check(
        meta.includes("Versão 1") && meta.includes(`por ${OPERATOR_LABEL}`) && meta.includes("App Motorista"),
        "o cartão mostra versão, autor e canal",
        meta,
      );
      t.check(meta.includes(NOTE_V1), "a observação vai junto", meta);
      await until(
        t,
        () => blockerCodes(page),
        (value) => sameList(value, ["MOTORISTA_NAO_CONFIRMOU"]),
        "liberação: falta só a confirmação do motorista",
      );
      const v1 = packageRow(plate, 1);
      t.check(
        v1?.status === "enviado" && v1.channel === "app" && v1.items === 5 && v1.note === NOTE_V1 && v1.sentBy === OPERATOR_LABEL,
        "banco: versão 1 enviada pelo app, com 5 documentos, a observação e o autor",
        v1,
      );
      t.check(v1.kinds === "dacte,damdfe,ciot,nfe,nfe", "banco: os itens guardam a ordem do pacote", v1.kinds);
      t.check(stageOf(plate) === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "banco: etapa CT-e enviado, aguardando motorista");
      t.check(
        count(
          `select count(*) from public.fleet_events where vehicle_id = (select id from public.vehicles where plate = '${plate}')
           and source = 'Sistema' and description = 'Pacote documental enviado ao motorista (versão 1).';`,
        ) === 1,
        "banco: a troca de etapa fica no histórico do veículo (origem Sistema)",
      );
      await t.visible(event(page, "pacote.enviado"), "timeline: Pacote documental enviado");
      const sentText = await textOf(event(page, "pacote.enviado"));
      t.check(sentText.includes("versão 1") && sentText.includes("DACTE"), "timeline: versão e documentos do envio", sentText);
      await t.shot("pacote-enviado-v1", { locator: release(page) });

      await t.step("Enviar de novo sem mudança: o banco recusa");
      const again = tryAs(operator, `select public.smartflow_send_driver_package(${freightOf(plate)}, null);`);
      t.check(again.includes("SMARTFLOW_PACKAGE_UNCHANGED"), "banco: pacote igual não sai de novo", again.slice(0, 200));
      t.check(packageCount(plate) === 1, "banco: continua uma versão só");

      await t.step("A expedição anexa o ticket de balança: o pacote fica desatualizado");
      await attachToFreight(plate, "balanca", "ticket-balanca-sfd4d44.pdf", [
        "TICKET DE BALANCA - SEM VALOR FISCAL",
        "Placa SFD4D44 - peso bruto 41.380 kg",
      ]);
      await until(t, () => packageState(page), (value) => value === "desatualizado", "pacote desatualizado (versão 1), sem recarregar", 30000);
      t.check(
        sameList(await blockerCodes(page), ["PACOTE_DESATUALIZADO"]),
        "liberação: o pacote precisa sair de novo",
      );
      const outdated = await textOf(release(page).locator('[data-release-blocker="PACOTE_DESATUALIZADO"]'));
      t.check(outdated.includes("Os documentos mudaram depois do envio do pacote (versão 1)"), "motivo exato do pacote desatualizado", outdated);
      const resendLabel = await textOf(releaseAction(page, "send"));
      t.check(resendLabel.includes("Reenviar pacote (versão 2)"), "botão: Reenviar pacote (versão 2)", resendLabel);
      const withTicket = await itemKinds(page);
      t.check(withTicket.join(",") === "dacte,damdfe,ciot,nfe,nfe,anexo", "a prévia já mostra o ticket", withTicket);
      await t.shot("pacote-desatualizado", { locator: release(page) });

      await t.step("Reenviar: a versão 2 substitui a 1");
      await sendPackage(t, page, NOTE_V2, 2);
      const old = packageRow(plate, 1);
      const v2 = packageRow(plate, 2);
      t.check(old?.status === "substituido" && !!old.supersededAt, "banco: versão 1 substituída, com a data", old);
      t.check(v2?.status === "enviado" && v2.items === 6, "banco: versão 2 enviada com 6 documentos", v2);
      t.check(
        eventCount(plate, "pacote.enviado") === 2 && eventCount(plate, "pacote.substituido") === 1,
        "banco: dois envios e uma substituição na timeline",
      );
      t.check((await packageState(page)) === "enviado", "pacote: enviado, aguardando o motorista");
      await release(page).locator("[data-package-previous-toggle]").click();
      const previous = await textOf(release(page).locator('[data-package-previous="1"]'));
      t.check(previous.includes("Versão 1 · substituída em"), "versões anteriores: a 1, substituída", previous);
      await t.visible(event(page, "pacote.substituido"), "timeline: Pacote substituído");
      await t.shot("pacote-v2-e-anterior", { locator: release(page) });
    },
  },

  {
    id: "app-motorista-pacote",
    demands: ["38", "39"],
    title: "App Motorista: o motorista abre os documentos, confirma o recebimento e a viagem só sai com o pacote em dia",
    criteria: [
      "O motorista vê a versão vigente do pacote, a observação, o aviso da ANTT e abre os PDFs do frete",
      "A Central de Fretes vê, sem recarregar, quais arquivos o motorista abriu",
      "Se os documentos mudam depois do envio, a confirmação não libera a viagem e o app mostra o motivo exato",
      "O reenvio chega sozinho ao app e pede confirmação nova",
      "Confirmando a versão vigente, a viagem sai para a entrega, com a liberação registrada como origem App Motorista",
    ],
    async run(t) {
      const plate = "SFD4D44";
      const page = await t.open();
      await t.login(OPERATOR);
      await openRelease(t, page, plate);

      await t.step("Paulo Souza entra no App Motorista e abre a viagem");
      const phone = await t.open({ mobile: true, name: "app-motorista" });
      await driverLogin(t, phone, DRIVERS.paulo);
      const pkg = driverPackage(phone);
      await t.visible(pkg, "app: Documentos da viagem", 30000);
      await until(t, () => attr(pkg, "data-driver-package-version"), (value) => value === "2", "app: versão 2 do pacote");
      t.check((await attr(pkg, "data-driver-package")) === "enviado", "app: pacote enviado, ainda sem confirmação");
      const appKinds = await attrs(pkg.locator("[data-driver-package-item]"), "data-driver-package-item");
      t.check(appKinds.join(",") === "dacte,damdfe,ciot,nfe,nfe,anexo", "app: os 6 documentos na ordem do pacote", appKinds);
      t.check((await textOf(pkg.locator("[data-driver-package-note]"))).includes(NOTE_V2), "app: a observação da expedição");
      t.check((await textOf(pkg.locator("[data-driver-package-notice]"))).includes(ANTT_NOTICE), "app: o aviso da ANTT no CIOT");
      t.check(await confirmReceipt(phone).isEnabled(), "app: Confirmar recebimento disponível");
      t.check(await fitsWidth(phone), "app: a tela cabe na largura do celular");
      await t.shot("app-pacote-v2", { page: phone });

      await t.step("O motorista abre o DACTE e o DAMDFE no celular");
      await expectPdf(t, phone, pkg.locator('[data-driver-package-open="dacte"]'), "app: o DACTE abre o PDF do frete");
      await until(
        t,
        () => attr(pkg.locator('[data-driver-package-item="dacte"]'), "data-driver-package-viewed"),
        (value) => value === "true",
        "app: DACTE marcado como aberto",
      );
      await expectPdf(t, phone, pkg.locator('[data-driver-package-open="damdfe"]'), "app: o DAMDFE abre o PDF do frete");
      await until(
        t,
        () => attr(pkg.locator('[data-driver-package-item="damdfe"]'), "data-driver-package-viewed"),
        (value) => value === "true",
        "app: DAMDFE marcado como aberto",
      );
      t.check(phone.url().includes("/app-motorista"), "app: o motorista continua no app depois de abrir os arquivos", phone.url());
      const viewed = packageRow(plate, 2);
      t.check(viewed.views === 2 && !!viewed.viewedAt, "banco: dois arquivos abertos e a primeira abertura registrada", viewed);
      t.check(eventCount(plate, "pacote.visualizado") === 1, "banco: a timeline registra a primeira abertura uma vez só");
      await t.shot("app-documentos-abertos", { page: phone });

      await t.step("Na Central de Fretes a expedição vê o que o motorista abriu");
      await until(t, () => packageState(page), (value) => value === "visto", "TMS: pacote visto pelo motorista, sem recarregar", 30000);
      const seenHint = await textOf(packageCard(page));
      t.check(seenHint.includes("O motorista abriu 2 de 6 arquivos"), "TMS: 2 de 6 arquivos abertos", seenHint);
      t.check(
        (await attr(release(page).locator('[data-package-item="dacte"]'), "data-package-viewed")) === "true",
        "TMS: DACTE marcado como aberto pelo motorista",
      );
      await t.visible(event(page, "pacote.visualizado"), "timeline: Motorista abriu o pacote");
      const viewText = await textOf(event(page, "pacote.visualizado"));
      t.check(viewText.includes("Primeiro documento aberto: DACTE"), "timeline: o primeiro documento aberto", viewText);
      await t.shot("tms-pacote-visto", { locator: release(page) });

      await t.step("A expedição tira o ticket de balança, anexado por engano: o pacote fica desatualizado");
      sql(
        `update public.freight_documents set status = 'excluido'
         where freight_id = ${freightOf(plate)} and kind = 'balanca';`,
      );
      await until(t, () => packageState(page), (value) => value === "desatualizado", "TMS: pacote desatualizado (versão 2)", 30000);

      await t.step("O app avisa que os documentos mudaram e não deixa confirmar a versão 2");
      await until(
        t,
        () => attr(pkg, "data-driver-package"),
        (value) => value === "desatualizado",
        "app: pacote desatualizado, sem recarregar (o app consulta a cada 10 s)",
        30000,
      );
      const outdatedNotice = await textOf(pkg.locator("[data-driver-package-outdated]"));
      t.check(
        outdatedNotice.includes("A expedição está atualizando os documentos desta viagem"),
        "app: aviso de que a expedição está atualizando os documentos",
        outdatedNotice,
      );
      t.check(await confirmReceipt(phone).isDisabled(), "app: Confirmar recebimento desabilitado");
      await t.visible(phone.getByText("Aguarde a versão nova dos documentos").first(), "app: dica para aguardar a versão nova");
      await t.shot("app-pacote-desatualizado", { page: phone });

      await t.step("O banco também recusa: nem a confirmação da versão 2 nem a saída para a entrega");
      const paulo = driverUser(DRIVERS.paulo);
      const stale = tryAs(paulo, `select public.driver_smartflow_package_confirm('${packageRow(plate, 2).id}');`);
      t.check(stale.includes("SMARTFLOW_PACKAGE_OUTDATED"), "banco: confirmação de pacote desatualizado recusada", stale.slice(0, 200));
      t.check(packageRow(plate, 2).confirmedAt === null, "banco: a versão 2 continua sem confirmação");
      const vehicleId = sqlValue(`select id from public.vehicles where plate = '${plate}';`);
      const leave = tryAs(paulo, `select public.driver_app_advance_stage('${vehicleId}', 'EM_ROTA_ENTREGA');`);
      t.check(
        leave.includes(
          "SMARTFLOW_RELEASE_BLOCKED: Os documentos mudaram depois do envio do pacote (versão 2). Envie o pacote de novo.",
        ),
        "banco: a saída pelo app é recusada com o motivo exato",
        leave.slice(0, 240),
      );
      t.check(stageOf(plate) === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "banco: o caminhão não foi para a Descarga");
      t.check(releaseOf(plate).releasedAt === null, "banco: viagem não liberada");
      t.check(eventCount(plate, "liberacao.liberada") === 0, "banco: nenhuma liberação registrada");

      await t.step("A expedição reenvia: versão 3, sem o ticket");
      await sendPackage(t, page, NOTE_V3, 3);
      t.check(packageRow(plate, 2)?.status === "substituido", "banco: versão 2 substituída");
      t.check(releaseOf(plate).driverConfirmedAt === null, "banco: pacote novo pede confirmação nova");

      await t.step("O app recebe a versão 3 sozinho");
      await until(
        t,
        () => attr(pkg, "data-driver-package-version"),
        (value) => value === "3",
        "app: versão 3 sem recarregar (o app consulta a cada 10 s)",
        30000,
      );
      const v3Kinds = await attrs(pkg.locator("[data-driver-package-item]"), "data-driver-package-item");
      t.check(v3Kinds.join(",") === "dacte,damdfe,ciot,nfe,nfe", "app: o ticket saiu do pacote", v3Kinds);
      const v3Viewed = await attrs(pkg.locator("[data-driver-package-item]"), "data-driver-package-viewed");
      t.check(v3Viewed.every((value) => value === "false"), "app: a versão nova começa sem arquivos abertos", v3Viewed);
      t.check((await textOf(pkg.locator("[data-driver-package-note]"))).includes(NOTE_V3), "app: a observação nova");
      await t.shot("app-pacote-v3", { page: phone });

      await t.step("O motorista confirma a versão 3 e a viagem sai para a entrega");
      await dismissToasts(phone);
      await confirmReceipt(phone).click();
      await expectToast(t, phone, "CT-e / MDF-e confirmado", "app: recebimento confirmado");
      await t.visible(phone.getByText("Em rota - indo descarregar").first(), "app: em rota para descarregar", 30000);
      await t.hidden(driverPackage(phone), "app: a etapa dos documentos ficou para trás", 15000);
      t.check(stageOf(plate) === "EM_ROTA_ENTREGA", "banco: etapa Em rota para entrega");
      const released = releaseOf(plate);
      t.check(!!released.releasedAt && released.mode === "regular", "banco: viagem liberada pela regra (sem exceção)", released);
      const releaseDetails = eventDetails(plate, "liberacao.liberada");
      t.check(
        releaseDetails?.origem === "driver_app" && releaseDetails?.etapa === "EM_ROTA_ENTREGA",
        "banco: a liberação registra a origem App Motorista e a etapa",
        releaseDetails,
      );
      const v3 = packageRow(plate, 3);
      t.check(
        v3.confirmedSource === "app" && v3.confirmedBy === DRIVERS.paulo.name,
        "banco: versão 3 confirmada pelo app, por Paulo Souza",
        v3,
      );
      await t.shot("app-em-rota", { page: phone });

      await t.step("A Central de Fretes mostra a viagem liberada");
      await until(t, () => releaseState(page), (value) => value === "liberada", "TMS: Viagem liberada, sem recarregar", 30000);
      t.check((await packageState(page)) === "confirmado", "TMS: recebimento confirmado (versão 3)");
      const confirmedText = await textOf(release(page).locator("[data-package-confirmed-at]"));
      t.check(
        confirmedText.includes("pelo App Motorista") && confirmedText.includes(DRIVERS.paulo.name),
        "TMS: confirmado pelo App Motorista, por Paulo Souza",
        confirmedText,
      );
      await t.visible(release(page).locator("[data-release-at]"), "TMS: data da liberação");
      await t.visible(event(page, "motorista.confirmou"), "timeline: Motorista confirmou o recebimento");
      const releasedText = await textOf(event(page, "liberacao.liberada"));
      t.check(releasedText.includes("app do motorista"), "timeline: Viagem liberada pelo app do motorista", releasedText);
      await t.shot("tms-viagem-liberada", { locator: release(page) });
    },
  },

  {
    id: "tms-liberacao-bloqueio",
    demands: ["39"],
    title: "Regra de liberação: o quadro recusa a Descarga com o motivo exato e só a dona autoriza a exceção, que vale uma vez",
    criteria: [
      "Arrastar para a Descarga com pendência é recusado, com o motivo exato, e a etapa não muda",
      "Operador e gestor não veem nem conseguem autorizar a exceção (tela e banco)",
      "A dona autoriza com motivo e ciência; a exceção fica registrada com quem, quando e as pendências cobertas",
      "Com a exceção, a viagem sai uma vez e fica marcada como liberada com exceção na tela e na timeline",
      "Voltando a etapa, a liberação deixa de valer e a exceção usada não vale de novo",
    ],
    async run(t) {
      const plate = "SFJ0J00";
      const operator = userId(OPERATOR);
      const page = await t.open({ name: "operador" });
      await t.login(OPERATOR, { page });

      await t.step("O operador arrasta o SFJ0J00 para a Descarga sem MDF-e e sem pacote");
      const move = await moveToDelivery(t, page, plate, "Motorista avisou que saiu do remetente");
      const refused = toast(page, "Viagem não liberada pelo SmartFlow.");
      await t.visible(refused, "aviso: viagem não liberada pelo SmartFlow");
      const refusedText = await textOf(refused);
      t.check(
        refusedText.includes("Falta emitir o MDF-e.") &&
          refusedText.includes("O pacote documental ainda não foi enviado ao motorista."),
        "aviso com o motivo exato",
        refusedText,
      );
      await t.shot("arrastar-bloqueado", { page });
      await t.visible(move, "o diálogo continua aberto depois da recusa");
      await move.getByRole("button", { name: "Cancelar" }).click({ timeout: 5000 });
      await t.hidden(move, "Cancelar fecha o diálogo sem mover o card");
      t.check(stageOf(plate) === "NOTA_APROVADA_AG_CTE", "banco: a etapa não mudou");
      t.check(releaseOf(plate).releasedAt === null, "banco: viagem não liberada");
      await until(
        t,
        () => attr(card(page, plate), "data-macro-stage"),
        (value) => value === "AGUARDANDO_CTE",
        "o card continua em Documentação",
      );

      await t.step("No detalhe, a liberação mostra as pendências; o operador não tem a exceção");
      await closeAll(page);
      await openRelease(t, page, plate);
      t.check((await releaseState(page)) === "bloqueada", "liberação: viagem bloqueada");
      t.check(
        sameList(await blockerCodes(page), ["MDFE_PENDENTE", "PACOTE_NAO_ENVIADO"]),
        "pendências: MDF-e e pacote",
      );
      t.check((await releaseAction(page, "override").count()) === 0, "operador: sem Liberar com exceção");
      t.check((await releaseAction(page, "reconcile").count()) === 0, "operador: sem Conciliar");
      await t.shot("operador-sem-excecao", { locator: release(page) });
      const operatorTry = tryAs(
        operator,
        `select public.smartflow_release_override(${freightOf(plate)}, '${q(OVERRIDE_REASON)}');`,
      );
      t.check(
        operatorTry.includes("SMARTFLOW_PERMISSION_DENIED:smartflow.release.override"),
        "banco: operador não autoriza exceção",
        operatorTry.slice(0, 200),
      );

      await t.step("O gestor também não autoriza exceção");
      const manager = await t.open({ name: "gestor" });
      await t.login(MANAGER, { page: manager });
      await openRelease(t, manager, plate);
      t.check((await releaseAction(manager, "override").count()) === 0, "gestor: sem Liberar com exceção");
      await t.visible(releaseAction(manager, "reconcile"), "gestor: com Conciliar (a conciliação é dele)");
      const managerTry = tryAs(
        userId(MANAGER),
        `select public.smartflow_release_override(${freightOf(plate)}, '${q(OVERRIDE_REASON)}');`,
      );
      t.check(
        managerTry.includes("SMARTFLOW_PERMISSION_DENIED:smartflow.release.override"),
        "banco: gestor não autoriza exceção",
        managerTry.slice(0, 200),
      );
      t.check(releaseOf(plate).override === null, "banco: nenhuma exceção gravada");

      await t.step("A dona autoriza a exceção, com motivo e ciência");
      const owner = await t.open({ name: "dona" });
      await t.login(OWNER, { page: owner });
      await openRelease(t, owner, plate);
      await dismissToasts(owner);
      await releaseAction(owner, "override").click();
      const box = releaseDialog(owner, "override");
      await t.visible(box, "diálogo Liberar a viagem com exceção");
      const covered = await attrs(box.locator("[data-override-blocker]"), "data-override-blocker");
      t.check(sameList(covered, ["MDFE_PENDENTE", "PACOTE_NAO_ENVIADO"]), "o diálogo lista as pendências de agora", covered);
      const confirm = box.locator('[data-release-confirm="override"]');
      await box.locator("[data-override-reason]").fill("Urgente");
      t.check(await confirm.isDisabled(), "motivo curto: Autorizar exceção desabilitado");
      await box.locator("[data-override-reason]").fill(OVERRIDE_REASON);
      t.check(await confirm.isDisabled(), "sem a ciência: Autorizar exceção desabilitado");
      await box.locator("[data-override-ack]").click();
      t.check(await confirm.isEnabled(), "com motivo e ciência: Autorizar exceção disponível");
      await t.shot("dona-autoriza-excecao", { page: owner });
      await confirm.click();
      await expectToast(t, owner, "Exceção autorizada", "aviso: exceção autorizada");
      const overrideBox = release(owner).locator("[data-release-override]");
      await t.visible(overrideBox, "a liberação mostra a exceção autorizada");
      const overrideText = await textOf(overrideBox);
      t.check(
        overrideText.includes(`Exceção autorizada por ${OWNER_LABEL}`) && overrideText.includes("Motivo: SEFAZ do MDF-e fora do ar"),
        "exceção: quem autorizou e o motivo",
        overrideText,
      );
      await t.hidden(releaseAction(owner, "override"), "a exceção cobre as pendências: o botão some");
      const stored = releaseOf(plate).override;
      const hours = (Date.parse(stored?.expiresAt) - Date.parse(stored?.at)) / 3_600_000;
      t.check(
        stored?.byLabel === OWNER_LABEL &&
          sameList(stored?.codes ?? [], ["MDFE_PENDENTE", "PACOTE_NAO_ENVIADO"]) &&
          Math.abs(hours - 4) < 0.01,
        "banco: exceção da dona, com as pendências cobertas e validade de 4 horas",
        stored,
      );
      await t.visible(event(owner, "liberacao.excecao_autorizada"), "timeline: Exceção da liberação autorizada");
      await t.shot("excecao-autorizada", { locator: release(owner) });

      await t.step("O operador arrasta de novo: a viagem sai pela exceção");
      await moveToDelivery(t, page, plate, "Motorista saiu com o DACTE; MDF-e em contingência");
      await expectToast(t, page, `${plate}: Em rota para entrega.`, "aviso: card movido para Em rota para entrega");
      await until(t, () => stageOf(plate), (value) => value === "EM_ROTA_ENTREGA", "banco: etapa Em rota para entrega");
      const used = releaseOf(plate);
      t.check(
        !!used.releasedAt && used.mode === "excecao" && used.override === null,
        "banco: liberada com exceção e a exceção foi consumida",
        used,
      );
      const exceptionDetails = eventDetails(plate, "liberacao.liberada_excecao");
      t.check(
        exceptionDetails?.autorizada_por === OWNER_LABEL && exceptionDetails?.origem === "manual_override",
        "banco: a liberação guarda quem autorizou e a origem (movimentação manual)",
        exceptionDetails,
      );
      await until(t, () => releaseState(owner), (value) => value === "liberada_excecao", "dona: Viagem liberada com exceção, sem recarregar", 30000);
      const exceptionText = await textOf(event(owner, "liberacao.liberada_excecao"));
      t.check(
        exceptionText.includes("Viagem liberada por exceção") && exceptionText.includes(`Autorizada por ${OWNER_LABEL}`),
        "timeline: Viagem liberada por exceção, com quem autorizou",
        exceptionText,
      );
      await t.shot("liberada-com-excecao", { locator: release(owner) });

      await t.step("Correção para trás: a liberação deixa de valer e a exceção usada não vale de novo");
      asUser(
        operator,
        `select public.set_vehicle_status(
          p_vehicle_id => (select id from public.vehicles where plate = '${plate}'),
          p_status => 'aguardando-cte', p_source => 'Operador',
          p_description => 'Correção: o caminhão ainda não saiu do remetente',
          p_freight_stage => 'NOTA_APROVADA_AG_CTE');`,
      );
      t.check(releaseOf(plate).releasedAt === null, "banco: a volta tira a liberação");
      const forward = tryAs(
        operator,
        `select public.set_vehicle_status(
          p_vehicle_id => (select id from public.vehicles where plate = '${plate}'),
          p_status => 'rota-descarregar', p_source => 'Operador',
          p_description => 'Saída para a entrega', p_freight_stage => 'EM_ROTA_ENTREGA');`,
      );
      t.check(
        forward.includes("SMARTFLOW_RELEASE_BLOCKED") && forward.includes("Falta emitir o MDF-e."),
        "banco: sem exceção nova, a saída volta a ser recusada",
        forward.slice(0, 240),
      );
      await until(t, () => releaseState(owner), (value) => value === "bloqueada", "dona: viagem bloqueada de novo", 30000);
      await t.visible(releaseAction(owner, "override"), "dona: Liberar com exceção volta a aparecer");
      await t.shot("bloqueada-de-novo", { locator: release(owner) });
    },
  },

  {
    id: "tms-entrega-sem-app",
    demands: ["37", "38", "39"],
    title: "Motorista sem o App: a expedição entrega o pacote, registra como entregou e a viagem sai",
    criteria: [
      "Para motorista sem o App Motorista o pacote vai pela expedição, com o comprovante do CIOT da IPEF",
      "O link do motorista terceiro recusa a saída carregado com o motivo exato enquanto a viagem não está liberada",
      "Registrar a entrega pede o canal, a data e como o motorista confirmou (com validação na tela)",
      "A entrega registrada vale como confirmação e aparece no cartão e na timeline; não se registra duas vezes",
      "Com a entrega registrada, arrastar para a Descarga libera a viagem pela regra",
    ],
    async run(t) {
      const plate = "TRC4D44";
      const page = await t.open();
      await t.login(OPERATOR);

      await t.step("TRC4D44: CT-e, CIOT da IPEF e MDF-e prontos; o motorista não usa o App Motorista");
      await openRelease(t, page, plate);
      await until(t, () => packageState(page), (value) => value === "pronto", "pacote pronto para enviar");
      const driverLine = await textOf(release(page).locator("[data-package-driver]"));
      t.check(
        (await attr(release(page).locator("[data-package-driver]"), "data-package-driver")) === "expedicao" &&
          driverLine.includes("João Terceiro") && driverLine.includes("sem App Motorista"),
        "motorista: João Terceiro, sem App Motorista",
        driverLine,
      );
      const hint = await textOf(packageCard(page));
      t.check(hint.includes("registre a entrega ao motorista"), "dica: enviar e registrar a entrega", hint);
      const ipef = await textOf(release(page).locator('[data-package-item="ciot"]'));
      t.check(ipef.includes("IPEF de teste"), "o CIOT mostra a instituição de pagamento", ipef);
      await expectPdf(
        t,
        page,
        release(page).locator('[data-package-item="ciot"] [data-package-open]'),
        "o comprovante do CIOT da IPEF abre o PDF",
      );
      await t.shot("terceiro-pacote-pronto", { locator: release(page) });

      await t.step("Enviar o pacote: vai pela expedição");
      await dismissToasts(page);
      await releaseAction(page, "send").click();
      const send = releaseDialog(page, "send");
      t.check(
        (await textOf(send)).includes("O motorista não usa o App Motorista"),
        "o diálogo avisa que a entrega é pela expedição",
      );
      await send.locator('[data-release-confirm="send"]').click();
      const sent = toast(page, "Pacote enviado (versão 1)");
      await t.visible(sent, "aviso: pacote enviado, versão 1");
      t.check((await textOf(sent)).includes("Entregue os arquivos ao motorista e registre a entrega."), "aviso: registre a entrega");
      await until(t, () => attr(packageCard(page), "data-package-channel"), (value) => value === "expedicao", "canal: entrega pela expedição");
      t.check(packageRow(plate, 1)?.channel === "expedicao", "banco: canal expedição");
      t.check(stageOf(plate) === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "banco: aguardando o motorista");
      t.check(sameList(blockersOf(plate), ["MOTORISTA_NAO_CONFIRMOU"]), "banco: falta a confirmação do motorista");

      await t.step("Link do motorista terceiro: sem a confirmação, \"Carregado, saindo\" é recusado com o motivo");
      const token = createDriverLink(plate, "5511988887703");
      const link = await t.open({ mobile: true, name: "link-terceiro" });
      await link.goto(`${clientUrl("sf-teste")}/motorista/${token}`, { waitUntil: "domcontentloaded" });
      const loaded = link.getByRole("button", { name: "Carregado, saindo" });
      await t.visible(loaded, "link do terceiro aberto: botão Carregado, saindo");
      await loaded.click();
      const refused = toast(link, "A viagem ainda não foi liberada pela expedição.");
      await t.visible(refused, "link: a saída é recusada porque a viagem não foi liberada");
      const refusedText = await textOf(refused);
      t.check(
        refusedText.includes("O motorista ainda não confirmou o recebimento do pacote (versão 1)."),
        "link: o motivo exato da pendência",
        refusedText,
      );
      t.check(stageOf(plate) === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "banco: o card continua aguardando o motorista");
      t.check(!releaseOf(plate).releasedAt, "banco: a viagem continua sem liberação");
      await t.shot("link-terceiro-recusado", { page: link });

      await t.step("Registrar a entrega: canal, data e como o motorista confirmou");
      await dismissToasts(page);
      await releaseAction(page, "deliver").click();
      const deliver = releaseDialog(page, "deliver");
      await t.visible(deliver, "diálogo Registrar a entrega do pacote (versão 1)");
      const confirm = deliver.locator('[data-release-confirm="deliver"]');
      t.check(await confirm.isDisabled(), "sem canal e sem motivo: Registrar entrega desabilitado");
      await choose(page, deliver.locator("[data-delivery-channel]"), '[data-delivery-channel-option="whatsapp"]');
      await deliver.locator("[data-delivery-reason]").fill("Recebido");
      t.check(await confirm.isDisabled(), "motivo curto: desabilitado");
      const reason = "PDFs enviados no WhatsApp do João, que respondeu recebido às 10h";
      await deliver.locator("[data-delivery-reason]").fill(reason);
      const when = deliver.locator("[data-delivery-at]");
      const original = await when.inputValue();
      // Um ano depois do valor sugerido (agora): fica no futuro em qualquer data em que o teste rodar.
      await when.fill(`${Number(original.slice(0, 4)) + 1}${original.slice(4)}`);
      t.check(await confirm.isDisabled(), "data no futuro: desabilitado");
      await when.fill(original);
      t.check(await confirm.isEnabled(), "canal, data e motivo: Registrar entrega disponível");
      await t.shot("registrar-entrega", { page });
      await confirm.click();
      await expectToast(t, page, "Entrega registrada", "aviso: entrega registrada");
      await until(t, () => packageState(page), (value) => value === "confirmado", "pacote: recebimento confirmado");
      const meta = await textOf(release(page).locator("[data-package-meta]"));
      t.check(
        meta.includes("registrado pela expedição") && meta.includes(`Canal: WhatsApp · ${reason}`),
        "cartão: registrado pela expedição, com canal e motivo",
        meta,
      );
      const v1 = packageRow(plate, 1);
      t.check(
        v1.confirmedSource === "expedicao" && v1.confirmChannel === "whatsapp" && v1.confirmReason === reason && v1.confirmedBy === OPERATOR_LABEL,
        "banco: confirmação pela expedição, canal, motivo e quem registrou",
        v1,
      );
      t.check(!!releaseOf(plate).driverConfirmedAt, "banco: motorista confirmado no frete");
      await until(t, () => releaseState(page), (value) => value === "pronta", "liberação: Pronta para liberar");
      const delivered = await textOf(event(page, "pacote.entregue"));
      t.check(
        delivered.includes("Entrega do pacote registrada (versão 1)") && delivered.includes("Canal: WhatsApp."),
        "timeline: entrega registrada, com o canal",
        delivered,
      );
      const twice = tryAs(
        userId(OPERATOR),
        `select public.smartflow_register_package_delivery(${freightOf(plate)}, 'telefone', 'Motorista ligou confirmando', null);`,
      );
      t.check(twice.includes("SMARTFLOW_PACKAGE_ALREADY_CONFIRMED"), "banco: a entrega não se registra duas vezes", twice.slice(0, 200));
      await t.shot("entrega-registrada", { locator: release(page) });

      await t.step("Arrastar para a Descarga: a viagem sai pela regra");
      await moveToDelivery(t, page, plate, "Motorista saiu do remetente com os documentos");
      await expectToast(t, page, `${plate}: Em rota para entrega.`, "aviso: card movido para Em rota para entrega");
      await until(t, () => stageOf(plate), (value) => value === "EM_ROTA_ENTREGA", "banco: etapa Em rota para entrega");
      const released = releaseOf(plate);
      t.check(!!released.releasedAt && released.mode === "regular", "banco: liberada pela regra", released);
      t.check(eventDetails(plate, "liberacao.liberada")?.origem === "manual_override", "banco: origem movimentação manual");
      await closeAll(page);
      await openRelease(t, page, plate);
      t.check((await releaseState(page)) === "liberada", "liberação: Viagem liberada");
      const releasedText = await textOf(event(page, "liberacao.liberada"));
      t.check(releasedText.includes("movimentação manual no quadro"), "timeline: liberada pela movimentação manual", releasedText);
      await t.shot("terceiro-liberado", { locator: release(page) });
    },
  },

  {
    id: "tms-conciliacao",
    demands: ["40"],
    title: "Conciliação manual: fonte, data, motivo e comprovante, antes e depois no histórico, sem fabricar documento oficial",
    criteria: [
      "Dispensar um documento oficial pede o comprovante; o registro guarda fonte, data, motivo, autor e o antes e depois",
      "A confirmação do motorista por telefone entra como conciliação e vale para a liberação",
      "Divergência em CT-e, CIOT ou MDF-e pede a consulta à integração; o status só muda pela SEFAZ ou ANTT",
      "A tela só oferece as conciliações possíveis; o banco recusa conciliar documento oficial e não deixa mudar o histórico",
    ],
    async run(t) {
      const plate = "SFE5E55";
      const manager = userId(MANAGER);
      const page = await t.open();
      await t.login(MANAGER);

      await t.step("SFE5E55: carga própria, CT-e e CIOT dispensados; o MDF-e saiu no sistema da matriz");
      await openRelease(t, page, plate);
      t.check(sameList(await blockerCodes(page), ["MDFE_PENDENTE", "PACOTE_NAO_ENVIADO"]), "pendências: MDF-e e pacote");
      t.check((await packageState(page)) === "sem_documentos", "pacote: ainda não pode sair");

      await t.step("Conciliar: dispensar o MDF-e pede o comprovante");
      await dismissToasts(page);
      await releaseAction(page, "reconcile").click();
      const box = releaseDialog(page, "reconcile");
      await t.visible(box, "diálogo Conciliação manual");
      await box.locator("[data-reconcile-step]").click();
      const steps = await attrs(page.locator("[data-reconcile-step-option]"), "data-reconcile-step-option");
      t.check(
        sameList(steps, ["motorista_confirmou", "exigencia"]),
        "a tela só oferece o que dá para conciliar (sem documento oficial no frete, sem consulta)",
        steps,
      );
      await page.locator('[data-reconcile-step-option="exigencia"]').click();
      await choose(page, box.locator("[data-reconcile-stream]"), '[data-reconcile-stream-option="mdfe"]');
      await choose(page, box.locator("[data-reconcile-source]"), '[data-reconcile-source-option="sistema_externo"]');
      const reason = "MDF-e 88123 emitido pela matriz em outro sistema; DAMDFE anexado como comprovante.";
      await box.locator("[data-reconcile-reason]").fill(reason);
      const problem = await textOf(box.locator("[data-reconcile-problem]"));
      t.check(problem.includes("Dispensar CT-e, CIOT ou MDF-e exige o comprovante anexado."), "sem anexo: a tela pede o comprovante", problem);
      const confirm = box.locator('[data-release-confirm="reconcile"]');
      t.check(await confirm.isDisabled(), "sem anexo: Registrar conciliação desabilitado");
      await box.locator("[data-reconcile-file]").setInputFiles({
        name: "damdfe-matriz-sfe5e55.pdf",
        mimeType: "application/pdf",
        buffer: samplePdf(["DAMDFE - MDF-e 88123 - EMITIDO PELA MATRIZ", "Placa SFE5E55 - SEM VALOR FISCAL"]),
      });
      t.check(await confirm.isEnabled(), "com o comprovante: Registrar conciliação disponível");
      await t.shot("conciliar-dispensa-mdfe", { page });
      await confirm.click();
      await expectToast(t, page, "Conciliação registrada", "aviso: conciliação registrada");
      const entry = release(page).locator('[data-reconciliation="exigencia"]');
      await t.visible(entry, "a conciliação aparece na lista");
      const entryText = await textOf(entry);
      t.check(
        entryText.includes("MDF-e: exigido → dispensado") &&
          entryText.includes("Fonte: Outro sistema") &&
          entryText.includes(reason) &&
          entryText.includes(MANAGER_LABEL),
        "lista: antes e depois, fonte, motivo e autor",
        entryText,
      );
      const [row] = sql(
        `select step, source, before_state::text, after_state::text, attachment_path, attachment_name, created_by_label
         from public.freight_smartflow_reconciliations where freight_id = ${freightOf(plate)} order by created_at desc limit 1;`,
      );
      t.check(
        row?.[0] === "exigencia" && row[1] === "sistema_externo" &&
          JSON.parse(row[2]).mdfe === "exigido" && JSON.parse(row[3]).mdfe === "dispensado" &&
          row[5] === "damdfe-matriz-sfe5e55.pdf" && row[6] === MANAGER_LABEL,
        "banco: a conciliação guarda microetapa, fonte, antes, depois, anexo e autor",
        row,
      );
      t.check(
        row[4].startsWith(`${tenantId()}/${freightIdOf(plate)}/smartflow/conciliacao/`) &&
          count(`select count(*) from storage.objects where bucket_id = 'freight-documents' and name = '${row[4]}';`) === 1,
        "banco: o comprovante está guardado na pasta da conciliação do frete",
        row[4],
      );
      t.check(releaseOf(plate).requirements.mdfe === false, "banco: MDF-e dispensado no frete");
      await expectPdf(t, page, entry.locator("[data-reconciliation-file]"), "o comprovante da conciliação abre o PDF");
      await until(t, () => packageState(page), (value) => value === "pronto", "pacote: pronto para enviar");
      t.check(sameList(await blockerCodes(page), ["PACOTE_NAO_ENVIADO"]), "liberação: falta só o pacote");
      await t.visible(event(page, "conciliacao.registrada"), "timeline: Conciliação registrada");
      await t.shot("conciliacao-registrada", { locator: release(page) });

      await t.step("O pacote sai só com as NF-e e o motorista confirma por telefone");
      await sendPackage(t, page, null, 1);
      t.check(packageRow(plate, 1)?.kinds === "nfe,nfe", "banco: o pacote leva as duas NF-e");
      await dismissToasts(page);
      await releaseAction(page, "reconcile").click();
      const phoneBox = releaseDialog(page, "reconcile");
      await t.visible(phoneBox, "diálogo Conciliação manual");
      t.check(
        (await textOf(phoneBox.locator("[data-reconcile-step]"))).includes("Motorista confirmou o recebimento"),
        "a conciliação começa pela confirmação do motorista",
      );
      await choose(page, phoneBox.locator("[data-reconcile-source]"), '[data-reconcile-source-option="telefone"]');
      await phoneBox
        .locator("[data-reconcile-reason]")
        .fill("Renato ligou às 9h e confirmou que recebeu as duas NF-e no WhatsApp.");
      await phoneBox.locator('[data-release-confirm="reconcile"]').click();
      await expectToast(t, page, "Conciliação registrada", "aviso: confirmação do motorista conciliada");
      await until(t, () => packageState(page), (value) => value === "confirmado", "pacote: recebimento confirmado");
      t.check((await textOf(packageCard(page))).includes("Confirmação por conciliação."), "cartão: confirmação por conciliação");
      t.check(packageRow(plate, 1)?.confirmedSource === "conciliacao", "banco: confirmação de origem conciliação");
      await until(t, () => releaseState(page), (value) => value === "pronta", "liberação: Pronta para liberar");
      await t.shot("motorista-confirmou-por-telefone", { locator: release(page) });

      await t.step("Divergência no CT-e do SFG7G77: o FrotaK pede a consulta à integração");
      const other = "SFG7G77";
      const cte = liveDocument(other, "cte");
      const attemptsBefore = count(
        `select count(*) from public.freight_fiscal_attempts where document_id = '${cte}' and operation = 'consulta';`,
      );
      await closeAll(page);
      await openRelease(t, page, other);
      await dismissToasts(page);
      await releaseAction(page, "reconcile").click();
      const check = releaseDialog(page, "reconcile");
      await choose(page, check.locator("[data-reconcile-step]"), '[data-reconcile-step-option="consulta_documento"]');
      await check.locator("[data-reconcile-document]").click();
      const docs = await attrs(page.locator("[data-reconcile-document-option]"), "data-reconcile-document-option");
      t.check(sameList(docs, ["cte", "ciot"]), "documentos oficiais do frete: CT-e e CIOT", docs);
      await page.locator('[data-reconcile-document-option="cte"]').click();
      await choose(page, check.locator("[data-reconcile-source]"), '[data-reconcile-source-option="portal_oficial"]');
      await check
        .locator("[data-reconcile-reason]")
        .fill("No portal da SEFAZ o CT-e 1302 aparece com evento novo; conferir a situação.");
      await t.shot("conciliar-consulta-cte", { page });
      await check.locator('[data-release-confirm="reconcile"]').click();
      await expectToast(t, page, "Conciliação registrada", "aviso: divergência registrada");
      const divergence = release(page).locator('[data-reconciliation="consulta_documento"]');
      await t.visible(divergence, "a divergência aparece na lista");
      const divergenceText = await textOf(divergence);
      t.check(
        divergenceText.includes("Documento: CT-e") &&
          divergenceText.includes("Situação: autorizado") &&
          divergenceText.includes("Consulta: - → pedida à integração"),
        "lista: documento, situação e a consulta pedida",
        divergenceText,
      );
      await until(
        t,
        () =>
          count(
            `select count(*) from public.freight_fiscal_attempts where document_id = '${cte}' and operation = 'consulta';`,
          ),
        (value) => value > attemptsBefore,
        "a integração consultou o CT-e (consulta agendada)",
        30000,
      );
      t.check(
        sqlValue(`select status from public.freight_fiscal_documents where id = '${cte}';`) === "autorizado",
        "banco: a conciliação não mudou o status do CT-e (só a SEFAZ muda)",
      );
      await t.shot("divergencia-consultada", { locator: release(page) });

      await t.step("O banco recusa conciliar documento oficial e não deixa mudar o histórico");
      const input = `'{"source": "telefone", "occurredAt": "${new Date().toISOString()}", "reason": "Motorista disse que o CT-e foi autorizado"}'::jsonb`;
      for (const step of ["cte_autorizado", "mdfe_encerrado", "documento_emitido"]) {
        const refused = tryAs(manager, `select public.smartflow_reconcile(${freightOf(other)}, '${step}', ${input});`);
        t.check(refused.includes("SMARTFLOW_RECONCILE_OFFICIAL"), `banco: "${step}" recusado (documento oficial)`, refused.slice(0, 200));
      }
      const before = count(`select count(*) from public.freight_smartflow_reconciliations;`);
      const changed = tryRaw(`update public.freight_smartflow_reconciliations set reason = 'Texto trocado depois do fato' where freight_id = ${freightOf(plate)};`);
      t.check(changed.includes("SMARTFLOW_HISTORY_IMMUTABLE"), "banco: alterar conciliação é bloqueado", changed.slice(0, 200));
      const removed = tryRaw(`delete from public.freight_smartflow_reconciliations where freight_id = ${freightOf(plate)};`);
      t.check(removed.includes("SMARTFLOW_HISTORY_IMMUTABLE"), "banco: apagar conciliação é bloqueado", removed.slice(0, 200));
      t.check(count(`select count(*) from public.freight_smartflow_reconciliations;`) === before, "banco: o histórico continua inteiro");
    },
  },

  {
    id: "permissoes-e-desligado",
    demands: ["37", "38", "39", "40"],
    title: "Perfis, isolamento do motorista e SmartFlow desligado: cada um só faz o que pode e o fluxo antigo volta",
    criteria: [
      "Leitura vê a liberação e o pacote sem nenhuma ação; operador não autoriza exceção nem concilia (tela e banco)",
      "O motorista só lê e confirma o pacote do próprio frete, nem os arquivos de outro frete",
      "Sem pacote, o app mostra a espera e não deixa confirmar",
      "Com o SmartFlow desligado a seção some do TMS, o app volta à tela antiga e a regra de liberação não age",
      "Na tela antiga, abrir o CT-e ou um arquivo da aba Docs abre uma aba nova e o motorista continua no app",
    ],
    async run(t) {
      const viewer = await t.open({ name: "leitura" });
      await t.login(VIEWER, { page: viewer });

      await t.step("Leitura vê a liberação e o pacote, sem nenhuma ação");
      await openRelease(t, viewer, "SFD4D44");
      t.check((await releaseState(viewer)) === "liberada", "leitura: Viagem liberada do SFD4D44");
      t.check((await release(viewer).locator("[data-release-action]").count()) === 0, "leitura: nenhuma ação");
      t.check((await release(viewer).locator("[data-package-item]").count()) === 5, "leitura: vê os documentos do pacote");
      await t.shot("leitura-sem-acoes", { locator: release(viewer) });

      await t.step("Operador: sem exceção e sem conciliação na tela");
      const operatorPage = await t.open({ name: "operador" });
      await t.login(OPERATOR, { page: operatorPage });
      await openRelease(t, operatorPage, "SFG7G77");
      t.check((await releaseAction(operatorPage, "override").count()) === 0, "operador: sem Liberar com exceção");
      t.check((await releaseAction(operatorPage, "reconcile").count()) === 0, "operador: sem Conciliar");
      await t.visible(operatorPage.locator("[data-reconciliations-toggle]"), "operador: vê o histórico de conciliações");
      await t.shot("operador-acoes", { locator: release(operatorPage) });

      await t.step("O banco confere cada perfil");
      const freight = freightOf("SFG7G77");
      const input = `'{"source": "telefone", "occurredAt": "${new Date().toISOString()}", "reason": "Motorista confirmou por telefone"}'::jsonb`;
      const checks = [
        [VIEWER, `select public.smartflow_send_driver_package(${freight}, null);`, "smartflow.documents.issue", "leitura não envia pacote"],
        [VIEWER, `select public.smartflow_register_package_delivery(${freight}, 'telefone', 'Motorista confirmou', null);`, "smartflow.documents.issue", "leitura não registra entrega"],
        [VIEWER, `select public.smartflow_reconcile(${freight}, 'motorista_confirmou', ${input});`, "smartflow.reconcile", "leitura não concilia"],
        [VIEWER, `select public.smartflow_release_override(${freight}, '${q(OVERRIDE_REASON)}');`, "smartflow.release.override", "leitura não autoriza exceção"],
        [OPERATOR, `select public.smartflow_reconcile(${freight}, 'motorista_confirmou', ${input});`, "smartflow.reconcile", "operador não concilia"],
        [OPERATOR, `select public.smartflow_release_override(${freight}, '${q(OVERRIDE_REASON)}');`, "smartflow.release.override", "operador não autoriza exceção"],
        [MANAGER, `select public.smartflow_release_override(${freight}, '${q(OVERRIDE_REASON)}');`, "smartflow.release.override", "gestor não autoriza exceção"],
      ];
      for (const [email, statement, permission, message] of checks) {
        const result = tryAs(userId(email), statement);
        t.check(result.includes(`SMARTFLOW_PERMISSION_DENIED:${permission}`), `banco: ${message}`, result.slice(0, 200));
      }
      const readable = asUserValue(userId(VIEWER), `select (public.get_smartflow_trip(${freight}) -> 'can')::text;`);
      t.check(
        JSON.stringify(JSON.parse(readable)) === JSON.stringify({ send: false, override: false, reconcile: false }),
        "banco: leitura lê a viagem, sem nenhuma permissão de ação",
        readable,
      );

      await t.step("O motorista só vê e confirma o pacote do próprio frete");
      const ana = driverUser(DRIVERS.ana);
      const paulo = packageRow("SFD4D44", 3);
      const own = JSON.parse(asUserValue(ana, `select public.get_driver_smartflow_package()::text;`));
      t.check(
        own.enabled === true && own.freightId === freightIdOf("SFF6F66") && own.package === null,
        "Ana: o frete dela (SFF6F66), ainda sem pacote",
        own,
      );
      const foreignConfirm = tryAs(ana, `select public.driver_smartflow_package_confirm('${paulo.id}');`);
      t.check(foreignConfirm.includes("SMARTFLOW_PACKAGE_NOT_FOUND"), "Ana não confirma o pacote do Paulo", foreignConfirm.slice(0, 200));
      const foreignView = tryAs(ana, `select public.driver_smartflow_package_viewed('${paulo.id}', 'cte:${liveDocument("SFD4D44", "cte")}');`);
      t.check(foreignView.includes("SMARTFLOW_PACKAGE_NOT_FOUND"), "Ana não marca arquivo do pacote do Paulo", foreignView.slice(0, 200));
      const pauloDacte = sqlValue(`select pdf_storage_path from public.freight_fiscal_documents where id = '${liveDocument("SFD4D44", "cte")}';`);
      const anaDacte = sqlValue(`select pdf_storage_path from public.freight_fiscal_documents where id = '${liveDocument("SFF6F66", "cte")}';`);
      const sees = (name) =>
        Number(asUserValue(ana, `select count(*) from storage.objects where bucket_id = 'freight-documents' and name = '${name}';`));
      t.check(sees(pauloDacte) === 0, "Ana não lê o DACTE do frete do Paulo");
      t.check(sees(anaDacte) === 1, "Ana lê o DACTE do próprio frete");

      await t.step("App da Ana: sem pacote, a confirmação espera a expedição");
      const phone = await t.open({ mobile: true, name: "app-ana" });
      await driverLogin(t, phone, DRIVERS.ana);
      const waiting = driverPackage(phone);
      await t.visible(waiting, "app: painel de documentos", 30000);
      t.check((await attr(waiting, "data-driver-package")) === "aguardando", "app: aguardando o pacote");
      t.check((await textOf(waiting)).includes("Aguardando o pacote de documentos"), "app: texto de espera");
      t.check(await confirmReceipt(phone).isDisabled(), "app: Confirmar recebimento desabilitado");
      await t.visible(phone.getByText("Aguarde a expedição enviar os documentos").first(), "app: dica para aguardar a expedição");
      await t.shot("app-aguardando-pacote", { page: phone });

      await t.step("SmartFlow desligado: o TMS e o app voltam ao fluxo de antes");
      sql(`select public.master_set_tenant_module(${TENANT}, 'smartflow_docs', false, '${PLATFORM}');`);
      await closeAll(operatorPage);
      await openBoard(t, operatorPage);
      await t.hidden(segmentTab(operatorPage, "propria"), "TMS: sem as abas do SmartFlow");
      await openFreight(operatorPage, "SFG7G77");
      await pause(2000);
      t.check((await release(operatorPage).count()) === 0, "TMS: sem a seção Liberação da viagem");
      await t.shot("tms-desligado", { page: operatorPage });
      await phone.reload({ waitUntil: "domcontentloaded" });
      await phone
        .getByText("Continuar viagem")
        .first()
        .click({ timeout: 8000 })
        .catch(() => undefined);
      await t.visible(phone.getByText("Aguardando emissao da CT-e").first(), "app: tela antiga do CT-e", 30000);
      t.check((await driverPackage(phone).count()) === 0, "app: sem o painel do pacote");
      const off = JSON.parse(asUserValue(ana, `select public.get_driver_smartflow_package()::text;`));
      t.check(off.enabled === false, "banco: o app recebe SmartFlow desligado", off);
      await t.shot("app-desligado", { page: phone });

      await t.step("Tela antiga: abrir o CT-e e os arquivos do frete não tira o motorista do app");
      const legacyCte = await attachToFreight("SFF6F66", "cte", "cte-antigo-sff6f66.pdf", ["CT-e do fluxo antigo", "SFF6F66"]);
      await phone.reload({ waitUntil: "domcontentloaded" });
      await phone
        .getByText("Continuar viagem")
        .first()
        .click({ timeout: 8000 })
        .catch(() => undefined);
      const viewCte = phone.getByRole("button", { name: "Visualizar" });
      await t.visible(viewCte.first(), "app: o CT-e anexado pela expedição na tela antiga", 30000);
      const appUrl = phone.url();
      await expectPdf(t, phone, viewCte, "app: Visualizar o CT-e abre o PDF numa aba nova");
      await pause(1500);
      t.check(phone.url() === appUrl, "app: o motorista continua no app depois de abrir o CT-e", phone.url());
      await phone.locator("nav").getByRole("button", { name: "Docs" }).click();
      const viewFile = phone.getByRole("button", { name: "Visualizar" });
      await t.visible(viewFile.first(), "app: aba Docs com o arquivo do frete");
      await expectPdf(t, phone, viewFile, "app: Visualizar na aba Docs abre o PDF numa aba nova");
      await pause(1500);
      t.check(phone.url() === appUrl, "app: o motorista continua no app depois de abrir o arquivo na aba Docs", phone.url());
      await t.shot("app-desligado-docs", { page: phone });
      sql(`update public.freight_documents set status = 'excluido' where storage_path = '${legacyCte}';`);
      t.log("CT-e do fluxo antigo tirado do frete para os próximos cenários");

      const legacy = tryAs(
        userId(OPERATOR),
        `select public.set_vehicle_status(
          p_vehicle_id => (select id from public.vehicles where plate = 'SFG7G77'),
          p_status => 'rota-descarregar', p_source => 'Operador',
          p_description => 'Saída para a entrega', p_freight_stage => 'EM_ROTA_ENTREGA');`,
      );
      t.check(legacy === "passou", "banco: desligado, a regra de liberação não age (fluxo de antes)", legacy.slice(0, 200));
      t.check(
        releaseOf("SFG7G77").releasedAt === null && eventCount("SFG7G77", "liberacao.liberada") === 0,
        "banco: nenhuma liberação do SmartFlow registrada",
      );
      sql(`select public.master_set_tenant_module(${TENANT}, 'smartflow_docs', true, '${PLATFORM}');`);
      t.log("SmartFlow religado para os próximos cenários");
    },
  },

  {
    id: "celular-e-tema-escuro",
    demands: ["37", "38", "39", "40"],
    title: "Celular e tema escuro: liberação, pacote, exceção, conciliação e o App Motorista",
    criteria: [
      "A seção de liberação cabe na largura do celular, no claro e no escuro",
      "No tema escuro as pendências, a exceção e o diálogo continuam legíveis",
      "O App Motorista mostra o pacote no tema escuro",
    ],
    async run(t) {
      await t.step("TMS no celular: a liberação e o pacote do TRC4D44");
      const phone = await t.open({ mobile: true, name: "celular" });
      await t.login(OPERATOR, { page: phone });
      await openRelease(t, phone, "TRC4D44");
      t.check(await fitsWidth(phone), "liberação cabe na largura do celular");
      await t.shot("celular-liberacao", { page: phone, locator: release(phone) });

      await t.step("TMS no tema escuro: o SFI9I99 com quatro pendências e a exceção");
      const dark = await t.open({ dark: true, name: "escuro" });
      await t.login(OWNER, { page: dark });
      await openRelease(t, dark, "SFI9I99");
      const pending = await blockerCodes(dark);
      t.check(pending.length === 4, "quatro pendências no SFI9I99", pending);
      const background = await release(dark).locator("[data-release-card]").evaluate((node) => getComputedStyle(node).backgroundColor);
      t.log(`fundo do cartão no escuro: ${background}`);
      await t.shot("escuro-bloqueada", { page: dark, locator: release(dark) });
      await releaseAction(dark, "override").click();
      await t.visible(releaseDialog(dark, "override"), "diálogo da exceção no escuro");
      await t.shot("escuro-dialogo-excecao", { page: dark });
      await dark.keyboard.press("Escape");

      await t.step("TMS no celular e no escuro: as conciliações do SFE5E55");
      const darkPhone = await t.open({ mobile: true, dark: true, name: "celular-escuro" });
      await t.login(MANAGER, { page: darkPhone });
      await openRelease(t, darkPhone, "SFE5E55");
      await release(darkPhone).locator("[data-reconciliations-toggle]").click();
      await t.visible(release(darkPhone).locator("[data-reconciliation]"), "conciliações abertas");
      t.check(await fitsWidth(darkPhone), "conciliações cabem na largura do celular");
      await t.shot("celular-escuro-conciliacoes", { page: darkPhone, locator: release(darkPhone) });

      await t.step("App Motorista no escuro: a Ana recebe o pacote");
      asUser(userId(OPERATOR), `select public.smartflow_send_driver_package(${freightOf("SFF6F66")}, 'Boa viagem, Ana.');`);
      t.check(packageRow("SFF6F66", 1)?.channel === "app", "banco: pacote da Ana pelo app");
      const app = await t.open({ mobile: true, dark: true, name: "app-escuro" });
      await driverLogin(t, app, DRIVERS.ana);
      const pkg = driverPackage(app);
      await until(t, () => attr(pkg, "data-driver-package"), (value) => value === "enviado", "app: pacote enviado", 30000);
      t.check(
        await app.evaluate(() => document.documentElement.classList.contains("dark")),
        "app: tema escuro do sistema",
      );
      t.check(await fitsWidth(app), "app: cabe na largura do celular");
      await t.shot("app-escuro-pacote", { page: app });
    },
  },
];
