#!/usr/bin/env node
// Roda os cenarios E2E de uma onda no Chrome, gravando video de cada cenario, prints e o
// resultado de cada verificacao. Precisa do serve.mjs no ar.
//
//   node scripts/smartflow-e2e/run.mjs onda-1 [id-do-cenario ...]
//
// Saida em ../smartflow-qa/<onda>/<cenario>/: video.mp4, NN-nome.png e result.json, mais o
// resumo em ../smartflow-qa/<onda>/summary.json. Playwright: SMARTFLOW_PLAYWRIGHT ou
// ../smartflow-qa/tools/node_modules/playwright-core.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { clientUrl, password, qaRoot } from "./config.mjs";

const require = createRequire(import.meta.url);
const playwrightPath =
  process.env.SMARTFLOW_PLAYWRIGHT ?? path.join(qaRoot, "tools/node_modules/playwright-core");
const { chromium } = require(playwrightPath);

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 390, height: 844 };

function toMp4(webm, mp4) {
  execFileSync(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-i", webm, "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", mp4],
    { stdio: "inherit" },
  );
  fs.rmSync(webm, { force: true });
}

const CAPTION_ID = "__smartflow_qa_caption__";

async function paintCaption(page, text) {
  await page
    .evaluate(
      ([id, caption]) => {
        let box = document.getElementById(id);
        if (!caption) {
          box?.remove();
          return;
        }
        if (!box) {
          box = document.createElement("div");
          box.id = id;
          box.setAttribute(
            "style",
            "position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:2147483647;" +
              "max-width:80vw;padding:8px 14px;border-radius:12px;background:rgba(20,33,26,.88);" +
              "color:#fff;font:600 13px/1.35 system-ui,sans-serif;pointer-events:none;" +
              "box-shadow:0 4px 18px rgba(0,0,0,.25)",
          );
          document.documentElement.appendChild(box);
        }
        box.textContent = caption;
      },
      [CAPTION_ID, text],
    )
    .catch(() => undefined);
}

// Print de um elemento. Quando ele passa da area visivel de um painel com
// rolagem propria (a gaveta do frete), o Chromium corta o que fica fora dela.
// Entao rola o painel em partes, tira um print de cada parte e junta tudo numa
// imagem so, numa pagina a parte (sem video).
async function elementShot(page, locator, file) {
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  const tall = await locator.evaluate((node) => {
    for (let el = node.parentElement; el; el = el.parentElement) {
      if (el === document.body || el === document.documentElement) return false;
      const overflow = getComputedStyle(el).overflowY;
      if ((overflow !== "auto" && overflow !== "scroll") || el.scrollHeight <= el.clientHeight + 1) continue;
      const box = node.getBoundingClientRect();
      const view = el.getBoundingClientRect();
      const visible = Math.min(view.bottom, innerHeight) - Math.max(view.top, 0);
      if (box.height <= visible + 1) return false;
      el.setAttribute("data-qa-scroller", String(el.scrollTop));
      el.setAttribute("data-qa-scroll-behavior", el.style.scrollBehavior);
      el.style.scrollBehavior = "auto";
      return true;
    }
    return false;
  });
  if (!tall) {
    await locator.screenshot({ path: file });
    return;
  }
  const parts = [];
  let done = 0;
  let total = 0;
  try {
    for (let guard = 0; guard < 40; guard += 1) {
      const part = await locator.evaluate((node, offset) => {
        const scroller = document.querySelector("[data-qa-scroller]");
        const viewOf = () => {
          const rect = scroller.getBoundingClientRect();
          return { top: Math.max(rect.top, 0), bottom: Math.min(rect.bottom, innerHeight) };
        };
        scroller.scrollTop += node.getBoundingClientRect().top + offset - viewOf().top;
        const view = viewOf();
        const box = node.getBoundingClientRect();
        const top = Math.max(box.top, view.top);
        const bottom = Math.min(box.bottom, view.bottom);
        return { x: box.left, y: top, width: box.width, height: bottom - top, from: top - box.top, total: box.height };
      }, done);
      total = part.total;
      const start = Math.max(part.from, done);
      const end = part.from + part.height;
      if (end <= start + 0.5) break;
      await page.waitForTimeout(120);
      const buffer = await page.screenshot({
        clip: { x: part.x, y: part.y + (start - part.from), width: part.width, height: end - start },
      });
      parts.push({ buffer, width: part.width, height: end - start });
      done = end;
      if (done >= total - 0.5) break;
    }
  } finally {
    await locator
      .evaluate(() => {
        const scroller = document.querySelector("[data-qa-scroller]");
        if (!scroller) return;
        scroller.scrollTop = Number(scroller.getAttribute("data-qa-scroller"));
        scroller.style.scrollBehavior = scroller.getAttribute("data-qa-scroll-behavior") ?? "";
        scroller.removeAttribute("data-qa-scroller");
        scroller.removeAttribute("data-qa-scroll-behavior");
      })
      .catch(() => undefined);
  }
  const dpr = await page.evaluate(() => devicePixelRatio);
  const width = parts[0].width;
  const composer = await page
    .context()
    .browser()
    .newPage({ viewport: { width: Math.ceil(width), height: 600 }, deviceScaleFactor: dpr });
  try {
    const images = parts
      .map(
        (part) =>
          `<img src="data:image/png;base64,${part.buffer.toString("base64")}" ` +
          `style="display:block;width:${width}px;height:${part.height}px">`,
      )
      .join("");
    await composer.setContent(`<body style="margin:0">${images}</body>`);
    await composer.screenshot({ path: file, fullPage: true });
  } finally {
    await composer.close();
  }
}

class Scenario {
  constructor(browser, outDir, definition) {
    this.browser = browser;
    this.outDir = outDir;
    this.definition = definition;
    this.startedAt = Date.now();
    this.steps = [];
    this.checks = [];
    this.shots = [];
    this.videos = [];
    this.contexts = [];
    this.caption = "";
    this.shotCount = 0;
  }

  elapsed() {
    return Math.round((Date.now() - this.startedAt) / 100) / 10;
  }

  // storageState: sessao ja aberta (arquivo do context.storageState), para nao repetir o login com
  // segundo fator do Master em todo cenario.
  async open({ mobile = false, dark = false, name = mobile ? "celular" : "tela", storageState } = {}) {
    const viewport = mobile ? MOBILE : DESKTOP;
    const context = await this.browser.newContext({
      ...(storageState ? { storageState } : {}),
      viewport,
      deviceScaleFactor: 1,
      isMobile: mobile,
      hasTouch: mobile,
      // O TMS segue o tema do sistema quando o usuario nao escolheu um.
      colorScheme: dark ? "dark" : "light",
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      recordVideo: { dir: path.join(this.outDir, "raw"), size: viewport },
    });
    const page = await context.newPage();
    page.on("domcontentloaded", () => paintCaption(page, this.caption));
    page.on("pageerror", (error) => this.log(`erro na pagina: ${error.message}`));
    this.contexts.push({ context, page, name, opened: this.elapsed() });
    if (!this.page) this.page = page;
    return page;
  }

  log(text) {
    this.steps.push({ at: this.elapsed(), text, kind: "log" });
  }

  async step(text) {
    this.caption = text;
    this.steps.push({ at: this.elapsed(), text, kind: "step" });
    console.log(`    · ${text}`);
    for (const { page } of this.contexts) await paintCaption(page, text);
  }

  check(ok, message, detail) {
    this.checks.push({ ok: Boolean(ok), message, detail: detail ?? null, at: this.elapsed() });
    console.log(`    ${ok ? "✔" : "✘"} ${message}${ok || detail === undefined ? "" : ` (${JSON.stringify(detail)})`}`);
    if (!ok) throw new Error(`verificacao falhou: ${message}`);
  }

  async visible(locator, message, timeout = 15000) {
    let ok = true;
    try {
      await locator.first().waitFor({ state: "visible", timeout });
    } catch {
      ok = false;
    }
    this.check(ok, message);
  }

  async hidden(locator, message, timeout = 15000) {
    let ok = true;
    try {
      await locator.first().waitFor({ state: "hidden", timeout });
    } catch {
      ok = false;
    }
    this.check(ok, message);
  }

  async shot(name, { page = this.page, locator, fullPage = false } = {}) {
    this.shotCount += 1;
    const file = `${String(this.shotCount).padStart(2, "0")}-${name}.png`;
    await paintCaption(page, "");
    await page.waitForTimeout(150);
    if (locator) await elementShot(page, locator.first(), path.join(this.outDir, file));
    else await page.screenshot({ path: path.join(this.outDir, file), fullPage });
    await paintCaption(page, this.caption);
    this.shots.push({ file, name, at: this.elapsed() });
    return file;
  }

  async login(email, { page = this.page, slug = "sf-teste" } = {}) {
    await page.goto(`${clientUrl(slug)}/login`, { waitUntil: "domcontentloaded" });
    await page.getByPlaceholder("E-mail").fill(email);
    await page.getByPlaceholder("Senha").fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30000 });
  }

  async goto(pathname, { page = this.page, slug = "sf-teste" } = {}) {
    await page.goto(`${clientUrl(slug)}${pathname}`, { waitUntil: "domcontentloaded" });
  }

  async close() {
    for (const entry of this.contexts) {
      const video = entry.page.video();
      // O fim do video mostra o estado final por um instante.
      await entry.page.waitForTimeout(1200).catch(() => undefined);
      await entry.context.close();
      if (!video) continue;
      const webm = await video.path();
      const file = this.contexts.length > 1 ? `video-${entry.name}.mp4` : "video.mp4";
      toMp4(webm, path.join(this.outDir, file));
      this.videos.push({ file, name: entry.name, offset: entry.opened });
    }
    fs.rmSync(path.join(this.outDir, "raw"), { recursive: true, force: true });
  }
}

async function main() {
  const [wave, ...only] = process.argv.slice(2);
  if (!wave) {
    console.error("uso: node scripts/smartflow-e2e/run.mjs <onda> [cenario ...]");
    process.exit(2);
  }
  const module = await import(pathToFileURL(path.resolve(import.meta.dirname, "scenarios", `${wave}.mjs`)).href);
  const selected = module.scenarios.filter((item) => only.length === 0 || only.includes(item.id));
  const waveDir = path.join(qaRoot, wave);
  fs.mkdirSync(waveDir, { recursive: true });
  // Banco e dados de teste da onda, uma vez por execucao. SMARTFLOW_SKIP_SETUP=1 reaproveita o
  // banco como esta (so para ajustar um cenario; a evidencia final roda sempre com o setup).
  if (module.setup && process.env.SMARTFLOW_SKIP_SETUP !== "1") {
    console.log(`\n[setup] ${wave}`);
    await module.setup();
  }

  const browser = await chromium.launch({
    channel: "chrome",
    headless: process.env.SMARTFLOW_HEADED !== "1",
    // Cada acao espera um pouco, para o video dar para acompanhar.
    slowMo: Number(process.env.SMARTFLOW_SLOWMO ?? 120),
  });
  const results = [];
  for (const definition of selected) {
    const outDir = path.join(waveDir, definition.id);
    // Limpa o conteudo, nao a pasta: no Windows, pasta aberta em outro programa nao sai.
    fs.mkdirSync(outDir, { recursive: true });
    for (const entry of fs.readdirSync(outDir)) {
      fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
    }
    console.log(`\n[${definition.id}] ${definition.title}`);
    const scenario = new Scenario(browser, outDir, definition);
    let error = null;
    try {
      if (module.prepare) await module.prepare(definition.id);
      await definition.run(scenario);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
      console.log(`    ✘ ${error}`);
      for (const { page } of scenario.contexts) {
        await scenario.shot("falha", { page, fullPage: true }).catch(() => undefined);
      }
    }
    await scenario.close();
    const result = {
      id: definition.id,
      demands: definition.demands,
      title: definition.title,
      criteria: definition.criteria,
      status: error ? "falhou" : "passou",
      error,
      startedAt: new Date(scenario.startedAt).toISOString(),
      durationSeconds: scenario.elapsed(),
      steps: scenario.steps,
      checks: scenario.checks,
      shots: scenario.shots,
      videos: scenario.videos,
    };
    fs.writeFileSync(path.join(outDir, "result.json"), JSON.stringify(result, null, 2));
    results.push(result);
  }
  await browser.close();

  const summaryFile = path.join(waveDir, "summary.json");
  const previous = fs.existsSync(summaryFile) ? JSON.parse(fs.readFileSync(summaryFile, "utf8")) : { scenarios: [] };
  const merged = new Map(previous.scenarios.map((item) => [item.id, item]));
  for (const result of results) {
    merged.set(result.id, {
      id: result.id,
      demands: result.demands,
      title: result.title,
      status: result.status,
      checks: result.checks.length,
      failed: result.checks.filter((check) => !check.ok).length,
      error: result.error,
      startedAt: result.startedAt,
    });
  }
  const order = module.scenarios.map((item) => item.id);
  const scenarios = [...merged.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  fs.writeFileSync(summaryFile, JSON.stringify({ wave, updatedAt: new Date().toISOString(), scenarios }, null, 2));

  const failed = results.filter((item) => item.status !== "passou");
  console.log(`\n${results.length - failed.length} de ${results.length} cenarios passaram`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
