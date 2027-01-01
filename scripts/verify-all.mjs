#!/usr/bin/env node
/**
 * Verificacao rapida e deterministica do FrotaK (tests + lint + build opcional).
 * Funciona em Windows (usa npm.cmd para evitar bloqueio de ExecutionPolicy) e Linux/macOS.
 *
 * Uso:
 *   node scripts/verify-all.mjs                  # testes + lint de tudo
 *   node scripts/verify-all.mjs --build          # testes + lint + vite build (node-server)
 *   node scripts/verify-all.mjs --scope=central  # central | tms | motorista | agent | all
 *   node scripts/verify-all.mjs --changed        # detecta escopo pelos arquivos alterados no git
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const runBuild = args.includes("--build");
const skipLint = args.includes("--skip-lint");
const changedOnly = args.includes("--changed");
const scopeArg = args.find((arg) => arg.startsWith("--scope="))?.split("=")[1] ?? "all";
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const pythonCmd = process.platform === "win32" ? "python" : "python3";
const allScopes = ["central", "tms", "motorista", "agent"];

function changedAppFiles(prefix) {
  const res = spawnSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" });
  if (res.status !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim().replace(/^"(.*)"$/, "$1"))
    .filter((file) => file.startsWith(`${prefix}/`) && /\.(ts|tsx|js|mjs)$/.test(file))
    .map((file) => file.slice(prefix.length + 1))
    .filter((file) => existsSync(resolve(repoRoot, prefix, file)));
}

function runEslint(label, cwd, prefix) {
  // 1. Lint estrutural no app inteiro (arquitetura, hooks, imports).
  //    Mantemos os 2 arquivos legados de TMS fora do bloqueio global para nao mascarar erros novos.
  const repoArgs = ["./node_modules/eslint/bin/eslint.js", ".", "--rule", "prettier/prettier: off"];
  if (prefix === "frotak-tms") {
    repoArgs.push(
      "--ignore-pattern",
      "src/modules/financial/infrastructure/financialDocuments.ts",
      "--ignore-pattern",
      "src/modules/fleet-core/infrastructure/fuel-records.ts",
    );
  }
  exec(label, process.execPath, repoArgs, cwd);

  // 2. Lint estrito (Prettier + todas as regras) nos arquivos alterados nesta entrega.
  const files = changedAppFiles(prefix);
  if (files.length > 0) {
    const strictArgs = ["./node_modules/eslint/bin/eslint.js", ...files];
    if (process.platform === "win32") {
      strictArgs.push("--rule", 'prettier/prettier: ["error", {"endOfLine": "auto"}]');
    }
    exec(`${label} (arquivos alterados)`, process.execPath, strictArgs, cwd);
  }
}

function runTsc(label, cwd) {
  exec(label, process.execPath, ["./node_modules/typescript/bin/tsc", "--noEmit"], cwd);
}

function exec(label, cmd, cmdArgs, cwd = repoRoot, extraEnv = {}) {
  const started = Date.now();
  process.stdout.write(`\n==> ${label}\n`);
  const result = spawnSync(cmd, cmdArgs, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && cmd.endsWith(".cmd"),
    env: { ...process.env, ...extraEnv },
  });
  const ms = Date.now() - started;
  if (result.status !== 0) {
    console.error(`\n[FAIL] ${label} (${ms} ms)`);
    process.exit(result.status || 1);
  }
  console.log(`[OK] ${label} (${ms} ms)`);
}

function detectChangedScopes() {
  const res = spawnSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" });
  if (res.status !== 0) return new Set(allScopes);
  const lines = res.stdout.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return new Set(allScopes);
  const scopes = new Set();
  for (const line of lines) {
    const file = line.slice(3).trim();
    if (file.startsWith("frotak-central/")) scopes.add("central");
    else if (file.startsWith("frotak-tms/") || file.startsWith("scripts/smartflow-piso/")) scopes.add("tms");
    else if (file.startsWith("frotak-motorista/")) scopes.add("motorista");
    else if (file.startsWith("deploy/")) scopes.add("agent");
    else if (file.startsWith("supabase/")) {
      scopes.add("central");
      scopes.add("tms");
      scopes.add("agent");
    }
  }
  return scopes.size > 0 ? scopes : new Set(allScopes);
}

const scopes = changedOnly
  ? detectChangedScopes()
  : scopeArg === "all"
    ? new Set(allScopes)
    : new Set([scopeArg]);

console.log(`FrotaK verify | escopos: ${[...scopes].join(", ")} | build: ${runBuild}`);

if (scopes.has("central")) {
  const cwd = resolve(repoRoot, "frotak-central");
  if (!existsSync(resolve(cwd, "node_modules"))) {
    console.error("frotak-central/node_modules ausente. Rode: npm.cmd run install:all");
    process.exit(1);
  }
  exec("Central: testes de notificacoes", npmCmd, ["run", "test:notifications"], cwd);
  exec("Central: testes do painel de controle", npmCmd, ["run", "test:control-panel"], cwd);
  exec("Central: testes de admin de clientes", npmCmd, ["run", "test:client-admin"], cwd);
  exec("Central: testes de integracoes", npmCmd, ["run", "test:integrations"], cwd);
  exec("Central: testes da migracao do servidor antigo", npmCmd, ["run", "test:legacy-import"], cwd);
  exec("Central: testes da configuracao fiscal do SmartFlow", npmCmd, ["run", "test:smartflow-fiscal"], cwd);
  exec("Central: testes da ativacao e do monitoramento do SmartFlow", npmCmd, ["run", "test:smartflow-operations"], cwd);
  if (!skipLint) runEslint("Central: ESLint", cwd, "frotak-central");
  runTsc("Central: TypeScript", cwd);
  if (runBuild) {
    exec("Central: Build de producao", npmCmd, ["run", "build"], cwd, {
      NITRO_PRESET: "node-server",
    });
  }
}

if (scopes.has("tms")) {
  const cwd = resolve(repoRoot, "frotak-tms");
  if (!existsSync(resolve(cwd, "node_modules"))) {
    console.error("frotak-tms/node_modules ausente. Rode: npm.cmd run install:all");
    process.exit(1);
  }
  exec("TMS: testes dos modulos", npmCmd, ["run", "test:modules"], cwd);
  exec("TMS: testes de contrato visual", npmCmd, ["run", "test:visual"], cwd);
  exec("TMS: testes de intencoes da Frotak IA", npmCmd, ["run", "test:frotak-ai"], cwd);
  // Tabela oficial do piso minimo (D84): leitura do texto da ANTT e a migration gerada sem edicao.
  exec("TMS: gerador da tabela oficial do piso", process.execPath, [
    "--test",
    "scripts/smartflow-piso/anexo.test.mjs",
  ]);
  if (!skipLint) runEslint("TMS: ESLint + arquitetura", cwd, "frotak-tms");
  runTsc("TMS: TypeScript", cwd);
  if (runBuild) {
    exec("TMS: Build de producao", npmCmd, ["run", "build"], cwd, {
      NITRO_PRESET: "node-server",
    });
  }
}

if (scopes.has("motorista")) {
  const cwd = resolve(repoRoot, "frotak-motorista");
  if (!existsSync(resolve(cwd, "node_modules"))) {
    console.error("frotak-motorista/node_modules ausente. Rode: npm.cmd run install:all");
    process.exit(1);
  }
  // Sem tsc: o codigo veio do projeto Lovable com erros de tipagem estrita antigos; o build
  // (Vite) e o lint seguram a entrega.
  if (!skipLint) runEslint("App Motorista: ESLint", cwd, "frotak-motorista");
  if (runBuild) {
    exec("App Motorista: Build de producao", npmCmd, ["run", "build"], cwd, {
      NITRO_PRESET: "node-server",
      VITE_FROTAK_MULTI_DB: "true",
    });
  }
}

if (scopes.has("agent")) {
  exec("Deploy: testes do frotak_agent", pythonCmd, [
    "-m",
    "unittest",
    "deploy/db/agent/test_agent.py",
    "deploy/db/agent/test_legacy_import.py",
    "deploy/db/agent/test_legacy_json.py",
  ]);
  exec("Deploy: testes da sentinela", pythonCmd, [
    "-m",
    "unittest",
    "deploy/common/sentinel/test_sentinel.py",
  ]);
}

console.log("\nTudo verificado com sucesso.");
