// Ajudas de tela dos cenarios a partir da Onda 2: espera com verificacao, avisos (toast), login no
// Central com segundo fator (TOTP) e o detalhe do frete na Central de Fretes do TMS.
//
// Os textos sao lidos com textContent: o Badge usa text-transform uppercase e o innerText
// devolveria o texto em caixa alta.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { centralUrl, password, qaRoot } from "../config.mjs";
import { sql } from "../lib.mjs";

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Onda 7 (D76): com o SmartFlow ligado, a ida para a Descarga passa pela regra de liberacao. Os
 * cenarios das Ondas 1 a 6 que levam o caminhao para la testam outra coisa (o fim da viagem do CIOT
 * ou do MDF-e): a viagem sai pela excecao, o caminho oficial com pendencia, cobrindo as pendencias
 * do momento. A regra em si e testada na Onda 7.
 */
export function releaseByException(plate, reason = "Liberação fora do escopo deste cenário") {
  sql(`update public.freight_smartflow s
set release_override = jsonb_build_object(
  'at', now(), 'by', null, 'byLabel', 'Roteiro E2E', 'reason', '${reason.replace(/'/g, "''")}',
  'codes', coalesce((select jsonb_agg(b ->> 'code')
    from jsonb_array_elements(private.smartflow_release_blockers(s.freight_id)) b), '[]'::jsonb),
  'expiresAt', now() + interval '1 hour')
where s.freight_id = (select current_freight_id from public.vehicles where plate = '${plate}')
  and jsonb_array_length(private.smartflow_release_blockers(s.freight_id)) > 0;`);
}
export const QUICK = { timeout: 3000 };
export const attr = (locator, name) => locator.first().getAttribute(name, QUICK);

export async function textOf(locator) {
  const text = await locator.first().textContent(QUICK);
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** Espera ate a leitura satisfazer a condicao; registra a verificacao com o ultimo valor lido. */
export async function until(t, read, accept, message, timeout = 20000) {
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

/** Aviso (sonner) com o texto, sem contar os que ja estavam na tela antes da acao. */
export const toast = (page, pattern) =>
  page.locator("[data-sonner-toast]:not([data-qa-old-toast])").filter({ hasText: pattern });

/** Espera o aviso aparecer e registra o texto dele. */
export async function expectToast(t, page, pattern, message) {
  const found = toast(page, pattern);
  await t.visible(found, message);
  t.log(`aviso: ${await textOf(found)}`);
}

/**
 * Marca os avisos abertos como antigos, para o proximo nao se confundir com eles. So marca: tirar o
 * no da pagina quebraria o React, que ainda controla o aviso.
 */
export async function dismissToasts(page) {
  await page
    .evaluate(() => {
      for (const node of document.querySelectorAll("[data-sonner-toast]")) {
        node.setAttribute("data-qa-old-toast", "");
      }
    })
    .catch(() => undefined);
}

export const dialog = (page) => page.getByRole("dialog").last();

export async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog")
    .first()
    .waitFor({ state: "hidden", timeout: 5000 })
    .catch(() => undefined);
}

/** A pagina nao rola para o lado (nada vaza da largura da tela). */
export function fitsWidth(page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
}

// ------------------------------------------------------------------ Central (segundo fator)

const mfaFile = path.join(qaRoot, "mfa-local.json");
const usedWindow = new Map();

function readMfaSecrets() {
  try {
    return JSON.parse(fs.readFileSync(mfaFile, "utf8"));
  } catch {
    return {};
  }
}

function base32(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/[\s=]/g, "").toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("chave TOTP fora do base32");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** Codigo TOTP (RFC 6238: SHA-1, 30 s, 6 digitos), o mesmo do app autenticador. */
export function totp(secret, counter) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", base32(secret)).update(message).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Codigo novo: nunca o da janela ja usada, nem um que vence em menos de 4 s. */
async function freshCode(email, secret) {
  for (;;) {
    const now = Date.now() / 1000;
    const counter = Math.floor(now / 30);
    const left = 30 - (now % 30);
    if (counter > (usedWindow.get(email) ?? -1) && left > 4) {
      usedWindow.set(email, counter);
      return totp(secret, counter);
    }
    await pause(Math.ceil(left * 1000) + 300);
  }
}

/**
 * Entra no Central. No primeiro acesso depois do reset o Master pede para cadastrar o autenticador:
 * a chave mostrada na tela fica em ../smartflow-qa/mfa-local.json (so vale neste banco local).
 */
export async function centralLogin(t, page, email) {
  await page.goto(`${centralUrl}/login`, { waitUntil: "domcontentloaded" });
  await page.getByPlaceholder("E-mail").fill(email);
  await page.getByPlaceholder("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  const enroll = page.getByRole("heading", { name: "Proteja sua conta" });
  const verify = page.getByRole("heading", { name: "Verificação em duas etapas" });
  await enroll.or(verify).first().waitFor({ timeout: 30000 });
  let secret;
  if (await enroll.isVisible()) {
    const box = page.locator("[data-mfa-secret]");
    await box.waitFor({ timeout: 20000 });
    secret = (await box.textContent())?.trim() ?? "";
    fs.writeFileSync(mfaFile, JSON.stringify({ ...readMfaSecrets(), [email]: secret }, null, 2));
    t.log(`${email}: autenticador cadastrado no primeiro acesso`);
    await t.shot("central-2fa-cadastro", { page });
  } else {
    secret = readMfaSecrets()[email];
    if (!secret) throw new Error(`sem a chave do autenticador de ${email} (rode com o setup)`);
    t.log(`${email}: código do autenticador já cadastrado`);
  }
  await page.getByLabel("Código de verificação").fill(await freshCode(email, secret));
  await page.getByRole("button", { name: "Confirmar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30000 });
  t.check(true, `${email} entrou no Central com o segundo fator`);
}

// ------------------------------------------------------------------ TMS (Central de Fretes)

const SEARCH = "Buscar por frete, placa, motorista, cidade...";
export const card = (page, plate) => page.locator(`[data-freight-card="${plate}"]`);
export const segmentTab = (page, id) => page.locator(`[data-smartflow-segment="${id}"]`);
// FrotakSection e uma <section> com o titulo em <h2>; .last() fica com a mais interna.
export const panel = (page) =>
  dialog(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Documentação SmartFlow", exact: true }) })
    .last();
export const timeline = (page) =>
  panel(page).getByRole("list", { name: "Histórico documental" });

export async function openBoard(t, page, query = "") {
  await t.goto(`/gestao-frota${query}`, { page });
  await page.locator("[data-pipeline-column]").first().waitFor({ timeout: 30000 });
}

/** Isola a placa pela busca (cada coluna mostra no maximo 5 cards) e abre o detalhe do frete. */
export async function openFreight(page, plate, segment) {
  if (segment) await segmentTab(page, segment).click();
  await page.getByPlaceholder(SEARCH).fill(plate);
  await pause(250);
  const target = card(page, plate);
  await target.first().waitFor({ state: "visible", timeout: 15000 });
  // O primeiro botao do card abre o detalhe; o puxador do arraste fica dentro dele.
  await target.getByRole("button").first().click();
  await dialog(page).waitFor({ state: "visible" });
}

// ------------------------------------------------------------------ NF-e (Onda 3)

// A secao e unica na pagina; os dialogos de motivo e de chave abrem por cima do detalhe.
export const nfeSection = (page) => page.locator("[data-smartflow-nfe-section]");
export const nfeCards = (page) => nfeSection(page).locator("[data-nfe-id]");
export const nfeCurrent = (page, status) =>
  nfeSection(page).locator(`[data-nfe-id][data-nfe-replaced="false"]${status ? `[data-nfe-status="${status}"]` : ""}`);
export const nfeAction = (scope, action) => scope.locator(`[data-nfe-action="${action}"]`);

/**
 * Anexa pela tela: "Anexar NF-e" (ou "Enviar nova versao" no card) abre o seletor de arquivos;
 * a chave de PDF ou foto vai no campo do painel de envio.
 */
export async function attachNfeFile(page, file, { key, from } = {}) {
  await chooseNfeFile(page, file, { from });
  if (key) await nfeSection(page).locator("[data-nfe-upload-key]").fill(key);
  await nfeSection(page).locator("[data-nfe-send]").click();
}

/** So escolhe o arquivo (o painel de envio fica aberto, para conferir a recusa antes de enviar). */
export async function chooseNfeFile(page, file, { from } = {}) {
  await dismissToasts(page);
  const trigger = from ? nfeAction(from, "resend") : nfeSection(page).locator("[data-nfe-attach]");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), trigger.first().click()]);
  await chooser.setFiles(file);
}

/**
 * Dialogo da NF-e pelo botao de confirmar (approve, reject, remove ou key). O detalhe do frete fica
 * aberto por baixo: "o ultimo dialogo" voltaria a ser ele quando este fechar.
 */
export const nfeDialog = (page, action) =>
  page.getByRole("dialog").filter({ has: page.locator(`[data-nfe-dialog-confirm="${action}"]`) });

/** Reprovar ou remover pelo dialogo de motivo. */
export async function nfeWithReason(page, card, action, reason) {
  await dismissToasts(page);
  await nfeAction(card, action === "reject" ? "reject" : "remove").first().click();
  const box = nfeDialog(page, action);
  await box.locator("[data-nfe-reason]").fill(reason);
  await box.locator(`[data-nfe-dialog-confirm="${action}"]`).click();
  await box.waitFor({ state: "hidden", timeout: 15000 });
}

/** Aprovar; com avisos, marca a confirmacao antes. */
export async function approveNfe(page, card, { confirmWarnings = false, note } = {}) {
  await dismissToasts(page);
  await nfeAction(card, "approve").first().click();
  const box = nfeDialog(page, "approve");
  if (confirmWarnings) await box.locator("[data-nfe-confirm-warnings]").click();
  if (note) await box.locator("#nfe-approve-note").fill(note);
  await box.locator('[data-nfe-dialog-confirm="approve"]').click();
  await box.waitFor({ state: "hidden", timeout: 15000 });
}

export async function scrollIntoView(locator) {
  await locator
    .first()
    .scrollIntoViewIfNeeded()
    .catch(() => undefined);
  await pause(300);
}
